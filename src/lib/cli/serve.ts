// `docent view`: serve the built offline viewer, feed it one model (+ profile) from disk and
// live-reload it when either file changes. Dependency-free: node:http + fs.watch + server-sent events.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, renameSync, rmSync, statSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv } from 'ajv';
import { applyCommentOps, isCommentOp, type CommentOp } from '../model/comments.js';
import { modelSchema } from '../model/schema.js';
import type { Comment } from '../model/types.js';

const API = '/__docent';
const MAX_COMMENTS_BYTES = 2 * 1024 * 1024;
let tmpSeq = 0;
const ajv = new Ajv({ allErrors: true, strict: false });
const validateCommentsArray = ajv.compile({
	type: 'object',
	required: ['comments'],
	additionalProperties: false,
	properties: { comments: modelSchema.properties.comments }
});

/** Detect the indentation used by a JSON file so comments-only write-back produces clean diffs. */
function detectIndent(raw: string): string {
	for (const line of raw.split('\n')) {
		const m = line.match(/^(\t+| +)"/);
		if (m) return m[1];
	}
	return '\t';
}

/**
 * Validate a comments array against the model schema. Returns an error message when invalid.
 */
export function checkCommentsPayload(comments: unknown): string | undefined {
	if (!validateCommentsArray({ comments })) {
		const err = validateCommentsArray.errors?.[0];
		return `invalid comments payload${err?.instancePath ? ` at ${err.instancePath}` : ''}: ${err?.message ?? 'schema mismatch'}`;
	}
	return undefined;
}

/**
 * Atomically replace only the top-level `comments` field of a model JSON file on disk,
 * preserving all other keys and existing indentation.
 */
export function writeModelComments(file: string, comments: Comment[]): void {
	const raw = readFileSync(file, 'utf8');
	let parsed: Record<string, unknown>;
	try {
		parsed = JSON.parse(raw) as Record<string, unknown>;
	} catch (e) {
		throw new Error(`${file} contains invalid JSON: ${(e as Error).message}`);
	}
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new Error(`${file} is not a JSON object`);
	}
	const indent = detectIndent(raw);
	const trailingNewline = raw.endsWith('\n') ? '\n' : '';
	if (comments.length > 0) parsed.comments = comments;
	else delete parsed.comments;

	const serialized = JSON.stringify(parsed, null, indent) + trailingNewline;
	const tmp = join(dirname(file), `.${basename(file)}.docent-tmp-${process.pid}-${Date.now()}-${++tmpSeq}`);
	try {
		writeFileSync(tmp, serialized, 'utf8');
		renameSync(tmp, file);
	} catch (e) {
		try {
			if (existsSync(tmp)) rmSync(tmp, { force: true });
		} catch {
			/* ignore cleanup failure */
		}
		throw e;
	}
}

/** Read the current `comments` array from a model JSON file on disk. */
function readModelComments(file: string): Comment[] {
	const raw = readFileSync(file, 'utf8');
	let parsed: Record<string, unknown>;
	try {
		parsed = JSON.parse(raw) as Record<string, unknown>;
	} catch (e) {
		throw new Error(`${file} contains invalid JSON: ${(e as Error).message}`);
	}
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new Error(`${file} is not a JSON object`);
	}
	return Array.isArray(parsed.comments) ? (parsed.comments as Comment[]) : [];
}

/**
 * Atomically apply one or more comment operations against the latest `comments` on disk,
 * validate the resulting array, and persist it. Because operations are applied against the
 * current file contents rather than replacing the whole array from a tab's memory, a stale
 * tab can never clobber comments written elsewhere.
 */
function mutateModelComments(
	file: string,
	ops: CommentOp[]
): { comments: Comment[]; idMap: Record<string, string> } {
	const current = readModelComments(file);
	const { comments, idMap } = applyCommentOps(current, ops);
	const invalid = checkCommentsPayload(comments);
	if (invalid) {
		throw Object.assign(new Error(invalid), { status: 400 });
	}
	writeModelComments(file, comments);
	return { comments, idMap };
}

function isLoopback(addr: string | undefined): boolean {
	return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
	return new Promise((ok, fail) => {
		const chunks: Buffer[] = [];
		let total = 0;
		req.on('data', (chunk: Buffer) => {
			total += chunk.length;
			if (total > maxBytes) {
				req.destroy();
				fail(Object.assign(new Error('payload too large'), { status: 413 }));
				return;
			}
			chunks.push(chunk);
		});
		req.on('end', () => {
			try {
				ok(JSON.parse(Buffer.concat(chunks).toString('utf8')));
			} catch {
				fail(Object.assign(new Error('invalid JSON body'), { status: 400 }));
			}
		});
		req.on('error', fail);
	});
}
const MIME: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.ico': 'image/x-icon',
	'.woff2': 'font/woff2',
	'.txt': 'text/plain; charset=utf-8'
};

export interface ViewOptions {
	file: string;
	/** Explicit --profile; otherwise the model's own "profile" path is followed on every request. */
	profile?: string;
	tour?: string | true;
	step?: string;
	port?: number;
	open?: boolean;
	rebuild?: boolean;
	/** Called after each file change (the CLI re-validates and prints a summary). */
	onChange?: () => void;
}

/** The package root (the directory holding docent's package.json), from this file's location. */
export function packageRoot(): string {
	let dir = dirname(fileURLToPath(import.meta.url));
	for (let i = 0; i < 6; i++) {
		const pj = join(dir, 'package.json');
		if (existsSync(pj)) {
			try {
				if ((JSON.parse(readFileSync(pj, 'utf8')) as { name?: unknown }).name === 'docent') return dir;
			} catch {
				/* ignore malformed ancestor package.json */
			}
		}
		dir = dirname(dir);
	}
	throw new Error('cannot locate the docent package root');
}

/** The static viewer build: DOCENT_VIEWER_DIR, else <package>/build, built on demand in a source checkout. */
export function viewerRoot(rebuild = false): string {
	const env = process.env.DOCENT_VIEWER_DIR ?? process.env.C4ISH_VIEWER_DIR;
	if (env) return resolve(env);
	const root = packageRoot();
	const build = join(root, 'build');
	const has = existsSync(join(build, 'viewer', 'index.html')) && existsSync(join(build, 'standalone.html'));
	if (has && !rebuild) return build;
	if (!existsSync(join(root, 'vite.config.ts'))) throw new Error(`no viewer build at ${build} (set DOCENT_VIEWER_DIR)`);
	console.error(has ? 'rebuilding the viewer…' : 'viewer not built yet — building it once…');
	execFileSync('npx', ['vite', 'build'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
	execFileSync('npx', ['tsx', 'scripts/build-standalone.ts'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
	return build;
}

function profilePathOf(file: string, explicit?: string): string | undefined {
	if (explicit) return resolve(explicit);
	try {
		const p = (JSON.parse(readFileSync(file, 'utf8')) as { profile?: unknown }).profile;
		return typeof p === 'string' ? resolve(dirname(file), p) : undefined;
	} catch {
		return undefined;
	}
}

/** Viewer URL path (after the origin) that loads the served model and starts a tour if asked. */
export function viewerPath(o: { name: string; profile: boolean; tour?: string; step?: string }): string {
	const q = new URLSearchParams({ src: `${API}/model.json` });
	if (o.profile) q.set('profile', `${API}/profile.json`);
	q.set('live', `${API}/events`);
	q.set('comments', `${API}/comments`);
	q.set('name', o.name);
	const h = new URLSearchParams();
	if (o.tour) h.set('tour', o.tour);
	if (o.step) h.set('step', o.step);
	return `/viewer/?${q}${h.size ? `#${h}` : ''}`;
}

function openBrowser(url: string) {
	const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
	try {
		spawn(cmd, args, { detached: true, stdio: 'ignore' }).on('error', () => console.error(`open ${url} in a browser`)).unref();
	} catch {
		console.error(`open ${url} in a browser`);
	}
}

export async function serveViewer(o: ViewOptions): Promise<{ url: string; close: () => void }> {
	const file = resolve(o.file);
	const root = viewerRoot(o.rebuild);
	const clients = new Set<ServerResponse>();

	const sendFile = (res: ServerResponse, path: string | undefined, type?: string) => {
		if (!path || !existsSync(path) || !statSync(path).isFile()) {
			res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
			return;
		}
		res.writeHead(200, { 'content-type': type ?? MIME[extname(path)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
		res.end(readFileSync(path));
	};

	const sendJson = (res: ServerResponse, status: number, payload: unknown) => {
		res.writeHead(status, { 'content-type': MIME['.json'], 'cache-control': 'no-store' });
		res.end(JSON.stringify(payload));
	};

	let selfWriteUntil = 0;
	let writeQueue: Promise<void> = Promise.resolve();
	const runSerialized = <T>(fn: () => T): Promise<T> => {
		const next = writeQueue.then(fn, fn);
		writeQueue = next.then(
			() => undefined,
			() => undefined
		);
		return next;
	};

	const server = createServer((req, res) => {
		const url = new URL(req.url ?? '/', 'http://localhost');
		const p = decodeURIComponent(url.pathname);
		if (p === `${API}/model.json`) return sendFile(res, file, MIME['.json']);
		if (p === `${API}/profile.json`) return sendFile(res, profilePathOf(file, o.profile), MIME['.json']);
		if (p === `${API}/comments`) {
			if (!isLoopback(req.socket.remoteAddress)) {
				sendJson(res, 403, { error: 'comments write-back is restricted to localhost' });
				return;
			}
			if (req.method !== 'PATCH') {
				res.writeHead(405, { allow: 'PATCH', 'content-type': 'text/plain' }).end('method not allowed');
				return;
			}
			void (async () => {
				try {
					const body = (await readJsonBody(req, MAX_COMMENTS_BYTES)) as {
						op?: unknown;
						ops?: unknown;
						clientId?: unknown;
					};
					const clientId = typeof body?.clientId === 'string' ? body.clientId : null;
					let ops: CommentOp[];
					if (body && typeof body === 'object' && 'op' in body && body.op !== undefined) {
						if (!isCommentOp(body.op)) {
							sendJson(res, 400, { error: 'invalid comment operation' });
							return;
						}
						ops = [body.op];
					} else if (body && typeof body === 'object' && 'ops' in body && body.ops !== undefined) {
						if (!Array.isArray(body.ops) || body.ops.length === 0 || !body.ops.every(isCommentOp)) {
							sendJson(res, 400, { error: 'invalid comment operations payload' });
							return;
						}
						ops = body.ops;
					} else {
						sendJson(res, 400, { error: 'expected { op } or { ops } payload' });
						return;
					}

					const result = await runSerialized(() => {
						selfWriteUntil = Date.now() + 450;
						const mutated = mutateModelComments(file, ops);
						selfWriteUntil = Date.now() + 450;
						return mutated;
					});

					const eventPayload = JSON.stringify({ comments: result.comments, clientId });
					for (const c of clients) c.write(`event: comments\ndata: ${eventPayload}\n\n`);
					sendJson(res, 200, { ok: true, count: result.comments.length, comments: result.comments, idMap: result.idMap });
				} catch (err) {
					const status = (err as { status?: number }).status ?? 500;
					sendJson(res, status, { error: (err as Error).message });
				}
			})();
			return;
		}
		if (p === `${API}/events`) {
			res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
			res.write('retry: 1000\n\n');
			clients.add(res);
			req.on('close', () => clients.delete(res));
			return;
		}
		if (p === '/') {
			res.writeHead(302, { location: start }).end();
			return;
		}
		const target = normalize(join(root, p));
		if (target !== root && !target.startsWith(root + sep)) {
			res.writeHead(403).end();
			return;
		}
		sendFile(res, existsSync(target) && statSync(target).isDirectory() ? join(target, 'index.html') : target);
	});

	// watch directories, not files: editors often replace a file on save
	let timer: ReturnType<typeof setTimeout> | undefined;
	const watchers: FSWatcher[] = [];
	const watchFor = (path: string) => {
		try {
			watchers.push(
				watch(dirname(path), (_e, name) => {
					const files = new Set([basename(file), ...[profilePathOf(file, o.profile)].filter((x): x is string => !!x).map((x) => basename(x))]);
					if (name && !files.has(name.toString())) return;
					if ((!name || name.toString() === basename(file)) && Date.now() < selfWriteUntil) return;
					clearTimeout(timer);
					timer = setTimeout(() => {
						if (Date.now() < selfWriteUntil) return;
						o.onChange?.();
						for (const c of clients) c.write(`event: change\ndata: ${Date.now()}\n\n`);
					}, 120);
				})
			);
		} catch {
			console.error(`warning: cannot watch ${dirname(path)}; live reload is off for it`);
		}
	};
	const profile = profilePathOf(file, o.profile);
	watchFor(file);
	if (profile && dirname(profile) !== dirname(file)) watchFor(profile);
	const keepAlive = setInterval(() => clients.forEach((c) => c.write(': ping\n\n')), 25_000);

	let tour = typeof o.tour === 'string' ? o.tour : undefined;
	if (o.tour === true || (!tour && o.step)) {
		try {
			tour = (JSON.parse(readFileSync(file, 'utf8')) as { tours?: { id: string }[] }).tours?.[0]?.id;
		} catch {
			/* the viewer reports the parse error */
		}
		if (!tour) console.error('warning: the model has no tours; opening without one');
	}
	const start = viewerPath({ name: basename(file), profile: !!profile, tour, step: tour ? o.step : undefined });

	let port = o.port ?? 4319;
	for (let attempt = 0; ; attempt++) {
		try {
			await new Promise<void>((ok, fail) => {
				server.once('error', fail);
				server.listen(port, '127.0.0.1', () => {
					server.off('error', fail);
					ok();
				});
			});
			break;
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE' || o.port !== undefined || attempt > 10) throw e;
			port++;
		}
	}
	port = (server.address() as AddressInfo).port;
	const url = `http://localhost:${port}${start}`;
	if (o.open !== false) openBrowser(url);
	return {
		url,
		close: () => {
			clearInterval(keepAlive);
			watchers.forEach((w) => w.close());
			clients.forEach((c) => c.end());
			server.close();
		}
	};
}
