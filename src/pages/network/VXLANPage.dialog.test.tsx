//---------------------------------------------------------
// VXLAN add and VXLAN peer add dialogs: what the operator is left with when
// a save does not go through.
//
// A refused save keeps the form as typed, with the error over it; a save
// with no answer keeps the form and reads the list again. The kept form
// sends what it shows.
//
// The gateway answers a VXLAN ID it already has with a failure that names no
// reason, so a listed ID is refused before anything is sent.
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
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {RecoilRoot} from 'recoil';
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
}));
vi.mock('components/table/networks/VXLANTable', () => ({
	default: (props: {onAdd?: () => void; onChangeSelectedRows: (ids: number[]) => void}) => (
		<>
			<button type="button" onClick={() => props.onAdd?.()}>
				table-add
			</button>
			<button type="button" onClick={() => props.onChangeSelectedRows([getStableHash('100')])}>
				table-select
			</button>
		</>
	),
}));
vi.mock('components/layout/LowerSection', () => ({default: (props: {children?: any}) => <>{props.children}</>}));
vi.mock('components/element/SubTitleBar', () => ({default: () => <span>peer-panel</span>}));
vi.mock('components/element/ChipField', () => ({default: () => null}));

const create = vi.mocked(vxlan.request_create_vxlan);
const addPeer = vi.mocked(vxlan.request_add_vxlan_peer);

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
const expectedText = (answer: OpResult) => (answer.rawDetail ? answer.rawDetail : i18n.t(answer.localeKey));

const LISTED = {vxlanName: 'vxlan100', epIntf: 'eth0', vxlanID: 100, peerIP: ['192.0.2.50']};
const PEER = '192.0.2.60';

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<VxLANPage />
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
