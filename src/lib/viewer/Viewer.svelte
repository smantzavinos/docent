<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { check } from '../api.js';
	import { buildDiagram, type Diagram, type DiagramNote } from '../render/diagram.js';
	import { renderView } from '../render/page.js';
	import { buildSequenceDiagram, renderSequence, type SequenceDiagram } from '../render/sequence.js';
	import { resolveSequenceCollapsed, sequenceTargetView } from '../model/sequences.js';
	import {
		elementAncestors,
		resolveTourStepCollapsed,
		resolveViewCollapsed,
		sameIdSet
	} from '../model/collapse.js';
	import type { Comment, CommentTarget, Model, PlanStep, Profile } from '../model/types.js';
	import type { Diagnostic } from '../model/validate.js';
	import {
		applyCommentOps,
		enqueueCommentOp,
		isCommentOp,
		nextCommentId,
		openCommentCounts,
		openComments,
		remapCommentOpIds,
		resolveCommentTarget,
		type CommentOp
	} from '../model/comments.js';
	import { planStepBuildState, stepDiagramSpotlight } from '../model/plan.js';
	import DiagramCanvas, { type FlowOverlay, type PlanOverlay } from './DiagramCanvas.svelte';
	import SequenceCanvas from './SequenceCanvas.svelte';
	import SequencePanel from './SequencePanel.svelte';
	import SequenceWindow, { type SequenceRenderMode, type SequenceWindowMode } from './SequenceWindow.svelte';
	import FlowPlayer from './FlowPlayer.svelte';
	import LegendPanel from './LegendPanel.svelte';
	import Panel from './Panel.svelte';
	import TourCard from './TourCard.svelte';
	import PlanView from './PlanView.svelte';
	import TraceTreeView from './TraceTreeView.svelte';
	import CommentsDrawer from './CommentsDrawer.svelte';
	import { stepScenarios } from '../model/tours.js';
	import { reviewTours, satisfiedBy, stepRequirements } from '../model/requirements.js';
	import RequirementsPanel from './RequirementsPanel.svelte';
	import { stepBounds } from '../render/tour.js';
	import { currentStep, explore, gotoStep, startTour, stepFilter, tourFromHash, tourHash, type TourState } from './tour.js';
	import {
		clampFrame,
		compilePlayback,
		flowSpotlight,
		frameDurationMs,
		initialFlowState,
		visitedEdgeBadges,
		type FlowState
	} from './sequence-player.js';
	import { classify, initialState, isHighlighted, itemKeys, toggleHighlight, type FilterState, type ViewerExample } from './state.js';
	import {
		dragSidebarWidth,
		loadSidebarWidth,
		resolveSidebarWidths,
		saveSidebarWidth,
		SIDEBAR_SPECS,
		stepSidebarWidth,
		type SidebarSide
	} from './sidebar.js';
	import {
		buildStandaloneHtml,
		injectStandaloneHtml,
		resolveViewerInit,
		STANDALONE_DATA_MARKER,
		STANDALONE_SCRIPT_ID,
		STANDALONE_STYLE_ID,
		standaloneFilename,
		standaloneTitle,
		type ViewerInitialData
	} from './standalone.js';

	let {
		examples = [],
		initial,
		standaloneTemplateUrl
	}: {
		examples?: ViewerExample[];
		initial?: ViewerInitialData;
		standaloneTemplateUrl?: string;
	} = $props();

	// Deep links: ?example=<id>&view=<id>&select=<id>&highlight=<key,key>&only=changes
	// Served models (docent view): ?src=<model url>[&profile=<url>][&live=<server-sent events url>][&name=<label>]
	const params = typeof location === 'undefined' ? new URLSearchParams() : new URLSearchParams(location.search);
	const init = untrack(() => resolveViewerInit(params, typeof location === 'undefined' ? '' : location.hash, initial, examples));
	const src = init.src;
	const commentsApi = params.get('comments');
	let pending: FilterState | undefined = {
		...initialState(),
		highlight: (params.get('highlight') ?? '').split(',').filter(Boolean),
		onlyChanges: params.get('only') === 'changes',
		selected: params.get('select') ?? undefined
	};
	let modelJson: unknown = $state(init.model);
	let profileJson: unknown = $state(init.profile);
	let sourceName = $state(init.sourceName);
	/** Set by a live reload: keep the reader's view, selection, tour step and camera. */
	let reloading = false;
	let exampleId = $state(init.exampleId);
	let viewId: string | undefined = $state(init.viewId);
	/** Active sequence tab id; when set, the sequence diagram is shown instead of a C4 view. */
	let sequenceId: string | undefined = $state(init.sequenceId);
	/** Active Plan tab flag; shows the Stage-2 implementation plan view. */
	let planActive = $state(params.get('tab') === 'plan');
	/** Active Trace tab flag; shows the end-to-end requirement traceability tree view. */
	let traceActive = $state(params.get('tab') === 'trace');
	let planSelectedId: string | undefined = $state();
	/** Right-side review comments drawer toggle. */
	let commentsOpen = $state(false);
	let commentSaveState: 'idle' | 'saving' | 'saved' | 'error' = $state('idle');
	let commentSaveError = $state('');
	let pendingCommentOps: CommentOp[] = $state([]);
	let commentFlushInFlight = 0;
	let commentFlushing = false;
	const commentClientId =
		typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
			? crypto.randomUUID()
			: `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`;
	let pendingFlowId: string | undefined = init.flowId;
	let diagram: Diagram | undefined = $state.raw();
	let seqDiagram: SequenceDiagram | undefined = $state.raw();
	let diagnostics: Diagnostic[] = $state([]);
	let error = $state('');
	let exportingHtml = $state(false);
	let filter: FilterState = $state(initialState());
	let seqHighlight: string[] = $state([]);
	let seqSelected: string | undefined = $state();
	let zoom = $state(1);
	let canvas: DiagramCanvas | undefined = $state();
	let seqCanvas: SequenceCanvas | undefined = $state();
	let dragging = $state(false);
	/** Guided tour (DECISIONS 24): the step drives the same filter state a reviewer reaches by hand. */
	let tourState: TourState | undefined = $state();
	/** C4 diagram flow animation state (mutually exclusive with tourState). */
	let flowState: FlowState | undefined = $state();
	let flowProgress = $state(1);
	let flowSeqMode: 'closed' | SequenceWindowMode = $state('closed');
	let flowSeqRenderMode: SequenceRenderMode = $state('focus');
	let flowHoveredParticipant: string | undefined = $state();
	let planCumulative = $state(true);
	let planShowParallel = $state(true);
	let planHoverIds: string[] | undefined = $state();
	/** Per-view manual container collapse overrides (`viewId -> sorted container ids`). Absent = view default. */
	let collapsedOverrides: Record<string, string[]> = $state({});
	/** Per-sequence manual container collapse overrides (`sequenceId -> sorted container ids`). Absent = sequence default. */
	let seqCollapsedOverrides: Record<string, string[]> = $state({});
	/** Collapse state requested by the active tour step while not exploring. */
	let tourStepCollapsed: { viewId: string; ids: string[] } | undefined = $state();
	/** Pending smooth camera anchor for the next collapse/expand re-layout. */
	let collapseTransition:
		| { anchorId?: string; prevScreen?: { x: number; y: number }; expanded?: boolean; selectId?: string; fit?: boolean }
		| undefined;
	/** Pending selection/glide action for the next sequence collapse/expand rebuild. */
	let seqCollapseTransition: { selectId?: string; preserve?: boolean } | undefined;
	let lastFlowSig = '';
	let pendingTour: { tour?: string; step?: string } | undefined = init.initialTour;

	// The compact layout (DECISIONS 64): below this width there is no room beside the diagram for the
	// two columns. They float over it, one sheet at a time, and start closed.
	const COMPACT = '(max-width: 999px)';
	const compactQuery = typeof matchMedia === 'undefined' ? undefined : matchMedia(COMPACT);
	let compact = $state(compactQuery?.matches ?? false);
	let leftOpen = $state(false);
	let leftCollapsed = $state(false);
	let rightCollapsed = $state(false);
	let leftWidth = $state(loadSidebarWidth('left'));
	let rightWidth = $state(loadSidebarWidth('right'));
	let resizingSide: SidebarSide | undefined = $state();
	let bodyEl: HTMLElement | undefined = $state();
	let bodyWidth = $state(typeof window === 'undefined' ? 1280 : window.innerWidth);
	let dockedSeqWidth = $state(0);
	let menuOpen = $state(false);
	/** Which top-bar dropdown popover is currently open (mutually exclusive). */
	let openPopover: 'tours' | 'file' | 'sequences' | undefined = $state();
	let fileInputEl: HTMLInputElement | undefined = $state();
	/** The step card in the compact layout, which floats over the diagram. */
	let card: 'open' | 'collapsed' | 'hidden' = $state('open');
	let notesOpen = $state(false);
	/** The reader picked the selected item themselves, as against a tour step selecting it. */
	let picked = $state(!!params.get('select'));
	/** The part of the canvas no floating panel covers. Fit, the zoom buttons and tour steps frame it. */
	let stage: HTMLElement | undefined = $state();
	/** The reader has panned or zoomed since the viewer last framed the diagram. */
	let readerMoved = false;

	/** For pointers: a tap on anything in the menu chooses it and closes the menu, short of the file picker. */
	function pickAndClose(node: HTMLElement) {
		const onClick = (e: MouseEvent) => {
			if (!(e.target as Element).closest('.file')) menuOpen = false;
		};
		node.addEventListener('click', onClick);
		return { destroy: () => node.removeEventListener('click', onClick) };
	}

	const checked = $derived(modelJson ? check(modelJson, profileJson) : undefined);
	const views = $derived(checked?.model?.views ?? []);
	const sequences = $derived(checked?.model?.sequences ?? []);
	const hasPlan = $derived(!!checked?.model?.plan);
	const hasRequirements = $derived(!!checked?.model?.requirements?.length);
	const allComments = $derived(checked?.model?.comments ?? []);
	const openCommentCount = $derived(openComments(allComments).length);
	const openCommentMap = $derived(openCommentCounts(allComments));
	const liveCommentsEnabled = $derived(!!commentsApi && !exampleId);
	// every authored tour starts with requirements; models with plan.steps also get an auto-generated Plan tour
	const tours = $derived(checked?.model ? reviewTours(checked.model, checked.profile) : []);
	const designTours = $derived(tours.filter((t) => t.generated !== 'plan'));
	const planTours = $derived(tours.filter((t) => t.generated === 'plan'));
	const reqSatisfiedCounts = $derived(
		checked?.model ? new Map([...satisfiedBy(checked.model).entries()].map(([id, items]) => [id, items.length])) : new Map<string, number>()
	);
	const isReqHighlighted = (id: string) => isHighlighted(filter, `requirement:${id}`);
	function toggleRequirement(id: string) {
		const base = tourState && !tourState.exploring ? { ...filter, highlight: [], spotlight: undefined, path: undefined } : filter;
		touched();
		filter = toggleHighlight(base, `requirement:${id}`);
	}
	const activeSequence = $derived(sequenceId ? sequences.find((s) => s.id === sequenceId) : undefined);
	const activeViewObj = $derived.by(() => {
		const m = checked?.model;
		if (!m) return undefined;
		return m.views.find((v) => v.id === viewId) ?? m.views[0];
	});
	const activeDefaultCollapsed = $derived.by(() => {
		const res = checked;
		if (!res?.model || !res.profile || !activeViewObj) return new Set<string>();
		return resolveViewCollapsed(res.model, res.profile, activeViewObj);
	});
	const effectiveCollapsedIds = $derived.by((): string[] | undefined => {
		const v = activeViewObj;
		if (!v) return undefined;
		if (collapsedOverrides[v.id] !== undefined) return collapsedOverrides[v.id];
		if (tourStepCollapsed && tourStepCollapsed.viewId === v.id) return tourStepCollapsed.ids;
		return undefined;
	});
	const hasCollapsible = $derived((diagram?.scene.collapsible.size ?? 0) > 0);
	const allCollapsed = $derived(
		hasCollapsible && !!diagram && diagram.scene.collapsed.size >= diagram.scene.collapsible.size
	);
	const allExpanded = $derived(hasCollapsible && !!diagram && diagram.scene.collapsed.size === 0);
	const differsFromDefault = $derived(
		hasCollapsible && !!diagram && !sameIdSet(diagram.scene.collapsed, activeDefaultCollapsed)
	);
	const activeSeqDefaultCollapsed = $derived.by(() => {
		const res = checked;
		if (!res?.model || !res.profile || !activeSequence) return new Set<string>();
		return resolveSequenceCollapsed(res.model, res.profile, activeSequence);
	});
	const effectiveSeqCollapsedIds = $derived.by((): string[] | undefined => {
		if (!activeSequence) return undefined;
		return seqCollapsedOverrides[activeSequence.id];
	});
	const hasSeqCollapsible = $derived((seqDiagram?.collapsible.size ?? 0) > 0);
	const allSeqCollapsed = $derived(
		hasSeqCollapsible && !!seqDiagram && seqDiagram.collapsed.size >= seqDiagram.collapsible.size
	);
	const allSeqExpanded = $derived(hasSeqCollapsible && !!seqDiagram && seqDiagram.collapsed.size === 0);
	const seqDiffersFromDefault = $derived(
		hasSeqCollapsible && !!seqDiagram && !sameIdSet(seqDiagram.collapsed, activeSeqDefaultCollapsed)
	);
	const active = $derived(currentStep(tourState, tours));
	const planOverlay: PlanOverlay | undefined = $derived.by(() => {
		const m = checked?.model;
		if (!m || !active || active.tour.generated !== 'plan' || tourState?.exploring) return undefined;
		const st = planStepBuildState(m, active.step);
		const hoverSet = planHoverIds?.length ? new Set(planHoverIds) : undefined;
		if (active.step.generated === 'plan-overview' && !hoverSet) return undefined;
		return {
			currentIds: st.currentIds,
			currentLabel: st.currentStepId,
			priorByItem: st.priorByItem,
			parallelByItem: st.parallelByItem,
			showCumulative: planCumulative,
			showParallel: planShowParallel,
			hoverIds: hoverSet,
			allBuilt: st.allBuilt
		};
	});
	const hasRightContent = $derived(
		commentsOpen
			? !!checked?.model
			: planActive
				? false
				: activeSequence && seqDiagram
					? !!seqSelected
					: (!!active && !!tourState) || (!!diagram && !!filter.selected) || !!diagram?.notes.length
	);
	const sidebarWidths = $derived(
		resolveSidebarWidths({
			containerWidth: bodyWidth,
			leftOpen: !compact && !leftCollapsed,
			rightOpen: !compact && !rightCollapsed && hasRightContent,
			leftWidth,
			rightWidth,
			reservedWidth: dockedSeqWidth
		})
	);
	const compiledFlow = $derived.by(() => {
		const res = checked;
		if (!flowState || !res?.model || !res.profile || !diagram) return undefined;
		const seq = sequences.find((s) => s.id === flowState!.sequenceId);
		if (!seq) return undefined;
		return compilePlayback(res.model, res.profile, seq, diagram, flowState.branchChoices);
	});
	const flowSeqDiagram = $derived.by((): SequenceDiagram | undefined => {
		const res = checked;
		if (!flowState || !res?.model || !res.profile) return undefined;
		try {
			return buildSequenceDiagram(res.model, res.profile, { sequence: flowState.sequenceId, idPrefix: 'sq-win-', collapsed: [] });
		} catch {
			return undefined;
		}
	});
	const flowActiveKeys = $derived.by((): string[] => {
		if (!flowState || !compiledFlow) return [];
		const idx = clampFrame(flowState.frameIndex, compiledFlow.frames.length);
		return compiledFlow.frames[idx]?.hops.map((h) => h.key) ?? [];
	});
	const resolveVisibleC4Id = (elId: string | undefined): string | undefined => {
		if (!elId || !diagram) return undefined;
		const vis = new Set<string>([...diagram.frames.map((f) => f.id), ...diagram.nodes.map((n) => n.id)]);
		const byId = new Map((checked?.model?.elements ?? []).map((e) => [e.id, e]));
		let cur: string | undefined = elId;
		const seen = new Set<string>();
		while (cur && !seen.has(cur)) {
			if (vis.has(cur)) return cur;
			seen.add(cur);
			cur = byId.get(cur)?.parent;
		}
		return undefined;
	};
	const flowOverlay: FlowOverlay | undefined = $derived.by(() => {
		if (!flowState || !compiledFlow) return undefined;
		const idx = clampFrame(flowState.frameIndex, compiledFlow.frames.length);
		const visited = new Set<string>();
		for (let i = 0; i < idx; i++) {
			for (const h of compiledFlow.frames[i]?.hops ?? []) {
				if (h.edgeId) visited.add(h.edgeId);
			}
		}
		const reducedMotion = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
		return {
			activeFrame: compiledFlow.frames[idx],
			visitedEdgeIds: [...visited],
			visitedBadges: visitedEdgeBadges(compiledFlow, idx),
			progress: flowProgress,
			reducedMotion,
			crossHighlightId: resolveVisibleC4Id(flowHoveredParticipant)
		};
	});
	/** What the one sheet of the compact layout shows, if anything. */
	const sheet = $derived.by(() => {
		if (commentsOpen && checked?.model) return 'detail';
		if (planActive || traceActive) return 'none';
		if (activeSequence && seqDiagram && seqSelected) return 'detail';
		if (activeSequence) return 'none';
		if (flowState) return 'none';
		if (diagram && filter.selected && (picked || !tourState)) return 'detail';
		if (active && tourState) return card;
		if (diagram?.notes.length) return 'notes';
		return 'none';
	});
	/** The same for the styles: a closed list of notes is only a bar. */
	const sheetShape = $derived(sheet === 'notes' && !notesOpen ? 'notes-closed' : sheet);

	$effect(() => {
		const mq = compactQuery;
		if (!mq) return;
		const onChange = () => {
			compact = mq.matches;
			leftOpen = false;
			menuOpen = false;
		};
		mq.addEventListener('change', onChange);
		return () => mq.removeEventListener('change', onChange);
	});

	// Keep desktop sidebar widths clamped to available body width (including docked sequence split).
	$effect(() => {
		const el = bodyEl;
		const isDockedSeq =
			!compact && !activeSequence && !!flowState && !!compiledFlow && !!flowSeqDiagram && flowSeqMode === 'docked';
		if (!el || compact) {
			dockedSeqWidth = 0;
			return;
		}
		const sync = () => {
			bodyWidth = el.clientWidth || window.innerWidth;
			const docked = isDockedSeq ? el.querySelector<HTMLElement>('.seq-win.docked') : null;
			dockedSeqWidth = docked ? docked.offsetWidth : 0;
		};
		sync();
		if (typeof ResizeObserver === 'undefined') {
			window.addEventListener('resize', sync);
			return () => window.removeEventListener('resize', sync);
		}
		const ro = new ResizeObserver(sync);
		ro.observe(el);
		const docked = isDockedSeq ? el.querySelector<HTMLElement>('.seq-win.docked') : null;
		if (docked) ro.observe(docked);
		return () => ro.disconnect();
	});

	function setSidebarWidth(side: SidebarSide, next: number, persist = false) {
		if (side === 'left') leftWidth = next;
		else rightWidth = next;
		if (persist) saveSidebarWidth(side, next);
	}

	function resetSidebarWidth(side: SidebarSide) {
		setSidebarWidth(side, SIDEBAR_SPECS[side].defaultWidth, true);
	}

	function startSidebarResize(side: SidebarSide, e: PointerEvent) {
		if (compact || e.button !== 0) return;
		e.preventDefault();
		const target = e.currentTarget as HTMLElement;
		target.setPointerCapture(e.pointerId);
		resizingSide = side;
		const startX = e.clientX;
		const origW = side === 'left' ? sidebarWidths.left : sidebarWidths.right;
		const otherOpen = side === 'left' ? !rightCollapsed && hasRightContent : !leftCollapsed;
		const otherW = otherOpen ? (side === 'left' ? sidebarWidths.right : sidebarWidths.left) : 0;
		let latest = origW;
		let moved = false;
		const onMove = (ev: PointerEvent) => {
			const dx = ev.clientX - startX;
			if (dx !== 0) moved = true;
			const container = bodyEl?.clientWidth || bodyWidth;
			latest = dragSidebarWidth(side, origW, dx, container, otherW, dockedSeqWidth);
			setSidebarWidth(side, latest);
		};
		const onUp = () => {
			if (target.hasPointerCapture(e.pointerId)) target.releasePointerCapture(e.pointerId);
			target.removeEventListener('pointermove', onMove);
			target.removeEventListener('pointerup', onUp);
			target.removeEventListener('pointercancel', onUp);
			resizingSide = undefined;
			if (moved) saveSidebarWidth(side, latest);
		};
		target.addEventListener('pointermove', onMove);
		target.addEventListener('pointerup', onUp);
		target.addEventListener('pointercancel', onUp);
	}

	function onResizerKey(side: SidebarSide, e: KeyboardEvent) {
		if (compact) return;
		const current = side === 'left' ? sidebarWidths.left : sidebarWidths.right;
		const otherOpen = side === 'left' ? !rightCollapsed && hasRightContent : !leftCollapsed;
		const otherW = otherOpen ? (side === 'left' ? sidebarWidths.right : sidebarWidths.left) : 0;
		const container = bodyEl?.clientWidth || bodyWidth;
		const next = stepSidebarWidth(side, current, e.key, e.shiftKey, container, otherW, dockedSeqWidth);
		if (next === undefined) return;
		e.preventDefault();
		e.stopPropagation();
		setSidebarWidth(side, next, true);
	}

	// A drag that runs off the canvas must not rubber-band the page or pull to refresh.
	$effect(() => {
		if (!compact) return;
		const root = document.documentElement;
		const was = root.style.overscrollBehavior;
		root.style.overscrollBehavior = 'none';
		return () => (root.style.overscrollBehavior = was);
	});

	// A turn between portrait and landscape changes the room a step was framed for: frame it again, unless the
	// reader has moved the camera since. Only a real turn counts: a browser bar that hides itself also resizes
	// the page, and must not disturb a pinch.
	$effect(() => {
		if (!compact) return;
		let portrait = window.innerWidth <= window.innerHeight;
		let timer = 0;
		const onResize = () => {
			clearTimeout(timer);
			timer = window.setTimeout(() => {
				const now = window.innerWidth <= window.innerHeight;
				if (now === portrait) return;
				portrait = now;
				if (readerMoved) return;
				if (!tourState) fitView();
				else if (!tourState.exploring) frameStep();
			}, 150);
		};
		window.addEventListener('resize', onResize);
		return () => {
			clearTimeout(timer);
			window.removeEventListener('resize', onResize);
		};
	});

	// A tap outside the side panel or the menu closes it; Esc closes them without ending the tour.
	$effect(() => {
		if (!compact || (!menuOpen && !leftOpen)) return;
		const onDown = (e: PointerEvent) => {
			const t = e.target as Element | null;
			if (!t?.closest('.menu, .menu-toggle')) menuOpen = false;
			if (!t?.closest('.left, .left-toggle')) leftOpen = false;
		};
		const onEscape = (e: KeyboardEvent) => {
			if (e.key !== 'Escape') return;
			menuOpen = false;
			leftOpen = false;
			e.stopPropagation();
		};
		document.addEventListener('pointerdown', onDown, true);
		document.addEventListener('keydown', onEscape, true);
		return () => {
			document.removeEventListener('pointerdown', onDown, true);
			document.removeEventListener('keydown', onEscape, true);
		};
	});

	$effect(() => {
		const res = checked;
		diagnostics = res?.diagnostics ?? [];
		if (!res?.model || !res.profile) {
			diagram = undefined;
			return;
		}
		const view = res.model.views.some((v) => v.id === viewId) ? viewId : res.model.views[0]?.id;
		const collapsedArg = effectiveCollapsedIds;
		let cancelled = false;
		buildDiagram(res.model, res.profile, { view, idPrefix: 'vw-', collapsed: collapsedArg })
			.then((d) => {
				if (cancelled) return;
				diagram = d;
				error = '';
				const ct = collapseTransition;
				if (ct) {
					collapseTransition = undefined;
					const visibleIds = new Set<string>([
						...d.frames.map((f) => f.id),
						...d.nodes.map((n) => n.id),
						...d.edges.map((e) => e.id)
					]);
					const curSel = untrack(() => filter.selected);
					let nextSel = curSel;
					if (ct.selectId) {
						nextSel = d.scene.targetMap.get(ct.selectId) ?? ct.selectId;
						picked = true;
						rightCollapsed = false;
						commentsOpen = false;
					} else if (curSel && !visibleIds.has(curSel)) {
						const remapped = d.scene.targetMap.get(curSel);
						nextSel = remapped && visibleIds.has(remapped) ? remapped : undefined;
					}
					filter = { ...untrack(() => filter), selected: nextSel, hover: undefined };
					requestAnimationFrame(() => {
						if (ct.fit) canvas?.glideToFit(320);
						else if (ct.anchorId) canvas?.glideToKeepNode(ct.anchorId, ct.prevScreen, ct.expanded);
						else canvas?.glideToFit(320);
					});
					return;
				}
				const touring = untrack(() => tourState && !tourState.exploring);
				if (reloading) {
					reloading = false;
					pending = undefined;
					const cs = untrack(() => currentStep(tourState, reviewTours(res.model!, res.profile)));
					if (touring && cs && cs.step.view === d.scene.view.id) filter = stepFilter(res.model!, res.profile!, cs.step);
					return;
				}
				filter = pending ?? { ...initialState(), onlyChanges: filter.onlyChanges };
				pending = undefined;
				readerMoved = false;
				requestAnimationFrame(() => (touring ? canvas?.focusOn(stepBounds(d, filter), false) : canvas?.fit()));
			})
			.catch((e: unknown) => (error = e instanceof Error ? e.message : String(e)));
		return () => {
			cancelled = true;
		};
	});

	function pendingOpsKey(modelObj?: unknown): string | undefined {
		const rec = modelObj && typeof modelObj === 'object' && !Array.isArray(modelObj) ? (modelObj as Record<string, unknown>) : undefined;
		const id = typeof rec?.id === 'string' && rec.id ? rec.id : typeof rec?.title === 'string' && rec.title ? rec.title : sourceName;
		return id ? `docent:pending-comment-ops:${id}` : undefined;
	}

	function readPendingOps(key: string | undefined): CommentOp[] {
		if (!key || typeof localStorage === 'undefined') return [];
		try {
			const raw = localStorage.getItem(key);
			if (!raw) return [];
			const parsed = JSON.parse(raw);
			return Array.isArray(parsed) ? parsed.filter(isCommentOp) : [];
		} catch {
			return [];
		}
	}

	function writePendingOps(key: string | undefined, ops: CommentOp[]) {
		if (!key || typeof localStorage === 'undefined') return;
		try {
			if (ops.length > 0) localStorage.setItem(key, JSON.stringify(ops));
			else localStorage.removeItem(key);
		} catch {
			/* ignore storage quota errors */
		}
	}

	function setModelComments(next: Comment[]) {
		if (!modelJson || typeof modelJson !== 'object' || Array.isArray(modelJson)) return;
		const copy = { ...(modelJson as Record<string, unknown>) };
		if (next.length > 0) copy.comments = next;
		else delete copy.comments;
		reloading = !!diagram;
		modelJson = copy;
	}

	async function loadServed(reload: boolean) {
		if (!src) return;
		try {
			const get = async (url: string) => {
				const r = await fetch(url, { cache: 'no-store' });
				if (!r.ok) throw new Error(`${url}: ${r.status} ${r.statusText}`);
				return r.json();
			};
			const profileUrl = params.get('profile');
			const [m, p] = await Promise.all([get(src), profileUrl ? get(profileUrl) : Promise.resolve(undefined)]);
			let hydrated = m;
			if (commentsApi && m && typeof m === 'object' && !Array.isArray(m)) {
				const key = pendingOpsKey(m);
				const restored = pendingCommentOps.length > 0 ? pendingCommentOps : readPendingOps(key);
				if (restored.length > 0) {
					pendingCommentOps = restored;
					const base = Array.isArray((m as { comments?: unknown }).comments) ? ((m as { comments: Comment[] }).comments) : [];
					const merged = applyCommentOps(base, restored).comments;
					const copy = { ...(m as Record<string, unknown>) };
					if (merged.length > 0) copy.comments = merged;
					else delete copy.comments;
					hydrated = copy;
				}
			}
			reloading = reload && !!diagram;
			modelJson = hydrated;
			profileJson = p;
			exampleId = '';
			if (commentsApi && pendingCommentOps.length > 0) {
				void flushPendingComments();
			}
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		}
	}

	$effect(() => {
		if (!src) return;
		untrack(() => loadServed(false));
		const live = params.get('live');
		if (!live) return;
		const es = new EventSource(live);
		es.addEventListener('change', () => {
			if (!untrack(() => exampleId)) loadServed(true); // not after the reader picked an example
		});
		es.addEventListener('comments', (ev) => {
			if (untrack(() => exampleId)) return;
			try {
				const data = JSON.parse((ev as MessageEvent<string>).data) as { comments?: Comment[]; clientId?: string | null };
				if (!Array.isArray(data.comments)) return;
				const queued = untrack(() => pendingCommentOps);
				if (data.clientId === commentClientId && queued.length === 0) return;
				const merged = queued.length > 0 ? applyCommentOps(data.comments, queued).comments : data.comments;
				setModelComments(merged);
			} catch {
				/* ignore malformed SSE payload */
			}
		});
		es.addEventListener('open', () => {
			if (!untrack(() => exampleId) && untrack(() => pendingCommentOps.length) > 0) {
				void flushPendingComments();
			}
		});
		return () => es.close();
	});

	// a deep link (#tour=…&step=…) or embedded initial tour starts once the model is loaded
	$effect(() => {
		const m = checked?.model;
		if (!m || !pendingTour) return;
		const pt = pendingTour;
		pendingTour = undefined;
		const ts = reviewTours(m, checked?.profile);
		const t = pt.tour ? ts.find((x) => x.id === pt.tour) : ts[0];
		if (t) untrack(() => applyStep(startTour(t, pt.step)));
	});

	$effect(() => {
		const onHash = () => {
			const m = checked?.model;
			if (!m) return;
			const ts = tourFromHash(location.hash, reviewTours(m, checked?.profile));
			const cur = untrack(() => tourState);
			if (ts && (ts.tour !== cur?.tour || ts.index !== cur?.index)) applyStep(ts);
		};
		window.addEventListener('hashchange', onHash);
		return () => window.removeEventListener('hashchange', onHash);
	});

	$effect(() => {
		const res = checked;
		if (!res?.model || !res.profile || !sequenceId) {
			seqDiagram = undefined;
			return;
		}
		if (!res.model.sequences?.some((s) => s.id === sequenceId)) {
			sequenceId = undefined;
			seqDiagram = undefined;
			return;
		}
		try {
			const collapsedArg = effectiveSeqCollapsedIds;
			const nextSeq = buildSequenceDiagram(res.model, res.profile, {
				sequence: sequenceId,
				idPrefix: 'sq-',
				collapsed: collapsedArg
			});
			seqDiagram = nextSeq;
			const st = seqCollapseTransition;
			if (st) {
				seqCollapseTransition = undefined;
				const curSel = untrack(() => seqSelected);
				const visIds = new Set<string>([
					...nextSeq.participants.map((p) => p.id),
					...nextSeq.messages.map((m) => m.key),
					...nextSeq.internalSummaries.map((s) => s.key)
				]);
				if (st.selectId) {
					seqSelected = visIds.has(st.selectId)
						? st.selectId
						: (nextSeq.participantMap.get(st.selectId) ?? undefined);
					if (seqSelected) {
						commentsOpen = false;
						rightCollapsed = false;
					}
				} else if (curSel && !visIds.has(curSel)) {
					const remapped = nextSeq.participantMap.get(curSel);
					seqSelected = remapped && visIds.has(remapped) ? remapped : undefined;
				}
				requestAnimationFrame(() => seqCanvas?.glideToFit(280));
			} else {
				seqSelected = undefined;
				seqHighlight = [];
				readerMoved = false;
				requestAnimationFrame(() => seqCanvas?.fit());
			}
		} catch (e: unknown) {
			error = e instanceof Error ? e.message : String(e);
		}
	});

	// Deep link ?flow=<id> starts flow playback once the model and diagram are ready
	$effect(() => {
		const m = checked?.model;
		if (!m || !diagram || !pendingFlowId) return;
		const fid = pendingFlowId;
		pendingFlowId = undefined;
		if (m.sequences?.some((s) => s.id === fid)) {
			untrack(() => startFlow(fid));
		}
	});

	// Flow animation loop: animates packet progress (0 -> 1) and auto-advances when playing
	$effect(() => {
		const fs = flowState;
		const comp = compiledFlow;
		if (!fs || !comp || !comp.frames.length) return;
		const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
		const dur = frameDurationMs(fs.speed);
		const total = comp.frames.length;
		const idx = clampFrame(fs.frameIndex, total);
		let raf = 0;
		const t0 = performance.now();
		if (reduce) {
			flowProgress = 1;
			if (!fs.playing) return;
			const timer = window.setTimeout(() => {
				if (idx < total - 1) flowState = { ...fs, frameIndex: idx + 1 };
				else flowState = { ...fs, playing: false };
			}, dur);
			return () => clearTimeout(timer);
		}
		const tickAnim = (now: number) => {
			const elapsed = now - t0;
			const flightDur = Math.max(350, dur * 0.72);
			flowProgress = Math.min(1, elapsed / flightDur);
			if (fs.playing && elapsed >= dur) {
				if (idx < total - 1) {
					flowState = { ...fs, frameIndex: idx + 1 };
				} else {
					flowState = { ...fs, playing: false };
					flowProgress = 1;
				}
				return;
			}
			if (flowProgress < 1 || fs.playing) {
				raf = requestAnimationFrame(tickAnim);
			}
		};
		flowProgress = 0;
		raf = requestAnimationFrame(tickAnim);
		return () => cancelAnimationFrame(raf);
	});

	// Pan-only camera follow for flow playback:
	// 1. Frame the entire flow bounding box once when a flow begins on a view.
	// 2. While Follow is checked, smoothly pan to keep each active hop visible at the user's zoom
	//    (zooming or panning never disables Follow; only unchecking Follow stops auto-panning).
	$effect(() => {
		const fs = flowState;
		const comp = compiledFlow;
		const d = diagram;
		if (!fs || !comp || !d || activeSequence) return;
		const sig = `${fs.sequenceId}|${d.scene.view.id}`;
		const f = comp.frames[clampFrame(fs.frameIndex, comp.frames.length)];
		const follow = fs.followCamera;
		untrack(() => {
			if (sig !== lastFlowSig) {
				lastFlowSig = sig;
				canvas?.focusOn(comp.bounds ?? f?.bounds);
				return;
			}
			if (follow && f?.bounds) {
				const primaryTo = f.hops[0]?.toId ?? f.hops[0]?.fromId ?? f.note?.targets[0];
				const anchor = primaryTo
					? (d.nodes.find((n) => n.id === primaryTo)?.rect ?? d.frames.find((fr) => fr.id === primaryTo)?.rect)
					: undefined;
				canvas?.ensureVisible(f.bounds, true, anchor);
			}
		});
	});

	/**
	 * Run once the layout has caught up with the state just set. In the compact layout the floating
	 * card's height decides what a step has room to frame.
	 */
	function afterLayout(fn: () => void) {
		if (compact) tick().then(fn);
		else fn();
	}
	/** Frame the current step for the room the card leaves. The camera is where the viewer put it. */
	function frameStep() {
		readerMoved = false;
		const d = diagram;
		const f = filter;
		if (d && tourState && !tourState.exploring) afterLayout(() => canvas?.focusOn(stepBounds(d, f)));
	}
	/** Fit the whole diagram into the part of the canvas that is visible. */
	function fitView() {
		readerMoved = false;
		if (activeSequence) seqCanvas?.fit();
		else canvas?.fit();
	}

	/** Start or switch C4 flow animation (mutually exclusive with active tour). */
	function startFlow(id: string) {
		const m = checked?.model;
		const seq = m?.sequences?.find((s) => s.id === id);
		if (!m || !seq) return;
		if (tourState) exitTour();
		planActive = false;
		traceActive = false;
		sequenceId = undefined;
		lastFlowSig = '';
		const target = sequenceTargetView(m, seq);
		if (target && viewId !== target && diagram?.scene.view.id !== target) {
			viewId = target;
		}
		flowState = { ...initialFlowState(id), playing: true };
		flowProgress = 0;
		if (!compact && flowSeqMode === 'closed') {
			flowSeqMode = 'docked';
			leftCollapsed = true;
		}
	}

	function setFlowSeqMode(next: 'closed' | SequenceWindowMode) {
		flowSeqMode = next;
		if (!compact && next === 'docked') {
			leftCollapsed = true;
		}
	}

	function stopFlow() {
		flowState = undefined;
		flowProgress = 1;
		flowSeqMode = 'closed';
		flowHoveredParticipant = undefined;
		lastFlowSig = '';
	}

	/** Jump C4 flow playback to a clicked message in the floating/docked sequence window, switching alt branches if needed. */
	function jumpToSequenceMessage(msgKey: string) {
		const fs = flowState;
		const res = checked;
		if (!fs || !res?.model || !res.profile || !diagram || !flowSeqDiagram) return;
		const msg = flowSeqDiagram.messages.find((m) => m.key === msgKey);
		const seq = sequences.find((s) => s.id === fs.sequenceId);
		if (!msg || !seq) return;
		const nextBranches = { ...fs.branchChoices };
		for (const bp of msg.branchPath) {
			nextBranches[bp.blockKey] = bp.branchIndex;
		}
		const nextCompiled = compilePlayback(res.model, res.profile, seq, diagram, nextBranches);
		const targetIdx = nextCompiled.frameByMessageKey.get(msgKey);
		if (targetIdx === undefined) return;
		flowState = {
			...fs,
			playing: false,
			branchChoices: nextBranches,
			frameIndex: clampFrame(targetIdx, nextCompiled.frames.length)
		};
	}

	function toggleFlow() {
		if (flowState) return stopFlow();
		if (sequences[0]) startFlow(sequences[0].id);
	}

	function toggleContainerCollapse(id: string) {
		const d = diagram;
		const m = checked?.model;
		if (!d || !m) return;
		const vid = d.scene.view.id;
		const next = new Set(d.scene.collapsed);
		const wasCollapsed = next.has(id);
		if (wasCollapsed) {
			next.delete(id);
			const byId = new Map(m.elements.map((e) => [e.id, e]));
			for (const anc of elementAncestors(id, byId, d.scene.allMembers)) next.delete(anc);
		} else {
			next.add(id);
		}
		touched();
		collapseTransition = {
			anchorId: id,
			prevScreen: canvas?.screenPointOf(id),
			expanded: wasCollapsed
		};
		collapsedOverrides = { ...collapsedOverrides, [vid]: [...next].sort() };
	}

	function expandContainers(ids: string[], selectId?: string) {
		const d = diagram;
		const m = checked?.model;
		if (!d || !m || !ids.length) return;
		const vid = d.scene.view.id;
		const byId = new Map(m.elements.map((e) => [e.id, e]));
		const next = new Set(d.scene.collapsed);
		for (const id of ids) {
			next.delete(id);
			for (const anc of elementAncestors(id, byId, d.scene.allMembers)) next.delete(anc);
		}
		touched();
		collapseTransition = {
			anchorId: ids[0],
			prevScreen: canvas?.screenPointOf(ids[0]),
			expanded: true,
			selectId
		};
		collapsedOverrides = { ...collapsedOverrides, [vid]: [...next].sort() };
	}

	function collapseAllContainers() {
		const d = diagram;
		if (!d) return;
		const vid = d.scene.view.id;
		touched();
		collapseTransition = { fit: true };
		collapsedOverrides = { ...collapsedOverrides, [vid]: [...d.scene.collapsible].sort() };
	}

	function expandAllContainers() {
		const d = diagram;
		if (!d) return;
		const vid = d.scene.view.id;
		touched();
		collapseTransition = { fit: true };
		collapsedOverrides = { ...collapsedOverrides, [vid]: [] };
	}

	function resetContainersToDefault() {
		const d = diagram;
		if (!d) return;
		const vid = d.scene.view.id;
		touched();
		collapseTransition = { fit: true };
		if (tourStepCollapsed?.viewId === vid) tourStepCollapsed = undefined;
		const copy = { ...collapsedOverrides };
		delete copy[vid];
		collapsedOverrides = copy;
	}

	function toggleSeqContainerCollapse(id: string) {
		const sd = seqDiagram;
		const m = checked?.model;
		if (!sd || !m) return;
		const sid = sd.sequence.id;
		const next = new Set(sd.collapsed);
		if (next.has(id)) {
			next.delete(id);
			const byId = new Map(m.elements.map((e) => [e.id, e]));
			for (const anc of elementAncestors(id, byId)) next.delete(anc);
		} else {
			next.add(id);
		}
		seqCollapseTransition = { preserve: true };
		seqCollapsedOverrides = { ...seqCollapsedOverrides, [sid]: [...next].sort() };
	}

	function expandSeqContainers(ids: string[], selectId?: string) {
		const sd = seqDiagram;
		const m = checked?.model;
		if (!sd || !m || !ids.length) return;
		const sid = sd.sequence.id;
		const byId = new Map(m.elements.map((e) => [e.id, e]));
		const next = new Set(sd.collapsed);
		for (const id of ids) {
			next.delete(id);
			for (const anc of elementAncestors(id, byId)) next.delete(anc);
		}
		seqCollapseTransition = { preserve: true, selectId };
		seqCollapsedOverrides = { ...seqCollapsedOverrides, [sid]: [...next].sort() };
	}

	function collapseAllSeqContainers() {
		const sd = seqDiagram;
		if (!sd) return;
		seqCollapseTransition = { preserve: true };
		seqCollapsedOverrides = { ...seqCollapsedOverrides, [sd.sequence.id]: [...sd.collapsible].sort() };
	}

	function expandAllSeqContainers() {
		const sd = seqDiagram;
		if (!sd) return;
		seqCollapseTransition = { preserve: true };
		seqCollapsedOverrides = { ...seqCollapsedOverrides, [sd.sequence.id]: [] };
	}

	function resetSeqContainersToDefault() {
		const sd = seqDiagram;
		if (!sd) return;
		seqCollapseTransition = { preserve: true };
		const copy = { ...seqCollapsedOverrides };
		delete copy[sd.sequence.id];
		seqCollapsedOverrides = copy;
	}

	function openSequenceTab(id: string) {
		touched();
		if (flowState) stopFlow();
		planActive = false;
		traceActive = false;
		sequenceId = id;
	}

	function openViewTab(id: string) {
		touched();
		planActive = false;
		traceActive = false;
		sequenceId = undefined;
		viewId = id;
	}

	function openPlanTab(selectId?: string) {
		touched();
		if (flowState) stopFlow();
		sequenceId = undefined;
		traceActive = false;
		planActive = true;
		planSelectedId = selectId;
	}

	function openTraceTab() {
		touched();
		if (flowState) stopFlow();
		sequenceId = undefined;
		planActive = false;
		traceActive = true;
	}

	function spotlightPlanStep(step: PlanStep) {
		const m = checked?.model;
		if (!m) return;
		planActive = false;
		traceActive = false;
		sequenceId = undefined;
		const ids = stepDiagramSpotlight(m, step);
		const engView = m.views.find((v) => v.kind === 'engineering')?.id ?? m.views[0]?.id;
		const nextFilter: FilterState = {
			...initialState(),
			spotlight: ids.length ? ids : undefined,
			dimOthers: ids.length > 0,
			selected: ids[0]
		};
		if (engView && diagram?.scene.view.id !== engView) {
			pending = nextFilter;
			viewId = engView;
		} else {
			filter = nextFilter;
			picked = !!ids[0];
			if (diagram && ids.length) requestAnimationFrame(() => canvas?.focusOn(stepBounds(diagram!, nextFilter)));
		}
	}

	function selectFromPlan(id: string) {
		const m = checked?.model;
		if (!m) return;
		planActive = false;
		traceActive = false;
		sequenceId = undefined;
		const engView = m.views.find((v) => v.kind === 'engineering')?.id ?? m.views[0]?.id;
		const nextFilter: FilterState = { ...initialState(), selected: id };
		picked = true;
		rightCollapsed = false;
		commentsOpen = false;
		if (engView && diagram?.scene.view.id !== engView) {
			pending = nextFilter;
			viewId = engView;
		} else {
			filter = nextFilter;
		}
	}

	async function flushPendingComments() {
		if (!liveCommentsEnabled || !commentsApi || commentFlushing) return;
		if (pendingCommentOps.length === 0) return;
		commentFlushing = true;
		try {
			while (pendingCommentOps.length > 0 && liveCommentsEnabled && commentsApi) {
				const batch = pendingCommentOps.slice();
				commentFlushInFlight = batch.length;
				commentSaveState = 'saving';
				try {
					const r = await fetch(commentsApi, {
						method: 'PATCH',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify({ ops: batch, clientId: commentClientId })
					});
					if (!r.ok) {
						const errBody = (await r.json().catch(() => ({}))) as { error?: string };
						throw new Error(errBody.error ?? `${r.status} ${r.statusText}`);
					}
					const payload = (await r.json()) as { comments?: Comment[]; idMap?: Record<string, string> };
					const remaining = remapCommentOpIds(pendingCommentOps.slice(batch.length), payload.idMap ?? {});
					commentFlushInFlight = 0;
					pendingCommentOps = remaining;
					writePendingOps(pendingOpsKey(modelJson), remaining);
					if (Array.isArray(payload.comments)) {
						const display = remaining.length > 0 ? applyCommentOps(payload.comments, remaining).comments : payload.comments;
						setModelComments(display);
					}
					commentSaveError = '';
					commentSaveState = remaining.length > 0 ? 'saving' : 'saved';
				} catch (e) {
					commentFlushInFlight = 0;
					commentSaveState = 'error';
					commentSaveError = e instanceof Error ? e.message : String(e);
					break;
				}
			}
		} finally {
			commentFlushInFlight = 0;
			commentFlushing = false;
		}
	}

	function commitCommentOp(op: CommentOp) {
		if (!modelJson || typeof modelJson !== 'object' || Array.isArray(modelJson)) return;
		const { comments: next } = applyCommentOps(allComments, [op]);
		setModelComments(next);

		if (liveCommentsEnabled && commentsApi) {
			const updatedQueue = enqueueCommentOp(pendingCommentOps, op, commentFlushInFlight);
			pendingCommentOps = updatedQueue;
			writePendingOps(pendingOpsKey(modelJson), updatedQueue);
			if (updatedQueue.length === 0) {
				commentSaveState = 'saved';
				commentSaveError = '';
				return;
			}
			void flushPendingComments();
		} else if (typeof localStorage !== 'undefined' && checked?.model) {
			try {
				localStorage.setItem(`docent:comments:${checked.model.id ?? checked.model.title}`, JSON.stringify(next));
			} catch {
				/* ignore storage quota errors */
			}
		}
	}

	function handleAddComment(target: CommentTarget, body: string, author?: string, targetLabel?: string) {
		const m = checked?.model;
		const resolved = m ? resolveCommentTarget(m, target) : undefined;
		commitCommentOp({
			type: 'add',
			localId: nextCommentId(allComments),
			target,
			targetLabel: targetLabel ?? resolved?.label,
			body,
			author,
			now: new Date().toISOString()
		});
	}

	function handleEditComment(id: string, body: string) {
		commitCommentOp({ type: 'edit', id, body });
	}

	function handleReplyComment(id: string, body: string, author?: string) {
		commitCommentOp({ type: 'reply', id, body, author, now: new Date().toISOString() });
	}

	function handleResolveComment(id: string, resolution?: string) {
		commitCommentOp({ type: 'resolve', id, resolution, now: new Date().toISOString() });
	}

	function handleReopenComment(id: string) {
		commitCommentOp({ type: 'reopen', id });
	}

	function handleDeleteComment(id: string) {
		commitCommentOp({ type: 'delete', id });
	}

	function navigateToCommentTarget(target: CommentTarget) {
		const m = checked?.model;
		if (!m) return;
		const res = resolveCommentTarget(m, target);
		if (res.tourId) {
			const t = tours.find((x) => x.id === res.tourId);
			if (t) {
				applyStep(startTour(t, res.tourStepId));
				return;
			}
		}
		if (res.tab === 'plan' && m.plan) {
			openPlanTab(res.selectId);
			return;
		}
		if (res.tab === 'sequence' && res.sequenceId) {
			openSequenceTab(res.sequenceId);
			if (res.selectId) {
				const seq = seqDiagram;
				const match = seq?.messages.find((msg) => msg.message.id === res.selectId || msg.key === res.selectId);
				seqSelected = match?.key ?? res.selectId;
			}
			return;
		}
		if (target.kind === 'requirement' && target.id) {
			planActive = false;
			sequenceId = undefined;
			leftCollapsed = false;
			if (!isReqHighlighted(target.id)) toggleRequirement(target.id);
			return;
		}
		if (res.selectId) {
			selectFromPlan(res.selectId);
		}
	}

	function downloadModelJson() {
		if (!modelJson) return;
		const filename = sourceName.endsWith('.json') ? sourceName : `${checked?.model?.id ?? 'model'}.docent.json`;
		downloadBlob(JSON.stringify(modelJson, null, '\t') + '\n', 'application/json; charset=utf-8', filename);
	}

	/** Update the URL without throwing in sandboxed iframes or strict file:// origins. */
	function replaceUrl(url: string) {
		try {
			history.replaceState(null, '', url);
		} catch {
			/* ignore when replaceState is restricted */
		}
	}

	/** Show a tour step: switch view if needed, apply its filter state, glide the camera to it. */
	function applyStep(next: TourState) {
		const res = checked;
		const cs = currentStep(next, res?.model ? reviewTours(res.model, res.profile) : []);
		if (!res?.model || !res.profile || !cs) return;
		if (flowState) stopFlow();
		planActive = false;
		traceActive = false;
		commentsOpen = false;
		sequenceId = undefined;
		planHoverIds = undefined;
		// a tour that starts shows its card, whatever became of the last one
		if (!tourState) {
			card = 'open';
			rightCollapsed = false;
		}
		tourState = { ...next, exploring: false };
		picked = false;
		const f = stepFilter(res.model, res.profile, cs.step);
		const stepView = res.model.views.find((v) => v.id === cs.step.view);
		const stepCollapsed = stepView ? resolveTourStepCollapsed(res.model, res.profile, stepView, cs.step) : new Set<string>();
		if (collapsedOverrides[cs.step.view] !== undefined) {
			const copy = { ...collapsedOverrides };
			delete copy[cs.step.view];
			collapsedOverrides = copy;
		}
		tourStepCollapsed = { viewId: cs.step.view, ids: [...stepCollapsed].sort() };
		const hash = tourHash(cs.tour.id, cs.step.id);
		if (location.hash !== hash) replaceUrl(hash);
		if (diagram && diagram.scene.view.id === cs.step.view && viewId === cs.step.view && sameIdSet(diagram.scene.collapsed, stepCollapsed)) {
			const d = diagram;
			const bounds = stepBounds(d, f);
			filter = f;
			readerMoved = false;
			afterLayout(() => canvas?.focusOn(bounds));
		} else {
			pending = f;
			viewId = cs.step.view;
		}
	}

	function stepBy(delta: number) {
		const s = tourState;
		const a = active;
		if (s && a) applyStep(gotoStep(s, a.tour, s.index + delta));
	}

	/** Bring the step card back. The step is framed again for the room the card takes. */
	function showCard() {
		card = 'open';
		frameStep();
	}

	function toggleTour(tourId?: string) {
		const target = tourId ? tours.find((t) => t.id === tourId) : tours[0];
		if (!target) return;
		if (tourState && tourState.tour === target.id) return exitTour();
		applyStep(startTour(target));
	}

	function switchTour(tourId: string) {
		const target = tours.find((t) => t.id === tourId);
		if (target) applyStep(startTour(target));
	}

	function tourShortName(t: (typeof tours)[number]): string {
		if (t.generated === 'plan') return 'Plan tour';
		if (t.id === 'review' && tours.some((x) => x.generated === 'plan')) return 'Design tour';
		return t.title;
	}

	function tourButtonLabel(t: (typeof tours)[number]): string {
		if (tours.length === 1) return tourState?.tour === t.id ? '■ Exit tour' : '▶ Tour';
		const name = tourShortName(t);
		return tourState?.tour === t.id ? `■ ${name}` : `▶ ${name}`;
	}

	function onWindowClick(e: MouseEvent) {
		if (!openPopover) return;
		const target = e.target as Element | null;
		if (target && target.closest('.popover-anchor')) return;
		openPopover = undefined;
	}

	function exitTour() {
		tourState = undefined;
		tourStepCollapsed = undefined;
		planHoverIds = undefined;
		filter = initialState();
		if (location.hash) replaceUrl(location.pathname + location.search);
		afterLayout(fitView);
	}

	/** Any hand interaction during a tour: keep the step, offer "Back to this step". */
	function touched() {
		if (tourState) tourState = explore(tourState);
	}

	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape' && openPopover) {
			e.preventDefault();
			openPopover = undefined;
			return;
		}
		const t = e.target as HTMLElement | null;
		if (t && (t.closest('input, select, textarea') || t.isContentEditable)) return;
		if (!compact && !e.metaKey && !e.ctrlKey && !e.altKey) {
			if (e.key === '[') {
				e.preventDefault();
				leftCollapsed = !leftCollapsed;
				return;
			}
			if (e.key === ']' && hasRightContent) {
				e.preventDefault();
				rightCollapsed = !rightCollapsed;
				return;
			}
		}
		if (tourState && active) {
			if (e.key === 'ArrowRight' || e.key === 'PageDown') {
				e.preventDefault();
				stepBy(1);
			} else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
				e.preventDefault();
				stepBy(-1);
			} else if (e.key === 'Escape') {
				e.preventDefault();
				exitTour();
			}
			return;
		}
		if (flowState && compiledFlow && !activeSequence) {
			const total = compiledFlow.frames.length;
			if (e.key === ' ') {
				e.preventDefault();
				const atEnd = flowState.frameIndex >= total - 1;
				flowState = { ...flowState, frameIndex: atEnd && !flowState.playing ? 0 : flowState.frameIndex, playing: !flowState.playing };
			} else if (e.key === 'ArrowRight') {
				e.preventDefault();
				flowState = { ...flowState, playing: false, frameIndex: clampFrame(flowState.frameIndex + 1, total) };
			} else if (e.key === 'ArrowLeft') {
				e.preventDefault();
				flowState = { ...flowState, playing: false, frameIndex: clampFrame(flowState.frameIndex - 1, total) };
			} else if (e.key === 'Escape') {
				e.preventDefault();
				stopFlow();
			}
		}
	}

	const stepNotes = $derived.by(() => {
		const keys = new Set(filter.notes ?? []);
		const all = checked?.model?.notes ?? [];
		if (!diagram || !keys.size) return [];
		return diagram.notes.filter((n) => keys.has(n.note.id ?? `note:${all.indexOf(n.note) + 1}`));
	});

	const effectiveFilter = $derived.by((): FilterState => {
		if (!flowState || !compiledFlow || activeSequence) return filter;
		const spot = flowSpotlight(compiledFlow, flowState.frameIndex);
		return {
			...filter,
			spotlight: spot.length ? spot : undefined,
			dimOthers: true
		};
	});
	const keys = $derived(diagram ? itemKeys(diagram) : new Map());
	const emphasis = $derived(diagram ? classify(diagram, effectiveFilter, keys) : new Map());
	const errors = $derived(diagnostics.filter((d) => d.severity === 'error'));
	const warnings = $derived(diagnostics.filter((d) => d.severity !== 'error'));

	function loadExample(id: string) {
		const ex = examples.find((x) => x.id === id);
		if (!ex) return;
		modelJson = ex.model;
		profileJson = ex.profile;
		sourceName = ex.label;
		viewId = undefined;
		sequenceId = undefined;
		planActive = false;
		traceActive = false;
		flowState = undefined;
		collapsedOverrides = {};
		seqCollapsedOverrides = {};
		tourStepCollapsed = undefined;
	}

	async function readFiles(files: FileList | File[]) {
		for (const f of Array.from(files)) {
			try {
				const json = JSON.parse(await f.text()) as Record<string, unknown>;
				if ('profileVersion' in json) profileJson = json;
				else {
					modelJson = json;
					sourceName = f.name;
					exampleId = '';
					viewId = undefined;
					sequenceId = undefined;
					flowState = undefined;
					collapsedOverrides = {};
					seqCollapsedOverrides = {};
					tourStepCollapsed = undefined;
				}
			} catch (e) {
				error = `${f.name}: ${e instanceof Error ? e.message : String(e)}`;
			}
		}
	}

	function downloadBlob(content: string, type: string, filename: string) {
		const url = URL.createObjectURL(new Blob([content], { type }));
		const a = document.createElement('a');
		a.href = url;
		a.download = filename;
		a.click();
		URL.revokeObjectURL(url);
	}

	async function exportSvg() {
		const res = checked;
		if (!res?.model || !res.profile) return;
		if (activeSequence && seqDiagram) {
			const r = renderSequence(res.model as Model, res.profile as Profile, {
				sequence: activeSequence.id,
				collapsed: seqDiagram.collapsed
			});
			downloadBlob(r.svg, 'image/svg+xml', `${res.model.id ?? 'diagram'}-seq-${activeSequence.id}.svg`);
			return;
		}
		if (!diagram) return;
		const r = await renderView(res.model as Model, res.profile as Profile, {
			view: diagram.scene.view.id,
			collapsed: diagram.scene.collapsed
		});
		downloadBlob(r.svg, 'image/svg+xml', `${diagram.scene.model.id ?? 'diagram'}-${diagram.scene.view.id}.svg`);
	}

	async function exportHtml() {
		if (!modelJson || exportingHtml) return;
		exportingHtml = true;
		try {
			const payload: ViewerInitialData = {
				model: modelJson,
				...(profileJson !== undefined ? { profile: profileJson } : {}),
				...(sourceName ? { name: sourceName } : {}),
				...(active && tourState
					? { tour: active.tour.id, step: active.step.id }
					: flowState
						? { flow: flowState.sequenceId }
						: activeSequence
							? { sequence: activeSequence.id }
							: diagram?.scene.view.id
								? { view: diagram.scene.view.id }
								: {})
			};
			const title = standaloneTitle(modelJson, sourceName);
			const styleEl = document.getElementById(STANDALONE_STYLE_ID);
			const scriptEl = document.getElementById(STANDALONE_SCRIPT_ID);
			let html: string;
			if (styleEl && scriptEl) {
				html = buildStandaloneHtml({
					style: styleEl.textContent ?? '',
					script: scriptEl.textContent ?? '',
					payload,
					title
				});
			} else {
				const templateUrl = standaloneTemplateUrl ?? new URL('../standalone.html', location.href).href;
				const r = await fetch(templateUrl, { cache: 'no-store' });
				if (!r.ok) throw new Error(`standalone viewer template not available (${r.status} ${r.statusText}); run pnpm build first`);
				const template = await r.text();
				if (!template.includes(STANDALONE_DATA_MARKER)) {
					throw new Error('standalone viewer template not available; run pnpm build first');
				}
				html = injectStandaloneHtml(template, payload, title);
			}
			downloadBlob(html, 'text/html; charset=utf-8', standaloneFilename(modelJson, sourceName));
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			exportingHtml = false;
		}
	}
</script>

<svelte:window onkeydown={onKey} onclick={onWindowClick} />

{#snippet side(d: Diagram)}
	<div class="title">
		<h1>{d.scene.view.title}</h1>
		{#if d.scene.view.subtitle}<p>{d.scene.view.subtitle}</p>{/if}
	</div>
	{#if d.scene.model.requirements?.length}
		<RequirementsPanel
			model={d.scene.model}
			profile={d.scene.profile}
			comments={allComments}
			isOn={isReqHighlighted}
			ontoggle={toggleRequirement}
			onaddcomment={handleAddComment}
			oneditcomment={handleEditComment}
			onreplycomment={handleReplyComment}
			onresolvecomment={handleResolveComment}
			onreopencomment={handleReopenComment}
			ondeletecomment={handleDeleteComment}
		/>
	{/if}
	{#if d.scene.view.focus?.length}
		<div class="focus">
			<h3>Review focus</h3>
			<ul>
				{#each d.scene.view.focus as f, i (i)}<li>{f}</li>{/each}
			</ul>
		</div>
	{/if}
	<LegendPanel legend={d.legend} isOn={(f) => isHighlighted(filter, f)} ontoggle={(f) => {
		// during a tour, the key is a temporary override of the step's lighting
		const base = tourState && !tourState.exploring ? { ...filter, highlight: [], spotlight: undefined, path: undefined } : filter;
		touched();
		filter = toggleHighlight(base, f);
	}} />
{/snippet}

{#snippet sideSeq(d: SequenceDiagram)}
	<div class="title">
		<h1>{d.sequence.title}</h1>
		{#if d.sequence.subtitle}<p>{d.sequence.subtitle}</p>{/if}
	</div>
	{#if d.sequence.focus?.length}
		<div class="focus">
			<h3>Review focus</h3>
			<ul>
				{#each d.sequence.focus as f, i (i)}<li>{f}</li>{/each}
			</ul>
		</div>
	{/if}
	<LegendPanel
		legend={d.legend}
		isOn={(f) => {
			const ks = f.split(',').filter(Boolean);
			return ks.length > 0 && ks.every((k) => seqHighlight.includes(k));
		}}
		ontoggle={(f) => {
			const ks = f.split(',').filter(Boolean);
			const on = ks.every((k) => seqHighlight.includes(k));
			seqHighlight = on ? seqHighlight.filter((k) => !ks.includes(k)) : [...new Set([...seqHighlight, ...ks])];
		}}
	/>
{/snippet}

{#snippet viewTabs()}
	{#if views.length + sequences.length + (hasPlan ? 1 : 0) + (hasRequirements ? 1 : 0) > 1}
		<div class="tab-groups">
			{#if views.length}
				<div class="tabs" role="tablist" aria-label="Views">
					{#each views as v (v.id)}
						<button
							role="tab"
							aria-selected={!planActive && !traceActive && !activeSequence && diagram?.scene.view.id === v.id}
							class:active={!planActive && !traceActive && !activeSequence && diagram?.scene.view.id === v.id}
							title={v.title ?? v.id}
							onclick={() => {
								openPopover = undefined;
								openViewTab(v.id);
							}}
						>{v.id}</button>
					{/each}
				</div>
			{/if}
			{#if sequences.length === 1}
				<span class="tab-div" aria-hidden="true"></span>
				<div class="tabs seq-tabs" role="tablist" aria-label="Sequences">
					<button
						role="tab"
						aria-selected={!planActive && !traceActive && activeSequence?.id === sequences[0].id}
						class:active={!planActive && !traceActive && activeSequence?.id === sequences[0].id}
						title={sequences[0].title}
						onclick={() => {
							openPopover = undefined;
							openSequenceTab(sequences[0].id);
						}}
					><span class="seq-glyph" aria-hidden="true">⇅</span> {sequences[0].id}</button>
				</div>
			{:else if sequences.length > 1}
				<span class="tab-div" aria-hidden="true"></span>
				<div class="popover-anchor seq-menu-anchor">
					<button
						type="button"
						class="tab-trigger"
						class:active={!planActive && !traceActive && !!activeSequence}
						aria-haspopup="menu"
						aria-expanded={openPopover === 'sequences'}
						title={activeSequence ? activeSequence.title : 'Choose a sequence diagram'}
						onclick={() => (openPopover = openPopover === 'sequences' ? undefined : 'sequences')}
					>
						<span class="seq-glyph" aria-hidden="true">⇅</span>
						{!planActive && !traceActive && activeSequence ? activeSequence.id : 'Sequences'}
						<span class="caret" aria-hidden="true">▾</span>
					</button>
					{#if openPopover === 'sequences'}
						<div class="popover popover-left seq-popover" role="menu" aria-label="Sequences">
							<div class="pop-heading">Sequences ({sequences.length})</div>
							{#each sequences as seq (seq.id)}
								<button
									type="button"
									role="menuitem"
									class="pop-item"
									class:active={!planActive && !traceActive && activeSequence?.id === seq.id}
									onclick={() => {
										openPopover = undefined;
										openSequenceTab(seq.id);
									}}
								>
									<span class="ti-row">
										<strong class="ti-title">{seq.title}</strong>
										<span class="ti-steps">{seq.id}</span>
									</span>
									{#if seq.subtitle}<span class="ti-summary">{seq.subtitle}</span>{/if}
								</button>
							{/each}
						</div>
					{/if}
				</div>
			{/if}
			{#if hasRequirements}
				<span class="tab-div" aria-hidden="true"></span>
				<div class="tabs trace-tabs" role="tablist" aria-label="Requirement traceability">
					<button
						role="tab"
						aria-selected={traceActive}
						class:active={traceActive}
						title="Requirement traceability tree: hierarchy, design coverage, and test scripts"
						onclick={() => {
							openPopover = undefined;
							openTraceTab();
						}}
					>Trace</button>
				</div>
			{/if}
			{#if hasPlan}
				<span class="tab-div" aria-hidden="true"></span>
				<div class="tabs plan-tabs" role="tablist" aria-label="Implementation plan">
					<button
						role="tab"
						aria-selected={planActive}
						class:active={planActive}
						title="Implementation plan: waves, artifacts, tests, and gates"
						onclick={() => {
							openPopover = undefined;
							openPlanTab();
						}}
					>Plan</button>
				</div>
			{/if}
		</div>
	{/if}
{/snippet}

{#snippet fileMenu()}
	<div class="popover-anchor">
		<button
			type="button"
			class="file-menu-btn"
			aria-haspopup="menu"
			aria-expanded={openPopover === 'file'}
			title={sourceName || 'Model & export'}
			onclick={() => (openPopover = openPopover === 'file' ? undefined : 'file')}
		>
			<span class="src-label">{sourceName || 'Model'}</span>
			<span class="caret" aria-hidden="true">▾</span>
		</button>
		{#if openPopover === 'file'}
			<div class="popover popover-left file-popover" role="menu" aria-label="Model file and export">
				<input
					bind:this={fileInputEl}
					class="sr-file-input"
					type="file"
					accept=".json,application/json"
					multiple
					onchange={(e) => {
						if (e.currentTarget.files) readFiles(e.currentTarget.files);
						e.currentTarget.value = '';
						openPopover = undefined;
					}}
				/>
				<button
					type="button"
					role="menuitem"
					class="pop-item"
					onclick={() => fileInputEl?.click()}
				>
					<strong class="ti-title">Open model / profile…</strong>
					<span class="ti-summary">Load local .docent.json or profile JSON</span>
				</button>
				{#if examples.length}
					<div class="pop-div"></div>
					<div class="pop-heading">Examples</div>
					{#each examples as ex (ex.id)}
						<button
							type="button"
							role="menuitem"
							class="pop-item"
							class:active={exampleId === ex.id}
							onclick={() => {
								exampleId = ex.id;
								loadExample(ex.id);
								openPopover = undefined;
							}}
						>
							<span class="ti-row">
								<strong class="ti-title">{ex.label}</strong>
								{#if exampleId === ex.id}<span class="ti-cur">Active</span>{/if}
							</span>
						</button>
					{/each}
				{/if}
				<div class="pop-div"></div>
				<div class="pop-heading">Export</div>
				<button
					type="button"
					role="menuitem"
					class="pop-item"
					disabled={activeSequence ? !seqDiagram : !diagram}
					onclick={() => {
						openPopover = undefined;
						void exportSvg();
					}}
				>
					<strong class="ti-title">Export SVG</strong>
					<span class="ti-summary">Download current diagram as vector SVG</span>
				</button>
				<button
					type="button"
					role="menuitem"
					class="pop-item"
					disabled={!modelJson || exportingHtml}
					onclick={() => {
						openPopover = undefined;
						void exportHtml();
					}}
				>
					<strong class="ti-title">{exportingHtml ? 'Exporting HTML…' : 'Export HTML'}</strong>
					<span class="ti-summary">Download self-contained interactive viewer</span>
				</button>
			</div>
		{/if}
	</div>
{/snippet}

{#snippet picker()}
	{#if examples.length}
		<select aria-label="Example" bind:value={exampleId} onchange={(e) => loadExample(e.currentTarget.value)}>
			{#if !exampleId}<option value="">(opened file)</option>{/if}
			{#each examples as ex (ex.id)}<option value={ex.id}>{ex.label}</option>{/each}
		</select>
	{/if}
{/snippet}

{#snippet filePicker()}
	<label class="file">Open model / profile…<input type="file" accept=".json,application/json" multiple onchange={(e) => e.currentTarget.files && readFiles(e.currentTarget.files)} /></label>
{/snippet}

{#snippet tourButton()}
	{#if tours.length === 1}
		<button class="tour-btn" class:plan={tours[0].generated === 'plan'} class:on={!!tourState} onclick={() => toggleTour(tours[0].id)} title={tourState ? 'Exit the guided tour (Esc)' : (tours[0].summary ?? tours[0].title)}>{tourButtonLabel(tours[0])}</button>
	{:else if tours.length > 1}
		<div class="popover-anchor">
			<button
				type="button"
				class="tour-btn"
				class:plan={active?.tour.generated === 'plan'}
				class:on={!!active}
				aria-haspopup="menu"
				aria-expanded={openPopover === 'tours'}
				onclick={() => (openPopover = openPopover === 'tours' ? undefined : 'tours')}
				title={active ? `Active tour: ${active.tour.title} — click to switch or exit` : 'Choose a guided tour'}
			>
				▶ {active ? tourShortName(active.tour) : 'Tours'} <span class="caret" aria-hidden="true">▾</span>
			</button>
			{#if openPopover === 'tours'}
				<div class="popover tours-popover" role="menu" aria-label="Guided tours">
					{#if designTours.length}
						{#if planTours.length}<div class="pop-heading">Design tours</div>{/if}
						{#each designTours as t (t.id)}
							<button
								type="button"
								role="menuitem"
								class="pop-item tour-item"
								class:active={tourState?.tour === t.id}
								onclick={() => {
									openPopover = undefined;
									if (tourState?.tour !== t.id) switchTour(t.id);
								}}
							>
								<span class="ti-row">
									<strong class="ti-title">{t.title}</strong>
									<span class="ti-steps">{t.steps.length} step{t.steps.length === 1 ? '' : 's'}</span>
								</span>
								{#if t.audience || tourState?.tour === t.id}
									<span class="ti-tags">
										{#if t.audience}<span class="ti-aud">{t.audience}</span>{/if}
										{#if tourState?.tour === t.id}<span class="ti-cur">Active</span>{/if}
									</span>
								{/if}
								{#if t.summary}<span class="ti-summary">{t.summary}</span>{/if}
							</button>
						{/each}
					{/if}
					{#if planTours.length}
						{#if designTours.length}<div class="pop-div"></div><div class="pop-heading">Implementation plan</div>{/if}
						{#each planTours as t (t.id)}
							<button
								type="button"
								role="menuitem"
								class="pop-item tour-item plan"
								class:active={tourState?.tour === t.id}
								onclick={() => {
									openPopover = undefined;
									if (tourState?.tour !== t.id) switchTour(t.id);
								}}
							>
								<span class="ti-row">
									<strong class="ti-title">{t.title}</strong>
									<span class="ti-steps">{t.steps.length} step{t.steps.length === 1 ? '' : 's'}</span>
								</span>
								{#if tourState?.tour === t.id}
									<span class="ti-tags"><span class="ti-cur plan">Active</span></span>
								{/if}
								{#if t.summary}<span class="ti-summary">{t.summary}</span>{/if}
							</button>
						{/each}
					{/if}
					{#if active}
						<div class="pop-div"></div>
						<button
							type="button"
							role="menuitem"
							class="pop-item danger"
							onclick={() => {
								openPopover = undefined;
								exitTour();
							}}
						>■ Exit tour</button>
					{/if}
				</div>
			{/if}
		</div>
	{/if}
	{#if activeSequence}
		<button
			class="flow-btn"
			onclick={() => startFlow(activeSequence.id)}
			title="Animate this sequence on the C4 diagram"
		>▶ Animate on C4</button>
	{:else if sequences.length && !planActive && !traceActive}
		<button
			class="flow-btn"
			class:on={!!flowState}
			onclick={toggleFlow}
			title={flowState ? 'Close sequence flow animation (Esc)' : 'Animate sequence data flow on this C4 view'}
		>{flowState ? '■ Stop flow' : '▶ Flow'}</button>
	{/if}
	{#if checked?.model}
		<button
			class="comments-btn"
			class:on={commentsOpen}
			class:has-open={openCommentCount > 0}
			onclick={() => {
				commentsOpen = !commentsOpen;
				if (commentsOpen) rightCollapsed = false;
			}}
			title="Open review comments drawer"
		>
			💬 {#if openCommentCount > 0}<span class="cmt-badge">{openCommentCount}</span>{:else}Comments{/if}
		</button>
	{/if}
{/snippet}

{#snippet filters()}
	{#if !activeSequence && !planActive && !traceActive}
		{#if hasCollapsible}
			<div class="collapse-controls" role="group" aria-label="Container collapse controls">
				<button onclick={collapseAllContainers} disabled={allCollapsed} title="Collapse all containers">Collapse all</button>
				<button onclick={expandAllContainers} disabled={allExpanded} title="Expand all containers">Expand all</button>
				{#if differsFromDefault}
					<button onclick={resetContainersToDefault} title="Reset containers to view default">Reset</button>
				{/if}
			</div>
		{/if}
		<label class="check"><input type="checkbox" checked={filter.onlyChanges} onchange={(e) => { touched(); filter = { ...filter, onlyChanges: e.currentTarget.checked }; }} /> Only changes</label>
		{#if filter.highlight.length}<button onclick={() => { touched(); filter = { ...filter, highlight: [] }; }}>Clear highlight</button>{/if}
	{:else if activeSequence}
		{#if hasSeqCollapsible}
			<div class="collapse-controls" role="group" aria-label="Sequence container collapse controls">
				<button onclick={collapseAllSeqContainers} disabled={allSeqCollapsed} title="Collapse all container lifelines">Collapse all</button>
				<button onclick={expandAllSeqContainers} disabled={allSeqExpanded} title="Expand all container lifelines">Expand all</button>
				{#if seqDiffersFromDefault}
					<button onclick={resetSeqContainersToDefault} title="Reset sequence containers to default">Reset</button>
				{/if}
			</div>
		{/if}
		{#if seqHighlight.length}
			<button onclick={() => (seqHighlight = [])}>Clear highlight</button>
		{/if}
	{:else if seqHighlight.length}
		<button onclick={() => (seqHighlight = [])}>Clear highlight</button>
	{/if}
{/snippet}

{#snippet zoomControls()}
	<div class="zoom">
		<button onclick={() => (activeSequence ? seqCanvas?.zoomBy(1 / 1.25) : canvas?.zoomBy(1 / 1.25))} aria-label="Zoom out">−</button>
		<span>{Math.round(zoom * 100)}%</span>
		<button onclick={() => (activeSequence ? seqCanvas?.zoomBy(1.25) : canvas?.zoomBy(1.25))} aria-label="Zoom in">+</button>
		<button onclick={fitView}>Fit</button>
	</div>
{/snippet}

{#snippet exportButton()}
	<button onclick={exportSvg} disabled={activeSequence ? !seqDiagram : !diagram}>Export SVG</button>
	<button onclick={exportHtml} disabled={!modelJson || exportingHtml} title="Download a self-contained interactive HTML file">Export HTML</button>
{/snippet}

{#snippet tourCard(cs: NonNullable<ReturnType<typeof currentStep>>, state: TourState, floating: boolean)}
	<TourCard
		tour={cs.tour}
		allTours={tours}
		index={state.index}
		exploring={state.exploring}
		notes={stepNotes}
		scenarios={stepScenarios(checked?.model ?? {}, cs.step)}
		requirements={cs.step.generated === 'requirements' ? (checked?.model?.requirements ?? []) : stepRequirements(checked?.model ?? {}, cs.step)}
		model={checked?.model}
		plan={checked?.model?.plan}
		profile={checked?.profile}
		comments={allComments}
		{planCumulative}
		{planShowParallel}
		satisfiedCounts={reqSatisfiedCounts}
		isReqOn={isReqHighlighted}
		ontogglereq={toggleRequirement}
		onswitchtour={switchTour}
		onopenplan={hasPlan ? (sid) => openPlanTab(sid) : undefined}
		onopencomments={() => {
			commentsOpen = true;
			rightCollapsed = false;
		}}
		ontogglecumulative={(next) => (planCumulative = next)}
		ontoggleparallel={(next) => (planShowParallel = next)}
		onhoverids={(ids) => (planHoverIds = ids)}
		onaddcomment={handleAddComment}
		oneditcomment={handleEditComment}
		onreplycomment={handleReplyComment}
		onresolvecomment={handleResolveComment}
		onreopencomment={handleReopenComment}
		ondeletecomment={handleDeleteComment}
		{floating}
		onprev={() => stepBy(-1)}
		onnext={() => stepBy(1)}
		ongoto={(i) => applyStep(gotoStep(state, cs.tour, i))}
		onresume={() => applyStep(state)}
		oncollapse={floating ? () => (card = 'collapsed') : undefined}
		onhide={floating ? () => (card = 'hidden') : undefined}
		onexit={exitTour}
	/>
{/snippet}

{#snippet details(d: Diagram, id: string)}
	<Panel
		diagram={d}
		{id}
		comments={allComments}
		isReqOn={isReqHighlighted}
		ontogglereq={toggleRequirement}
		ontogglecollapse={toggleContainerCollapse}
		onexpandcontainers={expandContainers}
		onopenplan={hasPlan ? (tid) => openPlanTab(tid) : undefined}
		onaddcomment={handleAddComment}
		oneditcomment={handleEditComment}
		onreplycomment={handleReplyComment}
		onresolvecomment={handleResolveComment}
		onreopencomment={handleReopenComment}
		ondeletecomment={handleDeleteComment}
		onselect={(next) => {
			if (tourState) touched();
			picked = !!next;
			filter = { ...filter, selected: next };
		}}
	/>
{/snippet}

{#snippet noteList(notes: DiagramNote[])}
	{#each notes as n (n.num)}
		<button class="note {n.note.kind ?? 'note'}" onclick={() => {
			if (!n.note.on) return;
			picked = true;
			filter = { ...filter, selected: n.note.on };
		}}>
			<span class="disc">{n.num}</span>
			<strong>{(n.note.kind ?? 'note').toUpperCase()}{n.note.title ? ` — ${n.note.title}` : ''}</strong>
			<span class="text">{n.note.text}</span>
		</button>
	{/each}
{/snippet}

<div
	class="viewer"
	class:compact
	class:dragging
	class:resizing={resizingSide !== undefined}
	role="application"
	ondragover={(e) => {
		e.preventDefault();
		dragging = true;
	}}
	ondragleave={() => (dragging = false)}
	ondrop={(e) => {
		e.preventDefault();
		dragging = false;
		if (e.dataTransfer?.files.length) readFiles(e.dataTransfer.files);
	}}
>
	<header class="bar">
		{#if compact}
			<button class="icon left-toggle" aria-expanded={leftOpen} aria-label="Title, review focus and key" onclick={() => (leftOpen = !leftOpen)}>
				<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 3.5h13M1.5 8h13M1.5 12.5h13" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /></svg>
			</button>
			<strong class="brand">docent</strong>
			<span class="src" title="Loaded model">{sourceName}</span>
			{@render zoomControls()}
			<button class="icon menu-toggle" class:active={filter.onlyChanges || filter.highlight.length > 0} aria-expanded={menuOpen} aria-label="Model, filters and export" onclick={() => (menuOpen = !menuOpen)}>
				<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="3" cy="8" r="1.7" fill="currentColor" /><circle cx="8" cy="8" r="1.7" fill="currentColor" /><circle cx="13" cy="8" r="1.7" fill="currentColor" /></svg>
			</button>
			{#if menuOpen}
				<div class="menu" use:pickAndClose>
					{@render picker()}
					{@render filePicker()}
					{@render filters()}
					{@render exportButton()}
				</div>
			{/if}
			{@render viewTabs()}
			{@render tourButton()}
		{:else}
			<div class="bar-left">
				<button
					class="panel-toggle"
					class:active={!leftCollapsed}
					aria-expanded={!leftCollapsed}
					aria-label={leftCollapsed ? 'Show left sidebar' : 'Hide left sidebar'}
					title="{leftCollapsed ? 'Show' : 'Hide'} left sidebar ([)"
					onclick={() => (leftCollapsed = !leftCollapsed)}
				>
					<svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
						<rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4" />
						<line x1="6" y1="2.5" x2="6" y2="13.5" stroke="currentColor" stroke-width="1.4" />
						{#if !leftCollapsed}
							<rect x="2.2" y="3.2" width="3.2" height="9.6" fill="currentColor" opacity="0.22" />
						{/if}
					</svg>
				</button>
				<strong class="brand">docent</strong>
				{@render fileMenu()}
			</div>
			<div class="bar-center">
				{@render viewTabs()}
			</div>
			<div class="bar-right">
				{@render tourButton()}
				{#if hasRightContent}
					<button
						class="panel-toggle"
						class:active={!rightCollapsed}
						aria-expanded={!rightCollapsed}
						aria-label={rightCollapsed ? 'Show right panel' : 'Hide right panel'}
						title="{rightCollapsed ? 'Show' : 'Hide'} right panel (])"
						onclick={() => (rightCollapsed = !rightCollapsed)}
					>
						<svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
							<rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4" />
							<line x1="10" y1="2.5" x2="10" y2="13.5" stroke="currentColor" stroke-width="1.4" />
							{#if !rightCollapsed}
								<rect x="10.6" y="3.2" width="3.2" height="9.6" fill="currentColor" opacity="0.22" />
							{/if}
						</svg>
					</button>
				{/if}
			</div>
		{/if}
	</header>

	{#if liveCommentsEnabled && (commentSaveState === 'error' || (pendingCommentOps.length > 0 && (commentSaveState !== 'saving' || !!commentSaveError)))}
		<div class="save-banner" role="alert">
			<span>
				<strong>Comment save failed</strong>
				{#if pendingCommentOps.length > 0}
					— {pendingCommentOps.length} change{pendingCommentOps.length === 1 ? '' : 's'} backed up locally in this browser and will auto-sync when the server reconnects.
				{/if}
				{#if commentSaveError}
					<code class="save-err-detail">{commentSaveError}</code>
				{/if}
			</span>
			<span class="save-banner-actions">
				<button onclick={() => void flushPendingComments()} disabled={commentSaveState === 'saving'}>
					{commentSaveState === 'saving' ? 'Retrying…' : 'Retry save'}
				</button>
				<button onclick={downloadModelJson}>Download JSON</button>
			</span>
		</div>
	{/if}

	<div class="body" bind:this={bodyEl}>
		{#if compact}
			{#if leftOpen && (activeSequence ? seqDiagram : diagram)}
				<aside class="left floating">
					<button class="close left-toggle" aria-label="Close" onclick={() => (leftOpen = false)}>×</button>
					{#if activeSequence && seqDiagram}
						{@render sideSeq(seqDiagram)}
					{:else if diagram}
						{@render side(diagram)}
					{/if}
				</aside>
			{/if}
		{:else if !leftCollapsed}
			<aside class="left" style:width="{sidebarWidths.left}px">
				<button
					class="rail-collapse left-collapse"
					aria-label="Collapse left sidebar"
					title="Collapse sidebar ([)"
					onclick={() => (leftCollapsed = true)}
				>‹</button>
				{#if activeSequence && seqDiagram}
					{@render sideSeq(seqDiagram)}
				{:else if diagram}
					{@render side(diagram)}
				{/if}
			</aside>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
			<div
				class="rail-resizer left-resizer"
				class:active={resizingSide === 'left'}
				role="separator"
				aria-orientation="vertical"
				aria-label="Resize left sidebar"
				aria-valuemin={SIDEBAR_SPECS.left.minWidth}
				aria-valuemax={sidebarWidths.leftMax}
				aria-valuenow={sidebarWidths.left}
				tabindex="0"
				title="Drag to resize left sidebar (double-click to reset)"
				onpointerdown={(e) => startSidebarResize('left', e)}
				ondblclick={() => resetSidebarWidth('left')}
				onkeydown={(e) => onResizerKey('left', e)}
			></div>
		{/if}
		<main class="canvas" data-sheet={compact ? sheetShape : undefined}>
			{#if !compact && leftCollapsed}
				<button
					class="rail-expand left-expand"
					aria-label="Expand left sidebar"
					title="Show key & focus ([)"
					onclick={() => (leftCollapsed = false)}
				>›</button>
			{/if}
			{#if !compact && rightCollapsed && hasRightContent}
				<button
					class="rail-expand right-expand"
					aria-label="Expand right panel"
					title="Show details & notes (])"
					onclick={() => (rightCollapsed = false)}
				>‹</button>
			{/if}
			{#if errors.length || error}
				<div class="errors">
					<strong>Cannot render</strong>
					<ul>
						{#if error}<li>{error}</li>{/if}
						{#each errors as d, i (i)}<li><code>{d.code}</code> {d.message} <span class="muted">{d.at ?? ''}</span></li>{/each}
					</ul>
				</div>
			{/if}
			{#if traceActive && checked?.model && checked.profile}
				<TraceTreeView
					model={checked.model}
					profile={checked.profile}
					comments={allComments}
					onselectitem={selectFromPlan}
					onopenplan={hasPlan ? (sid) => openPlanTab(sid) : undefined}
					onaddcomment={handleAddComment}
					oneditcomment={handleEditComment}
					onreplycomment={handleReplyComment}
					onresolvecomment={handleResolveComment}
					onreopencomment={handleReopenComment}
					ondeletecomment={handleDeleteComment}
				/>
			{:else if planActive && checked?.model && checked.profile}
				<PlanView
					model={checked.model}
					profile={checked.profile}
					comments={allComments}
					selectedId={planSelectedId}
					onselectitem={selectFromPlan}
					onspotlightstep={spotlightPlanStep}
					onstartplantour={tours.some((t) => t.generated === 'plan') ? () => switchTour(tours.find((t) => t.generated === 'plan')!.id) : undefined}
					onaddcomment={handleAddComment}
					oneditcomment={handleEditComment}
					onreplycomment={handleReplyComment}
					onresolvecomment={handleResolveComment}
					onreopencomment={handleReopenComment}
					ondeletecomment={handleDeleteComment}
				/>
			{:else if activeSequence && seqDiagram}
				<SequenceCanvas
					bind:this={seqCanvas}
					bind:zoom
					diagram={seqDiagram}
					highlight={seqHighlight}
					selected={seqSelected}
					stage={compact ? stage : undefined}
					ontogglecollapse={toggleSeqContainerCollapse}
					onusercamera={() => (readerMoved = true)}
					onselect={(id) => {
						seqSelected = id;
						if (id) {
							commentsOpen = false;
							rightCollapsed = false;
						}
					}}
				/>
			{:else if diagram}
				<DiagramCanvas
					bind:this={canvas}
					bind:zoom
					{diagram}
					{emphasis}
					selected={filter.selected}
					path={filter.path ?? []}
					{flowOverlay}
					{planOverlay}
					openCommentCounts={openCommentMap}
					stage={compact ? stage : undefined}
					ontogglecollapse={toggleContainerCollapse}
					onusercamera={() => (readerMoved = true)}
					onhover={(id) => (filter = { ...filter, hover: id })}
					onselect={(id) => {
						if (id !== filter.selected) touched();
						picked = !!id;
						if (id) {
							commentsOpen = false;
							rightCollapsed = false;
						}
						filter = { ...filter, selected: id, hover: undefined };
					}}
				/>
				{#if flowState && compiledFlow && checked?.model && checked.profile}
					{#if flowSeqDiagram && flowSeqMode !== 'closed' && (compact || flowSeqMode !== 'docked')}
						<SequenceWindow
							diagram={flowSeqDiagram}
							compiled={compiledFlow}
							frameIndex={flowState.frameIndex}
							progress={flowProgress}
							mode={compact ? 'floating' : flowSeqMode}
							renderMode={flowSeqRenderMode}
							{compact}
							activeKeys={flowActiveKeys}
							branchChoices={flowState.branchChoices}
							crossHighlightElementId={filter.hover ?? filter.selected}
							stepLabel={compiledFlow.frames.length ? `${flowState.frameIndex + 1} / ${compiledFlow.frames.length}` : ''}
							onselectmessage={jumpToSequenceMessage}
							onselectparticipant={(elId) => {
								const vis = resolveVisibleC4Id(elId);
								if (vis) {
									picked = true;
									rightCollapsed = false;
									filter = { ...filter, selected: vis };
								}
							}}
							onhoverparticipant={(elId) => (flowHoveredParticipant = elId)}
							onbranch={(blockKey, branchIndex) => {
								if (!flowState) return;
								flowState = {
									...flowState,
									playing: false,
									frameIndex: 0,
									branchChoices: { ...flowState.branchChoices, [blockKey]: branchIndex }
								};
							}}
							onmode={(next) => setFlowSeqMode(next)}
							onrendermode={(next) => (flowSeqRenderMode = next)}
							onexpandtab={() => flowState && openSequenceTab(flowState.sequenceId)}
							onclose={() => setFlowSeqMode('closed')}
						/>
					{/if}
					<FlowPlayer
						{sequences}
						compiled={compiledFlow}
						state={flowState}
						model={checked.model}
						profile={checked.profile}
						{compact}
						seqWindowOpen={flowSeqMode !== 'closed'}
						onselectsequence={(id) => startFlow(id)}
						ontoggleplay={() => {
							if (!flowState || !compiledFlow) return;
							const atEnd = flowState.frameIndex >= compiledFlow.frames.length - 1;
							flowState = {
								...flowState,
								frameIndex: atEnd && !flowState.playing ? 0 : flowState.frameIndex,
								playing: !flowState.playing
							};
						}}
						onstep={(delta) => {
							if (!flowState || !compiledFlow) return;
							flowState = {
								...flowState,
								playing: false,
								frameIndex: clampFrame(flowState.frameIndex + delta, compiledFlow.frames.length)
							};
						}}
						ongoto={(index) => {
							if (!flowState || !compiledFlow) return;
							flowState = {
								...flowState,
								playing: false,
								frameIndex: clampFrame(index, compiledFlow.frames.length)
							};
						}}
						onbranch={(blockKey, branchIndex) => {
							if (!flowState) return;
							flowState = {
								...flowState,
								playing: false,
								frameIndex: 0,
								branchChoices: { ...flowState.branchChoices, [blockKey]: branchIndex }
							};
						}}
						onspeed={(speed) => {
							if (!flowState) return;
							flowState = { ...flowState, speed };
						}}
						ontogglefollow={() => {
							if (!flowState) return;
							readerMoved = false;
							flowState = { ...flowState, followCamera: !flowState.followCamera };
						}}
						ontoggleseqwindow={() => {
							setFlowSeqMode(flowSeqMode === 'closed' ? (compact ? 'floating' : 'docked') : 'closed');
						}}
						onopensequence={(id) => openSequenceTab(id)}
						onclose={stopFlow}
					/>
				{/if}
			{:else if !errors.length && !error}
				<p class="empty">Drop a model JSON (and optionally a profile JSON) here, or pick an example.</p>
			{/if}
			{#if !compact && !planActive && !traceActive && (activeSequence ? !!seqDiagram : !!diagram)}
				<div
					class="canvas-hud"
					class:with-flow={!!flowState && !!compiledFlow && !activeSequence}
					role="toolbar"
					aria-label="Canvas controls"
				>
					{#if !activeSequence}
						{#if hasCollapsible}
							<div class="hud-group" role="group" aria-label="Container collapse controls">
								<button onclick={collapseAllContainers} disabled={allCollapsed} title="Collapse all containers">Collapse all</button>
								<button onclick={expandAllContainers} disabled={allExpanded} title="Expand all containers">Expand all</button>
								{#if differsFromDefault}
									<button onclick={resetContainersToDefault} title="Reset containers to view default">Reset</button>
								{/if}
							</div>
							<span class="hud-div" aria-hidden="true"></span>
						{/if}
						<div class="hud-group" role="group" aria-label="Canvas filters">
							<button
								type="button"
								class="hud-pill"
								class:on={filter.onlyChanges}
								aria-pressed={filter.onlyChanges}
								onclick={() => {
									touched();
									filter = { ...filter, onlyChanges: !filter.onlyChanges };
								}}
								title="Dim unchanged elements and edges"
							>Only changes</button>
							{#if filter.highlight.length}
								<button
									type="button"
									class="hud-pill clear"
									onclick={() => {
										touched();
										filter = { ...filter, highlight: [] };
									}}
								>Clear highlight</button>
							{/if}
						</div>
						<span class="hud-div" aria-hidden="true"></span>
					{:else}
						{#if hasSeqCollapsible}
							<div class="hud-group" role="group" aria-label="Sequence container collapse controls">
								<button onclick={collapseAllSeqContainers} disabled={allSeqCollapsed} title="Collapse all container lifelines">Collapse all</button>
								<button onclick={expandAllSeqContainers} disabled={allSeqExpanded} title="Expand all container lifelines">Expand all</button>
								{#if seqDiffersFromDefault}
									<button onclick={resetSeqContainersToDefault} title="Reset sequence containers to default">Reset</button>
								{/if}
							</div>
							<span class="hud-div" aria-hidden="true"></span>
						{/if}
						{#if seqHighlight.length}
							<div class="hud-group" role="group" aria-label="Sequence filters">
								<button type="button" class="hud-pill clear" onclick={() => (seqHighlight = [])}>Clear highlight</button>
							</div>
							<span class="hud-div" aria-hidden="true"></span>
						{/if}
					{/if}
					<div class="hud-zoom" role="group" aria-label="Zoom">
						<button onclick={() => (activeSequence ? seqCanvas?.zoomBy(1 / 1.25) : canvas?.zoomBy(1 / 1.25))} aria-label="Zoom out" title="Zoom out">−</button>
						<span>{Math.round(zoom * 100)}%</span>
						<button onclick={() => (activeSequence ? seqCanvas?.zoomBy(1.25) : canvas?.zoomBy(1.25))} aria-label="Zoom in" title="Zoom in">+</button>
						<button onclick={fitView} title="Fit diagram to viewport">Fit</button>
					</div>
				</div>
			{/if}
			{#if warnings.length}
				<details class="warnings">
					<summary>{warnings.length} lint warning{warnings.length > 1 ? 's' : ''}</summary>
					<ul>
						{#each warnings as d, i (i)}<li><code>{d.code}</code> {d.message}</li>{/each}
					</ul>
				</details>
			{/if}
			{#if compact}
				<div class="stage" bind:this={stage} aria-hidden="true"></div>
				{#if commentsOpen && checked?.model}
					<div class="sheet detail">
						<CommentsDrawer
							model={checked.model}
							comments={allComments}
							liveWriteBack={liveCommentsEnabled}
							saveState={commentSaveState}
							saveError={commentSaveError}
							pendingCount={pendingCommentOps.length}
							onretry={() => void flushPendingComments()}
							onnavigate={navigateToCommentTarget}
							onadd={handleAddComment}
							onedit={handleEditComment}
							onreply={handleReplyComment}
							onresolve={handleResolveComment}
							onreopen={handleReopenComment}
							ondelete={handleDeleteComment}
							ondownload={downloadModelJson}
							onclose={() => (commentsOpen = false)}
						/>
					</div>
				{:else if sheet === 'detail' && activeSequence && seqDiagram && seqSelected}
					<div class="sheet detail">
						<SequencePanel
							diagram={seqDiagram}
							id={seqSelected}
							comments={allComments}
							onselect={(next) => (seqSelected = next)}
							ontogglecollapse={toggleSeqContainerCollapse}
							onexpandcontainers={expandSeqContainers}
							onaddcomment={handleAddComment}
							oneditcomment={handleEditComment}
							onreplycomment={handleReplyComment}
							onresolvecomment={handleResolveComment}
							onreopencomment={handleReopenComment}
							ondeletecomment={handleDeleteComment}
						/>
					</div>
				{:else if sheet === 'detail' && diagram && filter.selected}
					<div class="sheet detail">{@render details(diagram, filter.selected)}</div>
				{:else if active && tourState}
					{#if card === 'open'}
						<div class="sheet">{@render tourCard(active, tourState, true)}</div>
					{:else if card === 'collapsed'}
						<div class="sheet mini" role="group" aria-label="Tour step">
							<button class="crumb" title="Show the step card" onclick={showCard}>▴ {tourState.index + 1} / {active.tour.steps.length} · {active.step.title}</button>
							<button onclick={() => stepBy(-1)} disabled={tourState.index === 0} aria-label="Previous step">←</button>
							<button onclick={() => stepBy(1)} disabled={tourState.index === active.tour.steps.length - 1} aria-label="Next step">→</button>
							<button onclick={() => (card = 'hidden')}>Hide</button>
						</div>
					{:else}
						<button class="show-card" title="Show the step card" onclick={showCard}>▴ {tourState.index + 1} / {active.tour.steps.length}</button>
					{/if}
				{:else if sheet === 'notes' && diagram}
					<div class="sheet notes-sheet">
						<button class="notes-toggle" aria-expanded={notesOpen} onclick={() => (notesOpen = !notesOpen)}>Notes · {diagram.notes.length} {notesOpen ? '▾' : '▴'}</button>
						{#if notesOpen}
							<div class="notes">
								<h3>Notes</h3>
								{@render noteList(diagram.notes)}
							</div>
						{/if}
					</div>
				{/if}
			{/if}
		</main>
		{#if !compact && !activeSequence && flowState && compiledFlow && flowSeqDiagram && flowSeqMode === 'docked'}
			<SequenceWindow
				diagram={flowSeqDiagram}
				compiled={compiledFlow}
				frameIndex={flowState.frameIndex}
				progress={flowProgress}
				mode="docked"
				renderMode={flowSeqRenderMode}
				activeKeys={flowActiveKeys}
				branchChoices={flowState.branchChoices}
				crossHighlightElementId={filter.hover ?? filter.selected}
				stepLabel={compiledFlow.frames.length ? `${flowState.frameIndex + 1} / ${compiledFlow.frames.length}` : ''}
				onselectmessage={jumpToSequenceMessage}
				onselectparticipant={(elId) => {
					const vis = resolveVisibleC4Id(elId);
					if (vis) {
						picked = true;
						rightCollapsed = false;
						filter = { ...filter, selected: vis };
					}
				}}
				onhoverparticipant={(elId) => (flowHoveredParticipant = elId)}
				onbranch={(blockKey, branchIndex) => {
					if (!flowState) return;
					flowState = {
						...flowState,
						playing: false,
						frameIndex: 0,
						branchChoices: { ...flowState.branchChoices, [blockKey]: branchIndex }
					};
				}}
				onmode={(next) => setFlowSeqMode(next)}
				onrendermode={(next) => (flowSeqRenderMode = next)}
				onexpandtab={() => flowState && openSequenceTab(flowState.sequenceId)}
				onclose={() => setFlowSeqMode('closed')}
			/>
		{/if}
		{#if !compact && !rightCollapsed && hasRightContent}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
			<div
				class="rail-resizer right-resizer"
				class:active={resizingSide === 'right'}
				role="separator"
				aria-orientation="vertical"
				aria-label="Resize right panel"
				aria-valuemin={SIDEBAR_SPECS.right.minWidth}
				aria-valuemax={sidebarWidths.rightMax}
				aria-valuenow={sidebarWidths.right}
				tabindex="0"
				title="Drag to resize right panel (double-click to reset)"
				onpointerdown={(e) => startSidebarResize('right', e)}
				ondblclick={() => resetSidebarWidth('right')}
				onkeydown={(e) => onResizerKey('right', e)}
			></div>
			<div class="right" style:width="{sidebarWidths.right}px">
				<button
					class="rail-collapse right-collapse"
					aria-label="Collapse right panel"
					title="Collapse panel (])"
					onclick={() => (rightCollapsed = true)}
				>›</button>
				{#if commentsOpen && checked?.model}
					<CommentsDrawer
						model={checked.model}
						comments={allComments}
						liveWriteBack={liveCommentsEnabled}
						saveState={commentSaveState}
						saveError={commentSaveError}
						pendingCount={pendingCommentOps.length}
						onretry={() => void flushPendingComments()}
						onnavigate={navigateToCommentTarget}
						onadd={handleAddComment}
						onedit={handleEditComment}
						onreply={handleReplyComment}
						onresolve={handleResolveComment}
						onreopen={handleReopenComment}
						ondelete={handleDeleteComment}
						ondownload={downloadModelJson}
						onclose={() => (commentsOpen = false)}
					/>
				{:else if activeSequence && seqDiagram && seqSelected}
					<SequencePanel
						diagram={seqDiagram}
						id={seqSelected}
						comments={allComments}
						onselect={(next) => (seqSelected = next)}
						ontogglecollapse={toggleSeqContainerCollapse}
						onexpandcontainers={expandSeqContainers}
						onaddcomment={handleAddComment}
						oneditcomment={handleEditComment}
						onreplycomment={handleReplyComment}
						onresolvecomment={handleResolveComment}
						onreopencomment={handleReopenComment}
						ondeletecomment={handleDeleteComment}
					/>
				{:else if active && tourState}
					{@render tourCard(active, tourState, false)}
					{#if diagram && filter.selected}{@render details(diagram, filter.selected)}{/if}
				{:else if diagram && filter.selected}
					{@render details(diagram, filter.selected)}
				{:else if diagram?.notes.length}
					<div class="notes">
						<h3>Notes</h3>
						{@render noteList(diagram.notes)}
					</div>
				{/if}
			</div>
		{/if}
	</div>
</div>

<style>
	.viewer {
		display: flex;
		flex-direction: column;
		/* dvh: the height on screen, under no browser bar (where it is the same as vh) */
		height: 100vh;
		height: 100dvh;
		font-family: 'Noto Sans', system-ui, sans-serif;
		color: #0f172a;
		background: #fff;
	}
	.viewer.dragging {
		outline: 3px dashed #6366f1;
		outline-offset: -6px;
	}
	.viewer.resizing {
		user-select: none;
		cursor: col-resize;
	}
	.bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 7px 12px;
		border-bottom: 1px solid #e2e8f0;
		font-size: 13px;
		background: #fff;
	}
	.viewer.compact .bar {
		flex-wrap: wrap;
		justify-content: flex-start;
	}
	.bar-left,
	.bar-center,
	.bar-right {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}
	.bar-left {
		flex: 1 1 0;
	}
	.bar-center {
		flex: 0 1 auto;
		justify-content: center;
	}
	.bar-right {
		flex: 1 1 0;
		justify-content: flex-end;
	}
	.brand {
		font-size: 15px;
		letter-spacing: -0.01em;
		flex: none;
	}
	.file-menu-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		max-width: 240px;
		border-color: #e2e8f0;
		background: #f8fafc;
		color: #334155;
		font-weight: 500;
	}
	.file-menu-btn:hover {
		background: #f1f5f9;
		border-color: #cbd5e1;
		color: #0f172a;
	}
	.src-label {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.tab-trigger {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	.tab-trigger.active {
		background: #0f172a;
		border-color: #0f172a;
		color: #fff;
	}
	.popover-left {
		right: auto;
		left: 0;
	}
	.file-popover,
	.seq-popover {
		width: 270px;
	}
	.sr-file-input {
		display: none;
	}
	.pop-item:disabled {
		opacity: 0.45;
		cursor: default;
	}
	.pop-item:disabled:hover {
		background: transparent;
	}
	.canvas-hud {
		position: absolute;
		right: 14px;
		bottom: 14px;
		z-index: 6;
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 4px 6px;
		background: rgba(255, 255, 255, 0.92);
		backdrop-filter: blur(8px);
		border: 1px solid #cbd5e1;
		border-radius: 9px;
		box-shadow: 0 4px 16px rgba(15, 23, 42, 0.09);
		font-size: 12px;
	}
	.canvas-hud.with-flow {
		top: 12px;
		left: 50%;
		right: auto;
		bottom: auto;
		transform: translateX(-50%);
	}
	.hud-group {
		display: inline-flex;
		align-items: center;
		gap: 3px;
	}
	.hud-group button,
	.hud-zoom button {
		padding: 3px 8px;
		font-size: 12px;
		border-color: #e2e8f0;
		background: transparent;
		color: #334155;
		border-radius: 5px;
	}
	.hud-group button:hover:not(:disabled),
	.hud-zoom button:hover:not(:disabled) {
		background: #f1f5f9;
		border-color: #cbd5e1;
		color: #0f172a;
	}
	.hud-group button:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.hud-pill.on {
		background: #eff6ff;
		border-color: #93c5fd;
		color: #1d4ed8;
		font-weight: 600;
	}
	.hud-pill.clear {
		border-color: #fde68a;
		background: #fffbeb;
		color: #92400e;
		font-weight: 600;
	}
	.hud-div {
		width: 1px;
		height: 16px;
		background: #e2e8f0;
		flex: none;
	}
	.hud-zoom {
		display: inline-flex;
		align-items: center;
		gap: 2px;
	}
	.hud-zoom span {
		min-width: 38px;
		text-align: center;
		font-size: 11.5px;
		font-weight: 600;
		color: #475569;
		font-variant-numeric: tabular-nums;
	}
	.tour-btn {
		border-color: #2563eb;
		color: #1d4ed8;
		font-weight: 600;
	}
	.tour-btn.on {
		background: #2563eb;
		color: #fff;
	}
	.flow-btn {
		border-color: #0f766e;
		color: #0f766e;
		font-weight: 600;
	}
	.flow-btn.on {
		background: #0f766e;
		color: #fff;
	}
	.comments-btn {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-weight: 600;
	}
	.popover-anchor {
		position: relative;
		display: inline-flex;
		align-items: center;
	}
	.caret {
		font-size: 10px;
		opacity: 0.8;
		margin-left: 2px;
	}
	.popover {
		position: absolute;
		top: calc(100% + 6px);
		right: 0;
		z-index: 60;
		min-width: 240px;
		max-width: 340px;
		max-height: min(72vh, 460px);
		overflow-y: auto;
		padding: 6px;
		background: #fff;
		border: 1px solid #cbd5e1;
		border-radius: 8px;
		box-shadow: 0 10px 28px rgba(15, 23, 42, 0.14);
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.tours-popover {
		width: 300px;
	}
	.pop-heading {
		font-size: 10px;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #64748b;
		padding: 6px 8px 3px;
	}
	.pop-div {
		height: 1px;
		background: #e2e8f0;
		margin: 4px 2px;
	}
	.pop-item {
		width: 100%;
		border: 0;
		background: transparent;
		text-align: left;
		padding: 7px 9px;
		border-radius: 6px;
		font: inherit;
		font-size: 12.5px;
		color: #0f172a;
		cursor: pointer;
		display: flex;
		flex-direction: column;
		gap: 3px;
	}
	.pop-item:hover {
		background: #f1f5f9;
	}
	.pop-item.active {
		background: #eff6ff;
	}
	.pop-item.plan.active {
		background: #f0fdfa;
	}
	.pop-item.danger {
		color: #b91c1c;
		font-weight: 600;
	}
	.pop-item.danger:hover {
		background: #fef2f2;
	}
	.ti-row {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 8px;
	}
	.ti-title {
		font-size: 13px;
		font-weight: 600;
		color: #0f172a;
	}
	.ti-steps {
		flex: none;
		font-size: 11px;
		color: #64748b;
		font-weight: 500;
	}
	.ti-tags {
		display: flex;
		align-items: center;
		gap: 5px;
		flex-wrap: wrap;
	}
	.ti-aud {
		font-size: 10.5px;
		font-weight: 600;
		padding: 1px 6px;
		border-radius: 999px;
		background: #eff6ff;
		border: 1px solid #bfdbfe;
		color: #1d4ed8;
	}
	.ti-cur {
		font-size: 10.5px;
		font-weight: 700;
		color: #1d4ed8;
	}
	.ti-cur.plan {
		color: #0f766e;
	}
	.ti-summary {
		font-size: 11.5px;
		color: #64748b;
		line-height: 1.35;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.collapse-controls {
		display: inline-flex;
		align-items: center;
	}
	.collapse-controls button {
		border-radius: 0;
		margin-left: -1px;
	}
	.collapse-controls button:first-child {
		border-radius: 4px 0 0 4px;
		margin-left: 0;
	}
	.collapse-controls button:last-child {
		border-radius: 0 4px 4px 0;
	}
	.collapse-controls button:disabled {
		opacity: 0.45;
		cursor: default;
	}
	.tour-btn.plan {
		border-color: #99f6e4;
		color: #0f766e;
	}
	.tour-btn.plan.on {
		background: #0f766e;
		border-color: #0f766e;
		color: #fff;
	}
	.comments-btn.has-open {
		border-color: #f59e0b;
		background: #fffbeb;
		color: #92400e;
	}
	.comments-btn.on {
		background: #0f172a;
		border-color: #0f172a;
		color: #fff;
	}
	.cmt-badge {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 17px;
		height: 17px;
		padding: 0 5px;
		border-radius: 999px;
		background: #f59e0b;
		color: #fff;
		font-size: 11px;
		font-weight: 700;
	}
	.tab-groups {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.tab-div {
		width: 1px;
		height: 18px;
		background: #cbd5e1;
	}
	.seq-glyph {
		opacity: 0.7;
		font-size: 11px;
	}
	.src {
		color: #64748b;
		max-width: 220px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	button,
	select,
	.file {
		font: inherit;
		font-size: 12.5px;
		padding: 4px 9px;
		border: 1px solid #cbd5e1;
		border-radius: 4px;
		background: #fff;
		color: #0f172a;
		cursor: pointer;
		/* touch only: a second tap on a control is not a double-tap zoom */
		touch-action: manipulation;
	}
	.file input {
		display: none;
	}
	.tabs {
		display: flex;
	}
	.tabs button {
		border-radius: 0;
		margin-left: -1px;
	}
	.tabs button:first-child {
		border-radius: 4px 0 0 4px;
	}
	.tabs button:last-child {
		border-radius: 0 4px 4px 0;
	}
	.tabs button.active {
		background: #0f172a;
		border-color: #0f172a;
		color: #fff;
	}
	.zoom {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.zoom span {
		min-width: 42px;
		text-align: center;
		color: #475569;
	}
	.check {
		display: flex;
		gap: 4px;
		align-items: center;
	}
	.body {
		flex: 1;
		display: flex;
		min-height: 0;
	}
	.left {
		position: relative;
		width: 290px;
		flex: none;
		overflow: auto;
	}
	.rail-resizer {
		position: relative;
		flex: none;
		width: 1px;
		background: #e2e8f0;
		cursor: col-resize;
		touch-action: none;
		z-index: 6;
		transition: background 120ms ease;
	}
	.rail-resizer::before {
		content: '';
		position: absolute;
		top: 0;
		bottom: 0;
		left: -4px;
		right: -4px;
	}
	.rail-resizer:hover,
	.rail-resizer:focus-visible,
	.rail-resizer.active {
		background: #2563eb;
		outline: none;
	}
	.rail-resizer:hover::after,
	.rail-resizer:focus-visible::after,
	.rail-resizer.active::after {
		content: '';
		position: absolute;
		top: 0;
		bottom: 0;
		left: -1px;
		right: -1px;
		background: rgba(37, 99, 235, 0.28);
		pointer-events: none;
	}
	.panel-toggle {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 4px 6px;
		color: #475569;
	}
	.panel-toggle.active {
		color: #0f172a;
		background: #f8fafc;
	}
	.rail-collapse {
		position: sticky;
		top: 6px;
		float: right;
		margin: 6px 6px 0 0;
		z-index: 3;
		width: 22px;
		height: 22px;
		padding: 0;
		line-height: 1;
		font-size: 15px;
		color: #64748b;
		background: rgba(255, 255, 255, 0.92);
		border: 1px solid #e2e8f0;
		border-radius: 4px;
	}
	.rail-collapse:hover {
		color: #0f172a;
		border-color: #cbd5e1;
	}
	.right-collapse {
		float: left;
		margin: 6px 0 0 6px;
	}
	.rail-expand {
		position: absolute;
		top: 10px;
		z-index: 7;
		width: 24px;
		height: 32px;
		padding: 0;
		line-height: 1;
		font-size: 16px;
		color: #475569;
		background: rgba(255, 255, 255, 0.95);
		border: 1px solid #cbd5e1;
		box-shadow: 0 2px 8px rgba(15, 23, 42, 0.08);
	}
	.rail-expand:hover {
		color: #0f172a;
		background: #f8fafc;
	}
	.left-expand {
		left: 0;
		border-left: 0;
		border-radius: 0 5px 5px 0;
	}
	.right-expand {
		right: 0;
		border-right: 0;
		border-radius: 5px 0 0 5px;
	}
	.title {
		padding: 14px 14px 0;
	}
	.title h1 {
		font-size: 16px;
		margin: 0 0 4px;
	}
	.title p {
		margin: 0;
		font-size: 12.5px;
		color: #64748b;
	}
	.focus {
		margin: 12px 14px 0;
		padding: 8px 10px 8px 12px;
		border-left: 4px solid #0f172a;
		background: #f8fafc;
		font-size: 12.5px;
	}
	.focus h3,
	.notes h3 {
		margin: 0 0 4px;
		font-size: 10.5px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #475569;
	}
	.focus ul {
		margin: 0;
		padding-left: 16px;
	}
	.canvas {
		flex: 1;
		min-width: 0;
		position: relative;
	}
	.right {
		position: relative;
		width: 340px;
		flex: none;
		overflow: auto;
	}
	.notes {
		padding: 14px;
	}
	.note {
		display: block;
		box-sizing: border-box;
		width: 100%;
		text-align: left;
		margin-bottom: 8px;
		padding: 8px 10px;
		font-size: 12.5px;
		line-height: 1.45;
	}
	.note.risk {
		border: 1.5px solid #334155;
	}
	.note .text {
		display: block;
		color: #334155;
		margin-top: 2px;
	}
	.disc {
		display: inline-grid;
		place-items: center;
		width: 18px;
		height: 18px;
		border-radius: 50%;
		background: #0f172a;
		color: #fff;
		font-size: 10.5px;
		font-weight: 700;
		margin-right: 6px;
	}
	.save-banner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
		padding: 6px 14px;
		background: #fef2f2;
		border-bottom: 1.5px solid #dc2626;
		color: #991b1b;
		font-size: 12.5px;
	}
	.save-err-detail {
		margin-left: 6px;
		font-size: 11.5px;
		color: #7f1d1d;
	}
	.save-banner-actions {
		display: flex;
		gap: 6px;
		flex: none;
	}
	.save-banner-actions button {
		font: inherit;
		font-size: 11.5px;
		font-weight: 600;
		padding: 2px 8px;
		border: 1px solid #dc2626;
		border-radius: 4px;
		background: #fff;
		color: #991b1b;
		cursor: pointer;
	}
	.save-banner-actions button:hover:not(:disabled) {
		background: #fee2e2;
	}
	.save-banner-actions button:disabled {
		opacity: 0.55;
		cursor: default;
	}
	.errors {
		margin: 16px;
		padding: 10px 14px;
		border: 1.5px solid #be123c;
		color: #881337;
		font-size: 13px;
	}
	.warnings {
		position: absolute;
		left: 12px;
		bottom: 12px;
		max-width: 42%;
		z-index: 6;
		background: rgba(255, 255, 255, 0.94);
		border: 1px solid #e2e8f0;
		border-radius: 6px;
		padding: 4px 10px;
		font-size: 12px;
	}
	.empty {
		padding: 40px;
		color: #64748b;
	}
	.muted {
		color: #64748b;
	}

	/* Compact (DECISIONS 64): the columns float over the diagram, one sheet at a time. */
	.viewer.compact .bar {
		position: relative;
		gap: 6px;
		padding: 6px 8px;
	}
	.viewer.compact .bar button,
	.viewer.compact .bar select {
		min-height: 36px;
		padding: 6px 10px;
		font-size: 13px;
	}
	.viewer.compact .bar .icon {
		position: relative;
		width: 36px;
		padding: 0;
		line-height: 1;
	}
	.viewer.compact .bar .icon[aria-expanded='true'] {
		background: #e0e7ff;
		border-color: #6366f1;
	}
	.viewer.compact .bar .icon.active::after {
		content: '';
		position: absolute;
		top: 4px;
		right: 4px;
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: #2563eb;
	}
	/* The model name takes what is left: little enough that the controls stay on one row at 360px. */
	.viewer.compact .src {
		flex: 1 1 3rem;
		min-width: 0;
		max-width: none;
	}
	.viewer.compact .bar .zoom button {
		padding: 6px 8px;
	}
	.viewer.compact .bar .zoom span {
		min-width: 38px;
	}
	.viewer.compact .menu {
		position: absolute;
		top: calc(100% + 4px);
		right: 8px;
		z-index: 20;
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 6px;
		min-width: 240px;
		padding: 6px;
		background: #fff;
		border: 1px solid #cbd5e1;
		border-radius: 6px;
		box-shadow: 0 8px 24px rgba(15, 23, 42, 0.18);
	}
	.viewer.compact .bar .menu > * {
		min-height: 40px;
	}
	.viewer.compact .menu .file {
		display: flex;
		align-items: center;
	}
	.viewer.compact .menu .check {
		padding: 8px 10px;
	}
	.viewer.compact .tabs {
		flex: 1 1 10rem;
		min-width: 0;
		overflow-x: auto;
		overscroll-behavior-x: contain;
	}
	.viewer.compact .body {
		position: relative;
	}
	.viewer.compact .left.floating {
		position: absolute;
		top: 8px;
		left: 8px;
		z-index: 10;
		width: min(360px, calc(100% - 16px));
		max-height: calc(100% - 16px);
		overflow: auto;
		overscroll-behavior: contain;
		background: #fff;
		border: 1px solid #e2e8f0;
		border-radius: 10px;
		box-shadow: 0 8px 24px rgba(15, 23, 42, 0.18);
		--legend-row: 36px;
	}
	/* Stays in reach while the panel scrolls; the title keeps clear of it. */
	.viewer.compact .left.floating .close {
		position: sticky;
		top: 4px;
		float: right;
		z-index: 1;
		box-sizing: border-box;
		display: grid;
		place-items: center;
		min-width: 44px;
		min-height: 44px;
		margin: 0 4px -44px 0;
		padding: 0;
		border: 0;
		font-size: 22px;
		line-height: 1;
	}
	.viewer.compact .left.floating .title {
		padding-right: 56px;
	}
	.viewer.compact .canvas {
		display: flex;
		flex-direction: column;
	}
	.viewer.compact .canvas > .errors,
	.viewer.compact .canvas > .empty {
		position: absolute;
		z-index: 3;
	}
	.viewer.compact .canvas > .empty {
		margin: 0;
	}
	.viewer.compact .warnings {
		top: 8px;
		right: 8px;
		bottom: auto;
		left: auto;
		z-index: 2;
		max-width: calc(100% - 16px);
	}
	/* The diagram shows through; touches on the canvas go to it. */
	.viewer.compact .stage {
		flex: 1;
		min-height: 0;
		pointer-events: none;
	}
	/* The one sheet: the step card, what the reader picked, or the notes. */
	.viewer.compact .sheet {
		position: relative;
		z-index: 1;
		flex: none;
		min-height: 0;
		max-height: 55%;
		overflow: auto;
		overscroll-behavior: contain;
		background: #fff;
		border-top: 1px solid #e2e8f0;
		border-radius: 16px 16px 0 0;
		box-shadow: 0 -8px 24px rgba(15, 23, 42, 0.14);
	}
	.viewer.compact .sheet.detail {
		--close-pad: 10px;
	}
	.viewer.compact .notes-toggle {
		display: block;
		width: 100%;
		min-height: 44px;
		border: 0;
		border-radius: 0;
		text-align: left;
		font-weight: 600;
	}
	.viewer.compact .mini {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 4px 6px 4px 4px;
		background: #f8fbff;
	}
	.viewer.compact .mini button {
		min-height: 32px;
		padding: 4px 10px;
	}
	.viewer.compact .mini .crumb {
		flex: 1;
		min-width: 0;
		text-align: left;
		font-weight: 600;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.viewer.compact .show-card {
		position: absolute;
		right: 10px;
		bottom: 10px;
		z-index: 2;
		min-height: 36px;
		padding: 6px 12px;
		border-color: #2563eb;
		color: #1d4ed8;
		font-weight: 600;
		box-shadow: 0 4px 14px rgba(15, 23, 42, 0.2);
	}
	@media (min-width: 560px) {
		/* On its side the phone is wide enough for the sheet to float in a corner over the diagram, and
		 a step frames the room left beside it rather than the room above it. */
		.viewer.compact .sheet {
			position: absolute;
			right: 10px;
			bottom: 10px;
			width: min(480px, 56%);
			max-height: calc(100% - 20px);
			border: 1px solid #e2e8f0;
			border-radius: 12px;
			box-shadow: 0 8px 24px rgba(15, 23, 42, 0.18);
		}
		.viewer.compact .canvas:is([data-sheet='open'], [data-sheet='detail'], [data-sheet='notes']) .stage {
			flex: none;
			width: calc(100% - min(480px, 56%) - 20px);
			height: calc(100% - 10px);
		}
		.viewer.compact .canvas:is([data-sheet='collapsed'], [data-sheet='notes-closed']) .stage {
			flex: none;
			height: calc(100% - 66px);
		}
	}
</style>
