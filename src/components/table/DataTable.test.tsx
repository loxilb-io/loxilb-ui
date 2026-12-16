//---------------------------------------------------------
// the shared table's page-state contract
// (npm test src/components/table/DataTable.test.tsx)
//
// RED against the current DataTable, which knows only `error?: boolean`.
// Every family table in the app renders through this component, so what it
// can and cannot express IS the app's answer to that question:
//
//   - a failed read still draws the grid, so the operator reads
//     "No Widget entries yet" under the banner — the exact "an error looks
//     like an empty resource" defect this task exists to close;
//   - denied / unavailable / failed all collapse into one boolean, so a
//     permission problem and an outage are the same sentence;
//   - a refresh that failed over cached rows cannot be expressed at all,
//     and the Add / Edit / Delete buttons stay live against data that may no
//     longer match the server (the parent's "stale data must not enable
//     destructive actions");
//   - the first load renders "No Widget entries yet" before the first
//     response arrives — a claim about the server made before it answered.
//
// The must-not-change pins at the bottom are expected to be GREEN today:
// the legacy `error` prop keeps working for the non-query callers.
//---------------------------------------------------------
import 'locales/i18n';
import i18n from 'locales/i18n';
import DataTable from './DataTable';
import {OpResult} from 'connector/fetcher/opResult';
import {PageDataState} from 'components/state/pageState';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {RecoilRoot} from 'recoil';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import {IDataTableColumnDef} from 'types/global';
import {GridRowId} from '@mui/x-data-grid';
import {useState} from 'react';

// The role probe is a network query of its own; this suite is about page
// states, so pin an admin (RBAC hiding of the buttons is oamHooks' contract,
// covered by role.test.ts).
vi.mock('hooks/query/oamHooks', async importOriginal => {
	const mod = await importOriginal<typeof import('hooks/query/oamHooks')>();
	return {
		...mod,
		useRole: () => ({
			role: 'admin',
			is_admin: true,
			is_operator: false,
			is_viewer: false,
			can_write_gateway: true,
			can_manage_users: true,
			can_manage_instances: true,
			can_manage_config: true,
		}),
	};
});

// The delete confirmation is the popup's contents; capture it instead of
// rendering the app-level dialog host.
const popups = vi.hoisted(() => [] as {title: string; contents: unknown}[]);
vi.mock('hooks/popupHook', () => ({
	usePopUp: () => ({
		enableYes: () => undefined,
		openPopUp: (title: string, contents: unknown) => {
			popups.push({title, contents});
		},
	}),
}));

const FETCHED_AT = new Date('2026-09-01T12:00:00Z').getTime();
const COLS: IDataTableColumnDef[] = [{data_key: 'name', header: 'Name'}];
const ROWS = [
	{id: 'r1', name: 'alpha'},
	{id: 'r2', name: 'beta'},
];

function opResult(over: Partial<OpResult>): OpResult {
	return {status: 'failed', code: 'widget.list.failed', localeKey: 'The operation could not be completed.', retryable: false, ...over};
}

function renderTable(props: Record<string, unknown>) {
	const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
	return render(
		<QueryClientProvider client={client}>
			<RecoilRoot>
				<DataTable
					name="Widget"
					columns={COLS}
					rows={[]}
					selected_rows={[]}
					onChangeSelectedRows={() => {}}
					onAdd={() => {}}
					onEdit={() => {}}
					onDelete={() => {}}
					onRefresh={() => {}}
					{...(props as any)}
				/>
			</RecoilRoot>
		</QueryClientProvider>,
	);
}

/** The grid body — present only when there is something the grid may honestly show. */
function grid(): Element | null {
	return document.querySelector('.MuiDataGrid-root');
}

/** The table's own live region: the one role="status" outside the grid, whose own region announces only grid actions. */
function tableStatus(): HTMLElement {
	const own = screen.getAllByRole('status').filter(el => !el.closest('.MuiDataGrid-root'));
	expect(own).toHaveLength(1);
	return own[0];
}

function button(name: RegExp): HTMLButtonElement {
	return screen.getByRole('button', {name}) as HTMLButtonElement;
}

beforeEach(async () => {
	// i18n is a module singleton — a case that switches language leaks into
	// every later case unless it is reset here (the hard way).
	await i18n.changeLanguage('en');
});
afterEach(cleanup);

//---------------------------------------------------------
// 1. A failed read must never be drawn as an empty resource
//---------------------------------------------------------
describe('a failed read is not an empty table', () => {
	const HARD: {kind: 'failed' | 'denied' | 'unavailable'; result: OpResult}[] = [
		{kind: 'failed', result: opResult({status: 'failed', retryable: true})},
		{kind: 'denied', result: opResult({status: 'denied', code: 'widget.list.denied', retryable: false})},
		{kind: 'unavailable', result: opResult({status: 'unavailable', code: 'widget.list.unavailable', retryable: true})},
	];

	for (const state of HARD) {
		it(`${state.kind}: the words "No Widget entries yet" appear nowhere on screen`, () => {
			renderTable({state});
			expect(screen.queryByText(/no widget entries yet/i)).toBeNull();
		});

		it(`${state.kind}: the empty grid body is not rendered at all`, () => {
			renderTable({state});
			expect(grid()).toBeNull();
		});
	}

	it('denied says it is a permission problem, not a server error', () => {
		renderTable({state: HARD[1]});
		expect(screen.getByText(/permission to view Widget/i)).toBeDefined();
	});

	it('unavailable says the resource is temporarily unavailable, not that it failed', () => {
		renderTable({state: HARD[2]});
		expect(screen.getByText(/Widget is temporarily unavailable/i)).toBeDefined();
	});

	it('failed interrupts a screen reader; denied and unavailable are polite', () => {
		const {unmount} = renderTable({state: HARD[0]});
		expect(screen.getByRole('alert')).toBeDefined();
		unmount();
		renderTable({state: HARD[1]});
		expect(screen.queryByRole('alert')).toBeNull();
		expect(screen.getByRole('status')).toBeDefined();
	});

	it('retry is offered for a retryable failure and withheld from a permission denial', () => {
		const {unmount} = renderTable({state: HARD[2]});
		expect(screen.queryByRole('button', {name: /^retry$/i})).not.toBeNull();
		unmount();
		renderTable({state: HARD[1]});
		expect(screen.queryByRole('button', {name: /^retry$/i})).toBeNull();
	});
});

//---------------------------------------------------------
// 2. Stale rows may be read, never acted on (§2.3)
//---------------------------------------------------------
describe('stale rows disable every write', () => {
	const staleState: PageDataState<unknown> = {
		kind: 'stale',
		rows: ROWS,
		fetchedAt: FETCHED_AT,
		failure: opResult({status: 'unavailable', retryable: true}),
	};

	it('keeps the rows on screen — stale data is still worth reading', () => {
		renderTable({state: staleState, rows: ROWS});
		expect(grid()).not.toBeNull();
		expect(screen.getByText('alpha')).toBeDefined();
	});

	it('says the rows are out of date', () => {
		renderTable({state: staleState, rows: ROWS});
		// Exact, not a substring: the write-guard's own explanation ends in
		// "…out of date." too, and a loose matcher there matches both and
		// reports an ambiguity rather than the banner's absence.
		expect(screen.getByText('Out of date')).toBeDefined();
		expect(tableStatus().textContent).toMatch(/last read at/i);
	});

	it('disables Add, Edit and Delete', () => {
		renderTable({state: staleState, rows: ROWS, selected_rows: ['r1']});
		expect(button(/^add/i).disabled).toBe(true);
		expect(button(/^edit/i).disabled).toBe(true);
		expect(button(/^delete/i).disabled).toBe(true);
	});

	it('leaves Refresh enabled — recovering is the one action that still makes sense', () => {
		renderTable({state: staleState, rows: ROWS});
		expect(button(/^refresh/i).disabled).toBe(false);
	});

	it('explains why the write buttons are unavailable rather than just greying them out', () => {
		// The reason must be readable, not merely hoverable: a disabled button
		// with no explanation is indistinguishable from a permissions problem.
		// Its accessible NAME stays "Add Widget" — E2E locators and screen
		// reader users both depend on that being stable — so the reason
		// arrives as a description instead.
		renderTable({state: staleState, rows: ROWS});
		const described = button(/^add/i).getAttribute('aria-describedby');
		expect(described, 'the disabled Add button carries no description').toBeTruthy();
		expect(document.getElementById(described!)?.textContent).toMatch(/out of date/i);
	});

	it('a hard failure still disables the row-targeted actions', () => {
		renderTable({state: {kind: 'unavailable', result: opResult({status: 'unavailable', retryable: true})}, selected_rows: ['r1']});
		expect(button(/^edit/i).disabled).toBe(true);
		expect(button(/^delete/i).disabled).toBe(true);
	});
});

//---------------------------------------------------------
// 2b. Add is not an action ON the rows, and is guarded differently
//---------------------------------------------------------
// Edit and Delete operate on a SELECTED ROW, so rows we cannot vouch for make
// them unsafe. Add creates something new and reads nothing off the table, so
// the same reasoning does not reach it. Blocking it anyway took away the one
// action that still makes sense when a list will not load — proven by
// `cicd/ha/bgp-neighbor.spec.ts`, which creates a neighbour on an instance
// whose neighbour list answers 403 because BGP mode is off. That is a
// supported operator flow, and the first cut of this guard broke it.
describe('Add survives a read that failed, because it does not depend on the read', () => {
	const hardFailures = [
		{name: 'denied', state: {kind: 'denied' as const, result: opResult({status: 'denied' as const})}},
		{name: 'unavailable', state: {kind: 'unavailable' as const, result: opResult({status: 'unavailable' as const, retryable: true})}},
		{name: 'failed', state: {kind: 'failed' as const, result: opResult({status: 'failed' as const})}},
	];

	for (const {name, state} of hardFailures) {
		it(`${name}: Add stays available — there are no rows to be wrong about`, () => {
			renderTable({state});
			expect(button(/^add/i).disabled).toBe(false);
		});
	}

	it('loading: Add stays available — nothing has been claimed yet, let alone gone stale', () => {
		renderTable({state: {kind: 'loading'}});
		expect(button(/^add/i).disabled).toBe(false);
	});

	it('stale is the exception: rows exist but may be wrong, so a duplicate is a real hazard', () => {
		renderTable({
			state: {kind: 'stale', rows: ROWS, fetchedAt: FETCHED_AT, failure: opResult({status: 'unavailable', retryable: true})},
			rows: ROWS,
		});
		expect(button(/^add/i).disabled).toBe(true);
	});
});

//---------------------------------------------------------
// 3. Empty and loading are different claims about the server
//---------------------------------------------------------
describe('empty and loading are told apart', () => {
	it('empty: a successful response with no rows says so, with no error styling', () => {
		renderTable({state: {kind: 'empty', fetchedAt: FETCHED_AT}});
		// Two nodes carry this sentence on purpose: the grid's overlay shows it
		// where the rows would be, and a visually-hidden live region outside
		// the grid announces it. They cannot be one node — role="grid" forbids
		// a role="status" child (see the aria-required-children case below).
		expect(screen.getAllByText(/no widget entries yet/i).length).toBeGreaterThan(0);
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('empty: writes stay enabled — there is nothing wrong, there is just nothing yet', () => {
		renderTable({state: {kind: 'empty', fetchedAt: FETCHED_AT}});
		expect(button(/^add/i).disabled).toBe(false);
	});

	it('empty is announced, so a screen reader learns the table filled or emptied', () => {
		renderTable({state: {kind: 'empty', fetchedAt: FETCHED_AT}});
		expect(tableStatus()).toBeDefined();
	});

	it('the announcement is NOT a child of the grid — role="grid" forbids it', () => {
		// axe `aria-required-children` (critical, WCAG 1.3.1): a role="grid"
		// may contain only row/rowgroup. Announcing emptiness from inside the
		// DataGrid's own overlay put a role="status" in there and failed the
		// route-level axe pass on the LB page. Caught by the AFTER-run.
		renderTable({state: {kind: 'empty', fetchedAt: FETCHED_AT}});
		expect(document.querySelector('[role="grid"] [role="status"]')).toBeNull();
		expect(document.querySelector('[role="grid"] [aria-live]')).toBeNull();
	});

	it('loading: does NOT claim the resource is empty before the server has answered', () => {
		renderTable({state: {kind: 'loading'}});
		expect(screen.queryByText(/no widget entries yet/i)).toBeNull();
	});

	it('loading: shows no error banner', () => {
		renderTable({state: {kind: 'loading'}});
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('data: no banner at all, and every write is available', () => {
		renderTable({state: {kind: 'data', rows: ROWS, fetchedAt: FETCHED_AT}, rows: ROWS, selected_rows: ['r1']});
		expect(screen.queryByRole('alert')).toBeNull();
		expect(button(/^add/i).disabled).toBe(false);
		expect(button(/^edit/i).disabled).toBe(false);
		expect(button(/^delete/i).disabled).toBe(false);
	});
});

//---------------------------------------------------------
// 4. The copy is localized like everything else 
//---------------------------------------------------------
describe('page-state copy follows the operator language', () => {
	it('renders the failure in Korean once the language is Korean', async () => {
		await i18n.changeLanguage('ko');
		renderTable({state: {kind: 'unavailable', result: opResult({status: 'unavailable', retryable: true})}});
		// Two halves, and both are needed. Asserting only the absence of the
		// English sentence passes trivially while nothing renders at all —
		// which is precisely the state this suite starts in.
		const banner = screen.getByRole('status');
		expect(banner.textContent).toMatch(/Widget/);
		expect(banner.textContent).not.toMatch(/is temporarily unavailable/i);
	});
});

//---------------------------------------------------------
// 5. Must-not-change pins — expected GREEN today
//---------------------------------------------------------
describe('the legacy error prop keeps working for non-query callers', () => {
	it('error={true} still renders the "Couldn\'t load" banner', () => {
		renderTable({error: true});
		expect(screen.getByText(/couldn't load widget/i)).toBeDefined();
	});

	it('error={false} renders no banner', () => {
		renderTable({error: false});
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('with neither prop the table renders exactly as before', () => {
		renderTable({});
		expect(grid()).not.toBeNull();
		expect(screen.getByText(/no widget entries yet/i)).toBeDefined();
	});
});

//---------------------------------------------------------
// 6. The toolbar is addressable per table, and emits no duplicate id
//
// Two DataTables on one page is the ordinary case (VLAN + its members, the
// two IPsec certificate tables, the three AI rate-limit grids). A literal
// `id="table-bar"` made that emit duplicate DOM ids — invalid HTML, and it
// silently re-aimed every positional toolbar locator the moment a table was
// added above or below. The hook is `data-table-bar`, carrying the same
// `name` the wrapper's `data-table` carries, so a caller can always say WHICH
// toolbar it means.
//---------------------------------------------------------
describe('the toolbar names the table it belongs to', () => {
	function renderTwo() {
		const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
		const props = {columns: COLS, rows: ROWS, selected_rows: [], onChangeSelectedRows: () => {}, onAdd: () => {}, onDelete: () => {}, onRefresh: () => {}};
		return render(
			<QueryClientProvider client={client}>
				<RecoilRoot>
					<DataTable name="VLAN" {...props} />
					<DataTable name="VLAN Member" {...props} />
				</RecoilRoot>
			</QueryClientProvider>,
		);
	}

	it('two tables on one page emit no duplicate DOM id', () => {
		renderTwo();
		const ids = Array.from(document.querySelectorAll('[id]'), el => el.id).filter(id => id.length > 0);
		const duplicated = ids.filter((id, i) => ids.indexOf(id) !== i);
		expect(duplicated).toEqual([]);
	});

	it('each toolbar is reachable by its own table name', () => {
		renderTwo();
		expect(document.querySelectorAll('[data-table-bar]')).toHaveLength(2);
		// The scoped form is what a spec must be able to write: one toolbar,
		// named, no position involved.
		const member = document.querySelectorAll('[data-table-bar="VLAN Member"]');
		expect(member).toHaveLength(1);
		expect(member[0].querySelectorAll('button').length).toBeGreaterThan(0);
	});

	it('the toolbar sits inside the wrapper that carries the same name', () => {
		renderTwo();
		// `[data-table="X"] [data-table-bar]` must resolve — specs that already
		// scope by `data-table` (the AI rate-limit suites) reach the toolbar
		// that way, and a toolbar hoisted out of its wrapper would break them
		// with no other symptom.
		expect(document.querySelectorAll('[data-table="VLAN Member"] [data-table-bar]')).toHaveLength(1);
	});
});

//---------------------------------------------------------
// The delete confirmation lists every row that will be deleted
//---------------------------------------------------------
describe('the delete confirmation names every selected row', () => {
	const IP_COLS: IDataTableColumnDef[] = [
		{data_key: 'ipAddress', header: 'IP Addresses'},
		{data_key: 'dev', header: 'Device'},
	];

	/** Open the confirmation and render what it would show. */
	function confirmationText(rows: Record<string, unknown>[], selected: (string | number)[]): string {
		popups.length = 0;
		renderTable({columns: IP_COLS, rows, selected_rows: selected});
		button(/^Delete Widget$/).click();
		expect(popups).toHaveLength(1);
		cleanup();
		const contents = popups[0].contents;
		if (typeof contents === 'string') return contents;
		const {container} = render(<>{contents as any}</>);
		return container.textContent ?? '';
	}

	it('two selected rows: both are listed, with the count', () => {
		const text = confirmationText(
			[
				{id: 1, ipAddress: '192.168.0.10/24', dev: 'enp0s4'},
				{id: 2, ipAddress: '203.0.113.30/32', dev: 'enp0s4'},
			],
			[1, 2],
		);
		expect(text).toContain('these 2 items');
		expect(text).toContain('192.168.0.10/24');
		expect(text).toContain('203.0.113.30/32');
	});

	it('a row with an empty first cell is still listed, by its next column', () => {
		const text = confirmationText(
			[
				{id: 1, ipAddress: '', dev: 'enp0s4'},
				{id: 2, ipAddress: '203.0.113.30/32', dev: 'enp0s4'},
			],
			[1, 2],
		);
		// Before: the empty label was dropped and the dialog listed one row
		// for a delete of two.
		expect(text).toContain('these 2 items');
		expect(text).toContain('enp0s4');
		expect(text).toContain('203.0.113.30/32');
	});

	it('a row with no text at all is listed by its id rather than left out', () => {
		const text = confirmationText(
			[
				{id: 7, ipAddress: '', dev: ''},
				{id: 8, ipAddress: '203.0.113.30/32', dev: 'enp0s4'},
			],
			[7, 8],
		);
		expect(text).toContain('these 2 items');
		expect(text).toContain('ID 7');
	});

	it('a single row is named in the sentence itself', () => {
		const text = confirmationText([{id: 1, ipAddress: '203.0.113.30/32', dev: 'enp0s4'}], [1]);
		expect(text).toContain('"203.0.113.30/32"');
	});
});

//---------------------------------------------------------
// The grid's own selection drives Edit and Delete
//---------------------------------------------------------
// Every list page passes its selection to the grid as row ids and reads the
// grid's selection back as row ids. These cases go through the real grid, so
// they fail if the ids stop reaching the grid or stop coming back from it.
describe("the grid's selection drives the row actions", () => {
	const MANY = Array.from({length: 31}, (_, i) => ({id: `rule-${i + 1}`, name: `rule ${String(i + 1).padStart(2, '0')}`}));

	function Controlled(props: {rows: {id: string; name: string}[]}) {
		const [selected, setSelected] = useState<GridRowId[]>([]);
		return <DataTable name="Widget" columns={COLS} rows={props.rows} selected_rows={selected} onChangeSelectedRows={setSelected} onAdd={() => {}} onEdit={() => {}} onDelete={() => {}} onRefresh={() => {}} />;
	}

	function confirmation(): string {
		expect(popups).toHaveLength(1);
		const contents = popups[0].contents;
		if (typeof contents === 'string') return contents;
		const {container} = render(<>{contents as any}</>);
		return container.textContent ?? '';
	}

	it('select all in the header, then Delete, names all 31 rows, on every page', () => {
		popups.length = 0;
		const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
		render(
			<QueryClientProvider client={client}>
				<RecoilRoot>
					<Controlled rows={MANY} />
				</RecoilRoot>
			</QueryClientProvider>,
		);
		expect(button(/^Delete Widget$/).disabled).toBe(true);
		fireEvent.click(screen.getByRole('checkbox', {name: 'Select all rows'}));
		expect(button(/^Delete Widget$/).disabled).toBe(false);
		fireEvent.click(button(/^Delete Widget$/));
		cleanup();
		const text = confirmation();
		expect(text).toContain('these 31 items');
		for (const row of MANY) expect(text).toContain(row.name);
	});

	it('one selected row enables Edit and is selected in the grid', () => {
		renderTable({rows: ROWS, selected_rows: ['r1']});
		expect(button(/^Edit Widget$/).disabled).toBe(false);
		const selected = screen.getAllByRole('row', {selected: true});
		expect(selected).toHaveLength(1);
		expect(selected[0].textContent).toContain('alpha');
	});

	it('two selected rows disable Edit, and Delete names both', () => {
		popups.length = 0;
		renderTable({rows: ROWS, selected_rows: ['r1', 'r2']});
		expect(button(/^Edit Widget$/).disabled).toBe(true);
		expect(screen.getAllByRole('row', {selected: true})).toHaveLength(2);
		fireEvent.click(button(/^Delete Widget$/));
		cleanup();
		const text = confirmation();
		expect(text).toContain('these 2 items');
		expect(text).toContain('alpha');
		expect(text).toContain('beta');
	});
});

//---------------------------------------------------------
// 6. A row action named for what it does
//---------------------------------------------------------
// `editAction` renames the row-targeted toolbar action (label, tooltip,
// accessible name, icon). It does not change when the action may run: exactly
// one selected row, and rows the page can vouch for.
describe('editAction renames the row action and keeps its guard', () => {
	const ACTION = {label: 'Add address', tooltip: "Add an address to the selected row's device", icon: 'add' as const};
	const action = () => screen.getByRole('button', {name: ACTION.tooltip}) as HTMLButtonElement;

	it('replaces the label, the accessible name and the icon', () => {
		renderTable({editAction: ACTION, rows: ROWS, selected_rows: ['r1']});
		expect(action().textContent).toBe('Add address');
		expect(action().querySelector('[data-testid="AddIcon"]')).not.toBeNull();
		expect(action().querySelector('[data-testid="ModeIcon"]')).toBeNull();
		expect(screen.queryByRole('button', {name: 'Edit Widget'})).toBeNull();
	});

	it('runs only with exactly one selected row', () => {
		renderTable({editAction: ACTION, rows: ROWS, selected_rows: []});
		expect(action().disabled).toBe(true);
		cleanup();
		renderTable({editAction: ACTION, rows: ROWS, selected_rows: ['r1', 'r2']});
		expect(action().disabled).toBe(true);
		cleanup();
		renderTable({editAction: ACTION, rows: ROWS, selected_rows: ['r1']});
		expect(action().disabled).toBe(false);
	});

	it('stays disabled over rows the page cannot vouch for', () => {
		const stale: PageDataState<unknown> = {kind: 'stale', rows: ROWS, fetchedAt: FETCHED_AT, failure: opResult({status: 'unavailable', retryable: true})};
		renderTable({editAction: ACTION, state: stale, rows: ROWS, selected_rows: ['r1']});
		expect(action().disabled).toBe(true);
	});
});

//---------------------------------------------------------
// Column text and the grid's own text follow the operator language
//---------------------------------------------------------
// Headers and tooltips are written as English keys in the column
// definitions; the table renders them through t(). The grid's own controls
// (pagination, overlays, column menu) come from the data grid's ko/ja locale.
describe('column text follows the operator language', () => {
	const TIP = 'Unavailable while the data on screen is out of date.';
	const LANG_COLS: IDataTableColumnDef[] = [
		{data_key: 'name', header: 'Name'},
		{data_key: 'status', header: 'Status', tooltip: TIP},
		{data_key: 'description', header: 'Name\nDescription'},
	];
	const LANG_ROWS = [{id: 'r1', name: 'alpha', status: 'up', description: 'one'}];

	function headerTexts(): string[] {
		return screen.getAllByRole('columnheader').map(h => h.textContent ?? '');
	}

	it('renders headers, sub-headers and tooltips in Korean', async () => {
		await i18n.changeLanguage('ko');
		renderTable({columns: LANG_COLS, rows: LANG_ROWS});
		expect(headerTexts()).toEqual(expect.arrayContaining(['이름', '상태', '이름설명']));
		expect(screen.getByLabelText('화면의 데이터가 최신이 아니므로 사용할 수 없습니다.')).toBeTruthy();
	});

	it('renders headers in Japanese', async () => {
		await i18n.changeLanguage('ja');
		renderTable({columns: LANG_COLS, rows: LANG_ROWS});
		expect(headerTexts()).toEqual(expect.arrayContaining(['名前', 'ステータス', '名前説明']));
	});

	it("renders the grid's own pagination text in Korean and Japanese", async () => {
		await i18n.changeLanguage('ko');
		renderTable({columns: LANG_COLS, rows: LANG_ROWS});
		expect(screen.getByText('페이지 당 행:')).toBeTruthy();
		cleanup();
		await i18n.changeLanguage('ja');
		renderTable({columns: LANG_COLS, rows: LANG_ROWS});
		expect(screen.getByText('ページあたりの行数:')).toBeTruthy();
	});

	it('follows a language change without being mounted again', async () => {
		renderTable({columns: LANG_COLS, rows: LANG_ROWS});
		expect(headerTexts()).toContain('Name');
		expect(screen.getByText('Rows per page:')).toBeTruthy();
		await act(async () => {
			await i18n.changeLanguage('ko');
		});
		expect(headerTexts()).toContain('이름');
		expect(screen.getByText('페이지 당 행:')).toBeTruthy();
	});

	it('does not translate a header twice when the caller already translated it', async () => {
		// Pin: green before the table translated anything, and must stay so.
		await i18n.changeLanguage('ko');
		renderTable({columns: [{data_key: 'status', header: i18n.t('Status'), tooltip: i18n.t(TIP)}], rows: LANG_ROWS});
		expect(headerTexts()).toContain('상태');
		expect(screen.getByLabelText('화면의 데이터가 최신이 아니므로 사용할 수 없습니다.')).toBeTruthy();
	});

	it('keeps a header the caller translated until the caller renders again', async () => {
		// Pin of a known limit: a caller that passes t('…') text owns it. On a
		// switch between two translated languages the table cannot map the
		// old text back to its key; the caller's next render (in the app, the
		// page reload that follows a language change) brings the new text.
		await i18n.changeLanguage('ko');
		const view = renderTable({columns: [{data_key: 'status', header: i18n.t('Status')}], rows: LANG_ROWS});
		await act(async () => {
			await i18n.changeLanguage('ja');
		});
		expect(headerTexts()).toContain('상태');
		cleanup();
		view.unmount();
		renderTable({columns: [{data_key: 'status', header: i18n.t('Status')}], rows: LANG_ROWS});
		expect(headerTexts()).toContain('ステータス');
	});
});
