import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { serveViewer, viewerPath } from './serve.js';

describe('docent view server', () => {
	const dir = mkdtempSync(join(tmpdir(), 'docent-view-'));
	mkdirSync(join(dir, 'build', 'viewer'), { recursive: true });
	writeFileSync(join(dir, 'build', 'viewer', 'index.html'), '<!doctype html><title>viewer</title>');
	writeFileSync(join(dir, 'build', 'standalone.html'), '<!doctype html><title>__DOCENT_TITLE__</title><script type="application/json" id="docent-data">__DOCENT_DATA__</script>');
	writeFileSync(join(dir, 'profile.json'), '{"extends":"default"}');
	writeFileSync(join(dir, 'model.json'), JSON.stringify({ profile: './profile.json', tours: [{ id: 'review' }] }));
	process.env.DOCENT_VIEWER_DIR = join(dir, 'build');
	let close = () => {};
	afterAll(() => close());

	it('builds a viewer URL that loads the served model and starts a tour', () => {
		const p = viewerPath({ name: 'm.json', profile: true, tour: 'review', step: 'write' });
		const u = new URL(p, 'http://x');
		expect(u.pathname).toBe('/viewer/');
		expect(u.searchParams.get('src')).toBe('/__docent/model.json');
		expect(u.searchParams.get('profile')).toBe('/__docent/profile.json');
		expect(u.searchParams.get('live')).toBe('/__docent/events');
		expect(u.searchParams.get('comments')).toBe('/__docent/comments');
		expect(u.hash).toBe('#tour=review&step=write');
	});

	it('serves the viewer, the model and its profile, persists comments atomically without echo, and streams external changes', async () => {
		const modelPath = join(dir, 'model.json');
		writeFileSync(modelPath, JSON.stringify({ profile: './profile.json', tours: [{ id: 'review' }], title: 'Keep me' }, null, 2) + '\n');
		const s = await serveViewer({ file: modelPath, tour: true, port: 0, open: false });
		close = s.close;
		const origin = new URL(s.url).origin;
		expect(s.url).toContain('#tour=review');
		expect(await (await fetch(`${origin}/viewer/`)).text()).toContain('<title>viewer</title>');
		expect(await (await fetch(`${origin}/standalone.html`)).text()).toContain('__DOCENT_DATA__');
		expect((await (await fetch(`${origin}/__docent/model.json`)).json()).profile).toBe('./profile.json');
		expect((await (await fetch(`${origin}/__docent/profile.json`)).json()).extends).toBe('default');
		expect((await fetch(`${origin}/nope.js`)).status).toBe(404);

		// Rejects non-PATCH, full-array payloads, and invalid operations
		expect((await fetch(`${origin}/__docent/comments`, { method: 'GET' })).status).toBe(405);
		expect(
			(
				await fetch(`${origin}/__docent/comments`, {
					method: 'PATCH',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ comments: [{ id: 'c1', target: { kind: 'model' }, status: 'open', body: 'no full replace' }] })
				})
			).status
		).toBe(400);
		expect(
			(
				await fetch(`${origin}/__docent/comments`, {
					method: 'PATCH',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ op: { type: 'edit', id: 'c1', body: '   ' } })
				})
			).status
		).toBe(400);

		// Valid op PATCH writes back only comments, preserves 2-space indent & other keys
		const addRes = await fetch(`${origin}/__docent/comments`, {
			method: 'PATCH',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				op: { type: 'add', target: { kind: 'model' }, author: 'human', body: 'Looks good?', now: '2026-12-14T00:00:00Z' }
			})
		});
		expect(addRes.status).toBe(200);
		expect((await addRes.json()).count).toBe(1);
		const onDisk = readFileSync(modelPath, 'utf8');
		expect(onDisk).toContain('\n  "title": "Keep me"');
		expect(JSON.parse(onDisk).comments).toEqual([
			{ id: 'c1', target: { kind: 'model' }, status: 'open', author: 'human', body: 'Looks good?', createdAt: '2026-12-14T00:00:00Z' }
		]);

		// Deleting the last comment removes the key cleanly
		const delRes = await fetch(`${origin}/__docent/comments`, {
			method: 'PATCH',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ op: { type: 'delete', id: 'c1' } })
		});
		expect(delRes.status).toBe(200);
		expect(JSON.parse(readFileSync(modelPath, 'utf8')).comments).toBeUndefined();

		// Wait past self-write suppression window, then verify concurrent op PATCHes & SSE
		await new Promise((r) => setTimeout(r, 550));
		const res = await fetch(`${origin}/__docent/events`);
		const reader = res.body!.getReader();
		await reader.read(); // retry: preamble

		// Operation-based PATCH merges against latest disk state without clobbering, serializes
		// concurrent writes, and broadcasts `event: comments` to connected tabs.
		const [r1, r2] = await Promise.all([
			fetch(`${origin}/__docent/comments`, {
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					clientId: 'tab-a',
					op: { type: 'add', localId: 'c1', target: { kind: 'model' }, body: 'From tab A', author: 'alice' }
				})
			}),
			fetch(`${origin}/__docent/comments`, {
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					clientId: 'tab-b',
					ops: [
						{ type: 'add', localId: 'c1', target: { kind: 'model' }, body: 'From stale tab B', author: 'bob' },
						{ type: 'edit', id: 'c1', body: 'Edited by stale tab B' }
					]
				})
			})
		]);
		expect(r1.status).toBe(200);
		expect(r2.status).toBe(200);
		const finalComments = JSON.parse(readFileSync(modelPath, 'utf8')).comments as { id: string; body: string }[];
		expect(finalComments).toHaveLength(2);
		expect(finalComments.map((c) => c.body).sort()).toEqual(['Edited by stale tab B', 'From tab A']);

		let commentsEvt = '';
		while (!commentsEvt.includes('event: comments')) {
			commentsEvt += new TextDecoder().decode((await reader.read()).value);
		}
		expect(commentsEvt).toContain('event: comments');
		expect(commentsEvt).toContain('From tab A');

		// Wait past self-write suppression window, then verify external disk edits stream SSE `event: change`
		await new Promise((r) => setTimeout(r, 550));
		setTimeout(() => writeFileSync(modelPath, JSON.stringify({ profile: './profile.json', tours: [] })), 50);
		let got = '';
		while (!got.includes('event: change')) got += new TextDecoder().decode((await reader.read()).value);
		expect(got).toContain('event: change');
		await reader.cancel();
	});
});
