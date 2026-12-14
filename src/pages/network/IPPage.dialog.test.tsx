//---------------------------------------------------------
// IP "Add address" dialog: what the operator is left with when a save does
// not go through.
//
// A refused save keeps the form as typed, with the error over it. The
// gateway can store the address and still answer a failure (the link it
// then brings up did not come up), and it answers the same failure for an
// address that is already there. After a failure or no answer the list is
// read: an address now on the device closes the form with a sentence that
// says so and that the gateway still reported a failure, never a success.
//
// The page, the shared dialog and the IP form are mounted for real; the
// form's schema metadata is shaped as the gateway's /meta serves it. The
// table, the reads and the connector are stubbed.
//---------------------------------------------------------
import 'locales/i18n';
import i18n from 'i18next';
import {getStableHash} from 'common';
import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {RecoilRoot} from 'recoil';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import PopUp from 'components/modal/PopUp';
import {OpResult} from 'connector/fetcher/opResult';
import * as ip from 'connector/instance/ip';
import IPPage from './IPPage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => ({
	rows: [] as any[],
	// What the list reads after the save; the rows as they were when unset.
	after: undefined as any[] | undefined,
	readFails: false,
	refetch: undefined as any,
	params: {
		dev: {type: 'string', required: true},
		ipAddress: {type: 'string', required: true},
	},
	ports: [{portName: 'eth0', portNo: 1}],
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/queryHooks', () => {
	const meta = {is_fetched: true, param_fields: env.params, get_param: () => env.params};
	const ports = {data: env.ports};
	return {
		useIPAttr: () => ({data: env.rows, refetch: env.refetch, isSuccess: true, dataUpdatedAt: 0, error: null}),
		useMetadata: () => meta,
		usePortAttr: () => ports,
	};
});
vi.mock('components/state/pageState', async importOriginal => ({
	...(await importOriginal<typeof import('components/state/pageState')>()),
	toPageState: () => ({kind: 'data'}),
}));
vi.mock('connector/instance/ip', async importOriginal => ({
	...(await importOriginal<object>()),
	request_create_ipv4: vi.fn(),
	request_delete_ipv4: vi.fn(),
}));
vi.mock('components/table/networks/IPTable', () => ({
	default: (props: {onChangeSelectedRows: (ids: number[]) => void; onUpdate?: () => void; onDelete?: () => void; data: {ipAttr: any[]}}) => (
		<>
			<button type="button" onClick={() => props.onChangeSelectedRows([getStableHash('eth0_192.0.2.5/24')])}>
				table-select
			</button>
			<button type="button" onClick={() => props.onUpdate?.()}>
				table-add-address
			</button>
			<button type="button" onClick={() => props.onChangeSelectedRows(props.data.ipAttr.map(row => getStableHash(`${row.dev || ''}_${row.ipAddress.join(', ') || ''}`)))}>
				table-select-all
			</button>
			<button type="button" onClick={() => props.onDelete?.()}>
				table-delete
			</button>
		</>
	),
}));
vi.mock('components/layout/LowerSection', () => ({default: () => null}));

const create = vi.mocked(ip.request_create_ipv4);
const remove = vi.mocked(ip.request_delete_ipv4);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', rawDetail?: string): OpResult => ({status, code, localeKey, retryable: false, httpStatus, rawDetail});
const confirmed = result('confirmed', 'ip.create_ipv4.ok', 200, 'Operation completed successfully.');
const reportedFailure = result('failed', 'ip.create_ipv4.reported_failure', 200);
const noAnswer = result('unknown', 'ip.create_ipv4.outcome_unknown', undefined, 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.');
const GATEWAY_SENTENCE = 'the gateway names what its deployment lacks';
const FAILED_TEXT = 'The operation could not be completed.';

const REFUSALS: [string, OpResult][] = [
	['refused as invalid (400)', result('invalid', 'ip.create_ipv4.rejected', 400, 'The request was rejected as invalid.')],
	['a conflict (409)', result('invalid', 'ip.create_ipv4.conflict', 409, 'The request conflicts with an existing item.')],
	['denied (403)', result('denied', 'ip.create_ipv4.denied', 403, 'Permission denied')],
	['a server error (500)', result('failed', 'ip.create_ipv4.failed', 500)],
	['a failure reported in a 200 body', reportedFailure],
	['unavailable (503)', result('unavailable', 'ip.create_ipv4.unavailable', 503, 'The service is temporarily unavailable. Please try again later.')],
	['a precondition refusal (412)', result('failed', 'ip.create_ipv4.precondition_failed', 412, 'This gateway is not configured to accept this request. The request is valid; its deployment must change.', GATEWAY_SENTENCE)],
];
const expectedText = (answer: OpResult) => (answer.rawDetail ? answer.rawDetail : i18n.t(answer.localeKey));

const ROW = {dev: 'eth0', ipAddress: ['192.0.2.5/24'], sync: 0};
const ADDED = '192.0.2.30/32';
const SENT = {dev: 'eth0', ipAddress: ADDED};
const ON_DEVICE = '192.0.2.30/32 is on eth0 now, but the gateway still reported a failure. The link may not be up; check the device before relying on the address.';

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<IPPage />
					<PopUp />
				</MemoryRouter>
			</QueryClientProvider>
		</RecoilRoot>,
	);
}

/** The shared form dialog (not the error popup, which is a dialog too). */
const formDialog = () => (document.getElementById('app-dialog-body')?.closest('[role="dialog"]') as HTMLElement | undefined) ?? null;
const errorDialog = () => screen.queryAllByRole('dialog').find(dialog => dialog.getAttribute('aria-labelledby') === 'app-error-dialog-title') ?? null;
const addressField = () => within(formDialog()!).getByLabelText(/^IP Address( \*)?$/) as HTMLInputElement;
const addButton = () => within(formDialog()!).getByRole('button', {name: 'Add'});
const body = (call: number) => JSON.parse(JSON.stringify(create.mock.calls[call][1]));

// setTimeout is faked: the page waits 1 s before it reads the list after a
// failure, and the test moves the clock instead of waiting. The fake clock
// also runs with real time, so the dialog's transitions are not stalled.
const setupUser = () => userEvent.setup({advanceTimers: vi.advanceTimersByTime});
const wait = (ms: number) => act(async () => {
	await vi.advanceTimersByTimeAsync(ms);
});

/** Press Add and let the page's 1 s wait before a read-back pass. */
async function send(user: ReturnType<typeof userEvent.setup>) {
	await user.click(addButton());
	await wait(1000);
}

async function openAddAddress(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select'}));
	await user.click(screen.getByRole('button', {name: 'table-add-address'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	await waitFor(() => expect(addressField().value).toBe(ROW.ipAddress[0]));
	fireEvent.change(addressField(), {target: {value: ADDED}});
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

/** The form is the one the operator typed into, and it can be sent again. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>) {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(formDialog()).not.toBeNull();
	expect(addressField().value).toBe(ADDED);

	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(formDialog()).not.toBeNull();
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

beforeEach(async () => {
	vi.useFakeTimers({toFake: ['setTimeout'], shouldAdvanceTime: true});
	await i18n.changeLanguage('en');
	env.rows = [ROW];
	env.after = undefined;
	env.readFails = false;
	env.refetch = vi.fn(async () => (env.readFails ? {data: undefined, isError: true} : {data: env.after ?? env.rows, isError: false}));
	create.mockReset();
	remove.mockReset();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe('IP add address', () => {
	it.each(REFUSALS)('keeps the form as typed after %s, and sends the same body again', async (_name, answer) => {
		const user = setupUser();
		mount();
		await openAddAddress(user);
		create.mockResolvedValueOnce(answer);

		await send(user);
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add IP address.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(expectedText(answer), {exact: false})).toBeTruthy();
		await expectFormKept(user);

		create.mockResolvedValueOnce(confirmed);
		await send(user);
		await screen.findByText('IP address added successfully.');
		expect(create).toHaveBeenCalledTimes(2);
		expect(body(0)).toEqual(SENT);
		expect(body(1)).toEqual(body(0));
	});

	it.each([
		['a failure', reportedFailure],
		['no answer', noAnswer],
	])('after %s the list is read; an address not on the device keeps the form', async (_name, answer) => {
		const user = setupUser();
		mount();
		await openAddAddress(user);
		create.mockResolvedValueOnce(answer);

		await send(user);
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(env.refetch).toHaveBeenCalled();
		expect(within(errorDialog()!).getByText(expectedText(answer), {exact: false})).toBeTruthy();
		await expectFormKept(user);
	});

	it.each([
		['a failure', reportedFailure],
		['no answer', noAnswer],
	])('after %s an address the list shows on the device closes the form, without claiming success', async (_name, answer) => {
		const user = setupUser();
		mount();
		await openAddAddress(user);
		env.after = [{...ROW, ipAddress: [...ROW.ipAddress, ADDED]}];
		create.mockResolvedValueOnce(answer);

		await send(user);
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add IP address.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(ON_DEVICE, {exact: false})).toBeTruthy();
		await waitFor(() => expect(formDialog()).toBeNull());
		expect(screen.queryByText('IP address added successfully.')).toBeNull();
		expect(create).toHaveBeenCalledTimes(1);
	});

	it('after a failure the dialog stays busy for 1 s, then reads the list', async () => {
		const user = setupUser();
		mount();
		await openAddAddress(user);
		create.mockResolvedValueOnce(reportedFailure);

		await user.click(addButton());
		await wait(500);
		expect(env.refetch).not.toHaveBeenCalled();
		expect(within(formDialog()!).getByRole('button', {name: 'Cancel'})).toHaveProperty('disabled', true);
		expect(errorDialog()).toBeNull();

		await wait(500);
		await waitFor(() => expect(env.refetch).toHaveBeenCalledTimes(1));
		await expectFormKept(user);
	});

	it('the same address on another device is not read as this one', async () => {
		const user = setupUser();
		mount();
		await openAddAddress(user);
		env.after = [ROW, {dev: 'eth1', ipAddress: [ADDED], sync: 0}];
		create.mockResolvedValueOnce(reportedFailure);

		await send(user);
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).queryByText(/is on eth/)).toBeNull();
		await expectFormKept(user);
	});

	it('a failure whose read-back fails keeps the form with the failure', async () => {
		const user = setupUser();
		mount();
		await openAddAddress(user);
		env.readFails = true;
		create.mockResolvedValueOnce(reportedFailure);

		await send(user);
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(FAILED_TEXT, {exact: false})).toBeTruthy();
		await expectFormKept(user);
	});

	it('pin: a confirmed save closes the form and reports the address added', async () => {
		const user = setupUser();
		mount();
		await openAddAddress(user);
		create.mockResolvedValueOnce(confirmed);

		await send(user);
		await screen.findByText('IP address added successfully.');
		expect(body(0)).toEqual(SENT);
		expect(screen.queryByLabelText(/^IP Address/)).toBeNull();
		expect(errorDialog()).toBeNull();
	});
});

//---------------------------------------------------------
// Delete
//---------------------------------------------------------
// The delete runs from the table's own confirm. A precondition refusal shows
// the gateway's own sentence and a refusal that names a wait shows the wait,
// for one address and for a selection where the other address went.
const DELETE_PRECONDITION_TEXT = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const DELETE_GATEWAY_SENTENCE = 'the gateway names what blocks this delete';
const DELETE_REFUSALS: [string, OpResult, string][] = [
	['a precondition refusal (412)', {status: 'failed', code: 'ip.delete.precondition_failed', localeKey: DELETE_PRECONDITION_TEXT, retryable: false, httpStatus: 412, rawDetail: DELETE_GATEWAY_SENTENCE}, DELETE_GATEWAY_SENTENCE],
	['unavailable, with a wait (503)', {status: 'unavailable', code: 'ip.delete.unavailable', localeKey: 'The service is temporarily unavailable. Please try again later.', retryable: true, httpStatus: 503, retryAfterSeconds: 5}, 'Try again in 5 s.'],
];
const deleteHeadline = () => i18n.t('Failed to delete {{resourceType}}.', {resourceType: i18n.t('IP address')});

/** Select every listed address, delete, and return what the error says. */
async function deleteSelected(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select-all'}));
	await user.click(screen.getByRole('button', {name: 'table-delete'}));
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	return errorDialog()!.textContent ?? '';
}

describe('IP address delete', () => {
	it.each(DELETE_REFUSALS)('a delete refused with %s shows the mapped text and what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(answer);

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it.each(DELETE_REFUSALS)('a delete of two addresses with one refused with %s counts both and shows what the server added', async (_name, answer, added) => {
		env.rows = [ROW, {dev: 'eth1', ipAddress: ['192.0.2.6/24'], sync: 0}];
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce({status: 'confirmed', code: 'ip.delete.ok', localeKey: 'Operation completed successfully.', retryable: false, httpStatus: 200}).mockResolvedValueOnce(answer);

		const text = await deleteSelected(user);
		expect(remove).toHaveBeenCalledTimes(2);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain('1 succeeded, 1 failed.');
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it('pin: a delete refused as invalid shows the mapped text and not the server prose', async () => {
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce({status: 'invalid', code: 'ip.delete.rejected', localeKey: 'The request was rejected as invalid.', retryable: false, httpStatus: 400, rawDetail: 'internal server prose'});

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain('The request was rejected as invalid.');
		expect(text).not.toContain('internal server prose');
	});
});
