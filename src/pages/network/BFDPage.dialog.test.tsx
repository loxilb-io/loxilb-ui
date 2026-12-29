//---------------------------------------------------------
// BFD add dialog: what the operator is left with when a save does not go
// through.
//
// A refused save keeps the form as typed, with the error over it; a save
// with no answer keeps the form and reads the list again. The kept form
// sends what it shows.
//
// The page, the shared dialog and the BFD form are mounted for real; the
// form's schema metadata is shaped as the gateway's /meta serves it. The
// table, the reads and the connector are stubbed.
//---------------------------------------------------------
import 'locales/i18n';
import i18n from 'i18next';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {getStableHash} from 'common';
import PopUp from 'components/modal/PopUp';
import {OpResult} from 'connector/fetcher/opResult';
import * as bfd from 'connector/instance/bfd';
import BFDPage from './BFDPage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => ({
	rows: [] as any[],
	refetch: undefined as any,
	// BfdEntry has no `required` list, so every field is optional.
	params: {
		instance: {type: 'string', required: false},
		remoteIp: {type: 'string', required: false},
		sourceIp: {type: 'string', required: false},
		interval: {type: 'integer', format: 'uint64', required: false},
		retryCount: {type: 'integer', format: 'uint8', required: false},
	},
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/queryHooks', () => {
	const meta = {is_fetched: true, param_fields: env.params, get_param: () => env.params};
	return {
		useBFD: () => ({data: env.rows, refetch: env.refetch, isSuccess: true, dataUpdatedAt: 0, error: null}),
		useMetadata: () => meta,
	};
});
vi.mock('components/state/pageState', async importOriginal => ({
	...(await importOriginal<typeof import('components/state/pageState')>()),
	toPageState: () => ({kind: 'data'}),
}));
vi.mock('connector/instance/bfd', async importOriginal => ({
	...(await importOriginal<object>()),
	request_create_bfd: vi.fn(),
	request_delete_bfd: vi.fn(),
}));
vi.mock('components/table/networks/BFDTable', () => ({
	// Row ids as the page derives them.
	default: (props: {onAdd?: () => void; onDelete?: () => void; onChangeSelectedRows: (ids: any[]) => void; data: {Attr: any[]}}) => (
		<>
			<button type="button" onClick={() => props.onAdd?.()}>
				table-add
			</button>
			<button type="button" onClick={() => props.onChangeSelectedRows(props.data.Attr.map(row => getStableHash(`${row.instance || ''}_${row.remoteIp || ''}_${row.sourceIP || ''}_${row.port || ''}`)))}>
				table-select-all
			</button>
			<button type="button" onClick={() => props.onDelete?.()}>
				table-delete
			</button>
		</>
	),
}));

const create = vi.mocked(bfd.request_create_bfd);
const remove = vi.mocked(bfd.request_delete_bfd);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', rawDetail?: string): OpResult => ({status, code, localeKey, retryable: false, httpStatus, rawDetail});
const confirmed = result('confirmed', 'bfd.create_bfd.ok', 200, 'Operation completed successfully.');
const UNKNOWN_TEXT = 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.';
const GATEWAY_SENTENCE = 'the gateway names what its deployment lacks';

const REFUSALS: [string, OpResult][] = [
	['refused as invalid (400)', result('invalid', 'bfd.create_bfd.rejected', 400, 'The request was rejected as invalid.')],
	['a conflict (409)', result('invalid', 'bfd.create_bfd.conflict', 409, 'The request conflicts with an existing item.')],
	['denied (403)', result('denied', 'bfd.create_bfd.denied', 403, 'Permission denied')],
	['a server error (500)', result('failed', 'bfd.create_bfd.failed', 500)],
	['a failure reported in a 200 body', result('failed', 'bfd.create_bfd.reported_failure', 200)],
	['unavailable (503)', result('unavailable', 'bfd.create_bfd.unavailable', 503, 'The service is temporarily unavailable. Please try again later.')],
	['a precondition refusal (412)', result('failed', 'bfd.create_bfd.precondition_failed', 412, 'This gateway is not configured to accept this request. The request is valid; its deployment must change.', GATEWAY_SENTENCE)],
];
const expectedText = (answer: OpResult) => (answer.rawDetail ? answer.rawDetail : i18n.t(answer.localeKey));

const NEW_IP = '192.0.2.10';
const SOURCE_IP = '192.0.2.1';
const SENT = {remoteIp: NEW_IP, sourceIp: SOURCE_IP, interval: 100000, retryCount: 1};

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<BFDPage />
					<PopUp />
				</MemoryRouter>
			</QueryClientProvider>
		</>,
	);
}

/** The shared form dialog (not the error popup, which is a dialog too). */
const formDialog = () => (document.getElementById('app-dialog-body')?.closest('[role="dialog"]') as HTMLElement | undefined) ?? null;
const errorDialog = () => screen.queryAllByRole('dialog').find(dialog => dialog.getAttribute('aria-labelledby') === 'app-error-dialog-title') ?? null;
const field = (label: string) => within(formDialog()!).getByLabelText(new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( \\*)?$`)) as HTMLInputElement;
const addButton = () => within(formDialog()!).getByRole('button', {name: 'Add'});
const body = (call: number) => JSON.parse(JSON.stringify(create.mock.calls[call][1]));

async function openCreate(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-add'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	fireEvent.change(field('Remote IP'), {target: {value: NEW_IP}});
	fireEvent.change(field('Source IP'), {target: {value: SOURCE_IP}});
	fireEvent.change(field('Interval (μs)'), {target: {value: '100000'}});
	fireEvent.change(field('Retry Count'), {target: {value: '1'}});
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

/** The form is the one the operator typed into, and it can be sent again. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>) {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(formDialog()).not.toBeNull();
	expect(field('Remote IP').value).toBe(NEW_IP);
	expect(field('Source IP').value).toBe(SOURCE_IP);
	expect(field('Interval (μs)').value).toBe('100000');
	expect(field('Retry Count').value).toBe('1');

	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(formDialog()).not.toBeNull();
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	env.rows = [{remoteIp: '192.0.2.20', sourceIp: '192.0.2.1', interval: 100000, retryCount: 3, instance: 'default'}];
	env.refetch = vi.fn(async () => ({data: env.rows, isError: false}));
	create.mockReset();
	remove.mockReset();
});

afterEach(cleanup);

describe('BFD add', () => {
	it.each(REFUSALS)('keeps the form as typed after %s, and sends the same body again', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(answer);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add BFD entry.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(expectedText(answer), {exact: false})).toBeTruthy();
		await expectFormKept(user);

		create.mockResolvedValueOnce(confirmed);
		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(create).toHaveBeenCalledTimes(2);
		expect(body(0)).toEqual(SENT);
		expect(body(1)).toEqual(body(0));
	});

	it('a save with no answer keeps the form and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(result('unknown', 'bfd.create_bfd.outcome_unknown', undefined, UNKNOWN_TEXT));

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(UNKNOWN_TEXT, {exact: false})).toBeTruthy();
		await expectFormKept(user);
		expect(env.refetch).toHaveBeenCalled();
	});

	it('pin: a confirmed save closes the form and reports success', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(confirmed);

		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(body(0)).toEqual(SENT);
		expect(screen.queryByLabelText(/^Remote IP/)).toBeNull();
		expect(errorDialog()).toBeNull();
	});
});

//---------------------------------------------------------
// Delete
//---------------------------------------------------------
// The delete runs from the table's own confirm. A precondition refusal shows
// the gateway's own sentence and a refusal that names a wait shows the wait,
// for one entry and for a selection where the other entry went.
const DELETE_PRECONDITION_TEXT = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const DELETE_GATEWAY_SENTENCE = 'the gateway names what blocks this delete';
const DELETE_REFUSALS: [string, OpResult, string][] = [
	['a precondition refusal (412)', {status: 'failed', code: 'bfd.delete_bfd.precondition_failed', localeKey: DELETE_PRECONDITION_TEXT, retryable: false, httpStatus: 412, rawDetail: DELETE_GATEWAY_SENTENCE}, DELETE_GATEWAY_SENTENCE],
	['unavailable, with a wait (503)', {status: 'unavailable', code: 'bfd.delete_bfd.unavailable', localeKey: 'The service is temporarily unavailable. Please try again later.', retryable: true, httpStatus: 503, retryAfterSeconds: 5}, 'Try again in 5 s.'],
];
const deleteHeadline = () => i18n.t('Failed to delete {{resourceType}}.', {resourceType: i18n.t('BFD entry')});

/** Select every listed entry, delete, and return what the error says. */
async function deleteSelected(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select-all'}));
	await user.click(screen.getByRole('button', {name: 'table-delete'}));
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	return errorDialog()!.textContent ?? '';
}

describe('BFD delete', () => {
	it.each(DELETE_REFUSALS)('a delete refused with %s shows the mapped text and what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(answer);

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it.each(DELETE_REFUSALS)('a delete of two entries with one refused with %s counts both and shows what the server added', async (_name, answer, added) => {
		env.rows = [...env.rows, {...env.rows[0], remoteIp: '192.0.2.21'}];
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce({status: 'confirmed', code: 'bfd.delete_bfd.ok', localeKey: 'Operation completed successfully.', retryable: false, httpStatus: 200}).mockResolvedValueOnce(answer);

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
		remove.mockResolvedValueOnce({status: 'invalid', code: 'bfd.delete_bfd.rejected', localeKey: 'The request was rejected as invalid.', retryable: false, httpStatus: 400, rawDetail: 'internal server prose'});

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain('The request was rejected as invalid.');
		expect(text).not.toContain('internal server prose');
	});
});
