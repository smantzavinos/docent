import type { Profile } from '../model/types.js';

/**
 * The generic docent default profile. Projects extend it (`"extends": "default"`)
 * and add their own pattern catalog, kinds and notation.
 */
export const defaultProfile: Profile = {
	profileVersion: 0,
	id: 'default',
	title: 'docent default',
	elementKinds: {
		system: { label: 'System', icon: 'system', category: 'container' },
		container: { label: 'Container', icon: 'container', category: 'container' },
		component: { label: 'Component', icon: 'component', parents: ['container', 'system', 'component'], category: 'code' },
		data: { label: 'Data', icon: 'table', category: 'data' },
		store: { label: 'Data store', icon: 'store', category: 'container' },
		external: { label: 'External system', icon: 'external' },
		person: { label: 'Person', icon: 'person' },
		library: { label: 'Library', role: 'library', icon: 'library' },
		product: { label: 'Product concept', icon: 'concept', area: 'product', category: 'product' },
		version: { label: 'Version', icon: 'version', area: 'product', category: 'product' },
		configuration: { label: 'Configuration', icon: 'configuration', area: 'system', category: 'product' },
		page: { label: 'Page', icon: 'page', area: 'product', category: 'product' }
	},
	patternFamilies: {
		web: { label: 'Web', icon: 'page', colour: '#2563eb' },
		api: { label: 'API', icon: 'gear', colour: '#7c3aed' },
		data: { label: 'Data', icon: 'table', colour: '#0f766e' },
		security: { label: 'Security', icon: 'guard', colour: '#be185d' },
		integration: { label: 'Integration', icon: 'link', colour: '#0369a1' }
	},
	patterns: {
		'web/page': { label: 'page', family: 'web', icon: 'page' },
		'web/form-action': { label: 'form action', family: 'web', icon: 'route' },
		'api/read-query': { label: 'read query', family: 'api', icon: 'query' },
		'api/mutation': { label: 'mutation', family: 'api', icon: 'mutation' },
		'api/guard': { label: 'access guard', family: 'security', icon: 'guard' },
		'data/table': { label: 'table', family: 'data', icon: 'table' },
		'data/join-table': { label: 'join table', family: 'data', icon: 'join' },
		'data/secret': { label: 'deployment secret', family: 'security', icon: 'secret' }
	},
	relationshipKinds: {
		calls: { label: 'calls', category: 'runtime', arrow: 'filled' },
		subscribes: { label: 'subscribes (live)', category: 'runtime', arrow: 'open' },
		submits: { label: 'submits', category: 'runtime', arrow: 'filled' },
		uses: { label: 'uses', category: 'runtime', arrow: 'filled' },
		composes: { label: 'composes', category: 'runtime', arrow: 'none' },
		authorizes: { label: 'checks with', category: 'runtime', arrow: 'filled' },
		reads: { label: 'reads', category: 'data', arrow: 'filled', enforcementRequired: true },
		writes: { label: 'writes', category: 'data', arrow: 'filled', enforcementRequired: true },
		references: { label: 'references', category: 'data', arrow: 'filled', enforcementRequired: true },
		pins: { label: 'pins version', category: 'data', arrow: 'filled', enforcementRequired: true },
		'replaced-by': { label: 'replaced by', category: 'lifecycle', arrow: 'open', line: 'long-dash' },
		provides: { label: 'provides', category: 'reference', arrow: 'filled', colour: '#b45309' },
		requires: { label: 'requires', category: 'reference', arrow: 'filled', colour: '#b45309' },
		'created-from': { label: 'created from', category: 'reference', arrow: 'filled', colour: '#2563eb' },
		'traces-to': { label: 'traces to', category: 'trace', arrow: 'filled', colour: '#7c3aed' },
		selects: { label: 'selects', category: 'reference', arrow: 'diamond', line: 'dashed', colour: '#475569' }
	},
	enforcement: {
		platform: {
			label: 'platform enforces',
			description: 'A bad state is rejected by the platform (type, constraint, transaction).',
			colour: '#059669',
			line: 'solid'
		},
		'platform-correlated': {
			label: 'platform enforces the pair',
			colour: '#059669',
			line: 'double'
		},
		'our-code': {
			label: 'our code enforces',
			description: 'Holds only if every write path calls the check.',
			colour: '#b45309',
			line: 'dashed'
		},
		nothing: {
			label: 'nothing enforces',
			description: 'Correctness rests on convention.',
			colour: '#be123c',
			line: 'dotted'
		},
		derived: { label: 'derived / redundant', colour: '#94a3b8', line: 'long-dash', width: 1.25 }
	},
	changeStates: {
		new: { label: 'new', style: 'new', badge: 'NEW' },
		modified: { label: 'modified', style: 'modified', badge: 'MODIFIED' },
		reused: { label: 'reused (context)', style: 'reused' },
		removed: { label: 'removed', style: 'removed', badge: 'REMOVED' }
	},
	lifecycle: {
		draft: { label: 'draft', border: 'dashed', colour: '#d97706', fill: '#fffbeb', glyph: 'none' },
		released: { label: 'released', border: 'solid', colour: '#475569', fill: '#f1f5f9', glyph: 'lock' }
	},
	areas: {
		product: { label: 'Product model', colour: '#2563eb', fill: '#eff6ff' },
		system: { label: 'System model', colour: '#0f766e', fill: '#f0fdfa' }
	},
	views: {
		engineering: {
			label: 'Engineering',
			corners: 'sharp',
			colour: { nodes: 'pattern', edges: 'enforcement', meaning: 'Card colour = pattern · line colour = who enforces a data relationship' },
			direction: 'auto'
		},
		product: {
			label: 'Product',
			corners: 'rounded',
			colour: { nodes: 'area', edges: 'kind', meaning: 'Colour = model area and relationship kind' },
			forbidSiblingChains: true,
			direction: 'auto'
		},
		patterns: {
			label: 'Pattern map',
			corners: 'sharp',
			colour: { nodes: 'pattern', edges: 'none', meaning: 'Colour = pattern family' },
			direction: 'right'
		}
	},
	rules: {
		missingEnforcement: 'warning',
		missingChange: 'warning',
		siblingChains: 'warning',
		textBudget: 'warning',
		removedWithLiveEdges: 'warning',
		missingPattern: 'warning',
		unlinkedSequenceMessage: 'warning',
		requirementCoverage: 'warning',
		missingChangeSummary: 'off',
		patternNaming: 'warning',
		titleMaxChars: 40,
		subtitleMaxChars: 64,
		changeSummaryMaxChars: 96,
		labelMaxChars: 40,
		requirementMaxChars: 120
	},
	divergenceColour: '#be123c'
};
