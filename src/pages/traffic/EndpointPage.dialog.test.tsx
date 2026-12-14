//---------------------------------------------------------
// Endpoint add and update dialogs: what the operator is left with when a save
// does not go through.
//
// The gateway checks an endpoint before it stores it, and a POST for a listed
// endpoint replaces its probe settings in place, so sending the same form
// again is safe. A refused save keeps the form as typed, with the error over
// it; a save with no answer keeps the form and reads the list again.
//
// The page, the shared dialog and the endpoint form are mounted for real; the
// form's schema metadata is built from the vendored gateway specification.
// The table, the reads and the connector are stubbed.
//---------------------------------------------------------
import 'locales/i18n';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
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
import * as endpoint from 'connector/instance/endpoint';
import EndpointPage from './EndpointPage';

//---------------------------------------------------------
// Schema metadata from the vendored specification, shaped as /meta serves it
//---------------------------------------------------------
const metadata = vi.hoisted(() => ({fields: undefined as unknown}));
{
	const spec = YAML.parse(fs.readFileSync(path.resolve(process.cwd(), 'api-spec/gateway-swagger.yml'), 'utf8'));
	const entry = spec.definitions.EndPoint;
	const required: string[] = entry.required ?? [];
	metadata.fields = Object.fromEntries(Object.entries(entry.properties).map(([key, schema]) => [key, {...(schema as object), required: required.includes(key)}]));
}

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => ({
	rows: [] as any[],
	refetch: undefined as any,
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/oamHooks', () => ({useRole: () => ({can_write_gateway: true})}));
vi.mock('hooks/query/flavorHook', () => ({useInstanceCapabilities: () => ({allowedEnum: (_field: string, values: string[]) => values})}));
vi.mock('hooks/query/queryHooks', () => {
	const getParam = () => metadata.fields;
	const meta = {is_fetched: true, param_fields: metadata.fields, get_param: getParam};
	return {
		useEndpoints: () => ({data: env.rows, refetch: env.refetch, dataUpdatedAt: 0, error: null}),
		useMetadata: () => meta,
	};
});
vi.mock('hooks/query/reconcileReport', async () => {
	const {usePopUp} = await import('hooks/popupHook');
	return {
		useReconcileReporter: () => {
			const {openPopUp} = usePopUp();
			return {
				report: async (_spec: unknown, message: string) => {
					openPopUp('Success', message, 'OK');
					return 'confirmed';
				},
				reconcile: async () => 'confirmed',
			};
		},
	};
});
vi.mock('connector/instance/endpoint', async importOriginal => ({
	...(await importOriginal<object>()),
	request_create_endpoint: vi.fn(),
	request_delete_endpoint_by_ip: vi.fn(),
}));
vi.mock('components/table/traffic/EndpointTable', () => ({
	default: (props: {onAdd?: () => void; onUpdate?: () => void; onDelete?: () => void; onChangeSelectedRows: (ids: number[]) => void; data: {Attr: any[]}}) => (
		<div>
			<button type="button" onClick={() => props.onAdd?.()}>
				table-add
			</button>
			<button
				type="button"
				onClick={() => props.onChangeSelectedRows(props.data.Attr.map(item => getStableHash(`${item.name || ''}_${item.hostName || ''}_${item.probePort || ''}_${item.probeType || ''}`)))}>
				table-select
			</button>
			<button type="button" onClick={() => props.onUpdate?.()}>
				table-update
			</button>
			<button type="button" onClick={() => props.onDelete?.()}>
				table-delete
			</button>
		</div>
	),
}));
vi.mock('components/layout/LowerSection', () => ({default: () => null}));

const create = vi.mocked(endpoint.request_create_endpoint);
const remove = vi.mocked(endpoint.request_delete_endpoint_by_ip);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', rawDetail?: string): OpResult => ({status, code, localeKey, retryable: false, httpStatus, rawDetail});
const confirmed = result('confirmed', 'endpoint.create_endpoint.ok', 200, 'Operation completed successfully.');
const UNKNOWN_TEXT = 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.';
const GATEWAY_SENTENCE = 'endpoint monitoring is disabled on this gateway';

const REFUSALS: [string, OpResult][] = [
	['refused as invalid (400)', result('invalid', 'endpoint.create_endpoint.rejected', 400, 'The request was rejected as invalid.')],
	['a conflict (409)', result('invalid', 'endpoint.create_endpoint.conflict', 409, 'The request conflicts with an existing item.')],
	['a server error (500)', result('failed', 'endpoint.create_endpoint.failed', 500)],
	['unavailable (503)', result('unavailable', 'endpoint.create_endpoint.unavailable', 503, 'The service is temporarily unavailable. Please try again later.')],
	['a precondition refusal (412)', result('failed', 'endpoint.create_endpoint.precondition_failed', 412, 'This gateway is not configured to accept this request. The request is valid; its deployment must change.', GATEWAY_SENTENCE)],
];
const expectedText = (answer: OpResult) => (answer.rawDetail ? answer.rawDetail : i18n.t(answer.localeKey));

const listed = {hostName: '192.0.2.20', name: 'ep-listed', inactiveReTries: 2, probeType: 'ping', probeDuration: 60, probePort: 0, probeReq: '', probeResp: '', currHealth: 'green'};

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<EndpointPage />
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

async function fill(user: ReturnType<typeof userEvent.setup>, label: string, value: string) {
	await user.clear(field(label));
	await user.type(field(label), value);
}

const DIALOGS = [
	{
		name: 'endpoint add',
		buttons: ['table-add'],
		typed: {'Host Name': '192.0.2.10', Name: 'ep-typed'} as Record<string, string>,
		yes: 'Add',
		failed: 'Failed to add endpoint.',
		success: 'Added successfully.',
		body: {hostName: '192.0.2.10', name: 'ep-typed', probeType: 'ping'},
	},
	{
		name: 'endpoint update',
		buttons: ['table-select', 'table-update'],
		typed: {'Probe Duration': '30'} as Record<string, string>,
		yes: 'Update',
		failed: 'Failed to update endpoint.',
		success: 'Endpoint updated successfully.',
		body: {hostName: '192.0.2.20', name: 'ep-listed'},
	},
];

async function open(user: ReturnType<typeof userEvent.setup>, buttons: string[], typed: Record<string, string>, yes: string) {
	for (const name of buttons) await user.click(screen.getByRole('button', {name}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	for (const [label, value] of Object.entries(typed)) await fill(user, label, value);
	await waitFor(() => expect(yesButton(yes)).toHaveProperty('disabled', false));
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
	env.rows = [listed];
	env.refetch = vi.fn(async () => ({data: env.rows, isError: false}));
	create.mockReset();
	remove.mockReset();
});

afterEach(cleanup);

describe.each(DIALOGS)('$name', dialog => {
	it.each(REFUSALS)('keeps the form as typed after %s, and the same form is sent again', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await open(user, dialog.buttons, dialog.typed, dialog.yes);
		create.mockResolvedValueOnce(answer);

		await user.click(yesButton(dialog.yes));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(dialog.failed, {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(expectedText(answer), {exact: false})).toBeTruthy();
		await expectFormKept(user, dialog.yes, dialog.typed);

		create.mockResolvedValueOnce(confirmed);
		await user.click(yesButton(dialog.yes));
		await screen.findByText(dialog.success);
		expect(create).toHaveBeenCalledTimes(2);
		expect(create.mock.calls[1][1]).toMatchObject(dialog.body);
		expect(create.mock.calls[1][1]).toEqual(create.mock.calls[0][1]);
	});

	it('a save with no answer keeps the form and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		await open(user, dialog.buttons, dialog.typed, dialog.yes);
		create.mockResolvedValueOnce(result('unknown', 'endpoint.create_endpoint.outcome_unknown', undefined, UNKNOWN_TEXT));

		await user.click(yesButton(dialog.yes));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(UNKNOWN_TEXT, {exact: false})).toBeTruthy();
		await expectFormKept(user, dialog.yes, dialog.typed);
		expect(env.refetch).toHaveBeenCalled();
	});

	it('pin: a confirmed save closes the form and reports success', async () => {
		const user = userEvent.setup();
		mount();
		await open(user, dialog.buttons, dialog.typed, dialog.yes);
		create.mockResolvedValueOnce(confirmed);

		await user.click(yesButton(dialog.yes));
		await screen.findByText(dialog.success);
		expect(create.mock.calls[0][1]).toMatchObject(dialog.body);
		expect(screen.queryByLabelText(/^Probe Duration( \*)?$/)).toBeNull();
		expect(errorDialog()).toBeNull();
	});
});

//---------------------------------------------------------
// Delete
//---------------------------------------------------------
// The delete runs from the table's own confirm. A precondition refusal shows
// the gateway's own sentence and a refusal that names a wait shows the wait,
// for one endpoint and for a selection where the other endpoint went.
const DELETE_PRECONDITION_TEXT = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const DELETE_GATEWAY_SENTENCE = 'the gateway names what blocks this delete';
const DELETE_REFUSALS: [string, OpResult, string][] = [
	['a precondition refusal (412)', {status: 'failed', code: 'endpoint.delete.precondition_failed', localeKey: DELETE_PRECONDITION_TEXT, retryable: false, httpStatus: 412, rawDetail: DELETE_GATEWAY_SENTENCE}, DELETE_GATEWAY_SENTENCE],
	['unavailable, with a wait (503)', {status: 'unavailable', code: 'endpoint.delete.unavailable', localeKey: 'The service is temporarily unavailable. Please try again later.', retryable: true, httpStatus: 503, retryAfterSeconds: 5}, 'Try again in 5 s.'],
];
const deleteHeadline = () => i18n.t('Failed to delete {{resourceType}}.', {resourceType: i18n.t('endpoint')});

/** Select every listed endpoint, delete, and return what the error says. */
async function deleteSelected(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select'}));
	await user.click(screen.getByRole('button', {name: 'table-delete'}));
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	return errorDialog()!.textContent ?? '';
}

describe('endpoint delete', () => {
	it.each(DELETE_REFUSALS)('a delete refused with %s shows the mapped text and what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(answer);

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it.each(DELETE_REFUSALS)('a delete of two endpoints with one refused with %s counts both and shows what the server added', async (_name, answer, added) => {
		env.rows = [listed, {...listed, hostName: '192.0.2.21', name: 'ep-second'}];
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce({status: 'confirmed', code: 'endpoint.delete.ok', localeKey: 'Operation completed successfully.', retryable: false, httpStatus: 200}).mockResolvedValueOnce(answer);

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
		remove.mockResolvedValueOnce({status: 'invalid', code: 'endpoint.delete.rejected', localeKey: 'The request was rejected as invalid.', retryable: false, httpStatus: 400, rawDetail: 'internal server prose'});

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain('The request was rejected as invalid.');
		expect(text).not.toContain('internal server prose');
	});
});
