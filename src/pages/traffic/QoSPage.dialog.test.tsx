//---------------------------------------------------------
// QoS policy add dialog: what the operator is left with when a save does not
// go through.
//
// A refused save keeps the form as typed, with the error over it; a save with
// no answer keeps the form and reads the list again. The kept form sends what
// it shows: the policy information subform keeps its own copy of its fields,
// so a second send is checked on the request body.
//
// The gateway answers a create for a listed name with other settings by
// deleting the listed policy first, and a later step can still fail and leave
// it gone. A name that is already listed is therefore refused before anything
// is sent.
//
// The page, the shared dialog and the policy form are mounted for real; the
// form's schema metadata is shaped as the gateway's /meta serves it. The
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
import * as qos from 'connector/instance/qos';
import QoSPage from './QoSPage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => ({
	rows: [] as any[],
	refetch: undefined as any,
	// The /config/policy fields as the gateway's /meta shapes them (nested
	// objects carry their fields directly).
	params: {
		policyIdent: {type: 'string', required: true, description: 'Policy name'},
		policyInfo: {
			type: {type: 'integer', required: false, enum: [0, 1], description: 'Policy type'},
			colorAware: {type: 'boolean', required: false, description: 'Policy color for QoS'},
			committedInfoRate: {type: 'integer', required: false, description: 'Committed rate in Mbps'},
			peakInfoRate: {type: 'integer', required: false, description: 'Peak rate in Mbps'},
			committedBlkSize: {type: 'integer', required: false, description: 'Committed burst size in bytes'},
			excessBlkSize: {type: 'integer', required: false, description: 'Excess burst size in bytes'},
		},
		targetObject: {
			attachment: {type: 'integer', required: true, enum: [0, 1, 2], description: 'Target selector'},
			polObjName: {type: 'string', required: true, description: 'Port name or rule key'},
		},
	},
	rules: [{serviceArguments: {name: 'web', externalIP: '192.0.2.5', port: 80, protocol: 'tcp', mode: 0}}],
	ports: [{portName: 'eth0', portNo: 1}],
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/oamHooks', () => ({useRole: () => ({can_write_gateway: true})}));
vi.mock('hooks/query/flavorHook', () => ({useInstanceCapabilities: () => ({allowedEnum: (_field: string, values: unknown[]) => values})}));
vi.mock('hooks/query/queryHooks', () => {
	const meta = {is_fetched: true, param_fields: env.params, get_param: () => env.params};
	const ports = {data: env.ports};
	const rules = {data: env.rules};
	return {
		useQOSPolicies: () => ({data: env.rows, refetch: env.refetch, dataUpdatedAt: 0, error: null}),
		useMetadata: () => meta,
		usePortAttr: () => ports,
		useLoadBalancerConfig: () => rules,
	};
});
vi.mock('connector/instance/qos', async importOriginal => ({
	...(await importOriginal<object>()),
	request_create_qos_policy: vi.fn(),
	request_delete_qos_policy: vi.fn(),
}));
vi.mock('components/table/traffic/QoSTable', () => ({
	// Row ids as the page derives them.
	default: (props: {onAdd?: () => void; onDelete?: () => void; onChangeSelectedRows: (ids: number[]) => void; data: {polAttr: any[]}}) => (
		<>
			<button type="button" onClick={() => props.onAdd?.()}>
				table-add
			</button>
			<button type="button" onClick={() => props.onChangeSelectedRows(props.data.polAttr.map(item => getStableHash(`${item.policyIdent || ''}_${item.policyInfo.type || ''}_${item.targetObject.attachment || ''}_${item.targetObject.polObjName || ''}`)))}>
				table-select-all
			</button>
			<button type="button" onClick={() => props.onDelete?.()}>
				table-delete
			</button>
		</>
	),
}));

const create = vi.mocked(qos.request_create_qos_policy);
const remove = vi.mocked(qos.request_delete_qos_policy);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', rawDetail?: string): OpResult => ({status, code, localeKey, retryable: false, httpStatus, rawDetail});
const confirmed = result('confirmed', 'qos.create_qos_policy.ok', 200, 'Operation completed successfully.');
const UNKNOWN_TEXT = 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.';
const GATEWAY_SENTENCE = 'policers are not supported in proxy-only mode';

const REFUSALS: [string, OpResult][] = [
	['refused as invalid (400)', result('invalid', 'qos.create_qos_policy.rejected', 400, 'The request was rejected as invalid.')],
	['a conflict (409)', result('invalid', 'qos.create_qos_policy.conflict', 409, 'The request conflicts with an existing item.')],
	['a server error (500)', result('failed', 'qos.create_qos_policy.failed', 500)],
	['unavailable (503)', result('unavailable', 'qos.create_qos_policy.unavailable', 503, 'The service is temporarily unavailable. Please try again later.')],
	['a precondition refusal (412)', result('failed', 'qos.create_qos_policy.precondition_failed', 412, 'This gateway is not configured to accept this request. The request is valid; its deployment must change.', GATEWAY_SENTENCE)],
];
const expectedText = (answer: OpResult) => (answer.rawDetail ? answer.rawDetail : i18n.t(answer.localeKey));

const listed = {policyIdent: 'p-listed', policyInfo: {type: 0, committedInfoRate: 100}, targetObject: {attachment: 0, polObjName: '192.0.2.5:80:tcp'}};

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<QoSPage />
					<PopUp />
				</MemoryRouter>
			</QueryClientProvider>
		</RecoilRoot>,
	);
}

/** The shared form dialog (not the error popup, which is a dialog too). */
const formDialog = () => (document.getElementById('app-dialog-body')?.closest('[role="dialog"]') as HTMLElement | undefined) ?? null;
const errorDialog = () => screen.queryAllByRole('dialog').find(dialog => dialog.getAttribute('aria-labelledby') === 'app-error-dialog-title') ?? null;
const field = (label: RegExp) => within(formDialog()!).getByLabelText(label) as HTMLInputElement;
const IDENT = /^Policy Identifier( \*)?$/;
const CIR = /^Committed Info Rate \(Mbps\)( \*)?$/;
const addButton = () => within(formDialog()!).getByRole('button', {name: 'Add'});
// The body the page hands over, without the form's own validation keys.
const body = (call: number) => {
	const {isValid: _isValid, errors: _errors, ...sent} = JSON.parse(JSON.stringify(create.mock.calls[call][1]));
	return sent;
};

async function openCreate(user: ReturnType<typeof userEvent.setup>, name = 'p-typed') {
	await user.click(screen.getByRole('button', {name: 'table-add'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	await user.type(field(IDENT), name);
	await user.type(field(CIR), '200');
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

/** The form is the one the operator typed into, and it can be sent again. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>, name = 'p-typed') {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(formDialog()).not.toBeNull();
	expect(field(IDENT).value).toBe(name);
	expect(field(CIR).value).toBe('200');

	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(formDialog()).not.toBeNull();
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	env.rows = [listed];
	env.refetch = vi.fn(async () => ({data: env.rows, isError: false}));
	create.mockReset();
	remove.mockReset();
});

afterEach(cleanup);

describe('QoS policy add', () => {
	it.each(REFUSALS)('keeps the form as typed after %s, and sends the same body again', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(answer);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add QoS policy.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(expectedText(answer), {exact: false})).toBeTruthy();
		await expectFormKept(user);

		create.mockResolvedValueOnce(confirmed);
		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(create).toHaveBeenCalledTimes(2);
		expect(body(0)).toMatchObject({policyIdent: 'p-typed', policyInfo: {committedInfoRate: 200}, targetObject: {attachment: 0, polObjName: '192.0.2.5:80:tcp'}});
		expect(body(1)).toEqual(body(0));
	});

	it('a save with no answer keeps the form and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(result('unknown', 'qos.create_qos_policy.outcome_unknown', undefined, UNKNOWN_TEXT));

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(UNKNOWN_TEXT, {exact: false})).toBeTruthy();
		await expectFormKept(user);
		expect(env.refetch).toHaveBeenCalled();
	});

	it('a name that is already listed is refused before it is sent', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user, 'p-listed');
		create.mockResolvedValue(confirmed);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add QoS policy.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText('p-listed is already listed. Delete it first, then add it again.', {exact: false})).toBeTruthy();
		expect(create).not.toHaveBeenCalled();
		await expectFormKept(user, 'p-listed');
	});

	it('pin: a confirmed save closes the form and reports success', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(confirmed);

		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(body(0)).toMatchObject({policyIdent: 'p-typed', policyInfo: {committedInfoRate: 200}});
		expect(screen.queryByLabelText(IDENT)).toBeNull();
		expect(errorDialog()).toBeNull();
	});
});

//---------------------------------------------------------
// Delete
//---------------------------------------------------------
// The delete runs from the table's own confirm. A precondition refusal shows
// the gateway's own sentence and a refusal that names a wait shows the wait,
// for one policy and for a selection where the other policy went.
const DELETE_PRECONDITION_TEXT = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const DELETE_GATEWAY_SENTENCE = 'the gateway names what blocks this delete';
const DELETE_REFUSALS: [string, OpResult, string][] = [
	['a precondition refusal (412)', {status: 'failed', code: 'qos.delete.precondition_failed', localeKey: DELETE_PRECONDITION_TEXT, retryable: false, httpStatus: 412, rawDetail: DELETE_GATEWAY_SENTENCE}, DELETE_GATEWAY_SENTENCE],
	['unavailable, with a wait (503)', {status: 'unavailable', code: 'qos.delete.unavailable', localeKey: 'The service is temporarily unavailable. Please try again later.', retryable: true, httpStatus: 503, retryAfterSeconds: 5}, 'Try again in 5 s.'],
];
const deleteHeadline = () => i18n.t('Failed to delete {{resourceType}}.', {resourceType: i18n.t('QoS policy')});

/** Select every listed policy, delete, and return what the error says. */
async function deleteSelected(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select-all'}));
	await user.click(screen.getByRole('button', {name: 'table-delete'}));
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	return errorDialog()!.textContent ?? '';
}

describe('QoS policy delete', () => {
	it.each(DELETE_REFUSALS)('a delete refused with %s shows the mapped text and what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(answer);

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it.each(DELETE_REFUSALS)('a delete of two policies with one refused with %s counts both and shows what the server added', async (_name, answer, added) => {
		env.rows = [listed, {...listed, policyIdent: 'p-second'}];
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce({status: 'confirmed', code: 'qos.delete.ok', localeKey: 'Operation completed successfully.', retryable: false, httpStatus: 200}).mockResolvedValueOnce(answer);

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
		remove.mockResolvedValueOnce({status: 'invalid', code: 'qos.delete.rejected', localeKey: 'The request was rejected as invalid.', retryable: false, httpStatus: 400, rawDetail: 'internal server prose'});

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain('The request was rejected as invalid.');
		expect(text).not.toContain('internal server prose');
	});
});
