//---------------------------------------------------------
// IPsec tunnel create and update dialogs: what the operator is left with when
// a save does not go through.
//
// A save the gateway answers with a refusal keeps the form as typed, with the
// error over it: the gateway restores the stored tunnel on every refusal it
// answers. A create that got no answer keeps the form and reads the list
// again. An update that got no answer may have changed the tunnel, so the
// form closes, the list is read again and the operator is told.
//
// The page, the shared dialog and the tunnel form are mounted for real. The
// table, the detail panel and the connector are stubbed.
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
import * as ipsec from 'connector/instance/ipsec';
import IPsecTunnelPage from './IPsecTunnelPage';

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
	useIPsecTunnels: () => ({data: env.rows, refetch: env.refetch, dataUpdatedAt: 0, error: null}),
	useIPsecSAs: () => ({data: [], refetch: vi.fn()}),
	useIPsecStats: () => ({data: undefined, refetch: vi.fn()}),
	useIPsecConfig: () => ({data: undefined, refetch: vi.fn()}),
	useIPsecCertificates: () => ({data: []}),
	useIPsecCACertificates: () => ({data: []}),
}));
vi.mock('connector/instance/ipsec', async importOriginal => ({
	...(await importOriginal<object>()),
	request_create_ipsec_tunnel: vi.fn(),
	request_update_ipsec_tunnel: vi.fn(),
}));
vi.mock('components/table/ipsec/IPsecTunnelTable', async importOriginal => ({
	...(await importOriginal<object>()),
	default: (props: {onAdd?: () => void; onEdit?: () => void; onChangeSelectedRows: (ids: number[]) => void; data: {name?: string}[]}) => (
		<div>
			<button type="button" onClick={() => props.onAdd?.()}>
				table-add
			</button>
			<button type="button" onClick={() => props.onChangeSelectedRows(props.data.map(row => getStableHash(row.name ?? '')))}>
				table-select
			</button>
			<button type="button" onClick={() => props.onEdit?.()}>
				table-edit
			</button>
		</div>
	),
}));
vi.mock('components/layout/LowerSection', () => ({default: () => null}));

const create = vi.mocked(ipsec.request_create_ipsec_tunnel);
const update = vi.mocked(ipsec.request_update_ipsec_tunnel);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', rawDetail?: string): OpResult => ({status, code, localeKey, retryable: false, httpStatus, rawDetail});
const confirmed = result('confirmed', 'ipsec.ok', 204, 'Operation completed successfully.');
const UNKNOWN_TEXT = 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.';
const PRECONDITION_TEXT = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const GATEWAY_SENTENCE = 'strongSwan is not installed on this gateway';

const REFUSALS: [string, OpResult][] = [
	['refused as invalid (400)', result('invalid', 'ipsec.rejected', 400, 'The request was rejected as invalid.')],
	['a conflict (409)', result('invalid', 'ipsec.conflict', 409, 'The request conflicts with an existing item.')],
	['a server error (500)', result('failed', 'ipsec.failed', 500)],
	['unavailable (503)', result('unavailable', 'ipsec.unavailable', 503, 'The service is temporarily unavailable. Please try again later.')],
];

const tunnel = {
	name: 'tun1', localIp: '192.0.2.1', remoteIp: '192.0.2.2', authMode: 'psk', state: 'up',
	ikeVersion: 'ikev2', ikeEncryption: 'aes256', ikeIntegrity: 'sha256', ikeDhGroup: 'modp2048', ikeLifetime: 28800,
	espEncryption: 'aes256', espIntegrity: 'sha256', espLifetime: 3600, selector: {srcCidr: '', dstCidr: ''},
};

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<IPsecTunnelPage />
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

async function fill(user: ReturnType<typeof userEvent.setup>, label: string, value: string) {
	await user.clear(field(label));
	await user.type(field(label), value);
}

const TYPED_CREATE = {Name: 'typed-tun', 'Local IP': '10.0.0.1', 'Remote IP': '10.0.0.2', 'Pre-Shared Key': 'typed-secret'};

async function openCreate(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-add'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	for (const [label, value] of Object.entries(TYPED_CREATE)) await fill(user, label, value);
	await waitFor(() => expect(within(formDialog()!).getByRole('button', {name: 'Add'})).toHaveProperty('disabled', false));
}

async function openEdit(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select'}));
	await user.click(screen.getByRole('button', {name: 'table-edit'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	await fill(user, 'Remote IP', '192.0.2.9');
	await waitFor(() => expect(within(formDialog()!).getByRole('button', {name: 'Apply'})).toHaveProperty('disabled', false));
}

/** The form is the one the operator typed into, and it can be sent again. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>, yes: string, typed: Record<string, string>) {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(formDialog()).not.toBeNull();
	for (const [label, value] of Object.entries(typed)) expect(field(label).value, label).toBe(value);

	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(formDialog()).not.toBeNull();
	await waitFor(() => expect(within(formDialog()!).getByRole('button', {name: yes})).toHaveProperty('disabled', false));
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	env.rows = [tunnel];
	env.refetch = vi.fn(async () => ({data: env.rows, isError: false}));
	create.mockReset();
	update.mockReset();
});

afterEach(cleanup);

//---------------------------------------------------------
// Create
//---------------------------------------------------------
describe('IPsec tunnel create', () => {
	it.each(REFUSALS)('keeps the form as typed after %s, with the error over it', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(answer);

		await user.click(within(formDialog()!).getByRole('button', {name: 'Add'}));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add IPsec tunnel.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(i18n.t(answer.localeKey), {exact: false})).toBeTruthy();
		await expectFormKept(user, 'Add', TYPED_CREATE);
		expect(create).toHaveBeenCalledTimes(1);
	});

	it('a precondition refusal (412) keeps the form and names what the gateway is missing', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(result('failed', 'ipsec.create_ipsec_tunnel.precondition_failed', 412, PRECONDITION_TEXT, GATEWAY_SENTENCE));

		await user.click(within(formDialog()!).getByRole('button', {name: 'Add'}));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(GATEWAY_SENTENCE, {exact: false})).toBeTruthy();
		await expectFormKept(user, 'Add', TYPED_CREATE);
	});

	it('keeps the form after a network failure, reads the list again, and can be sent again', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(result('unknown', 'ipsec.create_ipsec_tunnel.outcome_unknown', undefined, UNKNOWN_TEXT));

		await user.click(within(formDialog()!).getByRole('button', {name: 'Add'}));
		await expectFormKept(user, 'Add', TYPED_CREATE);
		expect(env.refetch).toHaveBeenCalled();

		create.mockResolvedValueOnce(confirmed);
		await user.click(within(formDialog()!).getByRole('button', {name: 'Add'}));
		await screen.findByText('Tunnel created successfully.');
		expect(create).toHaveBeenCalledTimes(2);
		expect(create.mock.calls[1][1]).toMatchObject({name: 'typed-tun', localIp: '10.0.0.1', remoteIp: '10.0.0.2', psk: 'typed-secret'});
	});

	it('pin: a confirmed create closes the form and reports success', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(confirmed);

		await user.click(within(formDialog()!).getByRole('button', {name: 'Add'}));
		await screen.findByText('Tunnel created successfully.');
		expect(screen.queryByLabelText(/^Local IP/)).toBeNull();
		expect(errorDialog()).toBeNull();
	});
});

//---------------------------------------------------------
// Update
//---------------------------------------------------------
describe('IPsec tunnel update', () => {
	it.each(REFUSALS)('keeps the form as edited after %s, and names the update', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		update.mockResolvedValueOnce(answer);

		await user.click(within(formDialog()!).getByRole('button', {name: 'Apply'}));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to update IPsec tunnel.', {exact: false})).toBeTruthy();
		await expectFormKept(user, 'Apply', {Name: 'tun1', 'Remote IP': '192.0.2.9'});

		update.mockResolvedValueOnce(confirmed);
		await user.click(within(formDialog()!).getByRole('button', {name: 'Apply'}));
		await screen.findByText('Tunnel updated successfully.');
		expect(update).toHaveBeenCalledTimes(2);
		expect(update.mock.calls[1][1]).toBe('tun1');
		expect(update.mock.calls[1][2]).toMatchObject({remoteIp: '192.0.2.9'});
	});

	it('an update with no answer closes the form, reads the list again and says the outcome is not known', async () => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		update.mockResolvedValueOnce(result('unknown', 'ipsec.update_ipsec_tunnel.outcome_unknown', undefined, UNKNOWN_TEXT));

		await user.click(within(formDialog()!).getByRole('button', {name: 'Apply'}));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to update IPsec tunnel.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(UNKNOWN_TEXT, {exact: false})).toBeTruthy();
		await waitFor(() => expect(formDialog()).toBeNull());
		expect(env.refetch).toHaveBeenCalled();
	});
});
