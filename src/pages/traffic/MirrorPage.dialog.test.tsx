//---------------------------------------------------------
// Mirror add dialog: what the operator is left with when a save does not go
// through.
//
// A refused save keeps the form as typed, with the error over it; a save with
// no answer keeps the form and reads the list again. The kept form sends what
// it shows: the mirror subform keeps its own copy of the mirror information,
// so a second send, and a change made after a refusal, are checked on the
// request body.
//
// The gateway answers a create for a listed name with other settings by
// deleting the listed mirror first, and a later step can still fail and
// leave it gone. A name that is already listed is therefore refused before
// anything is sent.
//
// The page, the shared dialog and the mirror form are mounted for real; the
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
import PopUp from 'components/modal/PopUp';
import {OpResult} from 'connector/fetcher/opResult';
import * as mirror from 'connector/instance/mirror';
import MirrorPage from './MirrorPage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => ({
	rows: [] as any[],
	refetch: undefined as any,
	// The /config/mirror fields as the gateway's /meta shapes them (nested
	// objects carry their fields directly).
	params: {
		mirrorIdent: {type: 'string', required: true, description: 'Mirror name'},
		mirrorInfo: {
			port: {type: 'string', required: false, description: 'Port where mirrored traffic needs to be sent'},
			remoteIP: {type: 'string', required: false, description: 'ERSPAN remote IP'},
			sourceIP: {type: 'string', required: false, description: 'ERSPAN source IP'},
			tunnelID: {type: 'integer', required: false, description: 'ERSPAN tunnel identifier'},
			type: {type: 'integer', required: false, enum: [0, 1, 2], description: 'Mirror type'},
			vlan: {type: 'integer', required: false, description: 'Mirror VLAN'},
		},
		targetObject: {
			attachment: {type: 'integer', required: true, enum: [0, 1], description: 'Attachment selector'},
			mirrObjName: {type: 'string', required: true, description: 'Target Names'},
		},
	},
	ports: [
		{portName: 'eth0', portNo: 1},
		{portName: 'eth1', portNo: 2},
	],
	none: [] as never[],
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/oamHooks', () => ({useRole: () => ({can_write_gateway: true})}));
vi.mock('hooks/query/queryHooks', () => {
	const meta = {is_fetched: true, param_fields: env.params, get_param: () => env.params};
	const ports = {data: env.ports};
	const rules = {data: env.none};
	return {
		useMirrors: () => ({data: env.rows, refetch: env.refetch, dataUpdatedAt: 0, error: null}),
		useMetadata: () => meta,
		usePortAttr: () => ports,
		useLoadBalancerConfig: () => rules,
	};
});
vi.mock('connector/instance/mirror', async importOriginal => ({
	...(await importOriginal<object>()),
	request_create_mirror: vi.fn(),
	request_delete_mirror_by_ident: vi.fn(),
}));
vi.mock('components/table/traffic/MirrorTable', () => {
	// Row ids as the page derives them.
	const mirrorRowId = (item: any) => {
		const str = `${item.mirrorIdent || ''}_${item.targetObject.attachment || ''}_${item.targetObject.mirrObjName || ''}`;
		let hash = 0;
		for (let i = 0; i < str.length; i++) {
			hash = (hash << 5) - hash + str.charCodeAt(i);
			hash |= 0;
		}
		return hash >>> 0;
	};
	return {
		default: (props: {onAdd?: () => void; onDelete?: () => void; onChangeSelectedRows: (ids: number[]) => void; data: {mirrAttr: any[]}}) => (
			<>
				<button type="button" onClick={() => props.onAdd?.()}>
					table-add
				</button>
				<button type="button" onClick={() => props.onChangeSelectedRows(props.data.mirrAttr.map(mirrorRowId))}>
					table-select-all
				</button>
				<button type="button" onClick={() => props.onDelete?.()}>
					table-delete
				</button>
			</>
		),
	};
});
vi.mock('components/layout/LowerSection', () => ({default: () => null}));

const create = vi.mocked(mirror.request_create_mirror);
const remove = vi.mocked(mirror.request_delete_mirror_by_ident);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', rawDetail?: string): OpResult => ({status, code, localeKey, retryable: false, httpStatus, rawDetail});
const confirmed = result('confirmed', 'mirror.create_mirror.ok', 200, 'Operation completed successfully.');
const UNKNOWN_TEXT = 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.';
const GATEWAY_SENTENCE = 'mirroring is not supported in proxy-only mode';

const REFUSALS: [string, OpResult][] = [
	['refused as invalid (400)', result('invalid', 'mirror.create_mirror.rejected', 400, 'The request was rejected as invalid.')],
	['a conflict (409)', result('invalid', 'mirror.create_mirror.conflict', 409, 'The request conflicts with an existing item.')],
	['a server error (500)', result('failed', 'mirror.create_mirror.failed', 500)],
	['unavailable (503)', result('unavailable', 'mirror.create_mirror.unavailable', 503, 'The service is temporarily unavailable. Please try again later.')],
	['a precondition refusal (412)', result('failed', 'mirror.create_mirror.precondition_failed', 412, 'This gateway is not configured to accept this request. The request is valid; its deployment must change.', GATEWAY_SENTENCE)],
];
const expectedText = (answer: OpResult) => (answer.rawDetail ? answer.rawDetail : i18n.t(answer.localeKey));

const listed = {mirrorIdent: 'm-listed', mirrorInfo: {type: 0, port: 'eth1'}, targetObject: {attachment: 1, mirrObjName: 'eth1'}, sync: 0};

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<MirrorPage />
					<PopUp />
				</MemoryRouter>
			</QueryClientProvider>
		</RecoilRoot>,
	);
}

/** The shared form dialog (not the error popup, which is a dialog too). */
const formDialog = () => (document.getElementById('app-dialog-body')?.closest('[role="dialog"]') as HTMLElement | undefined) ?? null;
const errorDialog = () => screen.queryAllByRole('dialog').find(dialog => dialog.getAttribute('aria-labelledby') === 'app-error-dialog-title') ?? null;
const identField = () => within(formDialog()!).getByLabelText(/^Mirror Identifier( \*)?$/) as HTMLInputElement;
const addButton = () => within(formDialog()!).getByRole('button', {name: 'Add'});
const body = (call: number) => JSON.parse(JSON.stringify(create.mock.calls[call][1]));

async function openCreate(user: ReturnType<typeof userEvent.setup>, name = 'm-typed') {
	await user.click(screen.getByRole('button', {name: 'table-add'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	await user.type(identField(), name);
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

/** The form is the one the operator typed into, and it can be sent again. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>, name = 'm-typed') {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(formDialog()).not.toBeNull();
	expect(identField().value).toBe(name);

	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(formDialog()).not.toBeNull();
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

const SPAN_ON_ETH0 = {mirrorIdent: 'm-typed', mirrorInfo: {type: 0, port: 'eth0'}, targetObject: {attachment: 1, mirrObjName: 'eth0'}};

beforeEach(async () => {
	await i18n.changeLanguage('en');
	env.rows = [listed];
	env.refetch = vi.fn(async () => ({data: env.rows, isError: false}));
	create.mockReset();
	remove.mockReset();
});

afterEach(cleanup);

describe('mirror add', () => {
	it.each(REFUSALS)('keeps the form as typed after %s, and sends the same body again', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(answer);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add mirror.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(expectedText(answer), {exact: false})).toBeTruthy();
		await expectFormKept(user);

		create.mockResolvedValueOnce(confirmed);
		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(create).toHaveBeenCalledTimes(2);
		expect(body(0)).toEqual(SPAN_ON_ETH0);
		expect(body(1)).toEqual(body(0));
	});

	it('a change to the mirror information after a refusal is what the next send carries', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(result('invalid', 'mirror.create_mirror.rejected', 400, 'The request was rejected as invalid.'));
		await user.click(addButton());
		await expectFormKept(user);

		await user.click(within(formDialog()!).getByRole('combobox', {name: /^Type/}));
		await user.click(screen.getByRole('option', {name: 'RSPAN'}));
		await user.click(within(formDialog()!).getByRole('combobox', {name: /^Port/}));
		await user.click(screen.getByRole('option', {name: 'eth1'}));
		create.mockResolvedValueOnce(confirmed);
		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(body(1)).toEqual({...SPAN_ON_ETH0, mirrorInfo: {type: 1, port: 'eth1'}});
	});

	it('a save with no answer keeps the form and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(result('unknown', 'mirror.create_mirror.outcome_unknown', undefined, UNKNOWN_TEXT));

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(UNKNOWN_TEXT, {exact: false})).toBeTruthy();
		await expectFormKept(user);
		expect(env.refetch).toHaveBeenCalled();
	});

	it('a name that is already listed is refused before it is sent', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user, 'm-listed');
		create.mockResolvedValue(confirmed);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add mirror.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText('m-listed is already listed. Delete it first, then add it again.', {exact: false})).toBeTruthy();
		expect(create).not.toHaveBeenCalled();
		await expectFormKept(user, 'm-listed');
	});

	it('pin: a confirmed save closes the form and reports success', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(confirmed);

		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(body(0)).toEqual(SPAN_ON_ETH0);
		expect(screen.queryByLabelText(/^Mirror Identifier/)).toBeNull();
		expect(errorDialog()).toBeNull();
	});
});

//---------------------------------------------------------
// Delete
//---------------------------------------------------------
// The delete runs from the table's own confirm. A precondition refusal shows
// the gateway's own sentence and a refusal that names a wait shows the wait,
// for one mirror and for a selection where the other mirror went.
const DELETE_PRECONDITION_TEXT = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const DELETE_GATEWAY_SENTENCE = 'the gateway names what blocks this delete';
const DELETE_REFUSALS: [string, OpResult, string][] = [
	['a precondition refusal (412)', {status: 'failed', code: 'mirror.delete.precondition_failed', localeKey: DELETE_PRECONDITION_TEXT, retryable: false, httpStatus: 412, rawDetail: DELETE_GATEWAY_SENTENCE}, DELETE_GATEWAY_SENTENCE],
	['unavailable, with a wait (503)', {status: 'unavailable', code: 'mirror.delete.unavailable', localeKey: 'The service is temporarily unavailable. Please try again later.', retryable: true, httpStatus: 503, retryAfterSeconds: 5}, 'Try again in 5 s.'],
];
const deleteHeadline = () => i18n.t('Failed to delete {{resourceType}}.', {resourceType: i18n.t('mirror')});

/** Select every listed mirror, delete, and return what the error says. */
async function deleteSelected(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select-all'}));
	await user.click(screen.getByRole('button', {name: 'table-delete'}));
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	return errorDialog()!.textContent ?? '';
}

describe('mirror delete', () => {
	it.each(DELETE_REFUSALS)('a delete refused with %s shows the mapped text and what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(answer);

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it.each(DELETE_REFUSALS)('a delete of two mirrors with one refused with %s counts both and shows what the server added', async (_name, answer, added) => {
		env.rows = [listed, {...listed, mirrorIdent: 'm-second'}];
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce({status: 'confirmed', code: 'mirror.delete.ok', localeKey: 'Operation completed successfully.', retryable: false, httpStatus: 200}).mockResolvedValueOnce(answer);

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
		remove.mockResolvedValueOnce({status: 'invalid', code: 'mirror.delete.rejected', localeKey: 'The request was rejected as invalid.', retryable: false, httpStatus: 400, rawDetail: 'internal server prose'});

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain('The request was rejected as invalid.');
		expect(text).not.toContain('internal server prose');
	});
});
