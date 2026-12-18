//---------------------------------------------------------
// Dashboard grid — what the layout grid does with the dashboard's own props
//---------------------------------------------------------
// The real DashboardPage and the real react-grid-layout render here; only the
// data hooks and the card bodies are fixtures. The grid runs compaction-off
// with collision prevention, so a saved position must come back exactly
// (fractional row heights included), a drop onto an occupied cell must be
// refused, and a drop onto free space must be saved under the flavor's key.
// The flavor can resolve after the grid is on screen; the layout saved for
// that flavor must survive it.
import 'locales/i18n';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import {LayoutItem} from 'react-grid-layout';
import type {ComponentType} from 'react';
import {dashboardLayoutKey, PREFERENCE_KEYS} from 'preferences';
import {BASE_DASHBOARD_LAYOUT, defaultLayoutFor} from './dashboardLayout';
import DashboardPage from './DashboardPage';

// What the mocked hooks answer, the callback the grid was last given, and how
// often the grid called it.
const probe = vi.hoisted(() => ({
	flavor: undefined as 'loxilb' | 'inference-gateway' | undefined,
	onLayoutChange: undefined as ((layout: unknown) => void) | undefined,
	reports: 0,
}));

// A page and a grid that answer each other without end stop here, so that the
// test fails instead of hanging the run.
const MAX_REPORTS = 40;

// The real grid, with its onLayoutChange recorded on the way through.
vi.mock('react-grid-layout', async importOriginal => {
	const actual = await importOriginal<{default: ComponentType<Record<string, unknown>>}>();
	const {createElement} = await import('react');
	return {
		...(actual.default as object),
		...actual,
		default: (props: Record<string, unknown>) => {
			const report = props.onLayoutChange as (layout: unknown) => void;
			probe.onLayoutChange = report;
			return createElement(actual.default, {
				...props,
				onLayoutChange: (layout: unknown) => {
					if (++probe.reports <= MAX_REPORTS) report(layout);
				},
			});
		},
	};
});

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'lb1'})}));
vi.mock('hooks/query/healthHook', () => ({
	useInstanceHealth: () => ({health: {isHealthy: true}, isLoading: false, refetch: vi.fn()}),
}));
vi.mock('hooks/query/flavorHook', () => ({
	useInstanceCapabilities: () => ({resolved: probe.flavor !== undefined, flavor: probe.flavor}),
}));
vi.mock('components/observability/GatewayReadinessBanner', () => ({default: () => null}));
vi.mock('components/card/GatewaySummaryCards', () => ({
	GwAiEventsCard: () => <span data-card="gw-ai-events" />,
	GwActiveStreamsCard: () => <span data-card="gw-active-streams" />,
	GwWorkerFreshnessCard: () => <span data-card="gw-worker-freshness" />,
	GwKvExactCard: () => <span data-card="gw-kv-exact" />,
	GwPersistenceCard: () => <span data-card="gw-persistence" />,
}));
vi.mock('components/card/SystemUsageCard', () => ({default: () => <span data-card="system-usage" />}));
vi.mock('components/card/HACard', () => ({default: () => <span data-card="ha" />}));
vi.mock('components/card/ConnectionFlowCard', () => ({default: () => <span data-card="connection-flows" />}));
vi.mock('components/card/HealthStatusCard', () => ({default: () => <span data-card="health-status" />}));
vi.mock('components/card/CriticalMetricCard', () => ({default: () => <span data-card="lb-rules" />}));
vi.mock('components/card/RealTimeRateCard', () => ({default: () => <span data-card="rate" />}));
// The log card holds operator state of its own (filters, live tail); a button
// that counts its clicks stands in for it.
vi.mock('components/card/SystemLogCard', async () => {
	const {useState} = await import('react');
	function SystemLogCardStub() {
		const [clicks, setClicks] = useState(0);
		return <button type="button" data-card="system-log" onClick={() => setClicks(c => c + 1)}>{`log ${clicks}`}</button>;
	}
	return {default: SystemLogCardStub};
});

const KEY = dashboardLayoutKey('loxilb');
const GATEWAY_KEY = dashboardLayoutKey('inference-gateway');

// Grid geometry the dashboard sets or inherits: width 1280 (stubbed on the grid
// element in beforeEach: jsdom measures every element as 0 wide, and at width 0
// no sideways drag would ever leave its column), 12 columns, rowHeight 300,
// margin and container padding 10.
const GRID_WIDTH = 1280;
const COL_STEP = (GRID_WIDTH - 10 * 11 - 10 * 2) / 12 + 10;
const ROW_STEP = 300 + 10;

const geometry = (layout: readonly LayoutItem[]) =>
	Object.fromEntries(layout.map(({i, x, y, w, h}) => [i, {x, y, w, h}]));

function stored(key = KEY): LayoutItem[] {
	return JSON.parse(localStorage.getItem(key) ?? 'null');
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
const SAVED: LayoutItem[] = BASE_DASHBOARD_LAYOUT.map(l => (l.i === 'ha' ? {...l, y: 6.45} : {...l}));

// The same for the gateway: HA moved below the gateway rows (they end at 9.05).
const GATEWAY_SAVED: LayoutItem[] = defaultLayoutFor(BASE_DASHBOARD_LAYOUT, 'inference-gateway')
	.map(l => (l.i === 'ha' ? {...l, y: 12} : {...l}));

let restoreLayout: (() => void) | undefined;

beforeEach(() => {
	localStorage.clear();
	probe.flavor = 'loxilb';
	probe.onLayoutChange = undefined;
	probe.reports = 0;
	vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
		return this.classList.contains('react-grid-layout') ? GRID_WIDTH : 0;
	});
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
		const setItem = vi.spyOn(Storage.prototype, 'setItem');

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

	it('saves a sideways drop onto free space', () => {
		// HA alone on row 7, below the log card, with free cells to its left.
		localStorage.setItem(KEY, JSON.stringify(BASE_DASHBOARD_LAYOUT.map(l => (l.i === 'ha' ? {...l, y: 7} : l))));
		render(<DashboardPage />);
		restoreLayout = stubLayout();

		drag(gridItem('ha'), -4 * COL_STEP, 0);

		expect(geometry(stored()).ha).toEqual({x: 4, y: 7, w: 4, h: 2});
	});

	it('saves a gateway drop under the gateway key only', () => {
		probe.flavor = 'inference-gateway';
		localStorage.setItem(GATEWAY_KEY, JSON.stringify(GATEWAY_SAVED));
		render(<DashboardPage />);
		restoreLayout = stubLayout();

		drag(gridItem('ha'), -4 * COL_STEP, 0);

		expect(geometry(stored(GATEWAY_KEY))).toEqual({...geometry(GATEWAY_SAVED), ha: {x: 4, y: 12, w: 4, h: 2}});
		expect(stored(KEY)).toBeNull();
	});

	it('migrates a layout saved under the old global key and leaves that key as it was', () => {
		const legacy = JSON.stringify(SAVED);
		localStorage.setItem(PREFERENCE_KEYS.dashboardLayoutLegacy, legacy);

		render(<DashboardPage />);

		expect(geometry(stored())).toEqual(geometry(SAVED));
		expect(localStorage.getItem(PREFERENCE_KEYS.dashboardLayoutLegacy)).toBe(legacy);
	});

	it('keeps the saved gateway layout when the flavor resolves after the grid is on screen', () => {
		localStorage.setItem(GATEWAY_KEY, JSON.stringify(GATEWAY_SAVED));
		probe.flavor = undefined;
		const {rerender} = render(<DashboardPage />);
		expect(gridItem('ha')).toBeInstanceOf(HTMLElement);
		expect(document.querySelector('[data-card="gw-persistence"]')).toBeNull();
		const consoleError = vi.spyOn(console, 'error');

		probe.flavor = 'inference-gateway';
		rerender(<DashboardPage />);

		expect(gridItem('gw-persistence')).toBeInstanceOf(HTMLElement);
		expect(geometry(stored(GATEWAY_KEY))).toEqual(geometry(GATEWAY_SAVED));
		expect(stored(KEY)).toBeNull();
		expect(consoleError).not.toHaveBeenCalled();
	});

	it('keeps what the operator set in a card when the flavor resolves after the grid is on screen', () => {
		localStorage.setItem(GATEWAY_KEY, JSON.stringify(GATEWAY_SAVED));
		probe.flavor = undefined;
		const {rerender} = render(<DashboardPage />);
		const logCard = () => document.querySelector('[data-card="system-log"]') as HTMLButtonElement;
		fireEvent.click(logCard());
		fireEvent.click(logCard());
		expect(logCard().textContent).toBe('log 2');

		probe.flavor = 'inference-gateway';
		rerender(<DashboardPage />);

		expect(gridItem('gw-persistence')).toBeInstanceOf(HTMLElement);
		expect(logCard().textContent).toBe('log 2');
		expect(geometry(stored(GATEWAY_KEY))).toEqual(geometry(GATEWAY_SAVED));
	});

	it.each([
		['loxilb', SAVED],
		['inference-gateway', GATEWAY_SAVED],
	] as const)('keeps the saved %s layout when the flavor resolves during a drag', (flavor, saved) => {
		localStorage.setItem(dashboardLayoutKey(flavor), JSON.stringify(saved));
		probe.flavor = undefined;
		const {rerender} = render(<DashboardPage />);
		restoreLayout = stubLayout();
		fireEvent.mouseDown(gridItem('ha'), {button: 0, clientX: 0, clientY: 0});
		fireEvent.mouseMove(document, {clientX: 0, clientY: 7 * ROW_STEP});

		probe.flavor = flavor;
		rerender(<DashboardPage />);
		fireEvent.mouseUp(document, {clientX: 0, clientY: 7 * ROW_STEP});

		expect(probe.reports).toBeLessThan(MAX_REPORTS);
		expect(geometry(stored(dashboardLayoutKey(flavor)))).toEqual(geometry(saved));
	});

	it('drops the gateway cards at once when the flavor is no longer proven, and stores nothing', () => {
		localStorage.setItem(GATEWAY_KEY, JSON.stringify(GATEWAY_SAVED));
		probe.flavor = 'inference-gateway';
		const {rerender} = render(<DashboardPage />);
		expect(gridItem('gw-persistence')).toBeInstanceOf(HTMLElement);

		probe.flavor = undefined;
		rerender(<DashboardPage />);

		expect(document.querySelector('[data-card="gw-persistence"]')).toBeNull();
		expect(geometry(stored(GATEWAY_KEY))).toEqual(geometry(GATEWAY_SAVED));
		expect(stored(KEY)).toBeNull();
	});

	it('stores nothing when a layout change arrives for a flavor that is no longer shown', () => {
		localStorage.setItem(KEY, JSON.stringify(SAVED));
		localStorage.setItem(GATEWAY_KEY, JSON.stringify(GATEWAY_SAVED));
		const {rerender} = render(<DashboardPage />);
		const staleReport = probe.onLayoutChange!;
		expect(staleReport).toBeInstanceOf(Function);

		probe.flavor = 'inference-gateway';
		rerender(<DashboardPage />);
		act(() => staleReport(BASE_DASHBOARD_LAYOUT));

		expect(geometry(stored())).toEqual(geometry(SAVED));
		expect(geometry(stored(GATEWAY_KEY))).toEqual(geometry(GATEWAY_SAVED));
		expect(gridItem('gw-persistence')).toBeInstanceOf(HTMLElement);
	});

	it('Reset Layout writes the flavor default', () => {
		localStorage.setItem(KEY, JSON.stringify(SAVED));
		render(<DashboardPage />);

		fireEvent.click(screen.getByText('Reset Layout'));

		expect(geometry(stored())).toEqual(geometry(BASE_DASHBOARD_LAYOUT));
	});
});
