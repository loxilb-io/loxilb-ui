//---------------------------------------------------------
// VLAN add and VLAN member add dialogs: what the operator is left with when
// a save does not go through.
//
// A refused save keeps the form as typed, with the error over it; a save
// with no answer keeps the form and reads the list again. The kept form
// sends what it shows.
//
// The member dialog is opened from the panel of the selected VLAN. A list
// read again can drop that VLAN, and the panel with it, while the form stays
// open: the error is shown by the page, so it stays with the form.
//
// The page, the shared dialog and both forms are mounted for real; the
// forms' schema metadata is shaped as the gateway's /meta serves it. The
// tables, the reads and the connector are stubbed.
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
import * as vlan from 'connector/instance/vlan';
import VLANPage from './VLANPage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => ({
	rows: [] as any[],
	// What the list reads again; the rows stay as they are when unset.
	after: undefined as any[] | undefined,
	rerender: undefined as undefined | (() => void),
	refetch: undefined as any,
	vlanParams: {
		vid: {type: 'integer', required: true},
	},
	// VlanMemberEntry has no `required` list.
	memberParams: {
		dev: {type: 'string', required: false},
		tagged: {type: 'boolean', required: false},
	},
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/queryHooks', async () => {
	const {useReducer} = await import('react');
	const vlanMeta = {is_fetched: true, param_fields: env.vlanParams, get_param: () => env.vlanParams};
	const memberMeta = {is_fetched: true, param_fields: env.memberParams, get_param: () => env.memberParams};
	return {
		// A read again shows on the page, as the query does.
		useVLANAttr: () => {
			const [, rerender] = useReducer((n: number) => n + 1, 0);
			env.rerender = rerender;
			return {data: env.rows, refetch: env.refetch, isSuccess: true, dataUpdatedAt: 0, error: null};
		},
		useMetadata: (_inst: unknown, url: string) => (url.includes('member') ? memberMeta : vlanMeta),
	};
});
vi.mock('components/state/pageState', async importOriginal => ({
	...(await importOriginal<typeof import('components/state/pageState')>()),
	toPageState: () => ({kind: 'data'}),
}));
vi.mock('connector/instance/vlan', async importOriginal => ({
	...(await importOriginal<object>()),
	request_create_vlan: vi.fn(),
	request_add_vlan_member: vi.fn(),
	request_delete_vlan: vi.fn(),
	request_delete_vlan_member: vi.fn(),
}));
vi.mock('components/table/networks/VLANTable', () => ({
	default: (props: {onAdd?: () => void; onDelete?: () => void; onChangeSelectedRows: (ids: number[]) => void; data: {vlanAttr: any[]}}) => (
		<>
			<button type="button" onClick={() => props.onAdd?.()}>
				table-add
			</button>
			<button type="button" onClick={() => props.onChangeSelectedRows([getStableHash('100_vlan100')])}>
				table-select
			</button>
			<button type="button" onClick={() => props.onChangeSelectedRows(props.data.vlanAttr.map(row => getStableHash(`${row.vid || ''}_${row.dev || ''}`)))}>
				table-select-all
			</button>
			<button type="button" onClick={() => props.onDelete?.()}>
				table-delete
			</button>
		</>
	),
}));
vi.mock('components/table/networks/VLANMemberTable', () => ({
	default: (props: {onAdd?: () => void; onDelete?: () => void; onChangeSelectedRows: (ids: number[]) => void; data: any[]}) => (
		<>
			<button type="button" onClick={() => props.onAdd?.()}>
				member-add
			</button>
			<button type="button" onClick={() => props.onChangeSelectedRows(props.data.map(row => getStableHash(`${row.dev || ''}_${row.tagged ? 'tagged' : 'untagged'}`)))}>
				member-select-all
			</button>
			<button type="button" onClick={() => props.onDelete?.()}>
				member-delete
			</button>
		</>
	),
}));
vi.mock('components/layout/LowerSection', () => ({default: (props: {children?: any}) => <>{props.children}</>}));
vi.mock('components/layout/SubTitlePannel', () => ({default: (props: {children?: any}) => <>{props.children}</>}));

const create = vi.mocked(vlan.request_create_vlan);
const addMember = vi.mocked(vlan.request_add_vlan_member);
const removeVlan = vi.mocked(vlan.request_delete_vlan);
const removeMember = vi.mocked(vlan.request_delete_vlan_member);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', rawDetail?: string): OpResult => ({status, code, localeKey, retryable: false, httpStatus, rawDetail});
const ok = result('confirmed', 'vlan.ok', 200, 'Operation completed successfully.');
const UNKNOWN_TEXT = 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.';
const noAnswer = result('unknown', 'vlan.outcome_unknown', undefined, UNKNOWN_TEXT);
const GATEWAY_SENTENCE = 'the gateway names what its deployment lacks';

const REFUSALS: [string, OpResult][] = [
	['refused as invalid (400)', result('invalid', 'vlan.rejected', 400, 'The request was rejected as invalid.')],
	['a conflict (409)', result('invalid', 'vlan.conflict', 409, 'The request conflicts with an existing item.')],
	['denied (403)', result('denied', 'vlan.denied', 403, 'Permission denied')],
	['a server error (500)', result('failed', 'vlan.failed', 500)],
	['a failure reported in a 200 body', result('failed', 'vlan.reported_failure', 200)],
	['unavailable (503)', result('unavailable', 'vlan.unavailable', 503, 'The service is temporarily unavailable. Please try again later.')],
	['a precondition refusal (412)', result('failed', 'vlan.precondition_failed', 412, 'This gateway is not configured to accept this request. The request is valid; its deployment must change.', GATEWAY_SENTENCE)],
];
const expectedText = (answer: OpResult) => (answer.rawDetail ? answer.rawDetail : i18n.t(answer.localeKey));

const LISTED = {vid: 100, dev: 'vlan100', member: [{dev: 'eth0', tagged: false}], vlanStatistic: {inBytes: 0, inPackets: 0, outBytes: 0, outPackets: 0}};

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<VLANPage />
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

async function openCreate(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-add'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	fireEvent.change(field('VLAN ID'), {target: {value: '200'}});
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

async function openMemberAdd(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select'}));
	await user.click(await screen.findByRole('button', {name: 'member-add'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	fireEvent.change(field('Device Name'), {target: {value: 'eth1'}});
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

/** The form is the one the operator typed into, and it can be sent again. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>, label: string, value: string) {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(formDialog()).not.toBeNull();
	expect(field(label).value).toBe(value);

	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(formDialog()).not.toBeNull();
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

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
	addMember.mockReset();
	removeVlan.mockReset();
	removeMember.mockReset();
});

afterEach(cleanup);

describe('VLAN add', () => {
	it.each(REFUSALS)('keeps the form as typed after %s, and sends the same body again', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(answer);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add VLAN.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(expectedText(answer), {exact: false})).toBeTruthy();
		await expectFormKept(user, 'VLAN ID', '200');

		create.mockResolvedValueOnce(ok);
		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(create).toHaveBeenCalledTimes(2);
		expect(create.mock.calls[0][1]).toEqual({vid: 200});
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
		await expectFormKept(user, 'VLAN ID', '200');
		expect(env.refetch).toHaveBeenCalled();
	});

	it('pin: a confirmed save closes the form and reports success', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(ok);

		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(create.mock.calls[0][1]).toEqual({vid: 200});
		expect(screen.queryByLabelText(/^VLAN ID/)).toBeNull();
		expect(errorDialog()).toBeNull();
	});
});

describe('VLAN member add', () => {
	it.each(REFUSALS)('keeps the form as typed after %s, and sends the same member again', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openMemberAdd(user);
		addMember.mockResolvedValueOnce(answer);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add VLAN member.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(expectedText(answer), {exact: false})).toBeTruthy();
		await expectFormKept(user, 'Device Name', 'eth1');

		addMember.mockResolvedValueOnce(ok);
		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(addMember).toHaveBeenCalledTimes(2);
		expect(addMember.mock.calls[0][1]).toBe(100);
		expect(JSON.parse(JSON.stringify(addMember.mock.calls[0][2]))).toEqual({dev: 'eth1'});
		expect(addMember.mock.calls[1][2]).toEqual(addMember.mock.calls[0][2]);
	});

	it('a save with no answer keeps the form and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		await openMemberAdd(user);
		addMember.mockResolvedValueOnce(noAnswer);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(UNKNOWN_TEXT, {exact: false})).toBeTruthy();
		await expectFormKept(user, 'Device Name', 'eth1');
		expect(env.refetch).toHaveBeenCalled();
	});

	it('a read again that drops the selected VLAN keeps the form and its error', async () => {
		const user = userEvent.setup();
		mount();
		await openMemberAdd(user);
		env.after = [];
		addMember.mockResolvedValueOnce(noAnswer);

		await user.click(addButton());
		// The panel the dialog was opened from is gone with the VLAN ...
		await waitFor(() => expect(screen.queryByRole('button', {name: 'member-add', hidden: true})).toBeNull());
		// ... and the error and the form are still there.
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add VLAN member.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(UNKNOWN_TEXT, {exact: false})).toBeTruthy();
		await expectFormKept(user, 'Device Name', 'eth1');
	});

	it('pin: a confirmed save closes the form and reports success', async () => {
		const user = userEvent.setup();
		mount();
		await openMemberAdd(user);
		addMember.mockResolvedValueOnce(ok);

		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(screen.queryByLabelText(/^Device Name/)).toBeNull();
		expect(errorDialog()).toBeNull();
	});
});

//---------------------------------------------------------
// Delete
//---------------------------------------------------------
// The delete runs from the table's own confirm. A precondition refusal shows
// the gateway's own sentence and a refusal that names a wait shows the wait,
// for one VLAN and for a selection where the other VLAN went.
const DELETE_PRECONDITION_TEXT = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const DELETE_GATEWAY_SENTENCE = 'the gateway names what blocks this delete';
const DELETE_REFUSALS: [string, OpResult, string][] = [
	['a precondition refusal (412)', {status: 'failed', code: 'vlan.delete.precondition_failed', localeKey: DELETE_PRECONDITION_TEXT, retryable: false, httpStatus: 412, rawDetail: DELETE_GATEWAY_SENTENCE}, DELETE_GATEWAY_SENTENCE],
	['unavailable, with a wait (503)', {status: 'unavailable', code: 'vlan.delete.unavailable', localeKey: 'The service is temporarily unavailable. Please try again later.', retryable: true, httpStatus: 503, retryAfterSeconds: 5}, 'Try again in 5 s.'],
];
const deleteHeadline = () => i18n.t('Failed to delete {{resourceType}}.', {resourceType: i18n.t('VLAN')});

/** Select every listed VLAN, delete, and return what the error says. */
async function deleteSelected(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select-all'}));
	await user.click(screen.getByRole('button', {name: 'table-delete'}));
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	return errorDialog()!.textContent ?? '';
}

describe('VLAN delete', () => {
	it.each(DELETE_REFUSALS)('a delete refused with %s shows the mapped text and what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		removeVlan.mockResolvedValueOnce(answer);

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it.each(DELETE_REFUSALS)('a delete of two VLANs with one refused with %s counts both and shows what the server added', async (_name, answer, added) => {
		env.rows = [LISTED, {...LISTED, vid: 200, dev: 'vlan200', member: []}];
		const user = userEvent.setup();
		mount();
		removeVlan.mockResolvedValueOnce({status: 'confirmed', code: 'vlan.delete.ok', localeKey: 'Operation completed successfully.', retryable: false, httpStatus: 200}).mockResolvedValueOnce(answer);

		const text = await deleteSelected(user);
		expect(removeVlan).toHaveBeenCalledTimes(2);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain('1 succeeded, 1 failed.');
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it('pin: a delete refused as invalid shows the mapped text and not the server prose', async () => {
		const user = userEvent.setup();
		mount();
		removeVlan.mockResolvedValueOnce({status: 'invalid', code: 'vlan.delete.rejected', localeKey: 'The request was rejected as invalid.', retryable: false, httpStatus: 400, rawDetail: 'internal server prose'});

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain('The request was rejected as invalid.');
		expect(text).not.toContain('internal server prose');
	});
});
const deleteHeadlineOfMember = () => i18n.t('Failed to delete {{resourceType}}.', {resourceType: i18n.t('VLAN member')});

/** Select every listed member, delete, and return what the error says. */
async function deleteSelectedOfMember(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select'}));
	await user.click(screen.getByRole('button', {name: 'member-select-all'}));
	await user.click(screen.getByRole('button', {name: 'member-delete'}));
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	return errorDialog()!.textContent ?? '';
}

describe('VLAN member delete', () => {
	it.each(DELETE_REFUSALS)('a delete refused with %s shows the mapped text and what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		removeMember.mockResolvedValueOnce(answer);

		const text = await deleteSelectedOfMember(user);
		expect(text).toContain(deleteHeadlineOfMember());
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it.each(DELETE_REFUSALS)('a delete of two members with one refused with %s counts both and shows what the server added', async (_name, answer, added) => {
		env.rows = [{...LISTED, member: [{dev: 'eth0', tagged: false}, {dev: 'eth1', tagged: false}]}];
		const user = userEvent.setup();
		mount();
		removeMember.mockResolvedValueOnce({status: 'confirmed', code: 'vlan.delete.ok', localeKey: 'Operation completed successfully.', retryable: false, httpStatus: 200}).mockResolvedValueOnce(answer);

		const text = await deleteSelectedOfMember(user);
		expect(removeMember).toHaveBeenCalledTimes(2);
		expect(text).toContain(deleteHeadlineOfMember());
		expect(text).toContain('1 succeeded, 1 failed.');
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it('pin: a delete refused as invalid shows the mapped text and not the server prose', async () => {
		const user = userEvent.setup();
		mount();
		removeMember.mockResolvedValueOnce({status: 'invalid', code: 'vlan.delete.rejected', localeKey: 'The request was rejected as invalid.', retryable: false, httpStatus: 400, rawDetail: 'internal server prose'});

		const text = await deleteSelectedOfMember(user);
		expect(text).toContain(deleteHeadlineOfMember());
		expect(text).toContain('The request was rejected as invalid.');
		expect(text).not.toContain('internal server prose');
	});
});
