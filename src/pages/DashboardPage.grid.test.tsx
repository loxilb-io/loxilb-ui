//---------------------------------------------------------
// Dashboard grid — what the layout grid does with the dashboard's own props
//---------------------------------------------------------
// The real DashboardPage and the real react-grid-layout render here; only the
// data hooks and the card bodies are fixtures. The grid runs compaction-off
// with collision prevention, so a saved position must come back exactly
// (fractional row heights included), a drop onto an occupied cell must be
// refused, and a drop onto free space must be saved under the flavor's key.
import 'locales/i18n';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {Layout} from 'react-grid-layout';
import {dashboardLayoutKey} from 'preferences';
import {BASE_DASHBOARD_LAYOUT} from './dashboardLayout';
import DashboardPage from './DashboardPage';

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'lb1'})}));
vi.mock('hooks/query/healthHook', () => ({
	useInstanceHealth: () => ({health: {isHealthy: true}, isLoading: false, refetch: vi.fn()}),
}));
vi.mock('hooks/query/flavorHook', () => ({
	useInstanceCapabilities: () => ({resolved: true, flavor: 'loxilb'}),
}));
vi.mock('components/observability/GatewayReadinessBanner', () => ({default: () => null}));
vi.mock('components/card/GatewaySummaryCards', () => ({
	GwAiEventsCard: () => null,
	GwActiveStreamsCard: () => null,
	GwWorkerFreshnessCard: () => null,
	GwKvExactCard: () => null,
	GwPersistenceCard: () => null,
}));
vi.mock('components/card/SystemUsageCard', () => ({default: () => <span data-card="system-usage" />}));
vi.mock('components/card/HACard', () => ({default: () => <span data-card="ha" />}));
vi.mock('components/card/ConnectionFlowCard', () => ({default: () => <span data-card="connection-flows" />}));
vi.mock('components/card/HealthStatusCard', () => ({default: () => <span data-card="health-status" />}));
vi.mock('components/card/CriticalMetricCard', () => ({default: () => <span data-card="lb-rules" />}));
vi.mock('components/card/RealTimeRateCard', () => ({default: () => <span data-card="rate" />}));
vi.mock('components/card/SystemLogCard', () => ({default: () => <span data-card="system-log" />}));

const KEY = dashboardLayoutKey('loxilb');

// Grid geometry the dashboard sets or inherits: width 1280 (WidthProvider's
// initial width; the test setup's ResizeObserver reports nothing), 12 columns,
// rowHeight 300, margin and container padding 10.
const COL_STEP = (1280 - 10 * 11 - 10 * 2) / 12 + 10;
const ROW_STEP = 300 + 10;

const geometry = (layout: readonly Layout[]) =>
	Object.fromEntries(layout.map(({i, x, y, w, h}) => [i, {x, y, w, h}]));

function stored(): Layout[] {
	return JSON.parse(localStorage.getItem(KEY) ?? 'null');
}

function writesTo(spy: {mock: {calls: unknown[][]}}, key: string): number {
	return spy.mock.calls.filter(([k]) => k === key).length;
}

function gridItem(card: string): HTMLElement {
	const el = document.querySelector(`[data-card="${card}"]`)?.closest('.react-grid-item');
	if (!(el instanceof HTMLElement)) throw new Error(`no grid item for ${card}`);
	return el;
}

// Layout fixture for the drag cases. jsdom has no layout engine: every
// element's offsetParent is null and every rectangle is zero, so the grid
// item would refuse to start a drag. Here an element's offsetParent is its
// parent, and a grid item's rectangle is the translate() the grid itself
// wrote into its style; every other rectangle stays zero. Scoped to this
// file and restored after each case.
function stubLayout() {
	const offsetParent = vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(function (this: HTMLElement) {
		return this.parentElement;
	});
	const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
		const m = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(this.getAttribute('style') ?? '');
		const left = m ? Number(m[1]) : 0;
		const top = m ? Number(m[2]) : 0;
		return {left, top, x: left, y: top, right: left, bottom: top, width: 0, height: 0, toJSON: () => ({})} as DOMRect;
	});
	return () => {
		offsetParent.mockRestore();
		rect.mockRestore();
	};
}

/** Press on the card, move by (dx, dy) pixels, release — the mouse path an operator takes. */
function drag(el: HTMLElement, dx: number, dy: number) {
	fireEvent.mouseDown(el, {button: 0, clientX: 0, clientY: 0});
	fireEvent.mouseMove(document, {clientX: dx, clientY: dy});
	fireEvent.mouseUp(document, {clientX: dx, clientY: dy});
}

// A saved layout that is not the default: the HA card moved below the log
// card, leaving free space at the top right. Compaction would float it back
// up; the fractional row heights must survive as they are.
const SAVED: Layout[] = BASE_DASHBOARD_LAYOUT.map(l => (l.i === 'ha' ? {...l, y: 6.45} : {...l}));

let restoreLayout: (() => void) | undefined;

beforeEach(() => {
	localStorage.clear();
});

afterEach(() => {
	restoreLayout?.();
	restoreLayout = undefined;
	cleanup();
	vi.restoreAllMocks();
	localStorage.clear();
});

describe('DashboardPage grid', () => {
	it('restores a saved layout exactly, fractional row heights included', () => {
		expect(SAVED.map(l => l.h)).toEqual(expect.arrayContaining([1.3, 1.15]));
		localStorage.setItem(KEY, JSON.stringify(SAVED));
		const setItem = vi.spyOn(localStorage, 'setItem');

		render(<DashboardPage />);

		expect(screen.getAllByText('Reset Layout').length).toBe(1);
		expect(geometry(stored())).toEqual(geometry(SAVED));
		// The grid reports a layout change on mount and the page writes it
		// back unchanged: measured once per mount.
		expect(writesTo(setItem, KEY)).toBe(1);
	});

	it('refuses a drop onto an occupied cell and keeps the saved layout', () => {
		localStorage.setItem(KEY, JSON.stringify(BASE_DASHBOARD_LAYOUT));
		render(<DashboardPage />);
		restoreLayout = stubLayout();

		// HA (x 8, y 0, w 4) dragged four columns left, onto the system usage card.
		drag(gridItem('ha'), -4 * COL_STEP, 0);

		expect(geometry(stored())).toEqual(geometry(BASE_DASHBOARD_LAYOUT));
	});

	it('saves a drop onto free space, with no React error during the drag', () => {
		localStorage.setItem(KEY, JSON.stringify(BASE_DASHBOARD_LAYOUT));
		render(<DashboardPage />);
		restoreLayout = stubLayout();
		const consoleError = vi.spyOn(console, 'error');

		// HA (x 8, y 0, h 2) dragged seven rows down, below the log card (ends at 6.45).
		drag(gridItem('ha'), 0, 7 * ROW_STEP);

		expect(consoleError).not.toHaveBeenCalled();
		const after = geometry(stored());
		expect(after.ha).toEqual({x: 8, y: 7, w: 4, h: 2});
		const {ha: _ha, ...others} = after;
		const {ha: _base, ...baseOthers} = geometry(BASE_DASHBOARD_LAYOUT);
		expect(others).toEqual(baseOthers);
	});

	it('Reset Layout writes the flavor default', () => {
		localStorage.setItem(KEY, JSON.stringify(SAVED));
		render(<DashboardPage />);

		fireEvent.click(screen.getByText('Reset Layout'));

		expect(geometry(stored())).toEqual(geometry(BASE_DASHBOARD_LAYOUT));
	});
});
