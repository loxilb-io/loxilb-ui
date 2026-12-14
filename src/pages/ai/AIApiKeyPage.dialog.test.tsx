//---------------------------------------------------------
// API key create and edit dialogs: what the operator is left with when a save
// does not go through.
//
// Create. The gateway stores a key in one transaction, so a refusal stored
// nothing: the form stays as typed, with the error over it. A create with no
// answer may have stored a key whose secret nobody holds. A generated key is
// therefore sent with an idempotency handle (client_op_id) the dialog mints:
// a retry with the same handle converges on the row the first request made
// and delivers a new secret for it (reused=true), and a key that has already
// authenticated answers 409. The gateway keeps the first request's fields on
// such a retry, so the handle is kept only across a create with no answer and
// only while the fields stay as they were sent; any other answer, or a
// changed field, makes a new one. Every confirmed create closes the form: the
// one-time secret is shown once, in its own dialog, with the key's read-back.
//
// Edit. The patch is one transaction and its values are absolute, so a
// refusal keeps the form and the list is read again; a key that is gone
// (404) closes the form.
//
// The page, the shared dialog and the two forms are mounted for real. The
// table, the reads and the connector are stubbed.
//---------------------------------------------------------
import 'locales/i18n';
import i18n from 'i18next';
import {cleanup, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {RecoilRoot} from 'recoil';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {getStableHash} from 'common';
import PopUp from 'components/modal/PopUp';
import {OpResult} from 'connector/fetcher/opResult';
import * as ai from 'connector/instance/ai';
import AIApiKeyPage from './AIApiKeyPage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => ({
	rows: [] as any[],
	refetch: undefined as any,
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/oamHooks', () => ({useRole: () => ({can_write_gateway: true})}));
vi.mock('hooks/query/queryHooks', () => ({
	useApiKeys: () => ({data: env.rows, refetch: env.refetch, dataUpdatedAt: 0, error: null}),
	useAIObjectives: () => ({data: {objectives: []}}),
}));
vi.mock('hooks/query/reconcileReport', async () => {
	const {usePopUp} = await import('hooks/popupHook');
	return {
		useReconcileReporter: () => {
			const {openPopUp} = usePopUp();
			return {
				report: async (spec: {refetch: () => Promise<unknown>}, message: string) => {
					await spec.refetch();
					openPopUp('Success', message, 'OK');
					return 'confirmed';
				},
				reconcile: async (spec: {refetch: () => Promise<unknown>}) => {
					await spec.refetch();
					return 'confirmed';
				},
			};
		},
	};
});
vi.mock('connector/instance/ai', async importOriginal => ({
	...(await importOriginal<object>()),
	request_create_apikey: vi.fn(),
	request_patch_apikey: vi.fn(),
	request_delete_apikey: vi.fn(),
	query_get_apikey: vi.fn(),
}));
vi.mock('components/table/ai/ApiKeyTable', async importOriginal => ({
	...(await importOriginal<object>()),
	default: (props: {onAdd?: () => void; onEdit?: () => void; onDelete?: () => void; onChangeSelectedRows: (ids: number[]) => void; data: {key_id?: string}[]}) => (
		<div>
			<button type="button" onClick={() => props.onAdd?.()}>
				table-add
			</button>
			<button type="button" onClick={() => props.onChangeSelectedRows(props.data.map(row => getStableHash(row.key_id ?? '')))}>
				table-select
			</button>
			<button type="button" onClick={() => props.onEdit?.()}>
				table-edit
			</button>
			<button type="button" onClick={() => props.onDelete?.()}>
				table-delete
			</button>
		</div>
	),
}));
vi.mock('components/layout/LowerSection', () => ({default: () => null}));

const create = vi.mocked(ai.request_create_apikey);
const patch = vi.mocked(ai.request_patch_apikey);
const readKey = vi.mocked(ai.query_get_apikey);
const remove = vi.mocked(ai.request_delete_apikey);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', rawDetail?: string): OpResult<any> => ({status, code, localeKey, retryable: false, httpStatus, rawDetail});
const UNKNOWN_TEXT = 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.';
const MAY_HAVE_STORED = 'The earlier attempt may have stored a key. Sending the same values again reuses that key; changing a field first may store a second key.';
const PRECONDITION_TEXT = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const GATEWAY_SENTENCE = 'no AI key store is configured';
const CONFLICT_TEXT = 'The request conflicts with an existing item.';
// Placeholder values shaped like the gateway's, not secrets.
const SECRET = 'placeholder-generated-value';
const IMPORTED = 'placeholder-imported-value-0123';

const created = (over: Record<string, unknown> = {}): OpResult<any> => ({...result('confirmed', 'ai.apikey.create.ok', 201, 'Operation completed successfully.'), data: {key_id: 'k-new', raw_key: SECRET, ...over}});
const unknown = () => result('unknown', 'ai.apikey.create.outcome_unknown', undefined, UNKNOWN_TEXT);

const REFUSALS: [string, OpResult<any>][] = [
	['refused as invalid (400)', result('invalid', 'ai.apikey.create.rejected', 400, 'The request was rejected as invalid.')],
	['a conflict (409)', result('invalid', 'ai.apikey.create.conflict', 409, CONFLICT_TEXT)],
	['a server error (500)', result('failed', 'ai.apikey.create.failed', 500)],
	['unavailable (503)', result('unavailable', 'ai.apikey.create.unavailable', 503, 'The service is temporarily unavailable. Please try again later.')],
];

const listedKey = {key_id: 'k1', tenant_id: 'acme', name: 'ops', enabled: true, rate_limit_rps: 5, burst_size: 10, tokens_per_min: 1000};

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<AIApiKeyPage />
					<PopUp />
				</MemoryRouter>
			</QueryClientProvider>
		</RecoilRoot>,
	);
}

/** The shared form dialog (not the error popup, which is a dialog too). */
const formDialog = () => (document.getElementById('app-dialog-body')?.closest('[role="dialog"]') as HTMLElement | undefined) ?? null;
const errorDialog = () => screen.queryAllByRole('dialog').find(dialog => dialog.getAttribute('aria-labelledby') === 'app-error-dialog-title') ?? null;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const field = (label: string) => within(formDialog()!).getByLabelText(new RegExp(`^${escapeRe(label)}( \\*)?$`)) as HTMLInputElement;
const yesButton = (name: string) => within(formDialog()!).getByRole('button', {name});
const sentOpId = (call: number) => (create.mock.calls[call][1] as {client_op_id?: string}).client_op_id;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

async function fill(user: ReturnType<typeof userEvent.setup>, label: string, value: string) {
	await user.clear(field(label));
	await user.type(field(label), value);
}

const TYPED_CREATE = {'Tenant ID': 'acme', Name: 'batch'};
const TYPED_EDIT = {'Rate Limit (req/s)': '9'};

async function openCreate(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-add'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	for (const [label, value] of Object.entries(TYPED_CREATE)) await fill(user, label, value);
	await waitFor(() => expect(yesButton('Add')).toHaveProperty('disabled', false));
}

async function openEdit(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select'}));
	await user.click(screen.getByRole('button', {name: 'table-edit'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	for (const [label, value] of Object.entries(TYPED_EDIT)) await fill(user, label, value);
	await waitFor(() => expect(yesButton('Apply')).toHaveProperty('disabled', false));
}

/** The form is the one the operator typed into, and it can be sent again. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>, yes: string, typed: Record<string, string>) {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(formDialog()).not.toBeNull();
	for (const [label, value] of Object.entries(typed)) expect(field(label).value, label).toBe(value);

	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(formDialog()).not.toBeNull();
	await waitFor(() => expect(yesButton(yes)).toHaveProperty('disabled', false));
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	env.rows = [listedKey];
	env.refetch = vi.fn(async () => ({data: env.rows, isError: false}));
	create.mockReset();
	patch.mockReset();
	readKey.mockReset();
	remove.mockReset();
	readKey.mockImplementation(async (_inst, keyId) => ({key_id: keyId, tenant_id: 'acme', name: 'batch', enabled: true}));
});

afterEach(cleanup);

//---------------------------------------------------------
// Create
//---------------------------------------------------------
describe('API key create', () => {
	it.each(REFUSALS)('keeps the form as typed after %s; Add again sends again, with a new handle', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(answer);

		await user.click(yesButton('Add'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add AI API key.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(i18n.t(answer.localeKey), {exact: false})).toBeTruthy();
		await expectFormKept(user, 'Add', TYPED_CREATE);

		create.mockResolvedValueOnce(created());
		await user.click(yesButton('Add'));
		await screen.findByText('API Key Created');
		expect(create).toHaveBeenCalledTimes(2);
		expect(create.mock.calls[1][1]).toMatchObject({tenant_id: 'acme', name: 'batch', enabled: true});
		expect(sentOpId(0)).toMatch(UUID);
		expect(sentOpId(1)).toMatch(UUID);
		expect(sentOpId(1)).not.toBe(sentOpId(0));
	});

	it('a precondition refusal (412) keeps the form and names what the gateway is missing', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(result('failed', 'ai.apikey.create.precondition_failed', 412, PRECONDITION_TEXT, GATEWAY_SENTENCE));

		await user.click(yesButton('Add'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(GATEWAY_SENTENCE, {exact: false})).toBeTruthy();
		await expectFormKept(user, 'Add', TYPED_CREATE);
	});

	it('no answer: keeps the form, says a key may exist, reads the list again; the same values go with the same handle', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(unknown());

		await user.click(yesButton('Add'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(UNKNOWN_TEXT, {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(MAY_HAVE_STORED, {exact: false})).toBeTruthy();
		await expectFormKept(user, 'Add', TYPED_CREATE);
		expect(env.refetch).toHaveBeenCalled();

		// The retry converges on the row the first attempt made.
		create.mockResolvedValueOnce(created({key_id: 'k-first', reused: true}));
		await user.click(yesButton('Add'));
		await screen.findByText('API Key Created');
		expect(create).toHaveBeenCalledTimes(2);
		expect(sentOpId(0)).toMatch(UUID);
		expect(sentOpId(1)).toBe(sentOpId(0));
		expect(readKey).toHaveBeenCalledWith(expect.anything(), 'k-first');
		expect(screen.getByText('The gateway reads this key back with the values that were sent.')).toBeTruthy();
		expect(formDialog()?.textContent).toContain(SECRET);
	});

	it('no answer, then a changed field: the next send has a new handle', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(unknown());

		await user.click(yesButton('Add'));
		await expectFormKept(user, 'Add', TYPED_CREATE);
		await fill(user, 'Name', 'batch-2');

		create.mockResolvedValueOnce(created());
		await user.click(yesButton('Add'));
		await screen.findByText('API Key Created');
		expect(create.mock.calls[1][1]).toMatchObject({name: 'batch-2'});
		expect(sentOpId(1)).toMatch(UUID);
		expect(sentOpId(1)).not.toBe(sentOpId(0));
	});

	it('a converged retry whose key reads back otherwise says which fields differ', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(unknown());
		await user.click(yesButton('Add'));
		await expectFormKept(user, 'Add', TYPED_CREATE);

		readKey.mockImplementation(async (_inst, keyId) => ({key_id: keyId, tenant_id: 'acme', name: 'other', enabled: true}));
		create.mockResolvedValueOnce(created({key_id: 'k-first', reused: true}));
		await user.click(yesButton('Add'));
		await screen.findByText('API Key Created');
		expect(screen.getByText(/The key was created, but the gateway reads back something else for: Name\./)).toBeTruthy();
	});

	it('no answer, then a key already delivered (409): keeps the form with the mapped text; the next send has a new handle', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(unknown());
		await user.click(yesButton('Add'));
		await expectFormKept(user, 'Add', TYPED_CREATE);

		create.mockResolvedValueOnce(result('invalid', 'ai.apikey.create.conflict', 409, CONFLICT_TEXT, 'api_key_already_delivered'));
		await user.click(yesButton('Add'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(CONFLICT_TEXT, {exact: false})).toBeTruthy();
		expect(sentOpId(1)).toBe(sentOpId(0));
		await expectFormKept(user, 'Add', TYPED_CREATE);

		create.mockResolvedValueOnce(created());
		await user.click(yesButton('Add'));
		await screen.findByText('API Key Created');
		expect(sentOpId(2)).toMatch(UUID);
		expect(sentOpId(2)).not.toBe(sentOpId(0));
	});

	it('pin: an imported key is sent without a handle', async () => {
		const user = userEvent.setup();
		mount();
		await user.click(screen.getByRole('button', {name: 'table-add'}));
		await waitFor(() => expect(formDialog()).not.toBeNull());
		await user.click(within(formDialog()!).getByLabelText('Import existing key'));
		await user.type(within(formDialog()!).getByLabelText(/^Existing API key/), IMPORTED);
		for (const [label, value] of Object.entries(TYPED_CREATE)) await fill(user, label, value);
		create.mockResolvedValueOnce(created({raw_key: ''}));

		await waitFor(() => expect(yesButton('Add')).toHaveProperty('disabled', false));
		await user.click(yesButton('Add'));
		await screen.findByText('API Key Imported');
		expect(create.mock.calls[0][1]).toMatchObject({api_key: IMPORTED});
		expect(sentOpId(0)).toBeUndefined();
	});

	it('pin: a confirmed create closes the form and shows the key once', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(created());

		await user.click(yesButton('Add'));
		await screen.findByText('API Key Created');
		expect(screen.queryByLabelText(/^Tenant ID/)).toBeNull();
		expect(errorDialog()).toBeNull();
	});

	it('pin: a confirmed create without the generated key closes the form and says the key cannot be recovered', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(created({raw_key: ''}));

		await user.click(yesButton('Add'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(/did not return the one-time generated key/)).toBeTruthy();
		await waitFor(() => expect(formDialog()).toBeNull());
	});
});

//---------------------------------------------------------
// Edit
//---------------------------------------------------------
describe('API key edit', () => {
	it('the edit form says the list is read again after a refusal, and states nothing about what is stored', async () => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);

		const form = within(formDialog()!);
		expect(form.getByText('Only the fields you change are sent. If the gateway rejects a value, the list is read again to show what is stored.')).toBeTruthy();
		expect(form.queryByText(/without a transaction|does not wrap them in a transaction|already saved|nothing was saved/i)).toBeNull();
	});

	it.each([
		['refused as invalid (400)', result('invalid', 'ai.apikey.patch.rejected', 400, 'The request was rejected as invalid.')],
		['a server error (500)', result('failed', 'ai.apikey.patch.failed', 500)],
		['unavailable (503)', result('unavailable', 'ai.apikey.patch.unavailable', 503, 'The service is temporarily unavailable. Please try again later.')],
	])('keeps the form as edited after %s, names the update and reads the list again', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		patch.mockResolvedValueOnce(answer);

		await user.click(yesButton('Apply'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to update AI API key.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(i18n.t(answer.localeKey), {exact: false})).toBeTruthy();
		await expectFormKept(user, 'Apply', TYPED_EDIT);
		expect(env.refetch).toHaveBeenCalled();

		patch.mockResolvedValueOnce(result('confirmed', 'ai.apikey.patch.ok', 200, 'Operation completed successfully.'));
		await user.click(yesButton('Apply'));
		await screen.findByText('Applied successfully.');
		expect(patch).toHaveBeenCalledTimes(2);
		expect(patch.mock.calls[1][1]).toBe('k1');
		expect(patch.mock.calls[1][2]).toEqual({rate_limit_rps: 9});
	});

	it('an edit with no answer keeps the form and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		patch.mockResolvedValueOnce(result('unknown', 'ai.apikey.patch.outcome_unknown', undefined, UNKNOWN_TEXT));

		await user.click(yesButton('Apply'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(UNKNOWN_TEXT, {exact: false})).toBeTruthy();
		await expectFormKept(user, 'Apply', TYPED_EDIT);
		expect(env.refetch).toHaveBeenCalled();
	});

	it('a key that is gone (404) closes the form, reads the list again and says why', async () => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		patch.mockResolvedValueOnce(result('failed', 'ai.apikey.patch.failed', 404));

		await user.click(yesButton('Apply'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to update AI API key.', {exact: false})).toBeTruthy();
		await waitFor(() => expect(formDialog()).toBeNull());
		expect(env.refetch).toHaveBeenCalled();
	});

	it('pin: a confirmed edit closes the form and reports success', async () => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		patch.mockResolvedValueOnce(result('confirmed', 'ai.apikey.patch.ok', 200, 'Operation completed successfully.'));

		await user.click(yesButton('Apply'));
		await screen.findByText('Applied successfully.');
		expect(screen.queryByLabelText(/^Rate Limit/)).toBeNull();
	});
});

//---------------------------------------------------------
// Delete
//---------------------------------------------------------
// The delete runs from the table's own confirm. A precondition refusal shows
// the gateway's own sentence and a refusal that names a wait shows the wait,
// for one key and for a selection where the other key went.
const DELETE_PRECONDITION_TEXT = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const DELETE_GATEWAY_SENTENCE = 'the gateway names what blocks this delete';
const DELETE_REFUSALS: [string, OpResult<any>, string][] = [
	['a precondition refusal (412)', {status: 'failed', code: 'ai.apikey.delete.precondition_failed', localeKey: DELETE_PRECONDITION_TEXT, retryable: false, httpStatus: 412, rawDetail: DELETE_GATEWAY_SENTENCE}, DELETE_GATEWAY_SENTENCE],
	['unavailable, with a wait (503)', {status: 'unavailable', code: 'ai.apikey.delete.unavailable', localeKey: 'The service is temporarily unavailable. Please try again later.', retryable: true, httpStatus: 503, retryAfterSeconds: 5}, 'Try again in 5 s.'],
];
const deleteHeadline = () => i18n.t('Failed to delete {{resourceType}}.', {resourceType: i18n.t('AI API key')});

/** Select every listed key, delete, and return what the error says. */
async function deleteSelected(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select'}));
	await user.click(screen.getByRole('button', {name: 'table-delete'}));
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	return errorDialog()!.textContent ?? '';
}

describe('API key delete', () => {
	it.each(DELETE_REFUSALS)('a delete refused with %s shows the mapped text and what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(answer);

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it.each(DELETE_REFUSALS)('a delete of two keys with one refused with %s counts both and shows what the server added', async (_name, answer, added) => {
		env.rows = [listedKey, {...listedKey, key_id: 'k2', name: 'batch'}];
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce({status: 'confirmed', code: 'ai.apikey.delete.ok', localeKey: 'Operation completed successfully.', retryable: false, httpStatus: 200}).mockResolvedValueOnce(answer);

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
		remove.mockResolvedValueOnce({status: 'invalid', code: 'ai.apikey.delete.rejected', localeKey: 'The request was rejected as invalid.', retryable: false, httpStatus: 400, rawDetail: 'internal server prose'});

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain('The request was rejected as invalid.');
		expect(text).not.toContain('internal server prose');
	});
});
