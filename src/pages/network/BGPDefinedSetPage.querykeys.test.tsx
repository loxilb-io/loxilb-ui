//---------------------------------------------------------
// BGP defined sets: each type is read, shown, deleted and read again on its
// own.
//
// The page builds one table from six reads, one per defined-set type, and
// tags every row with the type whose read listed it. A delete of a selected
// name goes to every type that holds that name, and an add reads its own type
// again. All of that holds only if the six reads are six separate queries.
//
// The page, its query hooks, the shared query helper, the shared dialog, the
// defined set form and the BGP connector are mounted for real, with a real
// QueryClient; only the HTTP layer (fetch), the instance from the URL, the
// form's field metadata and the table (a probe that keeps the rows it is
// given) are stubbed. The gateway answers each type with its own list, and
// one name is held by two types.
//
// The rows on screen are only the whole list once every type has answered: a
// delete of a selected name goes to the types the screen shows holding it, so
// until a type has answered, or has finally failed, nothing on screen may be
// deleted.
//---------------------------------------------------------
import 'locales/i18n';
import i18n from 'i18next';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {RecoilRoot} from 'recoil';
import {afterEach, beforeEach, describe, expect, it, vi, type Mock} from 'vitest';
import {getStableHash} from 'common';
import PopUp from 'components/modal/PopUp';
import {writesEnabled, type PageDataState} from 'components/state/pageState';
import BGPDefinedSetPage from './BGPDefinedSetPage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const TYPES = ['prefix', 'neighbor', 'aspath', 'community', 'extcommunity', 'largecommunity'] as const;
const SHARED = 'shared';
const NEW_NAME = 'ds-new';

const env = vi.hoisted(() => ({
	// The rows the table was last given, as "<type>:<name>".
	rows: [] as string[],
	// The page state the table was last given.
	state: undefined as PageDataState<unknown> | undefined,
	params: {name: {type: 'string', required: true}},
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/queryHooks', () => {
	const meta = {is_fetched: true, param_fields: env.params, get_param: () => env.params};
	return {useMetadata: () => meta};
});
vi.mock('components/table/networks/BGPDefinedSetTable', () => ({
	default: (props: {onAdd?: () => void; onDelete?: () => void; onChangeSelectedRows: (ids: number[]) => void; data: {definedsetsAttr: {name: string; definedType: string}[]}; state?: PageDataState<unknown>}) => {
		env.rows = props.data.definedsetsAttr.map(row => `${row.definedType}:${row.name}`);
		env.state = props.state;
		return (
			<>
				<button type="button" onClick={() => props.onAdd?.()}>
					table-add
				</button>
				<button type="button" onClick={() => props.onChangeSelectedRows([getStableHash(SHARED)])}>
					table-select-shared
				</button>
				<button type="button" onClick={() => props.onDelete?.()}>
					table-delete
				</button>
			</>
		);
	},
}));

//---------------------------------------------------------
// Fixtures: what the gateway lists per type
//---------------------------------------------------------
type Row = {name: string; prefixList?: {ipPrefix: string; masklengthRange: string}[]; list?: string[]};
const LISTED: Record<(typeof TYPES)[number], Row[]> = {
	prefix: [
		{name: SHARED, prefixList: [{ipPrefix: '192.0.2.0/24', masklengthRange: '24..32'}]},
		{name: 'pfx-only', prefixList: [{ipPrefix: '198.51.100.0/24', masklengthRange: ''}]},
	],
	neighbor: [{name: 'nbr-1', list: ['192.0.2.1']}],
	aspath: [{name: 'as-1', list: ['^65000_']}],
	community: [{name: SHARED, list: ['65000:1']}],
	extcommunity: [{name: 'ext-1', list: ['rt:65000:2']}],
	largecommunity: [{name: 'large-1', list: ['65000:3:4']}],
};
let listed: Record<string, Row[]>;
// A type whose list answers only when its gate opens.
let gates: Record<string, Promise<void>>;
// Types whose list answers 500 every time.
let failing: Set<string>;

const tagged = (lists: Record<string, Row[]>) => TYPES.flatMap(type => (lists[type] ?? []).map(row => `${type}:${row.name}`)).sort();
const shown = () => [...env.rows].sort();

const SET_PATH = /^\/config\/bgp\/policy\/definedsets\/([a-z]+)(?:\/([^/]+))?$/;

/** The gateway as the connector reaches it: the method and the path pick the answer. */
async function answer(url: string, init?: RequestInit): Promise<Response> {
	const method = init?.method ?? 'GET';
	const path = new URL(url, 'http://ui.test').pathname.replace(/^.*\/netlox\/v1/, '');
	const match = SET_PATH.exec(path);
	const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {status, statusText: 'x', headers: {'Content-Type': 'application/json', 'X-Loxi-Error-Origin': 'gateway'}});
	if (!match) return json(500, {});
	const [, type, name] = match;
	if (method === 'GET' && name === 'all') {
		await gates[type];
		if (failing.has(type)) return json(500, {});
		return json(200, {definedsetsAttr: listed[type] ?? []});
	}
	if (method === 'DELETE' && name) return json(200, {});
	if (method === 'POST' && !name) {
		listed = {...listed, [type]: [...(listed[type] ?? []), {name: NEW_NAME, list: []}]};
		return json(200, {});
	}
	return json(500, {});
}

const calls = (method: string) =>
	(global.fetch as Mock).mock.calls
		.filter(([, init]) => ((init as RequestInit | undefined)?.method ?? 'GET') === method)
		.map(([url]) => new URL(String(url), 'http://ui.test').pathname.replace(/^.*\/netlox\/v1/, ''));
/** How many times each type's list was read. */
const readsPerType = () => Object.fromEntries(TYPES.map(type => [type, calls('GET').filter(path => path === `/config/bgp/policy/definedsets/${type}/all`).length]));
const oncePerType = (extra: Partial<Record<(typeof TYPES)[number], number>> = {}) => ({...Object.fromEntries(TYPES.map(type => [type, 1])), ...extra});

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});
const SETTLE = {timeout: 5000};

function mount() {
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<BGPDefinedSetPage />
					<PopUp />
				</MemoryRouter>
			</QueryClientProvider>
		</RecoilRoot>,
	);
}

/** The shared form dialog (not the error popup, which is a dialog too). */
const formDialog = () => (document.getElementById('app-dialog-body')?.closest('[role="dialog"]') as HTMLElement | undefined) ?? null;
const field = (label: string) => within(formDialog()!).getByLabelText(new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( \\*)?$`)) as HTMLInputElement;
/** The dialog's own Add, not the prefix list's Add inside the form. */
const addButton = () => within(formDialog()!).getAllByRole('button', {name: 'Add'}).find(button => !document.getElementById('app-dialog-body')!.contains(button))!;

beforeEach(async () => {
	await i18n.changeLanguage('en');
	listed = {...LISTED};
	gates = {};
	failing = new Set();
	env.rows = [];
	env.state = undefined;
	vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => answer(url, init)));
	localStorage.clear();
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

//---------------------------------------------------------
// Reads
//---------------------------------------------------------
describe('BGP defined set reads', () => {
	it('tags every row with the type whose read listed it, and reads each type once', async () => {
		mount();

		await waitFor(() => expect(shown()).toEqual(tagged(LISTED)), SETTLE);
		expect(readsPerType()).toEqual(oncePerType());
	});
});

//---------------------------------------------------------
// Writes wait for every type
//---------------------------------------------------------
describe('BGP defined set writes before every type has answered', () => {
	it('holds them while one type has not answered, and allows them once it has', async () => {
		let open!: () => void;
		gates.community = new Promise<void>(resolve => (open = resolve));
		mount();
		// Five types have answered; the community list, which also holds the
		// shared name, has not.
		await waitFor(() => expect(shown()).toEqual(tagged({...LISTED, community: []})), SETTLE);
		expect(env.state?.kind).toBe('loading');
		expect(writesEnabled(env.state!)).toBe(false);

		open();
		await waitFor(() => expect(shown()).toEqual(tagged(LISTED)), SETTLE);
		await waitFor(() => expect(env.state?.kind).toBe('data'), SETTLE);
		expect(writesEnabled(env.state!)).toBe(true);
	});

	it('holds them while one type is being read again after a failure, and still once it has failed', async () => {
		failing.add('community');
		mount();
		await waitFor(() => expect(shown()).toEqual(tagged({...LISTED, community: []})), SETTLE);
		// The community read failed and is being tried again: no final error yet.
		await waitFor(() => expect(readsPerType().community).toBeGreaterThanOrEqual(2), {timeout: 8000});
		expect(env.state?.kind).toBe('loading');
		expect(writesEnabled(env.state!)).toBe(false);

		// Its last try failed: the five lists stay readable, and may not be acted on.
		await waitFor(() => expect(env.state?.kind).toBe('stale'), {timeout: 15_000});
		expect(readsPerType().community).toBe(4);
		expect(writesEnabled(env.state!)).toBe(false);
	});
});

//---------------------------------------------------------
// Delete
//---------------------------------------------------------
describe('BGP defined set delete', () => {
	it('sends a name held by two types to those two types only, and reads those two again', async () => {
		const user = userEvent.setup();
		mount();
		// Both types that hold the name have answered.
		await waitFor(() => expect(shown()).toEqual(expect.arrayContaining([`prefix:${SHARED}`, `community:${SHARED}`])), SETTLE);

		await user.click(screen.getByRole('button', {name: 'table-select-shared'}));
		await user.click(screen.getByRole('button', {name: 'table-delete'}));

		await screen.findByText('Deleted 2 item(s) successfully.', undefined, SETTLE);
		expect(calls('DELETE').sort()).toEqual([`/config/bgp/policy/definedsets/community/${SHARED}`, `/config/bgp/policy/definedsets/prefix/${SHARED}`]);
		await waitFor(() => expect(readsPerType()).toEqual(oncePerType({prefix: 2, community: 2})), SETTLE);
	});
});

//---------------------------------------------------------
// Add
//---------------------------------------------------------
describe('BGP defined set add', () => {
	it('reads only its own type again, and every other type keeps the rows it listed', async () => {
		const user = userEvent.setup();
		mount();
		await waitFor(() => expect(shown()).toEqual(expect.arrayContaining([`prefix:${SHARED}`, `community:${SHARED}`])), SETTLE);

		await user.click(screen.getByRole('button', {name: 'table-add'}));
		await waitFor(() => expect(formDialog()).not.toBeNull());
		await waitFor(() => expect(field('Defined Set Type').value).toBe('prefix'));
		fireEvent.change(field('Defined Set Name'), {target: {value: NEW_NAME}});
		fireEvent.change(field('Defined Set Type'), {target: {value: 'community'}});
		await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));

		await user.click(addButton());
		await screen.findByText('Added successfully.', undefined, SETTLE);
		expect(calls('POST')).toEqual(['/config/bgp/policy/definedsets/community']);

		await waitFor(() => expect(shown()).toEqual(tagged(listed)), SETTLE);
		expect(shown()).toContain(`community:${NEW_NAME}`);
		expect(readsPerType()).toEqual(oncePerType({community: 2}));
	});
});
