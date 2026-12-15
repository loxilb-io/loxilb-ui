//---------------------------------------------------------
// BGP neighbor add dialog: what the operator is left with when a save does
// not go through, and the delete errors of the same page.
//
// A refused add keeps the form as typed, with the error over it; an add with
// no answer keeps the form and reads the list again. The kept form sends what
// it shows. A delete names the neighbor's remote AS, as the gateway's
// specification asks of this version; a row that lists none is reported and
// not sent. A refused delete shows the gateway's own sentence for a
// precondition failure and the wait the server named.
//
// The page, the shared dialog and the neighbor form are mounted for real; the
// form's schema metadata is shaped as the gateway's /meta serves it. The
// table, the reads and the connector are stubbed.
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
import BGPNeighborPage from './BGPNeighborPage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => ({
	rows: [] as any[],
	refetch: undefined as any,
	// One object per test: a new object per render would render forever.
	query: undefined as any,
	params: {
		ipAddress: {type: 'string', required: true},
		remoteAs: {type: 'integer', format: 'int64', required: true},
		remotePort: {type: 'integer', format: 'int64', required: false},
		setMultiHop: {type: 'boolean', required: false},
	},
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/queryHooks', () => {
	const meta = {is_fetched: true, param_fields: env.params, get_param: () => env.params};
	return {useMetadata: () => meta};
});
vi.mock('hooks/query/bgpHooks', () => ({useBGPNeighbors: () => env.query}));
vi.mock('components/state/pageState', async importOriginal => ({
	...(await importOriginal<typeof import('components/state/pageState')>()),
	toPageState: () => ({kind: 'data'}),
}));
vi.mock('connector/instance/bgp', async importOriginal => ({
	...(await importOriginal<object>()),
	request_create_bgp_neighbor: vi.fn(),
	request_delete_bgp_neighbor: vi.fn(),
}));
vi.mock('components/table/networks/BGPNeighborTable', () => ({
	// Row ids as the table derives them.
	default: (props: {onAdd?: () => void; onDelete?: () => void; onChangeSelectedRows: (ids: number[]) => void; data: {bgpNeiAttr: any[]}}) => (
		<>
			<button type="button" onClick={() => props.onAdd?.()}>
				table-add
			</button>
			<button type="button" onClick={() => props.onChangeSelectedRows(props.data.bgpNeiAttr.map(row => getStableHash(String(row.ipAddress ?? ''))))}>
				table-select-all
			</button>
			<button type="button" onClick={() => props.onDelete?.()}>
				table-delete
			</button>
		</>
	),
}));

const create = vi.mocked(bgp.request_create_bgp_neighbor);
const remove = vi.mocked(bgp.request_delete_bgp_neighbor);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', extra: Partial<OpResult> = {}): OpResult => ({status, code, localeKey, retryable: false, httpStatus, ...extra});
const PRECONDITION_TEXT = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const UNAVAILABLE_TEXT = 'The service is temporarily unavailable. Please try again later.';
const GATEWAY_SENTENCE = 'the gateway names what its deployment lacks';
const UNKNOWN_TEXT = 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.';

// [name, answer, what the error adds to the mapped text]
const REFUSALS: [string, OpResult, string | undefined][] = [
	['refused as invalid (400)', result('invalid', 'bgp.create_bgp_neighbor.rejected', 400, 'The request was rejected as invalid.'), undefined],
	['a conflict (409)', result('invalid', 'bgp.create_bgp_neighbor.conflict', 409, 'The request conflicts with an existing item.'), undefined],
	['a server error (500)', result('failed', 'bgp.create_bgp_neighbor.failed', 500), undefined],
	['unavailable, with a wait (503)', result('unavailable', 'bgp.create_bgp_neighbor.unavailable', 503, UNAVAILABLE_TEXT, {retryable: true, retryAfterSeconds: 5}), 'Try again in 5 s.'],
	['a precondition refusal (412)', result('failed', 'bgp.create_bgp_neighbor.precondition_failed', 412, PRECONDITION_TEXT, {rawDetail: GATEWAY_SENTENCE}), GATEWAY_SENTENCE],
];

const NEW_IP = '192.0.2.10';
const NEW_AS = '65010';
const LISTED = [
	{ipAddress: '192.0.2.7', remoteAs: 65001, state: 'Established', updowntime: '1h'},
	{ipAddress: '192.0.2.8', remoteAs: 65002, state: 'Established', updowntime: '1h'},
];

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	env.query = {data: env.rows, refetch: env.refetch, isSuccess: true, dataUpdatedAt: 0, error: null};
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<BGPNeighborPage />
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
/** The dialog's own Add, not a button inside the form. */
const addButton = () => within(formDialog()!).getAllByRole('button', {name: 'Add'}).find(button => !document.getElementById('app-dialog-body')!.contains(button))!;

async function openCreate(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-add'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	fireEvent.change(field('IP Address'), {target: {value: NEW_IP}});
	fireEvent.change(field('Remote AS'), {target: {value: NEW_AS}});
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

/** The form is the one the operator typed into, and it can be sent again. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>) {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(formDialog()).not.toBeNull();
	expect(field('IP Address').value).toBe(NEW_IP);
	expect(field('Remote AS').value).toBe(NEW_AS);

	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(formDialog()).not.toBeNull();
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	env.rows = [LISTED[0]];
	env.refetch = vi.fn(async () => ({data: env.rows, isError: false}));
	create.mockReset();
	remove.mockReset();
});

afterEach(cleanup);

//---------------------------------------------------------
// Add
//---------------------------------------------------------
describe('BGP neighbor add', () => {
	it('pin: a confirmed add sends what was typed and closes the form', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(result('confirmed', 'bgp.create_bgp_neighbor.ok', 200, 'Operation completed successfully.'));

		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(create).toHaveBeenCalledTimes(1);
		expect(create.mock.calls[0][1]).toMatchObject({ipAddress: NEW_IP, remoteAs: Number(NEW_AS)});
		expect(screen.queryByLabelText(/^IP Address/)).toBeNull();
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

		create.mockResolvedValueOnce(result('confirmed', 'bgp.create_bgp_neighbor.ok', 200, 'Operation completed successfully.'));
		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(create).toHaveBeenCalledTimes(2);
		expect(JSON.parse(JSON.stringify(create.mock.calls[1][1]))).toEqual(JSON.parse(JSON.stringify(create.mock.calls[0][1])));
	});

	it('keeps the form after an add with no answer, and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(result('unknown', 'bgp.create_bgp_neighbor.outcome_unknown', undefined, UNKNOWN_TEXT));

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain(UNKNOWN_TEXT);
		await expectFormKept(user);
		expect(env.refetch).toHaveBeenCalled();
	});
});

//---------------------------------------------------------
// Delete
//---------------------------------------------------------
// The delete runs from the table's own confirm.
const DELETE_REFUSALS: [string, OpResult, string][] = [
	['a precondition refusal (412)', result('failed', 'bgp.delete_bgp_neighbor.precondition_failed', 412, PRECONDITION_TEXT, {rawDetail: 'the gateway names what blocks this delete'}), 'the gateway names what blocks this delete'],
	['unavailable, with a wait (503)', result('unavailable', 'bgp.delete_bgp_neighbor.unavailable', 503, UNAVAILABLE_TEXT, {retryable: true, retryAfterSeconds: 5}), 'Try again in 5 s.'],
];
const deleted = result('confirmed', 'bgp.delete_bgp_neighbor.ok', 200, 'Operation completed successfully.');

async function selectAndDelete(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select-all'}));
	await user.click(screen.getByRole('button', {name: 'table-delete'}));
}

/** Select every listed neighbor, delete, and return what the error says. */
async function deleteSelected(user: ReturnType<typeof userEvent.setup>) {
	await selectAndDelete(user);
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	return errorDialog()!.textContent ?? '';
}

describe('BGP neighbor delete', () => {
	it('sends the remote AS each selected neighbor lists', async () => {
		env.rows = LISTED;
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValue(deleted);

		await selectAndDelete(user);
		await screen.findByText('Deleted 2 item(s) successfully.');
		expect(remove).toHaveBeenCalledTimes(2);
		expect(remove).toHaveBeenCalledWith(expect.anything(), '192.0.2.7', 65001);
		expect(remove).toHaveBeenCalledWith(expect.anything(), '192.0.2.8', 65002);
	});

	it('a neighbor listed without a remote AS is reported, and no delete is sent', async () => {
		env.rows = [{ipAddress: '192.0.2.9', state: 'Idle', updowntime: '0s'}];
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValue(deleted);

		const text = await deleteSelected(user);
		expect(text).toContain(i18n.t('{{ip}} is listed without a remote AS, so no delete was sent for it. Refresh the list and try again.', {ip: '192.0.2.9'}));
		expect(remove).not.toHaveBeenCalled();
	});

	it.each(DELETE_REFUSALS)('a delete refused with %s shows the mapped text and what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(answer);

		const text = await deleteSelected(user);
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it.each(DELETE_REFUSALS)('a delete of two neighbors with one refused with %s counts both and shows what the server added', async (_name, answer, added) => {
		env.rows = LISTED;
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(deleted).mockResolvedValueOnce(answer);

		const text = await deleteSelected(user);
		expect(remove).toHaveBeenCalledTimes(2);
		expect(text).toContain('1 succeeded, 1 failed.');
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it('pin: a delete refused as invalid shows the mapped text and not the server prose', async () => {
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(result('invalid', 'bgp.delete_bgp_neighbor.rejected', 400, 'The request was rejected as invalid.', {rawDetail: 'internal server prose'}));

		await selectAndDelete(user);
		await screen.findByText(/The request was rejected as invalid\./);
		expect(document.body.textContent).not.toContain('internal server prose');
	});
});
