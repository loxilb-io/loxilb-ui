//---------------------------------------------------------
// VXLAN add and VXLAN peer add dialogs: what the operator is left with when
// a save does not go through.
//
// A refused save keeps the form as typed, with the error over it; a save
// with no answer keeps the form and reads the list again. The kept form
// sends what it shows.
//
// Gateway v0.9.9.2 answers a VXLAN ID it already has with a failure that names
// no reason, gateway 901db0b6 with a 409. A listed ID is refused before
// anything is sent.
//
// On a create the gateway's 404 means that the endpoint interface does not
// exist, and the error names the interface that was sent. A 404 of the
// management backend, one that names no origin, and one on a peer add keep the
// general text.
//
// The peer dialog is opened from the panel of the selected VXLAN. A list read
// again can drop that VXLAN, and the panel with it, while the form stays
// open: the error is shown by the page, so it stays with the form.
//
// The page, the shared dialog and both forms are mounted for real; the VXLAN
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
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import PopUp from 'components/modal/PopUp';
import {OpResult} from 'connector/fetcher/opResult';
import * as vxlan from 'connector/instance/vxlan';
import VxLANPage from './VXLANPage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => ({
	rows: [] as any[],
	// What the list reads again; the rows stay as they are when unset.
	after: undefined as any[] | undefined,
	rerender: undefined as undefined | (() => void),
	refetch: undefined as any,
	params: {
		epIntf: {type: 'string', required: true},
		vxlanID: {type: 'integer', required: true},
	},
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/queryHooks', async () => {
	const {useReducer} = await import('react');
	const meta = {is_fetched: true, param_fields: env.params, get_param: () => env.params};
	return {
		// A read again shows on the page, as the query does.
		useVxlanAttr: () => {
			const [, rerender] = useReducer((n: number) => n + 1, 0);
			env.rerender = rerender;
			return {data: env.rows, refetch: env.refetch, isSuccess: true, dataUpdatedAt: 0, error: null};
		},
		useMetadata: () => meta,
	};
});
vi.mock('components/state/pageState', async importOriginal => ({
	...(await importOriginal<typeof import('components/state/pageState')>()),
	toPageState: () => ({kind: 'data'}),
}));
vi.mock('connector/instance/vxlan', async importOriginal => ({
	...(await importOriginal<object>()),
	request_create_vxlan: vi.fn(),
	request_add_vxlan_peer: vi.fn(),
	request_delete_vxlan: vi.fn(),
	request_delete_vxlan_peer: vi.fn(),
}));
vi.mock('components/table/networks/VXLANTable', () => ({
	default: (props: {onAdd?: () => void; onDelete?: () => void; onChangeSelectedRows: (ids: number[]) => void; data: {vxlanAttr: any[]}}) => (
		<>
			<button type="button" onClick={() => props.onAdd?.()}>
				table-add
			</button>
			<button type="button" onClick={() => props.onChangeSelectedRows([getStableHash('100')])}>
				table-select
			</button>
			<button type="button" onClick={() => props.onChangeSelectedRows(props.data.vxlanAttr.map(row => getStableHash(String(row.vxlanID ?? ''))))}>
				table-select-all
			</button>
			<button type="button" onClick={() => props.onDelete?.()}>
				table-delete
			</button>
		</>
	),
}));
vi.mock('components/layout/LowerSection', () => ({default: (props: {children?: any}) => <>{props.children}</>}));
vi.mock('components/element/SubTitleBar', () => ({default: () => <span>peer-panel</span>}));
// One delete button per listed peer, as the chips offer.
vi.mock('components/element/ChipField', () => ({
	default: (props: {item_list: string[]; onDelete: (item: string) => void}) => (
		<>
			{props.item_list.map(item => (
				<button key={item} type="button" onClick={() => props.onDelete(item)}>
					{`peer-delete-${item}`}
				</button>
			))}
		</>
	),
}));

const create = vi.mocked(vxlan.request_create_vxlan);
const addPeer = vi.mocked(vxlan.request_add_vxlan_peer);
const removeVxlan = vi.mocked(vxlan.request_delete_vxlan);
const removePeer = vi.mocked(vxlan.request_delete_vxlan_peer);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', rawDetail?: string): OpResult => ({status, code, localeKey, retryable: false, httpStatus, rawDetail});
const ok = result('confirmed', 'vxlan.ok', 200, 'Operation completed successfully.');
const UNKNOWN_TEXT = 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.';
const noAnswer = result('unknown', 'vxlan.outcome_unknown', undefined, UNKNOWN_TEXT);
const GATEWAY_SENTENCE = 'the gateway names what its deployment lacks';

const REFUSALS: [string, OpResult][] = [
	['refused as invalid (400)', result('invalid', 'vxlan.rejected', 400, 'The request was rejected as invalid.')],
	['a conflict (409)', result('invalid', 'vxlan.conflict', 409, 'The request conflicts with an existing item.')],
	['denied (403)', result('denied', 'vxlan.denied', 403, 'Permission denied')],
	['a server error (500)', result('failed', 'vxlan.failed', 500)],
	['a failure reported in a 200 body', result('failed', 'vxlan.reported_failure', 200)],
	['unavailable (503)', result('unavailable', 'vxlan.unavailable', 503, 'The service is temporarily unavailable. Please try again later.')],
	['a precondition refusal (412)', result('failed', 'vxlan.precondition_failed', 412, 'This gateway is not configured to accept this request. The request is valid; its deployment must change.', GATEWAY_SENTENCE)],
];
const NOT_FOUND: OpResult = {...result('failed', 'vxlan.failed', 404), origin: 'gateway'};
const GENERAL_TEXT = 'The operation could not be completed.';
const NO_INTERFACE_TEXT = 'The endpoint interface eth0 does not exist on this gateway.';
const expectedText = (answer: OpResult) => (answer.rawDetail ? answer.rawDetail : i18n.t(answer.localeKey));

const LISTED = {vxlanName: 'vxlan100', epIntf: 'eth0', vxlanID: 100, peerIP: ['192.0.2.50']};
const PEER = '192.0.2.60';

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<VxLANPage />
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

async function openCreate(user: ReturnType<typeof userEvent.setup>, vxlanID = '200') {
	await user.click(screen.getByRole('button', {name: 'table-add'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	fireEvent.change(field('Endpoint Interface'), {target: {value: 'eth0'}});
	fireEvent.change(field('VXLAN ID'), {target: {value: vxlanID}});
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

async function openPeerAdd(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select'}));
	await screen.findByText('peer-panel');
	await user.click(screen.getByRole('button', {name: 'Add'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	fireEvent.change(field('Peer IP'), {target: {value: PEER}});
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

/** The form is the one the operator typed into, and it can be sent again. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>, values: Record<string, string>) {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(formDialog()).not.toBeNull();
	for (const [label, value] of Object.entries(values)) expect(field(label).value).toBe(value);

	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(formDialog()).not.toBeNull();
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

const TYPED_VXLAN = {'Endpoint Interface': 'eth0', 'VXLAN ID': '200'};

beforeEach(async () => {
	await i18n.changeLanguage('en');
	env.rows = [LISTED];
	env.after = undefined;
	env.refetch = vi.fn(async () => {
		if (env.after) env.rows = env.after;
		env.rerender?.();
		return {data: env.rows, isError: false};
	});
	create.mockReset();
	addPeer.mockReset();
	removeVxlan.mockReset();
	removePeer.mockReset();
});

afterEach(cleanup);

describe('VXLAN add', () => {
	it.each(REFUSALS)('keeps the form as typed after %s, and sends the same body again', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(answer);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add VXLAN.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(expectedText(answer), {exact: false})).toBeTruthy();
		await expectFormKept(user, TYPED_VXLAN);

		create.mockResolvedValueOnce(ok);
		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(create).toHaveBeenCalledTimes(2);
		expect(create.mock.calls[0][1]).toEqual({epIntf: 'eth0', vxlanID: 200});
		expect(create.mock.calls[1][1]).toEqual(create.mock.calls[0][1]);
	});

	it('a save with no answer keeps the form and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(noAnswer);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(UNKNOWN_TEXT, {exact: false})).toBeTruthy();
		await expectFormKept(user, TYPED_VXLAN);
		expect(env.refetch).toHaveBeenCalled();
	});

	it('a 404 says that the endpoint interface does not exist, and keeps the form', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(NOT_FOUND);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add VXLAN.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(NO_INTERFACE_TEXT, {exact: false})).toBeTruthy();
		await expectFormKept(user, TYPED_VXLAN);
	});

	it('a 404 of the management backend keeps the general text', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce({...NOT_FOUND, origin: 'oam'});

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(GENERAL_TEXT, {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).queryByText(NO_INTERFACE_TEXT, {exact: false})).toBeNull();
	});

	it('a 404 that names no origin keeps the general text', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce({...NOT_FOUND, origin: undefined});

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(GENERAL_TEXT, {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).queryByText(NO_INTERFACE_TEXT, {exact: false})).toBeNull();
	});

	it('a 404 names the interface that was sent, not one typed while the request ran', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		let answer!: (res: OpResult) => void;
		create.mockImplementationOnce(
			() =>
				new Promise<OpResult>(resolve => {
					answer = resolve;
				}),
		);

		await user.click(addButton());
		await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
		fireEvent.change(field('Endpoint Interface'), {target: {value: 'eth9'}});
		await act(async () => answer(NOT_FOUND));

		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(create.mock.calls[0][1]).toEqual({epIntf: 'eth0', vxlanID: 200});
		expect(within(errorDialog()!).getByText(NO_INTERFACE_TEXT, {exact: false})).toBeTruthy();
		await expectFormKept(user, {'Endpoint Interface': 'eth9', 'VXLAN ID': '200'});
	});

	it('a VXLAN ID that is already listed is refused before it is sent', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user, '100');
		create.mockResolvedValue(ok);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add VXLAN.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText('vxlan100 is already listed. Delete it first, then add it again.', {exact: false})).toBeTruthy();
		expect(create).not.toHaveBeenCalled();
		await expectFormKept(user, {'Endpoint Interface': 'eth0', 'VXLAN ID': '100'});
	});

	it('pin: a confirmed save closes the form and reports success', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(ok);

		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(create.mock.calls[0][1]).toEqual({epIntf: 'eth0', vxlanID: 200});
		expect(screen.queryByLabelText(/^VXLAN ID/)).toBeNull();
		expect(errorDialog()).toBeNull();
	});
});

describe('VXLAN peer add', () => {
	it.each(REFUSALS)('keeps the form as typed after %s, and sends the same peer again', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openPeerAdd(user);
		addPeer.mockResolvedValueOnce(answer);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add VXLAN peer.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(expectedText(answer), {exact: false})).toBeTruthy();
		await expectFormKept(user, {'Peer IP': PEER});

		addPeer.mockResolvedValueOnce(ok);
		await user.click(addButton());
		await screen.findByText('Created successfully.');
		expect(addPeer).toHaveBeenCalledTimes(2);
		expect(addPeer.mock.calls[0].slice(1)).toEqual([100, PEER]);
		expect(addPeer.mock.calls[1].slice(1)).toEqual([100, PEER]);
	});

	it('a save with no answer keeps the form and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		await openPeerAdd(user);
		addPeer.mockResolvedValueOnce(noAnswer);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(UNKNOWN_TEXT, {exact: false})).toBeTruthy();
		await expectFormKept(user, {'Peer IP': PEER});
		expect(env.refetch).toHaveBeenCalled();
	});

	it('a 404 keeps the general text', async () => {
		const user = userEvent.setup();
		mount();
		await openPeerAdd(user);
		addPeer.mockResolvedValueOnce(NOT_FOUND);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add VXLAN peer.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(GENERAL_TEXT, {exact: false})).toBeTruthy();
	});

	it('a read again that drops the selected VXLAN keeps the form and its error', async () => {
		const user = userEvent.setup();
		mount();
		await openPeerAdd(user);
		env.after = [];
		addPeer.mockResolvedValueOnce(noAnswer);

		await user.click(addButton());
		// The panel the dialog was opened from is gone with the VXLAN ...
		await waitFor(() => expect(screen.queryByText('peer-panel')).toBeNull());
		// ... and the error and the form are still there.
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add VXLAN peer.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(UNKNOWN_TEXT, {exact: false})).toBeTruthy();
		await expectFormKept(user, {'Peer IP': PEER});
	});

	it('pin: a confirmed save closes the form and reports success', async () => {
		const user = userEvent.setup();
		mount();
		await openPeerAdd(user);
		addPeer.mockResolvedValueOnce(ok);

		await user.click(addButton());
		await screen.findByText('Created successfully.');
		expect(screen.queryByLabelText(/^Peer IP/)).toBeNull();
		expect(errorDialog()).toBeNull();
	});
});

//---------------------------------------------------------
// Delete
//---------------------------------------------------------
// The delete runs from the table's own confirm. A precondition refusal shows
// the gateway's own sentence and a refusal that names a wait shows the wait,
// for one VXLAN and for a selection where the other VXLAN went.
const DELETE_PRECONDITION_TEXT = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const DELETE_GATEWAY_SENTENCE = 'the gateway names what blocks this delete';
const DELETE_REFUSALS: [string, OpResult, string][] = [
	['a precondition refusal (412)', {status: 'failed', code: 'vxlan.delete.precondition_failed', localeKey: DELETE_PRECONDITION_TEXT, retryable: false, httpStatus: 412, rawDetail: DELETE_GATEWAY_SENTENCE}, DELETE_GATEWAY_SENTENCE],
	['unavailable, with a wait (503)', {status: 'unavailable', code: 'vxlan.delete.unavailable', localeKey: 'The service is temporarily unavailable. Please try again later.', retryable: true, httpStatus: 503, retryAfterSeconds: 5}, 'Try again in 5 s.'],
];
const deleteHeadline = () => i18n.t('Failed to delete {{resourceType}}.', {resourceType: i18n.t('VXLAN')});

/** Select every listed VXLAN, delete, and return what the error says. */
async function deleteSelected(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select-all'}));
	await user.click(screen.getByRole('button', {name: 'table-delete'}));
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	return errorDialog()!.textContent ?? '';
}

describe('VXLAN delete', () => {
	it.each(DELETE_REFUSALS)('a delete refused with %s shows the mapped text and what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		removeVxlan.mockResolvedValueOnce(answer);

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it.each(DELETE_REFUSALS)('a delete of two VXLANs with one refused with %s counts both and shows what the server added', async (_name, answer, added) => {
		env.rows = [LISTED, {...LISTED, vxlanName: 'vxlan200', vxlanID: 200, peerIP: []}];
		const user = userEvent.setup();
		mount();
		removeVxlan.mockResolvedValueOnce({status: 'confirmed', code: 'vxlan.delete.ok', localeKey: 'Operation completed successfully.', retryable: false, httpStatus: 200}).mockResolvedValueOnce(answer);

		const text = await deleteSelected(user);
		expect(removeVxlan).toHaveBeenCalledTimes(2);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain('1 succeeded, 1 failed.');
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it('pin: a delete refused as invalid shows the mapped text and not the server prose', async () => {
		const user = userEvent.setup();
		mount();
		removeVxlan.mockResolvedValueOnce({status: 'invalid', code: 'vxlan.delete.rejected', localeKey: 'The request was rejected as invalid.', retryable: false, httpStatus: 400, rawDetail: 'internal server prose'});

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain('The request was rejected as invalid.');
		expect(text).not.toContain('internal server prose');
	});
});
const deleteHeadlineOfPeer = () => i18n.t('Failed to delete {{resourceType}}.', {resourceType: i18n.t('VXLAN peer')});

/** Select the peer, delete, and return what the error says. */
async function deleteSelectedOfPeer(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select'}));
	await screen.findByText('peer-panel');
	await user.click(screen.getByRole('button', {name: 'peer-delete-192.0.2.50'}));
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	return errorDialog()!.textContent ?? '';
}

describe('VXLAN peer delete', () => {
	it.each(DELETE_REFUSALS)('a delete refused with %s shows the mapped text and what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		removePeer.mockResolvedValueOnce(answer);

		const text = await deleteSelectedOfPeer(user);
		expect(text).toContain(deleteHeadlineOfPeer());
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it('pin: a delete refused as invalid shows the mapped text and not the server prose', async () => {
		const user = userEvent.setup();
		mount();
		removePeer.mockResolvedValueOnce({status: 'invalid', code: 'vxlan.delete.rejected', localeKey: 'The request was rejected as invalid.', retryable: false, httpStatus: 400, rawDetail: 'internal server prose'});

		const text = await deleteSelectedOfPeer(user);
		expect(text).toContain(deleteHeadlineOfPeer());
		expect(text).toContain('The request was rejected as invalid.');
		expect(text).not.toContain('internal server prose');
	});
});

//---------------------------------------------------------
// Peer form
//---------------------------------------------------------
// The peer form's warning follows what is typed, and a form opened again
// starts empty: a peer typed into a cancelled form is not offered again.
const PEER_WARNING = 'Peer IP must be a valid IP address.';

describe('VXLAN peer form', () => {
	it('the warning follows the typed peer; after a refusal, a correction and Cancel, the form opens again empty', async () => {
		const user = userEvent.setup();
		mount();
		await user.click(screen.getByRole('button', {name: 'table-select'}));
		await screen.findByText('peer-panel');
		await user.click(screen.getByRole('button', {name: 'Add'}));
		await waitFor(() => expect(formDialog()).not.toBeNull());

		fireEvent.change(field('Peer IP'), {target: {value: '192.0.2.999'}});
		await waitFor(() => expect(within(formDialog()!).queryByText(PEER_WARNING)).not.toBeNull());
		expect(addButton()).toHaveProperty('disabled', true);

		fireEvent.change(field('Peer IP'), {target: {value: PEER}});
		await waitFor(() => expect(within(formDialog()!).queryByText(PEER_WARNING)).toBeNull());
		await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));

		addPeer.mockResolvedValueOnce(result('invalid', 'vxlan.rejected', 400, 'The request was rejected as invalid.'));
		await user.click(addButton());
		await expectFormKept(user, {'Peer IP': PEER});

		fireEvent.change(field('Peer IP'), {target: {value: '192.0.2.61'}});
		await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
		expect(within(formDialog()!).queryByText(PEER_WARNING)).toBeNull();

		await user.click(within(formDialog()!).getByRole('button', {name: 'Cancel'}));
		await waitFor(() => expect(formDialog()).toBeNull());

		await user.click(screen.getByRole('button', {name: 'Add'}));
		await waitFor(() => expect(formDialog()).not.toBeNull());
		expect(field('Peer IP').value).toBe('');
		expect(within(formDialog()!).queryByText(PEER_WARNING)).toBeNull();
		expect(addButton()).toHaveProperty('disabled', true);
		expect(addPeer).toHaveBeenCalledTimes(1);
	});
});
