#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { check } from '../api.js';
import { validateModelSchema, validateProfile, validateProfileSchema, type Diagnostic } from '../model/validate.js';
import { resolveProfile } from '../profile/resolve.js';
import { ASPECT_NAMES, describeField, diffModels, filterDiff, type Aspect } from '../model/diff.js';
import { differenceModel } from '../model/diff-tour.js';
import type { Model, PlanTestLayer, ProfileInput } from '../model/types.js';
import { buildTestManifest, formatTestManifestMarkdown } from '../model/trace.js';
import { renderView } from '../render/page.js';
import { renderSequence } from '../render/sequence.js';
import { exportTour, exportToursIndex } from '../render/tour-export.js';
import { tourCoverage, unionTourCoverage } from '../model/tours.js';
import {
	buildRequirementsManifest,
	durableMutations,
	durableRequirements,
	formatRequirementsManifestMarkdown,
	isDerived,
	reviewTours,
	unaddressedRequirements
} from '../model/requirements.js';
import { approvedChangeTargets, computePlanWaves } from '../model/plan.js';
import {
	addComment,
	commentTargetKey,
	editComment,
	formatCommentsMarkdown,
	openComments,
	parseCommentTarget,
	reopenComment,
	replyToComment,
	resolveComment,
	resolveCommentTarget,
	resolvedComments
} from '../model/comments.js';
import type { ViewerInitialData } from '../viewer/standalone.js';
import { checkCommentsPayload, packageRoot, serveViewer, writeModelComments } from './serve.js';
import { renderStandaloneHtml } from './standalone.js';

const USAGE = `docent — understand and communicate software design, architecture, and changes

Usage:
  docent validate <model.json> [--profile p.json] [--strict]
  docent render   <model.json> [--profile p.json] [--view id | --sequence id | --all] [--out file.svg] [--png] [--appendix]
  docent export   <model.json> [--profile p.json] [--out file.html] [--view id | --sequence id | --flow id] [--tour [id]] [--step id] [--rebuild]
  docent tour     <model.json> [--profile p.json] [--tour id] [--out dir] [--png]
  docent view     <model.json> [--profile p.json] [--tour [id]] [--step id] [--port n] [--no-open] [--rebuild]
  docent code     <model.json> [--profile p.json] [--base commit] [--head commit] [--root dir] [--json]
  docent code     <profile.json> [--base commit] [--head commit] [--root dir] [--json]
  docent diff     <old.json> <new.json> [--only aspects] [--json] [--out review.json] [--profile p.json]
  docent diff     <model.json> --base commit [--only aspects] [--json] [--out review.json] [--profile p.json]
  docent comments <model.json> [--profile p.json] [--open | --resolved | --all] [--target key] [--json] [--fail-on-open]
  docent comments add <model.json> --target <kind[:id[:subId]]> --body <text> [--author name]
  docent comments edit <model.json> <commentId> --body <text>
  docent comments reply <model.json> <commentId> --body <text> [--author name]
  docent comments resolve <model.json> <commentId> [--resolution text] [--by name]
  docent comments reopen <model.json> <commentId>
  docent requirements <model.json> [--profile p.json] [--durable | --plan | --changes] [--json | --markdown]
  docent tests    <model.json> [--profile p.json] [--layer unit|contract|integration|e2e|manual] [--change state] [--json | --markdown]
  docent profile  [profile.json]
  docent guide
  docent schema   [model | profile]
  docent --version

validate  Schema + semantic checks + notation lint. Exit 1 on errors (or warnings with --strict).
render    Writes SVG. --all renders every view to <out-dir or model dir>/<view>.svg and every
          sequence to seq-<id>.svg. --sequence renders one sequence diagram.
          --png also rasterises with ImageMagick (magick) when available.
export    Writes one self-contained interactive HTML file with the model, profile and viewer
          embedded (works offline over file://). --out defaults to <model dir>/<model>.html
          (use --out - for stdout). Optional --view, --sequence, --flow, --tour and --step set
          the initial state. Uses the prebuilt standalone viewer (build/standalone.html).
tour      Writes one SVG per tour step plus index.html (offline slideshow) and tour.md into
          --out (default <model dir>/tour; one sub-directory per tour when there are several).
view      Serves the offline viewer on localhost with this model (and profile) loaded, opens the
          browser and live-reloads when either file changes. --tour starts the (named or first)
          tour, --step at that step. Uses the prebuilt viewer (build/; built once if missing).
code      Finds the code each element's "code" references name (path, path#Name, path#Outer.Inner),
          relative to --root (default: the git repository holding the model). With --base it also
          resolves them at that commit, says what changed in each, and lists every changed line with
          the references that contain it. --head reads that commit in place of the working tree.
          Code in a git submodule of the root is read and compared through the commits the root points to.
          --json prints the full report. Exit 1 when a reference cannot be used as written. Given a profile instead of a model, it does the same for the
          reference implementations its patterns name ("code" on a pattern), without the list of
          changed lines.
diff      Compares two versions of a model, item by item, matched by id. The earlier version is a
          file, or with --base the same file at that commit. Every difference has an aspect:
          structure, text, code, plan, comments, presentation or provenance; --only keeps the ones
          listed (comma-separated). --json prints the full comparison. --out writes a review model: the
          later version with one generated tour that walks what differs (open it with
          "docent view <review.json> --tour", or export it with "docent tour"). Exit 1 only when a
          version cannot be read.
comments  Lists, queries, or updates inline review comments stored in a model. Defaults to open
          comments as Markdown (use --resolved, --all, --target <key>, --json). --fail-on-open
          exits 1 when any open comment remains. Subcommands add, reply, resolve, and reopen update
          only the model's top-level "comments" field atomically.
requirements
          Lists requirements separated into durable canonical changes, durable references, and
          plan-local framing (including upward parent ancestry chains). Filters: --durable, --plan,
          --changes. Output: --markdown (default) or --json (includes profile store metadata and
          approved non-code file targets).
tests     Lists planned verification tests ("plan.tests[]"), including requirement ancestry,
          unit test names, E2E preconditions/numbered steps/evidence, and uncovered gaps. Filters:
          --layer (unit|contract|integration|e2e|manual), --change. Output: --markdown (default) or --json.
profile   Prints a profile as docent reads it, as JSON: the file with the default profile merged in
          when it extends it, or the default profile when no file is given. Exit 1 on errors.
guide     Prints the authoring reference: how to write a model, with one complete example.
schema    Prints the JSON Schema of a model (default) or a profile.
Profile:  --profile wins; else the model's "profile" path (relative to the model); else the default.`;

interface Args {
	cmd?: string;
	file?: string;
	/** A second positional arg (diff file, or commentId / file for comment subcommands). */
	other?: string;
	/** A third positional arg (commentId for `docent comments reply|resolve|reopen <model> <id>`). */
	third?: string;
	flags: Map<string, string | true>;
}

function parse(argv: string[]): Args {
	const flags = new Map<string, string | true>();
	const pos: string[] = [];
	const valueFlags = [
		'profile',
		'view',
		'sequence',
		'flow',
		'out',
		'density',
		'step',
		'port',
		'base',
		'head',
		'root',
		'only',
		'target',
		'body',
		'author',
		'resolution',
		'by',
		'layer',
		'change'
	];
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a.startsWith('--')) {
			const key = a.slice(2);
			const next = argv[i + 1];
			// --tour may stand alone (view: start the first tour)
			const takes = valueFlags.includes(key) || (key === 'tour' && !next?.startsWith('--') && !/\.json$/i.test(next ?? ''));
			if (takes && next !== undefined) {
				flags.set(key, next);
				i++;
			} else flags.set(key, true);
		} else pos.push(a);
	}
	return { cmd: pos[0], file: pos[1], other: pos[2], third: pos[3], flags };
}

type ParsedJson = Record<string, unknown> | unknown[] | string | number | boolean | null;

function readJson(path: string): ParsedJson {
	try {
		return JSON.parse(readFileSync(path, 'utf8')) as ParsedJson;
	} catch (e) {
		throw new Error(`cannot read ${path}: ${(e as Error).message}`);
	}
}

function printDiagnostics(file: string, ds: Diagnostic[]) {
	for (const d of ds) {
		const tag = d.severity === 'error' ? 'error  ' : 'warning';
		console.error(`${tag} ${file}${d.at ? ` [${d.at}]` : ''}: ${d.message} (${d.code})`);
	}
}

function load(file: string, profileFlag: string | true | undefined) {
	const modelJson = readJson(file) as { profile?: string };
	let profilePath: string | undefined;
	if (typeof profileFlag === 'string') profilePath = resolve(profileFlag);
	else if (modelJson && typeof modelJson.profile === 'string') profilePath = resolve(dirname(file), modelJson.profile);
	const profileJson = profilePath ? readJson(profilePath) : undefined;
	return { modelJson, profileJson, profilePath };
}

/** A profile file, checked; its problems are printed and it is not returned when it has any. */
function readProfile(file: string): ProfileInput | undefined {
	const json = readJson(file);
	const problems = validateProfileSchema(json);
	if (!problems.length) problems.push(...validateProfile(json as ProfileInput));
	printDiagnostics(file, problems);
	if (problems.length) console.error(`${file}: ${problems.length} error(s)`);
	return problems.length ? undefined : (json as ProfileInput);
}

const isProfileFile = (json: unknown): boolean => typeof json === 'object' && json !== null && 'profileVersion' in json && !('schemaVersion' in json);

/** The schema version this build reads, taken from the shipped JSON Schema so it cannot drift. */
function schemaVersion(which: 'model' | 'profile'): number {
	const file = join(packageRoot(), 'schema', `${which}.schema.json`);
	const schema = readJson(file) as { properties: Record<string, { const: number }> };
	return schema.properties[which === 'model' ? 'schemaVersion' : 'profileVersion'].const;
}

/** Commands that take no model file. Returns undefined when `cmd` is not one of them. */
function info(cmd: string | undefined, arg: string | undefined, flags: Map<string, string | true>): number | undefined {
	if (flags.has('version') || cmd === 'version') {
		const { version } = readJson(join(packageRoot(), 'package.json')) as { version: string };
		console.log(`docent ${version} (model schema v${schemaVersion('model')}, profile schema v${schemaVersion('profile')})`);
		return 0;
	}
	if (cmd === 'guide') {
		process.stdout.write(readFileSync(join(packageRoot(), 'docs', 'AUTHORING.md'), 'utf8'));
		return 0;
	}
	if (cmd === 'profile') {
		if (arg === undefined) {
			process.stdout.write(JSON.stringify(resolveProfile(), null, '\t') + '\n');
			return 0;
		}
		const profile = readProfile(arg);
		if (profile) process.stdout.write(JSON.stringify(resolveProfile(profile), null, '\t') + '\n');
		return profile ? 0 : 1;
	}
	if (cmd === 'schema') {
		const which = arg ?? 'model';
		if (which !== 'model' && which !== 'profile') {
			console.error(`unknown schema "${which}" (model or profile)`);
			return 1;
		}
		process.stdout.write(readFileSync(join(packageRoot(), 'schema', `${which}.schema.json`), 'utf8'));
		return 0;
	}
	return undefined;
}

async function main(argv: string[]): Promise<number> {
	const { cmd, file, other, third, flags } = parse(argv);
	const done = info(cmd, file, flags);
	if (done !== undefined) return done;
	if (!cmd || flags.has('help') || cmd === 'help') {
		console.log(USAGE);
		return cmd ? 0 : 1;
	}
	if (!file) {
		console.error(`missing <model.json>\n\n${USAGE}`);
		return 1;
	}
	if (cmd === 'diff') return diff(file, other, flags);
	if (cmd === 'comments') return commentsCmd(file, other, third, flags);
	if (cmd === 'requirements') return requirementsCmd(file, flags);
	if (cmd === 'tests') return testsCmd(file, flags);
	if (cmd === 'code' && isProfileFile(readJson(file))) return patternCode(file, flags);
	const { modelJson, profileJson } = load(file, flags.get('profile'));
	const result = check(modelJson, profileJson);
	printDiagnostics(file, result.diagnostics);
	const errors = result.diagnostics.filter((d) => d.severity === 'error').length;
	const warns = result.diagnostics.length - errors;

	if (cmd === 'validate' || cmd === 'lint') {
		console.error(`${file}: ${errors} error(s), ${warns} warning(s)`);
		if (result.model && result.profile) {
			const reqs = result.model.requirements ?? [];
			const durable = durableRequirements(reqs);
			if (durable.length) {
				const muts = durableMutations(reqs, result.profile);
				console.error(`requirements: ${durable.length} durable (${muts.length} change(s)), ${reqs.length - durable.length} plan-local`);
			}
			if (result.model.plan) {
				const p = result.model.plan;
				const { waves } = computePlanWaves(p.steps ?? []);
				console.error(
					`plan: ${p.steps?.length ?? 0} step(s) in ${waves.length} wave(s), ${p.artifacts?.length ?? 0} artifact(s), ${p.tests?.length ?? 0} test(s), ${p.gates?.length ?? 0} gate(s)`
				);
			}
			const authoredTours = result.model.tours ?? [];
			if (authoredTours.length) {
				if (authoredTours.length === 1 && authoredTours[0].scope !== 'focused') {
					const cov = tourCoverage(result.model, result.profile, authoredTours[0]);
					console.error(`tours: 1 tour ("${authoredTours[0].id}") — coverage ${cov.items.length - cov.uncovered.length}/${cov.items.length} review item(s)`);
				} else {
					const union = unionTourCoverage(result.model, result.profile, authoredTours);
					const labels = authoredTours.map((t) => `${t.id}${t.audience ? ` [${t.audience}]` : ''}`).join(', ');
					console.error(`tours: ${authoredTours.length} tour(s) (${labels}) — union coverage ${union.items.length - union.uncovered.length}/${union.items.length} review item(s)`);
				}
			}
			const allComments = result.model.comments ?? [];
			if (allComments.length) {
				const open = openComments(allComments).length;
				console.error(`comments: ${open} open, ${allComments.length - open} resolved`);
			}
		}
		return errors || (flags.has('strict') && warns) ? 1 : 0;
	}
	if (cmd === 'tour') return writeTours(file, result, flags);
	if (cmd === 'export') return exportHtml(file, modelJson, profileJson, result, flags, errors);
	if (cmd === 'code') return code(file, result, flags);
	if (cmd === 'view') return view(file, flags, errors, warns);
	if (cmd !== 'render') {
		console.error(`unknown command "${cmd}"\n\n${USAGE}`);
		return 1;
	}
	if (!result.ok || !result.model || !result.profile) {
		console.error(`${file}: not rendered (${errors} error(s))`);
		return 1;
	}
	const model = result.model;
	const outFlag = flags.get('out');
	const seqFlag = flags.get('sequence');

	if (seqFlag !== undefined && !flags.has('all')) {
		const seqId = typeof seqFlag === 'string' ? seqFlag : model.sequences?.[0]?.id;
		if (!seqId) {
			console.error(`${file}: model has no sequences`);
			return 1;
		}
		const res = renderSequence(model, result.profile, { sequence: seqId, appendix: flags.has('appendix') });
		const out = typeof outFlag === 'string' ? resolve(outFlag) : undefined;
		if (!out) {
			process.stdout.write(res.svg + '\n');
			return 0;
		}
		writeFileSync(out, res.svg);
		console.error(`wrote ${out} (${res.width}×${res.height})`);
		if (res.appendix) {
			const md = out.replace(/\.svg$/, '') + '.appendix.md';
			writeFileSync(md, res.appendix);
			console.error(`wrote ${md}`);
		}
		if (flags.has('png')) toPng(out, flags);
		return 0;
	}

	const views = flags.has('all') ? model.views.map((v) => v.id) : [typeof flags.get('view') === 'string' ? (flags.get('view') as string) : model.views[0].id];
	for (const view of views) {
		const res = await renderView(model, result.profile, { view, appendix: flags.has('appendix') });
		for (const w of res.warnings) console.error(`warning ${file} [view:${view}]: ${w}`);
		let out: string | undefined;
		if (views.length > 1 || flags.has('all')) out = resolve(typeof outFlag === 'string' ? outFlag : dirname(file), `${view}.svg`);
		else if (typeof outFlag === 'string') out = resolve(outFlag);
		if (!out) {
			process.stdout.write(res.svg + '\n');
			continue;
		}
		writeFileSync(out, res.svg);
		console.error(`wrote ${out} (${res.width}×${res.height})`);
		if (res.appendix) {
			const md = out.replace(/\.svg$/, '') + '.appendix.md';
			writeFileSync(md, res.appendix);
			console.error(`wrote ${md}`);
		}
		if (flags.has('png')) toPng(out, flags);
	}
	if (flags.has('all') && model.sequences?.length) {
		for (const seq of model.sequences) {
			const res = renderSequence(model, result.profile, { sequence: seq.id, appendix: flags.has('appendix') });
			const out = resolve(typeof outFlag === 'string' ? outFlag : dirname(file), `seq-${seq.id}.svg`);
			writeFileSync(out, res.svg);
			console.error(`wrote ${out} (${res.width}×${res.height})`);
			if (res.appendix) {
				const md = out.replace(/\.svg$/, '') + '.appendix.md';
				writeFileSync(md, res.appendix);
				console.error(`wrote ${md}`);
			}
			if (flags.has('png')) toPng(out, flags);
		}
	}
	return 0;
}

async function view(file: string, flags: Map<string, string | true>, errors: number, warns: number): Promise<number> {
	const str = (k: string) => (typeof flags.get(k) === 'string' ? (flags.get(k) as string) : undefined);
	const port = str('port') ? Number(str('port')) : undefined;
	if (port !== undefined && !Number.isInteger(port)) {
		console.error(`--port must be a number`);
		return 1;
	}
	console.error(`${file}: ${errors} error(s), ${warns} warning(s)`);
	const server = await serveViewer({
		file,
		profile: str('profile'),
		tour: flags.has('tour') ? (str('tour') ?? true) : undefined,
		step: str('step'),
		port,
		open: !flags.has('no-open'),
		rebuild: flags.has('rebuild'),
		onChange: () => {
			try {
				const { modelJson, profileJson } = load(file, flags.get('profile'));
				const ds = check(modelJson, profileJson).diagnostics;
				const e = ds.filter((d) => d.severity === 'error').length;
				console.error(`${new Date().toLocaleTimeString()} reloaded ${file}: ${e} error(s), ${ds.length - e} warning(s)`);
			} catch (err) {
				console.error(`${new Date().toLocaleTimeString()} ${(err as Error).message}`);
			}
		}
	});
	console.error(`docent viewer: ${server.url}\n(watching for changes; Ctrl+C to stop)`);
	return new Promise<number>((done) => {
		const stop = () => {
			server.close();
			done(0);
		};
		process.once('SIGINT', stop);
		process.once('SIGTERM', stop);
	});
}

async function code(file: string, result: ReturnType<typeof check>, flags: Map<string, string | true>): Promise<number> {
	if (!result.ok || !result.model || !result.profile) {
		console.error(`${file}: code references not resolved (errors)`);
		return 1;
	}
	// Loaded here so the other commands never start the parser.
	const { codeReport, repositoryRoot } = await import('../code/report.js');
	const str = (k: string) => (typeof flags.get(k) === 'string' ? (flags.get(k) as string) : undefined);
	const root = str('root') ? resolve(str('root')!) : repositoryRoot(dirname(resolve(file)));
	if (!root) {
		console.error(`${file} is not inside a git repository; pass --root <dir>`);
		return 1;
	}
	const report = await codeReport(result.model, result.profile, { root, base: str('base'), head: str('head') });
	return printCodeReport(file, report, flags, (o) => (o.part ? `${o.element} / ${o.part}` : o.element));
}

/** `docent code <profile.json>`: where the reference implementations of its patterns are. */
async function patternCode(file: string, flags: Map<string, string | true>): Promise<number> {
	const profile = readProfile(file);
	if (!profile) return 1;
	const { patternCodeReport, repositoryRoot } = await import('../code/report.js');
	const str = (k: string) => (typeof flags.get(k) === 'string' ? (flags.get(k) as string) : undefined);
	const root = str('root') ? resolve(str('root')!) : repositoryRoot(dirname(resolve(file)));
	if (!root) {
		console.error(`${file} is not inside a git repository; pass --root <dir>`);
		return 1;
	}
	const report = await patternCodeReport(resolveProfile(profile), { root, base: str('base'), head: str('head') });
	return printCodeReport(file, report, flags, (o) => `pattern ${o.pattern}`);
}

function printCodeReport<Owner>(file: string, report: import('../code/report.js').CodeReport<Owner>, flags: Map<string, string | true>, owner: (o: Owner) => string): number {
	const root = report.root;
	if (flags.has('json')) {
		process.stdout.write(JSON.stringify(report, null, '\t') + '\n');
		return report.problems ? 1 : 0;
	}
	const span = (side?: { extents?: { start: number; end: number }[] }) => (side?.extents ?? []).map((e) => `L${e.start}–${e.end}`).join(', ');
	console.log(`${report.references.length} code reference(s) in ${root}${report.base ? `, ${report.base.slice(0, 10)} → ${report.head?.slice(0, 10) ?? 'working tree'}` : report.head ? `, at ${report.head.slice(0, 10)}` : ''}`);
	for (const r of report.repositories) {
		const ends = [r.base?.slice(0, 10), r.head?.slice(0, 10) ?? (report.head ? undefined : 'working tree')];
		console.log(`  submodule ${r.path}${report.base ? `: ${ends[0] ?? 'not at the base'} → ${ends[1] ?? 'not at the head'}${!report.head && r.head && !r.problem ? ' and its working tree' : ''}` : r.head ? `: at ${r.head.slice(0, 10)}` : ''}`);
		if (r.problem) console.log(`             PROBLEM ${r.problem}`);
	}
	for (const r of report.references) {
		const state = r.problem ? 'PROBLEM' : (r.delta ?? r.head.status);
		const where = span(r.head.status === 'resolved' ? r.head : r.base);
		const who = r.owners.map(owner).join(', ');
		console.log(`  ${state.padEnd(10)} ${r.ref}${where ? `  ${where}` : ''}  [${who}]`);
		const more = [
			r.problem ?? (r.head.status === 'resolved' || r.delta ? '' : r.head.detail),
			r.layoutChanged ? 'only its layout changed' : '',
			r.commentChanged ? 'the comment above it changed' : '',
			r.changedThrough ? `changed through ${r.changedThrough.join(', ')}` : '',
			...(r.hints ?? []).map((h) => `${h.kind} to ${h.ref}?`)
		].filter(Boolean);
		for (const m of more) console.log(`             ${m}`);
	}
	if (report.files && report.unowned) {
		const u = report.unowned;
		console.log(`${report.files.length} changed file(s); ${u.lines} changed line(s) inside no reference (${u.ranges} range(s) in ${u.files} file(s))`);
		const listed = report.files.flatMap((f) => {
			const loose = [...f.head.filter((x) => !x.refs.length).map((x) => `+${x.start}–${x.end}`), ...f.base.filter((x) => !x.refs.length).map((x) => `-${x.start}–${x.end}`)];
			return loose.length || f.binary ? [`  ${f.path} (${f.status}${f.binary ? ', binary' : ''})  ${loose.join(' ')}`] : [];
		});
		const LIMIT = 40;
		listed.slice(0, LIMIT).forEach((l) => console.log(l));
		if (listed.length > LIMIT) console.log(`  … and ${listed.length - LIMIT} more file(s); --json lists them all`);
	}
	const unusable = report.references.filter((r) => r.problem).length;
	const unread = report.repositories.filter((r) => r.problem).length;
	if (unusable) console.error(`${file}: ${unusable} code reference(s) cannot be used as written`);
	if (unread) console.error(`${file}: ${unread} submodule(s) could not be read or compared`);
	return report.problems ? 1 : 0;
}

/** The file as it was at a commit, parsed. */
function readJsonAt(file: string, commit: string): ParsedJson {
	const dir = dirname(resolve(file));
	const git = (args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });
	let path: string;
	try {
		// the directory's path inside the repository, as git sees it (symlinks resolved)
		path = git(['rev-parse', '--show-prefix']).trim() + basename(file);
	} catch {
		throw new Error(`${file} is not inside a git repository; give the earlier version as a file`);
	}
	try {
		return JSON.parse(git(['show', `${commit}:${path}`])) as ParsedJson;
	} catch (e) {
		const detail = (e as { stderr?: string }).stderr?.trim().split('\n')[0] ?? (e as Error).message;
		throw new Error(`cannot read ${path} at ${commit}: ${detail}`);
	}
}

function diff(first: string, second: string | undefined, flags: Map<string, string | true>): number {
	const str = (k: string) => (typeof flags.get(k) === 'string' ? (flags.get(k) as string) : undefined);
	const base = str('base');
	if (!second && !base) {
		console.error(`diff needs two files, or one file and --base <commit>\n\n${USAGE}`);
		return 1;
	}
	if (second && base) {
		console.error('diff takes two files or --base, not both');
		return 1;
	}
	const newFile = second ?? first;
	const oldName = base ? `${first} at ${base}` : first;
	const only = str('only')?.split(',').map((a) => a.trim());
	const unknown = only?.filter((a) => !ASPECT_NAMES.includes(a as Aspect));
	if (unknown?.length) {
		console.error(`unknown aspect "${unknown.join('", "')}" (${ASPECT_NAMES.join(', ')})`);
		return 1;
	}

	const oldJson = base ? readJsonAt(first, base) : readJson(first);
	const { modelJson, profileJson } = load(newFile, flags.get('profile'));
	// the earlier version only has to be well formed: its profile may have moved on since
	const oldErrors = validateModelSchema(oldJson);
	printDiagnostics(oldName, oldErrors);
	const wantsReview = str('out') !== undefined;
	const checked = wantsReview ? check(modelJson, profileJson) : undefined;
	const newErrors = (checked?.diagnostics ?? validateModelSchema(modelJson)).filter((d) => d.severity === 'error');
	printDiagnostics(newFile, newErrors);
	if (oldErrors.length || newErrors.length) {
		console.error('not compared (errors)');
		return 1;
	}

	// SAFETY: `validateModelSchema` just passed with zero errors on `oldJson`.
	const oldModel = oldJson as unknown as Model;
	// SAFETY: `validateModelSchema` (or `check`) just passed with zero errors on `modelJson`.
	const newModel = modelJson as unknown as Model;
	const full = diffModels(oldModel, newModel);
	const result = only ? filterDiff(full, only as Aspect[]) : full;

	if (wantsReview) {
		const out = resolve(str('out')!);
		const review = differenceModel(oldModel, checked!.model!, checked!.profile!, result);
		// the review model may sit elsewhere: keep its profile path pointing at the same file
		if (typeof review.profile === 'string') review.profile = relative(dirname(out), resolve(dirname(newFile), review.profile));
		mkdirSync(dirname(out), { recursive: true });
		writeFileSync(out, JSON.stringify(review, null, '\t') + '\n');
		console.error(`wrote ${out} (${review.tours![0].steps.length} step(s)); open with: docent view ${str('out')} --tour`);
	}
	if (flags.has('json')) {
		process.stdout.write(JSON.stringify(result, null, '\t') + '\n');
		return 0;
	}
	const total = Object.values(result.counts).reduce((a, b) => a + b, 0);
	const counts = ASPECT_NAMES.filter((a) => result.counts[a]).map((a) => `${result.counts[a]} ${a}`);
	console.log(`${oldName} → ${newFile}: ${total} difference(s)${counts.length ? ` (${counts.join(', ')})` : ''}${only ? `, ${only.join(' and ')} only` : ''}`);
	for (const d of result.differences) {
		console.log(`  ${d.change.padEnd(8)} ${d.kind} ${d.id}${d.fields ? '' : `  [${d.aspects[0]}]`}`);
		for (const f of d.fields ?? []) console.log(`           ${f.aspect.padEnd(12)} ${describeField(f)}`);
	}
	return 0;
}

function commentsCmd(first: string, second: string | undefined, third: string | undefined, flags: Map<string, string | true>): number {
	const str = (k: string) => (typeof flags.get(k) === 'string' ? (flags.get(k) as string) : undefined);
	const subcmds = new Set(['add', 'edit', 'reply', 'resolve', 'reopen']);
	if (subcmds.has(first)) {
		if (!second) {
			console.error(`docent comments ${first}: missing <model.json>`);
			return 1;
		}
		const { modelJson, profileJson } = load(second, flags.get('profile'));
		const result = check(modelJson, profileJson);
		const model = (result.model ?? modelJson) as Model;
		const existing = model.comments ?? [];

		if (first === 'add') {
			const targetSpec = str('target');
			const body = str('body');
			if (!targetSpec || !body) {
				console.error('docent comments add requires --target <kind[:id[:subId]]> and --body <text>');
				return 1;
			}
			const parsed = parseCommentTarget(targetSpec);
			if ('error' in parsed) {
				console.error(parsed.error);
				return 1;
			}
			const resolved = resolveCommentTarget(model, parsed);
			if (!resolved.exists) console.error(`warning: target "${targetSpec}" was not found in ${second}`);
			const { comments, created } = addComment(existing, {
				target: parsed,
				targetLabel: resolved.label,
				body,
				author: str('author')
			});
			const invalid = checkCommentsPayload(comments);
			if (invalid) {
				console.error(invalid);
				return 1;
			}
			writeModelComments(second, comments);
			console.log(`added comment ${created.id} on ${commentTargetKey(created.target)}`);
			return 0;
		}

		if (!third) {
			console.error(`docent comments ${first} requires <commentId>`);
			return 1;
		}
		if (!existing.some((c) => c.id === third)) {
			console.error(`${second}: comment "${third}" not found`);
			return 1;
		}
		let next = existing;
		if (first === 'edit') {
			const body = str('body');
			if (!body || !body.trim()) {
				console.error('docent comments edit requires --body <text>');
				return 1;
			}
			next = editComment(existing, third, body);
		} else if (first === 'reply') {
			const body = str('body');
			if (!body) {
				console.error('docent comments reply requires --body <text>');
				return 1;
			}
			next = replyToComment(existing, third, { body, author: str('author') });
		} else if (first === 'resolve') {
			next = resolveComment(existing, third, { resolution: str('resolution'), by: str('by') });
		} else if (first === 'reopen') {
			next = reopenComment(existing, third);
		}
		const invalid = checkCommentsPayload(next);
		if (invalid) {
			console.error(invalid);
			return 1;
		}
		writeModelComments(second, next);
		const verb = first === 'edit' ? 'edited' : first === 'reply' ? 'replied to' : first === 'resolve' ? 'resolved' : 'reopened';
		console.log(`${verb} comment ${third}`);
		return 0;
	}

	const { modelJson, profileJson } = load(first, flags.get('profile'));
	const result = check(modelJson, profileJson);
	const errors = result.diagnostics.filter((d) => d.severity === 'error');
	if (errors.length || !result.model) {
		printDiagnostics(first, errors);
		console.error(`${first}: cannot read comments (${errors.length} error(s))`);
		return 1;
	}
	const model = result.model;
	const all = model.comments ?? [];
	const open = openComments(all);
	const resolved = resolvedComments(all);
	let selected = flags.has('all') ? all : flags.has('resolved') ? resolved : open;
	const targetFilter = str('target');
	if (targetFilter) {
		selected = selected.filter((c) => {
			const k = commentTargetKey(c.target);
			return k === targetFilter || k.startsWith(`${targetFilter}:`);
		});
	}

	if (flags.has('json')) {
		process.stdout.write(
			JSON.stringify(
				{
					model: first,
					total: all.length,
					open: open.length,
					resolved: resolved.length,
					comments: selected.map((c) => ({ ...c, resolvedTarget: resolveCommentTarget(model, c.target) }))
				},
				null,
				'\t'
			) + '\n'
		);
	} else {
		process.stdout.write(formatCommentsMarkdown(model, selected));
	}
	return flags.has('fail-on-open') && open.length > 0 ? 1 : 0;
}

function requirementsCmd(file: string, flags: Map<string, string | true>): number {
	const { modelJson, profileJson } = load(file, flags.get('profile'));
	const result = check(modelJson, profileJson);
	const errors = result.diagnostics.filter((d) => d.severity === 'error');
	if (errors.length || !result.model || !result.profile) {
		printDiagnostics(file, errors);
		console.error(`${file}: cannot list requirements (${errors.length} error(s))`);
		return 1;
	}
	const model = result.model;
	const profile = result.profile;
	const manifest = buildRequirementsManifest(model, profile);
	const filter: 'all' | 'durable' | 'plan' | 'changes' = flags.has('changes')
		? 'changes'
		: flags.has('durable')
			? 'durable'
			: flags.has('plan')
				? 'plan'
				: 'all';

	if (flags.has('json')) {
		const payload = {
			model: file,
			store: manifest.store,
			durableChanges: filter === 'plan' ? [] : manifest.durableChanges,
			durableByTarget: filter === 'plan' ? [] : manifest.durableByTarget,
			durableReferenced: filter === 'plan' || filter === 'changes' ? [] : manifest.durableReferenced,
			planScoped: filter === 'durable' || filter === 'changes' ? [] : manifest.planScoped,
			approvedTargets: approvedChangeTargets(model, profile)
		};
		process.stdout.write(JSON.stringify(payload, null, '\t') + '\n');
		return 0;
	}

	process.stdout.write(formatRequirementsManifestMarkdown(manifest, { filter, profile }));
	return 0;
}

const VALID_TEST_LAYERS = new Set<PlanTestLayer>(['unit', 'contract', 'integration', 'e2e', 'manual']);

function testsCmd(file: string, flags: Map<string, string | true>): number {
	const { modelJson, profileJson } = load(file, flags.get('profile'));
	const result = check(modelJson, profileJson);
	const errors = result.diagnostics.filter((d) => d.severity === 'error');
	if (errors.length || !result.model || !result.profile) {
		printDiagnostics(file, errors);
		console.error(`${file}: cannot list tests (${errors.length} error(s))`);
		return 1;
	}
	const layerRaw = typeof flags.get('layer') === 'string' ? (flags.get('layer') as string) : undefined;
	if (layerRaw && !VALID_TEST_LAYERS.has(layerRaw as PlanTestLayer)) {
		console.error(`unknown --layer "${layerRaw}" (expected: ${[...VALID_TEST_LAYERS].join(', ')})`);
		return 1;
	}
	const change = typeof flags.get('change') === 'string' ? (flags.get('change') as string) : undefined;
	const manifest = buildTestManifest(result.model, result.profile, {
		...(layerRaw ? { layer: layerRaw as PlanTestLayer } : {}),
		...(change ? { change } : {})
	});

	if (flags.has('json')) {
		process.stdout.write(JSON.stringify({ model: file, ...manifest }, null, '\t') + '\n');
		return 0;
	}

	process.stdout.write(formatTestManifestMarkdown(manifest));
	return 0;
}

function toPng(svgFile: string, flags: Map<string, string | true>): void {
	const png = svgFile.replace(/\.svg$/, '') + '.png';
	const density = typeof flags.get('density') === 'string' ? (flags.get('density') as string) : '110';
	try {
		execFileSync('magick', ['-density', density, '-background', 'white', svgFile, png], { stdio: 'inherit' });
		console.error(`wrote ${png}`);
	} catch {
		console.error('warning: PNG skipped (ImageMagick "magick" not available or failed)');
	}
}

async function writeTours(file: string, result: ReturnType<typeof check>, flags: Map<string, string | true>): Promise<number> {
	if (!result.ok || !result.model || !result.profile) {
		console.error(`${file}: tour not exported (errors)`);
		return 1;
	}
	const model = result.model;
	const wanted = flags.get('tour');
	const allReviewed = reviewTours(model, result.profile);
	const tours = allReviewed.filter((t) => typeof wanted !== 'string' || t.id === wanted);
	if (!tours.length) {
		console.error(`${file}: no ${typeof wanted === 'string' ? `tour "${wanted}"` : 'tours'} in the model`);
		return 1;
	}
	const authoredAll = model.tours ?? [];
	const multiOrFocused = authoredAll.length > 1 || authoredAll.some((t) => t.scope === 'focused');
	let uncovered = 0;
	for (const tour of tours) {
		if (tour.generated === 'plan') {
			const { waves } = computePlanWaves(model.plan?.steps ?? []);
			console.error(`plan tour ("${tour.id}"): ${model.plan?.steps?.length ?? 0} step(s) in ${waves.length} wave(s)`);
			continue;
		}
		const authored = authoredAll.find((t) => t.id === tour.id) ?? tour;
		const cov = tourCoverage(model, result.profile, authored);
		const coveredCount = cov.items.length - cov.uncovered.length;
		const requiresFull = !multiOrFocused || authored.scope === 'full';
		if (requiresFull) {
			uncovered += cov.uncovered.length;
			console.error(`coverage (tour "${tour.id}"): ${coveredCount}/${cov.items.length} review items pointed at${cov.uncovered.length ? ` — uncovered: ${cov.uncovered.map((u) => u.id).join(', ')}` : ''}`);
		} else {
			const tag = authored.audience ? ` [${authored.audience}]` : authored.scope === 'focused' ? ' [focused]' : '';
			console.error(`tour "${tour.id}"${tag}: ${coveredCount}/${cov.items.length} review items pointed at (${tour.steps.length} step(s))`);
		}
	}
	if (multiOrFocused && typeof wanted !== 'string' && authoredAll.some((t) => t.scope !== 'full')) {
		const union = unionTourCoverage(model, result.profile, authoredAll);
		uncovered += union.uncovered.length;
		console.error(
			`coverage (union across ${authoredAll.length} tour(s)): ${union.items.length - union.uncovered.length}/${union.items.length} review items pointed at${union.uncovered.length ? ` — uncovered: ${union.uncovered.map((u) => u.id).join(', ')}` : ''}`
		);
	}
	const reqs = model.requirements ?? [];
	if (reqs.length && tours.some((t) => t.generated !== 'plan')) {
		const derived = reqs.filter(isDerived).length;
		const unmet = unaddressedRequirements(model, result.profile);
		console.error(
			`requirements: ${reqs.length} (${derived} derived)${unmet.length ? ` — met by no step: ${unmet.map((r) => r.id).join(', ')}` : ''}`
		);
		if ((result.profile.rules?.requirementCoverage ?? 'warning') !== 'off') uncovered += unmet.length;
	}
	const outFlag = flags.get('out');
	const root = typeof outFlag === 'string' ? resolve(outFlag) : resolve(dirname(file), 'tour');
	for (const tour of tours) {
		const dir = tours.length > 1 ? resolve(root, tour.id) : root;
		mkdirSync(dir, { recursive: true });
		for (const f of readdirSync(dir)) if (/^\d{2}-.*\.(svg|png)$/.test(f)) rmSync(resolve(dir, f));
		const ex = await exportTour(model, result.profile, tour, tours.length > 1 ? { indexHref: '../index.html' } : undefined);
		for (const s of ex.steps) {
			const out = resolve(dir, s.file);
			writeFileSync(out, s.svg);
			console.error(`wrote ${out} (${s.width}×${s.height})`);
			if (flags.has('png')) toPng(out, flags);
		}
		writeFileSync(resolve(dir, 'index.html'), ex.html);
		writeFileSync(resolve(dir, 'tour.md'), ex.markdown);
		console.error(`wrote ${resolve(dir, 'index.html')}, tour.md`);
	}
	if (tours.length > 1) {
		mkdirSync(root, { recursive: true });
		const idx = exportToursIndex(model, tours);
		writeFileSync(resolve(root, 'index.html'), idx.html);
		writeFileSync(resolve(root, 'tour.md'), idx.markdown);
		console.error(`wrote ${resolve(root, 'index.html')}, tour.md (index of ${tours.length} tours)`);
	}
	return uncovered && flags.has('strict') ? 1 : 0;
}

function exportHtml(
	file: string,
	modelJson: ParsedJson,
	profileJson: ParsedJson | undefined,
	result: ReturnType<typeof check>,
	flags: Map<string, string | true>,
	errors: number
): number {
	if (!result.ok || !result.model || !result.profile) {
		console.error(`${file}: not exported (${errors} error(s))`);
		return 1;
	}
	const model = result.model;
	const str = (k: string) => (typeof flags.get(k) === 'string' ? (flags.get(k) as string) : undefined);
	const view = str('view');
	const sequence = str('sequence');
	const flow = str('flow');
	const step = str('step');
	const wantsTour = flags.has('tour') || !!step;
	if (sequence && (view || flow || wantsTour)) {
		console.error(`${file}: --sequence cannot be combined with --view, --flow or --tour/--step`);
		return 1;
	}
	if (wantsTour && flow) {
		console.error(`${file}: --tour/--step cannot be combined with --flow`);
		return 1;
	}
	if (view && !model.views.some((v) => v.id === view)) {
		console.error(`${file}: unknown view "${view}"`);
		return 1;
	}
	if (sequence && !model.sequences?.some((s) => s.id === sequence)) {
		console.error(`${file}: unknown sequence "${sequence}"`);
		return 1;
	}
	if (flow && !model.sequences?.some((s) => s.id === flow)) {
		console.error(`${file}: unknown flow "${flow}"`);
		return 1;
	}
	const availableTours = reviewTours(model, result.profile);
	let tour = str('tour');
	if (tour) {
		if (!availableTours.some((t) => t.id === tour)) {
			console.error(`${file}: unknown tour "${tour}"`);
			return 1;
		}
	} else if (flags.has('tour') || step) {
		tour = availableTours[0]?.id;
		if (!tour) {
			if (step) {
				console.error(`${file}: model has no tours (for --step "${step}")`);
				return 1;
			}
			console.error('warning: the model has no tours; exporting without one');
		}
	}
	if (step && tour) {
		const t = availableTours.find((x) => x.id === tour);
		if (!t?.steps.some((s) => s.id === step)) {
			console.error(`${file}: unknown step "${step}" in tour "${tour}"`);
			return 1;
		}
	}

	const payload: ViewerInitialData = {
		model: modelJson,
		...(profileJson !== undefined ? { profile: profileJson } : {}),
		name: basename(file),
		...(view ? { view } : {}),
		...(sequence ? { sequence } : {}),
		...(flow ? { flow } : {}),
		...(tour ? { tour } : {}),
		...(tour && step ? { step } : {})
	};
	const html = renderStandaloneHtml(payload, { rebuild: flags.has('rebuild') });
	const outFlag = flags.get('out');
	if (outFlag === '-') {
		process.stdout.write(html);
		return 0;
	}
	const out = typeof outFlag === 'string' ? resolve(outFlag) : resolve(dirname(file), basename(file).replace(/\.json$/i, '') + '.html');
	mkdirSync(dirname(out), { recursive: true });
	writeFileSync(out, html, 'utf8');
	console.error(`wrote ${out} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KiB)`);
	return 0;
}

/** Exit once what was printed is out: on a pipe, output still queued is lost by an immediate exit. */
function exit(code: number): void {
	process.exitCode = code;
	process.stdout.write('', () => process.stderr.write('', () => process.exit(code)));
}

main(process.argv.slice(2)).then(exit, (e) => {
	console.error(`docent: ${(e as Error).message}`);
	exit(2);
});
