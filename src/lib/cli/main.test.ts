import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildStandaloneHtml, STANDALONE_DATA_ID } from '../viewer/standalone.js';
import { packageRoot } from './serve.js';

/** The command as a caller runs it: its output read through a pipe, not written to a file. */
const docent = (args: string[], env?: NodeJS.ProcessEnv) =>
	execFileSync(process.execPath, ['--import', 'tsx', join(packageRoot(), 'src/lib/cli/main.ts'), ...args], {
		cwd: packageRoot(),
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024,
		env: env ? { ...process.env, ...env } : process.env
	});

describe('docent on a pipe', () => {
	const dir = mkdtempSync(join(tmpdir(), 'docent-cli-'));
	afterAll(() => rmSync(dir, { recursive: true, force: true }));

	it('prints all of a long report before it exits', () => {
		const model = (title: (i: number) => string) => ({
			schemaVersion: 1,
			title: 'Many',
			views: [{ id: 'eng', kind: 'engineering', title: 'Many' }],
			elements: Array.from({ length: 1500 }, (_, i) => ({ id: `e${i}`, kind: 'component', title: title(i), change: 'reused' }))
		});
		writeFileSync(join(dir, 'a.json'), JSON.stringify(model((i) => `Element ${i}`)));
		writeFileSync(join(dir, 'b.json'), JSON.stringify(model((i) => `Element ${i}, renamed`)));
		const out = docent(['diff', join(dir, 'a.json'), join(dir, 'b.json'), '--json']);
		// well past what a pipe holds at once
		expect(out.length).toBeGreaterThan(200_000);
		expect(JSON.parse(out).differences).toHaveLength(1500);
	}, 30_000);

	it('prints the default profile', () => {
		const profile = JSON.parse(docent(['profile']));
		expect(profile.elementKinds.component.category).toBe('code');
		expect(profile.rules.missingPattern).toBe('warning');
		expect(profile.rules.unlinkedSequenceMessage).toBe('warning');
	}, 30_000);

	it('renders sequences with --sequence and --all', () => {
		const model = join(packageRoot(), 'examples/versioned-wiring/model.docent.json');
		const svg = docent(['render', model, '--sequence', 'write-pin']);
		expect(svg).toContain('<svg');
		expect(svg).toContain('SEQUENCE VIEW');
		expect(svg).toContain('Pin write path');

		docent(['render', model, '--all', '--out', dir]);
		expect(existsSync(join(dir, 'engineering.svg'))).toBe(true);
		expect(existsSync(join(dir, 'seq-write-pin.svg'))).toBe(true);
		expect(existsSync(join(dir, 'seq-read-wiring.svg'))).toBe(true);
		expect(readFileSync(join(dir, 'seq-read-wiring.svg'), 'utf8')).toContain('Wiring tab read path');
	}, 30_000);
});

describe('docent export', () => {
	const dir = mkdtempSync(join(tmpdir(), 'docent-cli-export-'));
	const viewerDir = join(dir, 'viewer-build');
	mkdirSync(viewerDir, { recursive: true });
	writeFileSync(join(viewerDir, 'standalone.html'), buildStandaloneHtml({ style: 'body{margin:0}', script: 'window.__ok=1;' }));
	afterAll(() => rmSync(dir, { recursive: true, force: true }));

	const extractData = (html: string) => {
		const m = html.match(new RegExp(`<script type="application/json" id="${STANDALONE_DATA_ID}">([\\s\\S]*?)</script>`));
		expect(m).not.toBeNull();
		return JSON.parse(m![1]);
	};

	it('writes a standalone HTML file with embedded model, resolved profile, and initial tour/flow/view state', () => {
		const model = join(packageRoot(), 'examples/versioned-wiring/model.docent.json');
		const out = join(dir, 'out', 'wiring.html');
		docent(['export', model, '--tour', '--out', out], { DOCENT_VIEWER_DIR: viewerDir });
		expect(existsSync(out)).toBe(true);
		const html = readFileSync(out, 'utf8');
		expect(html).toContain('<!doctype html>');
		expect(html).toContain('window.__ok=1;');
		const data = extractData(html);
		expect(data.name).toBe('model.docent.json');
		expect(data.model.schemaVersion).toBe(1);
		expect(data.profile.profileVersion).toBe(0);
		expect(data.tour).toBe(data.model.tours[0].id);

		// stdout export with --flow (and optional --view)
		const stdoutHtml = docent(['export', model, '--view', 'engineering', '--flow', 'write-pin', '--out', '-'], { DOCENT_VIEWER_DIR: viewerDir });
		const flowData = extractData(stdoutHtml);
		expect(flowData.view).toBe('engineering');
		expect(flowData.flow).toBe('write-pin');
		expect(flowData.tour).toBeUndefined();

		// the generated requirements step can be linked to like any other
		const reqData = extractData(docent(['export', model, '--step', 'requirements', '--out', '-'], { DOCENT_VIEWER_DIR: viewerDir }));
		expect(reqData.step).toBe('requirements');

		// rejects unknown view / sequence / tour / step and conflicting initial-state flags
		expect(() => docent(['export', model, '--view', 'nope', '--out', '-'], { DOCENT_VIEWER_DIR: viewerDir })).toThrow();
		expect(() => docent(['export', model, '--sequence', 'nope', '--out', '-'], { DOCENT_VIEWER_DIR: viewerDir })).toThrow();
		expect(() => docent(['export', model, '--flow', 'nope', '--out', '-'], { DOCENT_VIEWER_DIR: viewerDir })).toThrow();
		expect(() => docent(['export', model, '--tour', 'nope', '--out', '-'], { DOCENT_VIEWER_DIR: viewerDir })).toThrow();
		expect(() => docent(['export', model, '--step', 'nope', '--out', '-'], { DOCENT_VIEWER_DIR: viewerDir })).toThrow();
		expect(() => docent(['export', model, '--sequence', 'write-pin', '--view', 'engineering', '--out', '-'], { DOCENT_VIEWER_DIR: viewerDir })).toThrow();
		expect(() => docent(['export', model, '--sequence', 'write-pin', '--flow', 'write-pin', '--out', '-'], { DOCENT_VIEWER_DIR: viewerDir })).toThrow();
		expect(() => docent(['export', model, '--tour', '--flow', 'write-pin', '--out', '-'], { DOCENT_VIEWER_DIR: viewerDir })).toThrow();
	}, 30_000);

	it('defaults --out to <model-dir>/<basename>.html', () => {
		const localModel = join(dir, 'sample.docent.json');
		writeFileSync(
			localModel,
			JSON.stringify({
				schemaVersion: 1,
				title: 'Sample Export',
				views: [{ id: 'eng', kind: 'engineering', title: 'Sample' }],
				elements: [{ id: 'a', kind: 'component', title: 'A', change: 'new', pattern: null }]
			})
		);
		docent(['export', localModel], { DOCENT_VIEWER_DIR: viewerDir });
		const expectedOut = join(dir, 'sample.docent.html');
		expect(existsSync(expectedOut)).toBe(true);
		const html = readFileSync(expectedOut, 'utf8');
		expect(html).toContain('<title>Sample Export — docent</title>');
		const data = extractData(html);
		expect(data.model.title).toBe('Sample Export');
		expect(data.profile).toBeUndefined();
	}, 30_000);
});

describe('docent tour', () => {
	const dir = mkdtempSync(join(tmpdir(), 'docent-cli-tour-'));
	afterAll(() => rmSync(dir, { recursive: true, force: true }));

	it('respects rules.requirementCoverage=off under --strict and cleans stale numbered SVGs', () => {
		const modelPath = join(dir, 'model.docent.json');
		const profilePath = join(dir, 'profile.docent.json');
		const outDir = join(dir, 'tour');
		writeFileSync(
			profilePath,
			JSON.stringify({ profileVersion: 0, id: 'p', title: 'P', extends: 'default', rules: { requirementCoverage: 'off' } })
		);
		writeFileSync(
			modelPath,
			JSON.stringify({
				schemaVersion: 1,
				title: 'Tour Test',
				requirements: [{ id: 'R1', title: 'Unmet requirement' }],
				views: [{ id: 'eng', kind: 'engineering', title: 'Tour Test' }],
				elements: [{ id: 'a', kind: 'component', title: 'A', change: 'new', pattern: null }],
				tours: [{ id: 'review', title: 'Review', steps: [{ id: 'one', title: 'One', view: 'eng', focus: ['a'] }] }]
			})
		);
		// pre-seed a stale numbered SVG from an older step layout
		const stale = join(outDir, '09-stale.svg');
		execFileSync('mkdir', ['-p', outDir]);
		writeFileSync(stale, '<svg/>');

		docent(['tour', modelPath, '--profile', profilePath, '--out', outDir, '--strict']);
		expect(existsSync(stale)).toBe(false);
		expect(existsSync(join(outDir, '01-requirements.svg'))).toBe(true);
		expect(existsSync(join(outDir, '02-one.svg'))).toBe(true);
		// without requirementCoverage=off, --strict fails on the unmet requirement
		expect(() => docent(['tour', modelPath, '--out', outDir, '--strict'])).toThrow();
	}, 30_000);
});

describe('docent code', () => {
	const root = mkdtempSync(join(tmpdir(), 'docent-cli-code-'));
	afterAll(() => rmSync(root, { recursive: true, force: true }));
	const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
	const commit = () => {
		git('add', '-A');
		git('commit', '-q', '-m', 'c');
		return git('rev-parse', 'HEAD');
	};

	it('with --head reads that commit in place of the working tree, and says what it compared', () => {
		const element = (id: string, change: string, code: string[]) => ({ id, kind: 'component', title: id, change, pattern: null, code });
		const model = {
			schemaVersion: 1,
			title: 'Sum',
			views: [{ id: 'eng', kind: 'engineering', title: 'Sum' }],
			elements: [element('sum', 'modified', ['sum.ts#sum']), element('old', 'removed', ['sum.ts#old'])]
		};
		writeFileSync(join(root, 'model.json'), JSON.stringify(model));
		writeFileSync(join(root, 'sum.ts'), 'export function sum(a: number, b: number) {\n\treturn a + b;\n}\n\nexport const old = 1;\n');
		git('init', '-q');
		const base = commit();
		writeFileSync(join(root, 'sum.ts'), 'export function sum(\n\ta: number,\n\tb: number\n) {\n\treturn a + b;\n}\n');
		const head = commit();
		writeFileSync(join(root, 'sum.ts'), 'export function sum(a: number, b: number) {\n\treturn a - b;\n}\n');
		writeFileSync(join(root, 'later.ts'), 'export const later = 1;\n');

		const committed = docent(['code', join(root, 'model.json'), '--base', base, '--head', head]);
		expect(committed).toContain(`${base.slice(0, 10)} → ${head.slice(0, 10)}`);
		expect(committed).toMatch(/unchanged\s+sum\.ts#sum/);
		expect(committed).toContain('only its layout changed');
		expect(committed).toMatch(/removed\s+sum\.ts#old/);
		expect(committed).not.toContain('later.ts');

		const working = docent(['code', join(root, 'model.json'), '--base', base]);
		expect(working).toContain(`${base.slice(0, 10)} → working tree`);
		expect(working).toMatch(/modified\s+sum\.ts#sum/);
		expect(working).toContain('later.ts');

		const alone = docent(['code', join(root, 'model.json'), '--head', head]);
		expect(alone).toContain(`, at ${head.slice(0, 10)}`);
		expect(alone).toMatch(/missing-name\s+sum\.ts#old/);
		expect(alone).toContain('not looked for: its element is removed');

		// a profile's reference implementations, at a commit
		writeFileSync(join(root, 'profile.json'), JSON.stringify({ profileVersion: 0, id: 'p', title: 'P', extends: 'default', patterns: { 'a/old': { label: 'OLD', family: 'api', code: ['sum.ts#old'] } } }));
		expect(docent(['code', join(root, 'profile.json'), '--head', base])).toMatch(/resolved\s+sum\.ts#old/);
		expect(() => docent(['code', join(root, 'profile.json')])).toThrow();
	}, 60_000);
});

describe('docent comments & requirements CLI', () => {
	const dir = mkdtempSync(join(tmpdir(), 'docent-cli-plan-'));
	afterAll(() => rmSync(dir, { recursive: true, force: true }));

	const profilePath = join(dir, 'profile.docent.json');
	const modelPath = join(dir, 'model.docent.json');

	it('manages comments via add/reply/resolve/reopen/list and enforces --fail-on-open', () => {
		writeFileSync(
			profilePath,
			JSON.stringify(
				{
					profileVersion: 0,
					id: 'p',
					title: 'P',
					extends: 'default',
					requirements: {
						store: { kind: 'sequence-docs', location: 'docs/requirements/', docs: 'docs/requirements/README.md' },
						categories: { functional: { label: 'Functional', idPattern: '^FR-[0-9]+$' } }
					}
				},
				null,
				'\t'
			)
		);
		writeFileSync(
			modelPath,
			JSON.stringify(
				{
					schemaVersion: 1,
					profile: './profile.docent.json',
					title: 'Self-contained sample',
					requirements: [
						{ id: 'FR-1', persistence: 'durable', change: 'new', category: 'functional', target: 'docs/requirements/uc-01.md', title: 'Guarded writes only' },
						{ id: 'FR-2', persistence: 'durable', change: 'reused', category: 'functional', title: 'Existing read path' },
						{ id: 'R-out', persistence: 'plan', kind: 'out-of-scope', title: 'Batch backfill' }
					],
					views: [{ id: 'eng', kind: 'engineering', title: 'Engineering' }],
					elements: [{ id: 'svc', kind: 'component', title: 'Service', change: 'new', pattern: 'api/mutation', satisfies: ['FR-1', 'FR-2'] }],
					tours: [{ id: 'review', title: 'Review', steps: [{ id: 's1', title: 'S1', view: 'eng', focus: ['svc'], requirements: ['FR-1', 'FR-2'] }] }],
					plan: {
						summary: 'Build service then test.',
						artifacts: [{ id: 'art-cfg', path: 'config/flags.json', kind: 'config', change: 'modified', summary: 'Enable flag' }],
						tests: [
							{ id: 'T1', title: 'Guards write', layer: 'unit', change: 'new', spec: 'src/svc.test.ts', testNames: ['guards_write'], verifies: ['FR-1', 'FR-2'] },
							{
								id: 'T2',
								title: 'End-to-end guarded write flow',
								layer: 'e2e',
								change: 'new',
								testCaseId: 'TC-100',
								spec: 'e2e/guarded-write.spec.ts',
								verifies: ['FR-1'],
								preconditions: ['Feature flag enabled'],
								steps: [{ action: 'Submit write request', expect: 'Returns 200 and records audit entry' }],
								evidence: ['Playwright pass log', 'E2E .webm video']
							}
						],
						steps: [{ id: 'S1', title: 'Implement service', elements: ['svc'], artifacts: ['art-cfg'], requirements: ['FR-1'], tests: ['T1', 'T2'] }],
						gates: [{ id: 'G1', label: 'Unit tests', command: 'pnpm test', scope: 'step' }]
					}
				},
				null,
				'\t'
			) + '\n'
		);

		// Strict validate passes even with open comments once added
		expect(docent(['comments', modelPath, '--fail-on-open'])).toContain('No matching comments');

		// Add, list, fail-on-open, reply, resolve, reopen
		expect(docent(['comments', 'add', modelPath, '--target', 'element:svc', '--body', 'Should this be idempotent?', '--author', 'human'])).toContain('added comment c1');
		// Open comments do NOT fail strict validate
		docent(['validate', modelPath, '--strict']);
		// But --fail-on-open exits 1
		expect(() => docent(['comments', modelPath, '--fail-on-open'])).toThrow();

		const md = docent(['comments', modelPath]);
		expect(md).toContain('## c1 · `element:svc` — Service');
		expect(md).toContain('Should this be idempotent?');

		expect(docent(['comments', 'edit', modelPath, 'c1', '--body', 'Should this endpoint be idempotent?'])).toContain('edited comment c1');
		expect(docent(['comments', modelPath])).toContain('Should this endpoint be idempotent?');

		const jsonReport = JSON.parse(docent(['comments', modelPath, '--json']));
		expect(jsonReport.open).toBe(1);
		expect(jsonReport.comments[0].resolvedTarget.label).toBe('Service');

		docent(['comments', 'reply', modelPath, 'c1', '--body', 'Yes, keyed by request id.', '--author', 'agent']);
		docent(['comments', 'resolve', modelPath, 'c1', '--resolution', 'Added idempotency note', '--by', 'agent']);
		expect(docent(['comments', modelPath, '--fail-on-open'])).toContain('No matching comments');
		expect(docent(['comments', modelPath, '--resolved'])).toContain('Added idempotency note');

		docent(['comments', 'reopen', modelPath, 'c1']);
		expect(JSON.parse(docent(['comments', modelPath, '--json'])).open).toBe(1);

		// Requirements manifest CLI (markdown & json)
		const reqMd = docent(['requirements', modelPath, '--changes']);
		expect(reqMd).toContain('docs/requirements/uc-01.md');
		expect(reqMd).toContain('FR-1');
		expect(reqMd).not.toContain('R-out');

		const reqJson = JSON.parse(docent(['requirements', modelPath, '--json']));
		expect(reqJson.store.kind).toBe('sequence-docs');
		expect(reqJson.durableChanges).toHaveLength(1);
		expect(reqJson.durableReferenced).toHaveLength(1);
		expect(reqJson.planScoped).toHaveLength(1);
		expect(reqJson.approvedTargets.map((t: { path: string }) => t.path)).toEqual(['config/flags.json', 'docs/requirements/uc-01.md']);

		// Tests manifest CLI (markdown, json, and --layer filter)
		const testsMd = docent(['tests', modelPath]);
		expect(testsMd).toContain('## End-to-End (E2E)');
		expect(testsMd).toContain('TC-100');
		expect(testsMd).toContain('Submit write request');
		expect(testsMd).toContain('E2E .webm video');
		const testsJson = JSON.parse(docent(['tests', modelPath, '--layer', 'e2e', '--json']));
		expect(testsJson.summary.total).toBe(1);
		expect(testsJson.tests[0].test.id).toBe('T2');
		expect(testsJson.tests[0].steps).toEqual([{ action: 'Submit write request', expect: 'Returns 200 and records audit entry' }]);

		// Render appendix includes durable requirement target and implementation plan + E2E test script
		const outSvg = join(dir, 'eng.svg');
		docent(['render', modelPath, '--out', outSvg, '--appendix']);
		const appendix = readFileSync(join(dir, 'eng.appendix.md'), 'utf8');
		expect(appendix).toContain('## Implementation plan');
		expect(appendix).toContain('Wave 1');
		expect(appendix).toContain('config/flags.json');
		expect(appendix).toContain('docs/requirements/uc-01.md');
		expect(appendix).toContain('TC-100');
		expect(appendix).toContain('Submit write request');
		expect(appendix).toContain('E2E .webm video');

		// Static tour export produces separate review/ and plan/ tours + root index, and --tour plan works alone
		const toursDir = join(dir, 'tours');
		docent(['tour', modelPath, '--out', toursDir, '--strict']);
		expect(readFileSync(join(toursDir, 'index.html'), 'utf8')).toContain('href="review/index.html"');
		expect(readFileSync(join(toursDir, 'index.html'), 'utf8')).toContain('href="plan/index.html"');
		expect(readFileSync(join(toursDir, 'tour.md'), 'utf8')).toContain('(review/tour.md)');
		expect(readFileSync(join(toursDir, 'review', 'tour.md'), 'utf8')).toContain('#tour=review&step=s1');
		expect(readFileSync(join(toursDir, 'review', 'index.html'), 'utf8')).toContain('href="../index.html"');
		expect(readFileSync(join(toursDir, 'plan', 'tour.md'), 'utf8')).toContain('#tour=plan&step=S1');

		// Multi-tour focused model passes --strict with union coverage and writes multi-tour index
		const multiPath = join(dir, 'multi-tours.docent.json');
		writeFileSync(
			multiPath,
			JSON.stringify(
				{
					schemaVersion: 1,
					title: 'Multi-tour sample',
					requirements: [{ id: 'R1', title: 'End-to-end flow' }],
					views: [{ id: 'eng', kind: 'engineering', title: 'Engineering' }],
					elements: [
						{ id: 'ui', kind: 'component', title: 'UI', change: 'new', pattern: 'web/form-action', satisfies: ['R1'] },
						{ id: 'api', kind: 'component', title: 'API', change: 'modified', pattern: 'api/mutation', satisfies: ['R1'] }
					],
					tours: [
						{
							id: 'frontend',
							title: 'Frontend tour',
							scope: 'focused',
							audience: 'Frontend',
							summary: 'UI changes only.',
							steps: [{ id: 's-ui', title: 'UI', view: 'eng', select: 'ui', requirements: ['R1'] }]
						},
						{
							id: 'backend',
							title: 'Backend tour',
							scope: 'focused',
							audience: 'Backend',
							summary: 'API changes only.',
							steps: [{ id: 's-api', title: 'API', view: 'eng', select: 'api' }]
						}
					]
				},
				null,
				'\t'
			)
		);
		docent(['validate', multiPath, '--strict']);
		const multiToursDir = join(dir, 'multi-tours-out');
		docent(['tour', multiPath, '--out', multiToursDir, '--strict']);
		const multiIdxHtml = readFileSync(join(multiToursDir, 'index.html'), 'utf8');
		expect(multiIdxHtml).toContain('Frontend');
		expect(multiIdxHtml).toContain('Backend');
		expect(multiIdxHtml).toContain('href="frontend/index.html"');
		expect(multiIdxHtml).toContain('href="backend/index.html"');
		// First focused tour gets requirements step; additional focused tour omits it by default
		expect(existsSync(join(multiToursDir, 'frontend', '01-requirements.svg'))).toBe(true);
		expect(existsSync(join(multiToursDir, 'backend', '01-s-api.svg'))).toBe(true);

		const planOnlyDir = join(dir, 'plan-tour');
		docent(['tour', modelPath, '--tour', 'plan', '--out', planOnlyDir, '--strict']);
		expect(readFileSync(join(planOnlyDir, 'tour.md'), 'utf8')).toContain('Implement service');

		// Standalone HTML export supports --tour plan and --step S1
		const stubViewerDir = join(dir, 'viewer-stub');
		mkdirSync(stubViewerDir, { recursive: true });
		writeFileSync(join(stubViewerDir, 'standalone.html'), buildStandaloneHtml({ style: 'body{margin:0}', script: 'window.__ok=1;' }));
		const planHtml = docent(['export', modelPath, '--tour', 'plan', '--step', 'S1', '--out', '-'], { DOCENT_VIEWER_DIR: stubViewerDir });
		const planMatch = planHtml.match(new RegExp(`<script type="application/json" id="${STANDALONE_DATA_ID}">([\\s\\S]*?)</script>`));
		expect(planMatch).not.toBeNull();
		const planData = JSON.parse(planMatch![1]);
		expect(planData.tour).toBe('plan');
		expect(planData.step).toBe('S1');
	}, 45_000);
});

