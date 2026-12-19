// docent public API. Everything here is DOM-free and runs in Node and the browser.
export type * from './model/types.js';
export { modelSchema, profileSchema } from './model/schema.js';
export { validateModel, validateModelSchema, validateProfileSchema, type Diagnostic } from './model/validate.js';
export { defaultProfile } from './profile/default.js';
export { resolveProfile } from './profile/resolve.js';
export type * from './layout/types.js';
export { ElkLayoutEngine, type ElkEngineOptions } from './layout/elk.js';
export { renderView, type RenderOptions, type RenderResult } from './render/page.js';
export { buildScene, type Scene, type SceneNode, type SceneOptions, type EdgeBundle, type CollapsedSummary, type SceneChangeStyle } from './render/scene.js';
export { measure, wrap, truncate, FONT_FAMILY } from './text/measure.js';
export { ICON_NAMES } from './render/icons.js';
export { check, type CheckResult } from './api.js';
export { buildDiagram, diagramBodySvg, layoutScore, type Diagram, type DiagramItem, type DiagramEdge, type DiagramNote, type DiagramOptions } from './render/diagram.js';
export { buildLegend, renderLegendSvg, type Legend, type LegendItem, type LegendSection } from './render/legend.js';
export { placeLabels } from './render/labels.js';
export { renderAppendix, requirementsCard } from './render/page.js';
export * from './viewer/state.js';
export { validateTours, tourCoverage, toursCoverage, unionTourCoverage, stepCovers, stepLit, type TourCoverage, type UnionTourCoverage, type CoverageItem } from './model/tours.js';
export {
	REQUIREMENTS_STEP_ID,
	REQUIREMENT_KINDS,
	REQUIREMENT_KIND_ORDER,
	requirementKind,
	isDerived,
	requirementPersistence,
	isDurable,
	requirementChangeStyle,
	isDurableMutation,
	durableRequirements,
	planRequirements,
	durableMutations,
	durableBadgeLabel,
	mustBeAddressed,
	groupRequirements,
	groupRequirementsForReview,
	detailLines,
	requirementLine,
	requirementParents,
	requirementAncestry,
	requirementsIntro,
	requirementsMarkdown,
	requirementsStep,
	tourIncludesRequirementsStep,
	reviewTours,
	stepRequirements,
	unaddressedRequirements,
	satisfiedBy,
	buildRequirementsManifest,
	formatRequirementsManifestMarkdown,
	type RequirementChangeStyle,
	type ReviewRequirementGroup,
	type RequirementTraceEntry,
	type RequirementsManifest
} from './model/requirements.js';
export {
	PLAN_OVERVIEW_STEP_ID,
	PLAN_SHIP_STEP_ID,
	PLAN_TOUR_ID,
	computePlanWaves,
	stepDiagramSpotlight,
	planOverviewMarkdown,
	planShipMarkdown,
	planStepBuildState,
	planStepMarkdown,
	planTour,
	testSpotlightIds,
	stepsForItem,
	testsForTarget,
	approvedChangeTargets,
	planCoverage,
	testCoverage,
	validatePlan,
	planArtifactById,
	planTestById,
	planGateById,
	planStepById,
	type PlanBuildState,
	type PlanWave,
	type PlanWaveResult,
	type ApprovedChangeTarget,
	type PlanCoverageItem,
	type PlanCoverageReport,
	type TestCoverageReport
} from './model/plan.js';
export {
	isCategoryVerifiable,
	requirementCategoryRank,
	requirementChildrenMap,
	findRequirementCycles,
	normalizeTestStep,
	computeTransitivelyVerified,
	buildRequirementTraceTree,
	buildTestManifest,
	formatTestManifestMarkdown,
	TEST_LAYER_ORDER,
	TEST_LAYER_LABELS,
	type TraceCoverageStatus,
	type TraceTreeNode,
	type TraceLevelGroup,
	type RequirementTraceTree,
	type TestVerifiedTarget,
	type TestManifestEntry,
	type TestManifest
} from './model/trace.js';
export {
	COMMENT_TARGET_KINDS,
	commentTargetKey,
	parseCommentTarget,
	resolveCommentTarget,
	validateComments,
	openComments,
	resolvedComments,
	commentsForTarget,
	openCommentCounts,
	nextCommentId,
	addComment,
	editComment,
	replyToComment,
	resolveComment,
	reopenComment,
	deleteComment,
	isCommentOp,
	applyCommentOp,
	applyCommentOps,
	enqueueCommentOp,
	remapCommentOpIds,
	formatCommentsMarkdown,
	type CommentOp,
	type ResolvedCommentTarget
} from './model/comments.js';
export {
	validateSequences,
	resolveMessage,
	resolveParticipants,
	sequenceTargetView,
	collapsibleSequenceContainers,
	resolveSequenceCollapsed,
	isSequenceBlock,
	isSequenceMessage,
	isSequenceNote,
	walkSequenceItems,
	type ResolvedMessage,
	type SequenceDiagnostic
} from './model/sequences.js';
export {
	elementAncestors,
	visibleAncestor,
	collapsibleContainers,
	resolveCollapseSpec,
	resolveViewCollapsed,
	resolveTourStepCollapsed,
	containerDescendants,
	sameIdSet
} from './model/collapse.js';
export {
	buildSequenceDiagram,
	renderSequence,
	renderSequenceAppendix,
	sequenceBodySvg,
	type SequenceActivation,
	type SequenceBranchPath,
	type SequenceDiagram,
	type SequenceGroupBand,
	type SequenceInternalStep,
	type SequenceInternalSummary,
	type SequencePageResult,
	type SequenceParticipant,
	type SequenceRenderOptions,
	type SequenceRenderedBlock,
	type SequenceRenderedMessage,
	type SequenceRenderedNote
} from './render/sequence.js';
export {
	FLOW_SPEEDS,
	compilePlayback,
	flowSpotlight,
	visitedEdgeBadges,
	initialFlowState,
	clampFrame,
	nextSpeed,
	frameDurationMs,
	type CompiledPlayback,
	type FlowSpeed,
	type FlowState,
	type PlaybackAltGroup,
	type PlaybackContextTag,
	type PlaybackFrame,
	type PlaybackHop,
	type PlaybackOffView,
	type VisitedEdgeBadge
} from './viewer/sequence-player.js';
export {
	buildSequenceTimeline,
	computeAccordionLayout,
	type AccordionColumn,
	type AccordionGroupLayout,
	type AccordionLayout,
	type AccordionRole,
	type SequenceTimeline,
	type TimelineBlockDividerRow,
	type TimelineBlockHeaderRow,
	type TimelineGroupSpan,
	type TimelineItemState,
	type TimelineMessageRow,
	type TimelineNoteRow,
	type TimelineParticipant,
	type TimelineRow
} from './viewer/sequence-timeline.js';
export { exportTour, exportToursIndex, type TourExport, type TourExportOptions, type ToursIndexExport } from './render/tour-export.js';
export { diffModels, filterDiff, describeField, ASPECT_NAMES, type Aspect, type Difference, type FieldDifference, type ModelDiff, type ItemKind, type DeltaKind } from './model/diff.js';
export { differenceModel, DIFFERENCE_TOUR } from './model/diff-tour.js';
