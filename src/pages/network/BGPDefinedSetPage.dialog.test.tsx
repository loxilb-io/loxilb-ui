//---------------------------------------------------------
// BGP defined set add dialog: what the operator is left with when a save
// does not go through, and the delete errors of the same page.
//
// A refused add keeps the form as typed, with the error over it; an add with
// no answer keeps the form and reads the list of its type again. The kept
// form sends what it shows. A refused delete shows the gateway's own sentence
// for a precondition failure and the wait the server named.
//
// The page, the shared dialog and the defined set form are mounted for real;
// the form's schema metadata is shaped as the gateway's /meta serves it. The
// table, the six reads and the connector are stubbed.
//---------------------------------------------------------
import 'locales/i18n';
import i18n from 'i18next';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {RecoilRoot} from 'recoil';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {getStableHash} from 'common';
import PopUp from 'components/modal/PopUp';
import {OpResult} from 'connector/fetcher/opResult';
import * as bgp from 'connector/instance/bgp';
import BGPDefinedSetPage from './BGPDefinedSetPage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const TYPES = ['prefix', 'neighbor', 'aspath', 'community', 'extcommunity', 'largecommunity'] as const;

const env = vi.hoisted(() => ({
	// Rows per defined-set type, as the gateway lists them.
	rows: {} as Record<string, any[]>,
	// One query object per type and test: a new object per render would render forever.
	queries: {} as Record<string, any>,
	params: {name: {type: 'string', required: true}},
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/queryHooks', () => {
	const meta = {is_fetched: true, param_fields: env.params, get_param: () => env.params};
	return {useMetadata: () => meta};
});
vi.mock('hooks/query/bgpHooks', () => ({useBGPDefinedSets: (_inst: unknown, type: string) => env.queries[type]}));
vi.mock('connector/instance/bgp', async importOriginal => ({
	...(await importOriginal<object>()),
	request_create_defined_set: vi.fn(),
	request_delete_defined_set: vi.fn(),
}));
vi.mock('components/table/networks/BGPDefinedSetTable', () => ({
	// Row ids as the table derives them: one row per name.
	default: (props: {onAdd?: () => void; onDelete?: () => void; onChangeSelectedRows: (ids: number[]) => void; data: {definedsetsAttr: any[]}}) => (
		<>
			<button type="button" onClick={() => props.onAdd?.()}>
				table-add
			</button>
			<button type="button" onClick={() => props.onChangeSelectedRows([...new Set(props.data.definedsetsAttr.map(row => row.name))].map(name => getStableHash(name)))}>
				table-select-all
			</button>
			<button type="button" onClick={() => props.onDelete?.()}>
				table-delete
			</button>
		</>
	),
}));

const create = vi.mocked(bgp.request_create_defined_set);
const remove = vi.mocked(bgp.request_delete_defined_set);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', extra: Partial<OpResult> = {}): OpResult => ({status, code, localeKey, retryable: false, httpStatus, ...extra});
const PRECONDITION_TEXT = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const UNAVAILABLE_TEXT = 'The service is temporarily unavailable. Please try again later.';
const GATEWAY_SENTENCE = 'the gateway names what its deployment lacks';
const UNKNOWN_TEXT = 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.';
const confirmedAdd = result('confirmed', 'bgp.create_defined_set.ok', 200, 'Operation completed successfully.');

// [name, answer, what the error adds to the mapped text]
const REFUSALS: [string, OpResult, string | undefined][] = [
	['refused as invalid (400)', result('invalid', 'bgp.create_defined_set.rejected', 400, 'The request was rejected as invalid.'), undefined],
	['a conflict (409)', result('invalid', 'bgp.create_defined_set.conflict', 409, 'The request conflicts with an existing item.'), undefined],
	['a server error (500)', result('failed', 'bgp.create_defined_set.failed', 500), undefined],
	['unavailable, with a wait (503)', result('unavailable', 'bgp.create_defined_set.unavailable', 503, UNAVAILABLE_TEXT, {retryable: true, retryAfterSeconds: 5}), 'Try again in 5 s.'],
	['a precondition refusal (412)', result('failed', 'bgp.create_defined_set.precondition_failed', 412, PRECONDITION_TEXT, {rawDetail: GATEWAY_SENTENCE}), GATEWAY_SENTENCE],
];

const NEW_NAME = 'ds-new';

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	env.queries = Object.fromEntries(TYPES.map(type => [type, {data: env.rows[type] ?? [], refetch: vi.fn(async () => ({data: env.rows[type] ?? [], isError: false})), error: null, dataUpdatedAt: 1}]));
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
const errorDialog = () => screen.queryAllByRole('dialog').find(dialog => dialog.getAttribute('aria-labelledby') === 'app-error-dialog-title') ?? null;
const field = (label: string) => within(formDialog()!).getByLabelText(new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( \\*)?$`)) as HTMLInputElement;
/** The dialog's own Add, not the prefix list's Add inside the form. */
const addButton = () => within(formDialog()!).getAllByRole('button', {name: 'Add'}).find(button => !document.getElementById('app-dialog-body')!.contains(button))!;
const sent = (call: number) => JSON.parse(JSON.stringify(create.mock.calls[call][1]));

async function openCreate(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-add'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	await waitFor(() => expect(field('Defined Set Type').value).toBe('prefix'));
	fireEvent.change(field('Defined Set Name'), {target: {value: NEW_NAME}});
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

/** The form is the one the operator typed into, and it can be sent again. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>) {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(formDialog()).not.toBeNull();
	expect(field('Defined Set Name').value).toBe(NEW_NAME);
	expect(field('Defined Set Type').value).toBe('prefix');

	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(formDialog()).not.toBeNull();
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	env.rows = {prefix: [{name: 'ds-1', prefixList: [{ipPrefix: '192.0.2.0/24', masklengthRange: '24..32'}]}]};
	create.mockReset();
	remove.mockReset();
});

afterEach(cleanup);

//---------------------------------------------------------
// Add
//---------------------------------------------------------
describe('BGP defined set add', () => {
	it('pin: a confirmed add sends what was typed, closes the form and reads its type again', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(confirmedAdd);

		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(create).toHaveBeenCalledTimes(1);
		expect(sent(0)).toMatchObject({name: NEW_NAME, definedType: 'prefix'});
		expect(env.queries.prefix.refetch).toHaveBeenCalled();
	});

	it.each(REFUSALS)('keeps the form as typed after %s, with the error over it, and sends it again', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(answer);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		const text = errorDialog()!.textContent ?? '';
		expect(text).toContain(i18n.t(answer.localeKey));
		if (added) expect(text).toContain(added);
		await expectFormKept(user);

		create.mockResolvedValueOnce(confirmedAdd);
		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(create).toHaveBeenCalledTimes(2);
		expect(sent(1)).toEqual(sent(0));
	});

	it('keeps the form after an add with no answer, and reads the list of its type again', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(result('unknown', 'bgp.create_defined_set.outcome_unknown', undefined, UNKNOWN_TEXT));

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain(UNKNOWN_TEXT);
		await expectFormKept(user);
		expect(env.queries.prefix.refetch).toHaveBeenCalled();
	});
});

//---------------------------------------------------------
// Delete
//---------------------------------------------------------
// The delete runs from the table's own confirm. One name can span two types;
// each is deleted by type and name.
const DELETE_REFUSALS: [string, OpResult, string][] = [
	['a precondition refusal (412)', result('failed', 'bgp.delete_defined_set.precondition_failed', 412, PRECONDITION_TEXT, {rawDetail: 'the gateway names what blocks this delete'}), 'the gateway names what blocks this delete'],
	['unavailable, with a wait (503)', result('unavailable', 'bgp.delete_defined_set.unavailable', 503, UNAVAILABLE_TEXT, {retryable: true, retryAfterSeconds: 5}), 'Try again in 5 s.'],
];

/** Select every listed name, delete, and return what the error says. */
async function deleteSelected(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select-all'}));
	await user.click(screen.getByRole('button', {name: 'table-delete'}));
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	return errorDialog()!.textContent ?? '';
}

describe('BGP defined set delete', () => {
	it.each(DELETE_REFUSALS)('a delete refused with %s shows the mapped text and what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(answer);

		const text = await deleteSelected(user);
		expect(remove).toHaveBeenCalledTimes(1);
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it.each(DELETE_REFUSALS)('a delete of a name listed under two types with one refused with %s counts both and shows what the server added', async (_name, answer, added) => {
		env.rows = {...env.rows, neighbor: [{name: 'ds-1', list: ['192.0.2.1']}]};
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(result('confirmed', 'bgp.delete_defined_set.ok', 200, 'Operation completed successfully.')).mockResolvedValueOnce(answer);

		const text = await deleteSelected(user);
		expect(remove).toHaveBeenCalledTimes(2);
		expect(text).toContain('1 succeeded, 1 failed.');
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it('pin: a delete refused as invalid shows the mapped text and not the server prose', async () => {
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(result('invalid', 'bgp.delete_defined_set.rejected', 400, 'The request was rejected as invalid.', {rawDetail: 'internal server prose'}));

		await user.click(screen.getByRole('button', {name: 'table-select-all'}));
		await user.click(screen.getByRole('button', {name: 'table-delete'}));
		await screen.findByText(/The request was rejected as invalid\./);
		expect(document.body.textContent).not.toContain('internal server prose');
	});
});
