import { describe, expect, it } from 'vitest';
import {
	clampSidebarWidth,
	dragSidebarWidth,
	loadSidebarWidth,
	maxSidebarWidth,
	MIN_CANVAS_WIDTH,
	resolveSidebarWidths,
	saveSidebarWidth,
	SIDEBAR_KEY_BIG_STEP,
	SIDEBAR_KEY_STEP,
	SIDEBAR_SPECS,
	stepSidebarWidth
} from './sidebar.js';

function memoryStorage(initial: Record<string, string> = {}) {
	const map = new Map(Object.entries(initial));
	return {
		getItem: (key: string) => map.get(key) ?? null,
		setItem: (key: string, value: string) => {
			map.set(key, value);
		}
	};
}

describe('sidebar width calculations', () => {
	it('clamps individual sidebar widths to min, ratio cap, canvas reserve, and hard max', () => {
		expect(clampSidebarWidth('left', 120, 1400)).toBe(SIDEBAR_SPECS.left.minWidth);
		expect(clampSidebarWidth('right', 120, 1400)).toBe(SIDEBAR_SPECS.right.minWidth);

		// Hard max caps on ultra-wide screens
		expect(maxSidebarWidth('left', 2560)).toBe(SIDEBAR_SPECS.left.maxWidth);
		expect(clampSidebarWidth('left', 999, 2560)).toBe(SIDEBAR_SPECS.left.maxWidth);

		// Ratio cap (55% of 1000 = 550) applies when plenty of space remains
		expect(maxSidebarWidth('left', 1000)).toBe(550);

		// Remaining canvas space cap applies when the opposite sidebar is also open
		expect(maxSidebarWidth('left', 1000, 340)).toBe(1000 - 340 - MIN_CANVAS_WIDTH);
		expect(maxSidebarWidth('right', 1000, 290)).toBe(1000 - 290 - MIN_CANVAS_WIDTH);

		// Never drops below minWidth even in a tight container
		expect(maxSidebarWidth('left', 600, 340)).toBe(SIDEBAR_SPECS.left.minWidth);
		expect(clampSidebarWidth('left', Number.NaN, 1200)).toBe(SIDEBAR_SPECS.left.defaultWidth);
	});

	it('resolves both open sidebars proportionally when viewport shrinks so canvas keeps MIN_CANVAS_WIDTH', () => {
		const wide = resolveSidebarWidths({
			containerWidth: 1600,
			leftOpen: true,
			rightOpen: true,
			leftWidth: 420,
			rightWidth: 460
		});
		expect(wide.left).toBe(420);
		expect(wide.right).toBe(460);
		expect(wide.leftMax).toBe(SIDEBAR_SPECS.left.maxWidth);
		expect(wide.rightMax).toBe(SIDEBAR_SPECS.right.maxWidth);

		// Shrink viewport to 1000px: combined budget is 1000 - 320 = 680px
		const narrow = resolveSidebarWidths({
			containerWidth: 1000,
			leftOpen: true,
			rightOpen: true,
			leftWidth: 500,
			rightWidth: 400
		});
		expect(narrow.left).toBeGreaterThanOrEqual(SIDEBAR_SPECS.left.minWidth);
		expect(narrow.right).toBeGreaterThanOrEqual(SIDEBAR_SPECS.right.minWidth);
		expect(narrow.left + narrow.right).toBe(1000 - MIN_CANVAS_WIDTH);
		expect(narrow.left).toBeLessThanOrEqual(narrow.leftMax);
		expect(narrow.right).toBeLessThanOrEqual(narrow.rightMax);
	});

	it('accounts for reserved space (e.g. docked sequence window) without producing invalid widths', () => {
		const res = resolveSidebarWidths({
			containerWidth: 1200,
			leftOpen: true,
			rightOpen: false,
			leftWidth: 500,
			rightWidth: 340,
			reservedWidth: 480
		});
		expect(res.left).toBe(1200 - 480 - MIN_CANVAS_WIDTH);
		expect(res.leftMax).toBe(1200 - 480 - MIN_CANVAS_WIDTH);

		const cramped = resolveSidebarWidths({
			containerWidth: 1000,
			leftOpen: true,
			rightOpen: true,
			leftWidth: 400,
			rightWidth: 400,
			reservedWidth: 500
		});
		expect(cramped.left).toBe(SIDEBAR_SPECS.left.minWidth);
		expect(cramped.right).toBe(SIDEBAR_SPECS.right.minWidth);
	});

	it('computes opposite drag directions for left and right sidebars', () => {
		// Dragging right (+60px) widens left sidebar and narrows right sidebar
		expect(dragSidebarWidth('left', 290, 60, 1400)).toBe(350);
		expect(dragSidebarWidth('left', 290, -60, 1400)).toBe(230);
		expect(dragSidebarWidth('right', 340, 60, 1400)).toBe(280);
		expect(dragSidebarWidth('right', 340, -60, 1400)).toBe(400);
	});

	it('supports keyboard stepping, Shift acceleration, Home/End bounds, and Enter/0 reset', () => {
		expect(stepSidebarWidth('left', 290, 'ArrowRight', false, 1400)).toBe(290 + SIDEBAR_KEY_STEP);
		expect(stepSidebarWidth('left', 290, 'ArrowLeft', true, 1400)).toBe(290 - SIDEBAR_KEY_BIG_STEP);
		expect(stepSidebarWidth('right', 340, 'ArrowLeft', false, 1400)).toBe(340 + SIDEBAR_KEY_STEP);
		expect(stepSidebarWidth('right', 340, 'ArrowRight', true, 1400)).toBe(340 - SIDEBAR_KEY_BIG_STEP);
		expect(stepSidebarWidth('left', 350, 'Home', false, 1400)).toBe(SIDEBAR_SPECS.left.minWidth);
		expect(stepSidebarWidth('left', 350, 'End', false, 1400)).toBe(maxSidebarWidth('left', 1400));
		expect(stepSidebarWidth('left', 450, 'Enter', false, 1400)).toBe(SIDEBAR_SPECS.left.defaultWidth);
		expect(stepSidebarWidth('right', 500, '0', false, 1400)).toBe(SIDEBAR_SPECS.right.defaultWidth);
		expect(stepSidebarWidth('left', 290, 'Tab', false, 1400)).toBeUndefined();
	});

	it('persists and restores widths safely across storage errors and invalid values', () => {
		const store = memoryStorage();
		expect(loadSidebarWidth('left', store)).toBe(SIDEBAR_SPECS.left.defaultWidth);

		saveSidebarWidth('left', 385.6, store);
		expect(loadSidebarWidth('left', store)).toBe(386);

		// Clamps out-of-range stored values
		const outOfRange = memoryStorage({
			[SIDEBAR_SPECS.left.storageKey]: '50',
			[SIDEBAR_SPECS.right.storageKey]: '9999'
		});
		expect(loadSidebarWidth('left', outOfRange)).toBe(SIDEBAR_SPECS.left.minWidth);
		expect(loadSidebarWidth('right', outOfRange)).toBe(SIDEBAR_SPECS.right.maxWidth);

		// Invalid values fall back to default
		const broken = memoryStorage({
			[SIDEBAR_SPECS.left.storageKey]: 'not-a-number',
			[SIDEBAR_SPECS.right.storageKey]: '-10'
		});
		expect(loadSidebarWidth('left', broken)).toBe(SIDEBAR_SPECS.left.defaultWidth);
		expect(loadSidebarWidth('right', broken)).toBe(SIDEBAR_SPECS.right.defaultWidth);

		// Throwing storage does not throw
		const throwing = {
			getItem: () => {
				throw new Error('blocked');
			},
			setItem: () => {
				throw new Error('quota');
			}
		};
		expect(loadSidebarWidth('left', throwing)).toBe(SIDEBAR_SPECS.left.defaultWidth);
		expect(() => saveSidebarWidth('left', 350, throwing)).not.toThrow();
	});
});
