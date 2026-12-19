import type { Model, Profile, Tour } from '../model/types.js';
import { resolveTourStepCollapsed } from '../model/collapse.js';
import { stepNarration } from '../model/tours.js';
import { narrationHtml, narrationText, stepFilter, tourHash } from '../viewer/tour.js';
import { FAVICON_DATA_URI } from './favicon.js';
import { renderView } from './page.js';

/**
 * Static export of a tour (DECISIONS 26): one SVG per step plus an offline slideshow and a
 * markdown listing. Pure — the CLI writes the files.
 */
export interface TourExport {
	steps: { file: string; id: string; title: string; svg: string; width: number; height: number }[];
	html: string;
	markdown: string;
}

export interface TourExportOptions {
	/** Optional relative URL back to a multi-tour index page (e.g. `../index.html`). */
	indexHref?: string;
}

export interface ToursIndexExport {
	html: string;
	markdown: string;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export async function exportTour(model: Model, profile: Profile, tour: Tour, options?: TourExportOptions): Promise<TourExport> {
	const steps: TourExport['steps'] = [];
	const total = tour.steps.length;
	for (const [i, step] of tour.steps.entries()) {
		const view = model.views.find((v) => v.id === step.view);
		const collapsed = view ? resolveTourStepCollapsed(model, profile, view, step) : undefined;
		const res = await renderView(model, profile, {
			view: step.view,
			idPrefix: `t${i + 1}-`,
			collapsed,
			tour: {
				tourTitle: tour.title,
				stepTitle: step.title,
				// the generated step draws the list as a card; its caption carries only the intro
				body: narrationText(step.generated === 'requirements' ? step.body : stepNarration(model, step)),
				index: i + 1,
				total,
				filter: stepFilter(model, profile, step),
				requirements: step.generated === 'requirements' ? model.requirements : undefined
			}
		});
		const file = `${String(i + 1).padStart(2, '0')}-${step.id.replace(/[^A-Za-z0-9_-]+/g, '-')}.svg`;
		steps.push({ file, id: step.id, title: step.title, svg: res.svg, width: res.width, height: res.height });
	}

	const badgeMeta = [tour.audience, tour.scope === 'focused' ? 'focused' : undefined].filter(Boolean).join(' · ');
	const markdown =
		`# ${tour.title}${badgeMeta ? ` (${badgeMeta})` : ''}\n\n` +
		(tour.summary ? `${tour.summary}\n\n` : '') +
		tour.steps
			.map((s, i) => {
				const f = steps[i].file;
				const view = model.views.find((v) => v.id === s.view)?.title ?? s.view;
				return `## ${i + 1}. ${s.title}\n\n*View: ${view}* · viewer link: \`${tourHash(tour.id, s.id)}\`\n\n${stepNarration(model, s) ?? ''}\n\n![${s.title}](${f})\n`;
			})
			.join('\n');

	const slides = tour.steps
		.map(
			(s, i) =>
				`<section data-step="${esc(s.id)}"><header><span class="n">${i + 1} / ${total}</span><h2>${esc(s.title)}</h2>${narrationHtml(s.generated === 'requirements' ? s.body : stepNarration(model, s))}</header>` +
				`<img src="${esc(steps[i].file)}" alt="${esc(s.title)}" width="${steps[i].width}" height="${steps[i].height}"></section>`
		)
		.join('\n');
	const list = tour.steps.map((s, i) => `<li><a href="#${esc(s.id)}">${i + 1}. ${esc(s.title)}</a></li>`).join('');
	const backLink = options?.indexHref ? `<a class="back" href="${esc(options.indexHref)}">← All tours</a>` : '';
	const audienceBadge = tour.audience ? `<span class="aud">${esc(tour.audience)}</span>` : '';
	const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" type="image/svg+xml" href="${FAVICON_DATA_URI}">
<title>${esc(tour.title)}</title>
<style>
body{margin:0;font:14px/1.5 'Noto Sans',system-ui,sans-serif;color:#0f172a;display:flex;height:100vh}
nav{width:250px;flex:none;border-right:1px solid #e2e8f0;padding:16px;overflow:auto;background:#f8fafc}
nav a.back{display:inline-block;padding:0;margin:0 0 10px;color:#2563eb;font-size:12px;font-weight:600}
nav h1{font-size:15px;margin:0 0 6px}nav p{color:#64748b;font-size:12.5px;margin:0 0 12px}
.aud{display:inline-block;margin:0 0 8px;padding:1px 7px;border-radius:999px;background:#eff6ff;color:#1d4ed8;border:1px solid #bfdbfe;font-size:11px;font-weight:600}
nav ol{padding-left:0;list-style:none;margin:0}nav a{display:block;padding:4px 8px;border-radius:4px;color:#334155;text-decoration:none;font-size:13px}
nav a.on{background:#2563eb;color:#fff}
main{flex:1;overflow:auto;padding:16px 24px}
section{display:none}section.on{display:block}
header{max-width:900px;border-left:4px solid #2563eb;background:#eff6ff;padding:8px 14px;margin-bottom:12px}
header h2{margin:0 0 4px;font-size:18px}header p{margin:4px 0}.n{color:#2563eb;font-weight:700;font-size:12px;letter-spacing:.08em}
img{max-width:100%;height:auto;border:1px solid #e2e8f0}
.keys{color:#94a3b8;font-size:12px;margin-top:12px}
</style></head><body>
<nav>${backLink}<h1>${esc(tour.title)}</h1>${audienceBadge}${tour.summary ? `<p>${esc(tour.summary)}</p>` : ''}<ol>${list}</ol><p class="keys">← / → to step</p></nav>
<main>
${slides}
</main>
<script>
const s=[...document.querySelectorAll('section')],a=[...document.querySelectorAll('nav a:not(.back)')];let i=0;
function show(n){i=Math.max(0,Math.min(s.length-1,n));s.forEach((x,k)=>x.classList.toggle('on',k===i));a.forEach((x,k)=>x.classList.toggle('on',k===i));history.replaceState(null,'','#'+s[i].dataset.step);document.querySelector('main').scrollTo(0,0)}
a.forEach((x,k)=>x.addEventListener('click',e=>{e.preventDefault();show(k)}));
addEventListener('keydown',e=>{if(e.key==='ArrowRight'||e.key===' ')show(i+1);else if(e.key==='ArrowLeft')show(i-1)});
const h=s.findIndex(x=>'#'+x.dataset.step===location.hash);show(h<0?0:h);
</script></body></html>
`;
	return { steps, html, markdown };
}

/**
 * Multi-tour index page and markdown listing linking each exported tour's slideshow and markdown.
 * Pure — the CLI writes `index.html` and `tour.md` to the tour output root when exporting >1 tour.
 */
export function exportToursIndex(model: Pick<Model, 'title' | 'summary'>, tours: Tour[]): ToursIndexExport {
	const designTours = tours.filter((t) => t.generated !== 'plan');
	const planTours = tours.filter((t) => t.generated === 'plan');
	const stepWord = (n: number) => `${n} step${n === 1 ? '' : 's'}`;

	const cardHtml = (t: Tour) => {
		const isPlan = t.generated === 'plan';
		const badges = [
			t.audience ? `<span class="badge aud">${esc(t.audience)}</span>` : '',
			isPlan ? '<span class="badge plan">Plan</span>' : t.scope === 'focused' ? '<span class="badge focused">Focused</span>' : ''
		]
			.filter(Boolean)
			.join('');
		return `<a class="card${isPlan ? ' plan' : ''}" href="${esc(t.id)}/index.html"><div class="card-head"><h3>${esc(t.title)}</h3><span class="steps">${stepWord(t.steps.length)}</span></div>${badges ? `<div class="badges">${badges}</div>` : ''}${t.summary ? `<p>${esc(t.summary)}</p>` : ''}</a>`;
	};

	const sectionHtml = (heading: string, list: Tour[]) =>
		list.length ? `<section><h2>${esc(heading)}</h2><div class="grid">${list.map(cardHtml).join('\n')}</div></section>` : '';

	const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" type="image/svg+xml" href="${FAVICON_DATA_URI}">
<title>${esc(model.title)} — Tours</title>
<style>
body{margin:0;font:14px/1.55 'Noto Sans',system-ui,sans-serif;color:#0f172a;background:#f8fafc}
main{max-width:860px;margin:0 auto;padding:32px 24px 48px}
header{margin-bottom:24px;border-bottom:1px solid #e2e8f0;padding-bottom:16px}
header .kicker{font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#2563eb}
header h1{font-size:24px;margin:4px 0 6px}
header p{margin:0;color:#475569;font-size:14px}
section{margin-top:24px}
section h2{font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#64748b;margin:0 0 10px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px}
a.card{display:block;padding:14px 16px;background:#fff;border:1px solid #e2e8f0;border-left:4px solid #2563eb;border-radius:8px;text-decoration:none;color:inherit;transition:border-color .15s,box-shadow .15s}
a.card.plan{border-left-color:#15803d}
a.card:hover{border-color:#93c5fd;box-shadow:0 4px 12px rgba(15,23,42,.06)}
.card-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px}
.card-head h3{margin:0;font-size:15px;color:#0f172a}
.steps{flex:none;font-size:12px;color:#64748b;font-weight:600}
.badges{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
.badge{font-size:11px;font-weight:600;padding:1px 7px;border-radius:999px;border:1px solid #cbd5e1;background:#f1f5f9;color:#334155}
.badge.aud{background:#eff6ff;color:#1d4ed8;border-color:#bfdbfe}
.badge.plan{background:#f0fdf4;color:#15803d;border-color:#bbf7d0}
.badge.focused{background:#f8fafc;color:#475569;border-color:#cbd5e1}
a.card p{margin:8px 0 0;font-size:13px;color:#475569}
</style></head><body>
<main>
<header><div class="kicker">Guided tours</div><h1>${esc(model.title)}</h1>${model.summary ? `<p>${esc(model.summary)}</p>` : ''}</header>
${sectionHtml(planTours.length ? 'Design tours' : 'Tours', designTours)}
${sectionHtml('Implementation plan', planTours)}
</main>
</body></html>
`;

	const mdSection = (heading: string, list: Tour[]) =>
		list.length
			? `## ${heading}\n\n` +
				list
					.map((t) => {
						const tags = [t.audience, t.generated === 'plan' ? 'plan' : t.scope].filter(Boolean).join(', ');
						const meta = tags ? ` *(${tags} · ${stepWord(t.steps.length)})*` : ` *(${stepWord(t.steps.length)})*`;
						return `- [**${t.title}**](${t.id}/tour.md)${meta}${t.summary ? ` — ${t.summary}` : ''}`;
					})
					.join('\n') +
				'\n\n'
			: '';

	const markdown =
		`# ${model.title} — Guided Tours\n\n` +
		(model.summary ? `${model.summary}\n\n` : '') +
		mdSection(planTours.length ? 'Design tours' : 'Tours', designTours) +
		mdSection('Implementation plan', planTours);

	return { html, markdown };
}
