export type SidebarSide = 'left' | 'right';

export interface SidebarSpec {
	readonly defaultWidth: number;
	readonly minWidth: number;
	readonly maxWidth: number;
	readonly storageKey: string;
}

export const MIN_CANVAS_WIDTH = 320;
const MAX_SIDEBAR_RATIO = 0.55;
export const SIDEBAR_KEY_STEP = 16;
export const SIDEBAR_KEY_BIG_STEP = 48;

export const SIDEBAR_SPECS: Record<SidebarSide, SidebarSpec> = {
	left: {
		defaultWidth: 290,
		minWidth: 200,
		maxWidth: 720,
		storageKey: 'docent:sidebar-width:left'
	},
	right: {
		defaultWidth: 340,
		minWidth: 240,
		maxWidth: 720,
		storageKey: 'docent:sidebar-width:right'
	}
};

/** Maximum allowed width for one sidebar given the current container and other occupied space. */
export function maxSidebarWidth(
	side: SidebarSide,
	containerWidth: number,
	otherOpenWidth = 0,
	reservedWidth = 0
): number {
	const spec = SIDEBAR_SPECS[side];
	if (!Number.isFinite(containerWidth) || containerWidth <= 0) return spec.maxWidth;
	const ratioCap = Math.round(containerWidth * MAX_SIDEBAR_RATIO);
	const spaceCap = Math.round(
		containerWidth - Math.max(0, otherOpenWidth) - Math.max(0, reservedWidth) - MIN_CANVAS_WIDTH
	);
	return Math.max(spec.minWidth, Math.min(spec.maxWidth, ratioCap, spaceCap));
}

/** Clamp a proposed width for one sidebar to its valid [min, max] range. */
export function clampSidebarWidth(
	side: SidebarSide,
	width: number,
	containerWidth: number,
	otherOpenWidth = 0,
	reservedWidth = 0
): number {
	const spec = SIDEBAR_SPECS[side];
	if (!Number.isFinite(width)) return spec.defaultWidth;
	const max = maxSidebarWidth(side, containerWidth, otherOpenWidth, reservedWidth);
	return Math.max(spec.minWidth, Math.min(max, Math.round(width)));
}

export interface ResolveSidebarWidthsInput {
	containerWidth: number;
	leftOpen: boolean;
	rightOpen: boolean;
	leftWidth: number;
	rightWidth: number;
	reservedWidth?: number;
}

export interface ResolvedSidebarWidths {
	left: number;
	right: number;
	leftMax: number;
	rightMax: number;
}

/**
 * Resolve effective rendered widths and dynamic maximums for both sidebars so neither
 * exceeds its bounds and the center canvas keeps at least MIN_CANVAS_WIDTH when space allows.
 */
export function resolveSidebarWidths(input: ResolveSidebarWidthsInput): ResolvedSidebarWidths {
	const container = Number.isFinite(input.containerWidth) ? input.containerWidth : 0;
	const reserved = Math.max(0, Number.isFinite(input.reservedWidth ?? 0) ? (input.reservedWidth ?? 0) : 0);

	if (input.leftOpen && !input.rightOpen) {
		const leftMax = maxSidebarWidth('left', container, 0, reserved);
		const left = clampSidebarWidth('left', input.leftWidth, container, 0, reserved);
		return {
			left,
			right: SIDEBAR_SPECS.right.defaultWidth,
			leftMax,
			rightMax: SIDEBAR_SPECS.right.maxWidth
		};
	}

	if (!input.leftOpen && input.rightOpen) {
		const rightMax = maxSidebarWidth('right', container, 0, reserved);
		const right = clampSidebarWidth('right', input.rightWidth, container, 0, reserved);
		return {
			left: SIDEBAR_SPECS.left.defaultWidth,
			right,
			leftMax: SIDEBAR_SPECS.left.maxWidth,
			rightMax
		};
	}

	if (!input.leftOpen && !input.rightOpen) {
		return {
			left: SIDEBAR_SPECS.left.defaultWidth,
			right: SIDEBAR_SPECS.right.defaultWidth,
			leftMax: SIDEBAR_SPECS.left.maxWidth,
			rightMax: SIDEBAR_SPECS.right.maxWidth
		};
	}

	const leftSpec = SIDEBAR_SPECS.left;
	const rightSpec = SIDEBAR_SPECS.right;
	const ratioCap = container > 0 ? Math.round(container * MAX_SIDEBAR_RATIO) : Number.POSITIVE_INFINITY;
	const leftSingleCap = Math.max(leftSpec.minWidth, Math.min(leftSpec.maxWidth, ratioCap));
	const rightSingleCap = Math.max(rightSpec.minWidth, Math.min(rightSpec.maxWidth, ratioCap));

	let left = Math.max(
		leftSpec.minWidth,
		Math.min(leftSingleCap, Math.round(Number.isFinite(input.leftWidth) ? input.leftWidth : leftSpec.defaultWidth))
	);
	let right = Math.max(
		rightSpec.minWidth,
		Math.min(rightSingleCap, Math.round(Number.isFinite(input.rightWidth) ? input.rightWidth : rightSpec.defaultWidth))
	);

	if (container > 0) {
		const budget = Math.max(0, Math.round(container - reserved - MIN_CANVAS_WIDTH));
		const excess = left + right - budget;
		if (excess > 0) {
			const leftSlack = left - leftSpec.minWidth;
			const rightSlack = right - rightSpec.minWidth;
			const totalSlack = leftSlack + rightSlack;
			if (totalSlack > 0) {
				const take = Math.min(excess, totalSlack);
				const takeLeft = Math.min(leftSlack, Math.round(take * (leftSlack / totalSlack)));
				const takeRight = Math.min(rightSlack, take - takeLeft);
				const rem = take - takeLeft - takeRight;
				left -= takeLeft + Math.min(leftSlack - takeLeft, rem);
				right -= takeRight;
			}
		}
	}

	const leftMax = maxSidebarWidth('left', container, right, reserved);
	const rightMax = maxSidebarWidth('right', container, left, reserved);
	return { left, right, leftMax, rightMax };
}

/** Compute the new sidebar width from a pointer drag deltaX (clientX - startX). */
export function dragSidebarWidth(
	side: SidebarSide,
	startWidth: number,
	deltaX: number,
	containerWidth: number,
	otherOpenWidth = 0,
	reservedWidth = 0
): number {
	const raw = side === 'left' ? startWidth + deltaX : startWidth - deltaX;
	return clampSidebarWidth(side, raw, containerWidth, otherOpenWidth, reservedWidth);
}

/** Compute the new sidebar width for keyboard navigation on the separator, or undefined if unhandled. */
export function stepSidebarWidth(
	side: SidebarSide,
	currentWidth: number,
	key: string,
	shiftKey: boolean,
	containerWidth: number,
	otherOpenWidth = 0,
	reservedWidth = 0
): number | undefined {
	const step = shiftKey ? SIDEBAR_KEY_BIG_STEP : SIDEBAR_KEY_STEP;
	switch (key) {
		case 'ArrowLeft':
			return clampSidebarWidth(
				side,
				side === 'left' ? currentWidth - step : currentWidth + step,
				containerWidth,
				otherOpenWidth,
				reservedWidth
			);
		case 'ArrowRight':
			return clampSidebarWidth(
				side,
				side === 'left' ? currentWidth + step : currentWidth - step,
				containerWidth,
				otherOpenWidth,
				reservedWidth
			);
		case 'Home':
			return SIDEBAR_SPECS[side].minWidth;
		case 'End':
			return maxSidebarWidth(side, containerWidth, otherOpenWidth, reservedWidth);
		case 'Enter':
		case '0':
			return clampSidebarWidth(side, SIDEBAR_SPECS[side].defaultWidth, containerWidth, otherOpenWidth, reservedWidth);
		default:
			return undefined;
	}
}

/** Load a persisted sidebar width from storage, falling back to its default width. */
export function loadSidebarWidth(
	side: SidebarSide,
	storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage
): number {
	const spec = SIDEBAR_SPECS[side];
	if (!storage) return spec.defaultWidth;
	try {
		const raw = storage.getItem(spec.storageKey);
		if (raw == null) return spec.defaultWidth;
		const parsed = Number(raw);
		if (!Number.isFinite(parsed) || parsed <= 0) return spec.defaultWidth;
		return Math.max(spec.minWidth, Math.min(spec.maxWidth, Math.round(parsed)));
	} catch {
		return spec.defaultWidth;
	}
}

/** Persist a sidebar width to storage, silently ignoring unavailable or restricted storage. */
export function saveSidebarWidth(
	side: SidebarSide,
	width: number,
	storage: Pick<Storage, 'setItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage
): void {
	const spec = SIDEBAR_SPECS[side];
	if (!storage || !Number.isFinite(width)) return;
	try {
		const clamped = Math.max(spec.minWidth, Math.min(spec.maxWidth, Math.round(width)));
		storage.setItem(spec.storageKey, String(clamped));
	} catch {
		/* ignore storage errors (private mode, sandboxed iframe, quota) */
	}
}
