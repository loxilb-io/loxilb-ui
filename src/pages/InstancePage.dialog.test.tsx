//---------------------------------------------------------
// Instance add, modify and delete dialogs of the instance page: what the
// operator is left with when the management service does not accept a save.
//
// Errors open the page's error popup over the form, never a second dialog in
// its place. A refused add or modify keeps the form as typed, with Create or
// Apply usable again. A modify answered "not found" closes the form and reads
// the list again; its error stays on screen even when that read removes the
// card the dialog was opened from. A modify that got no answer closes the
// form and reads the list again, because it may have been applied.
//
// The page, its cards, the shared dialog and the real instance form are
// mounted; the instance list, the role, the health probes and the
// connector are stubbed.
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
import * as oam from 'connector/oam/oam';
import {IInstance} from 'types/oam';
import InstancePage from './InstancePage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
// The instance list is one snapshot object, replaced only when the list
// changes, so every render of the page and its cards reads the same object.
const env = vi.hoisted(() => ({
	snap: undefined as any,
	listeners: new Set<() => void>(),
	// What the list reads after a write; `undefined` = the read failed.
	after: undefined as undefined | (() => any[] | undefined),
	refetch: undefined as any,
	role: {role: 'admin', is_admin: true, is_operator: false, is_viewer: false, can_write_gateway: true, can_read_instance_logs: true, can_manage_users: true, can_manage_instances: true, can_manage_config: true},
	health: {health: null, isLoading: false},
	healthRefresh: {refreshAllHealth: () => {}, isLoading: false},
}));

vi.mock('hooks/query/oamHooks', async importOriginal => {
	const {useSyncExternalStore} = await import('react');
	const subscribe = (listener: () => void) => {
		env.listeners.add(listener);
		return () => {
			env.listeners.delete(listener);
		};
	};
	const getSnapshot = () => env.snap;
	const useSnap = () => useSyncExternalStore(subscribe, getSnapshot);
	return {
		...(await importOriginal<object>()),
		useInstances: () => useSnap().instances,
		useInstanceWithHA: () => useSnap().withHA,
		useRole: () => env.role,
	};
});
vi.mock('hooks/query/healthHook', () => ({
	useInstanceHealth: () => env.health,
	useInstancesHealthRefresh: () => env.healthRefresh,
}));
vi.mock('components/element/FlavorBadge', () => ({default: () => null}));
vi.mock('connector/oam/oam', async importOriginal => ({
	...(await importOriginal<object>()),
	request_create_instance: vi.fn(),
	request_update_instance: vi.fn(),
	request_delete_instance: vi.fn(),
}));

const create = vi.mocked(oam.request_create_instance);
const update = vi.mocked(oam.request_update_instance);
const remove = vi.mocked(oam.request_delete_instance);

const refetchProxy = () => env.refetch();

function setList(list: IInstance[]) {
	const query = {data: list, error: null, dataUpdatedAt: 1, isFetching: false, isPending: false};
	env.snap = {
		list,
		instances: {instance_list: list, refetch: refetchProxy, query, get_instance: (id: number) => list.find(item => item.id === id), get_instance_name: (id: number) => list.find(item => item.id === id)?.name ?? 'INVALID INSTANCE'},
		withHA: {instance_set: list.map(instance => ({instance, ha: null})), instance_query: query, refetch: refetchProxy},
	};
	env.listeners.forEach(listener => listener());
}

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', rawDetail?: string): OpResult => ({status, code, localeKey, retryable: false, httpStatus, rawDetail, origin: 'oam'});
const REJECTED = 'The request was rejected as invalid.';
const CONFLICT = 'The request conflicts with an existing item.';
const FAILED = 'The operation could not be completed.';
const UNKNOWN = 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.';

const listed: IInstance = {
	id: 7,
	name: 'edge-gw-1',
	cimage: 'ghcr.io/loxilb-io/loxilb',
	ctag: 'latest',
	host: '198.51.100.10',
	port: '8091',
	protocol: 'https',
	version: 'v1',
	description: '',
	is_active: true,
	created_at: '2026-01-01T00:00:00Z',
	api_endpoint: 'https://198.51.100.10:8091/netlox/v1',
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
					<InstancePage />
					<PopUp />
				</MemoryRouter>
			</QueryClientProvider>
		</RecoilRoot>,
	);
}

/** The shared dialog (not the error popup, which is a dialog too). */
const formDialog = () => (document.getElementById('app-dialog-body')?.closest('[role="dialog"]') as HTMLElement | undefined) ?? null;
const errorDialog = () => screen.queryAllByRole('dialog', {hidden: true}).find(dialog => dialog.getAttribute('aria-labelledby') === 'app-error-dialog-title') ?? null;
const field = (label: string) => within(formDialog()!).getByLabelText(new RegExp(`^${label}(\\s*\\*)*$`), {selector: 'input'}) as HTMLInputElement;
const formButton = (name: string) => within(formDialog()!).getByRole('button', {name});

async function closeError(user: ReturnType<typeof userEvent.setup>) {
	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	env.listeners.clear();
	setList([listed]);
	env.after = () => env.snap.list;
	env.refetch = vi.fn(async () => {
		const rows = env.after?.();
		if (rows === undefined) return {data: env.snap.list, isError: true, error: new Error('read failed')};
		setList(rows);
		return {data: rows, isError: false};
	});
	create.mockReset();
	update.mockReset();
	remove.mockReset();
});

afterEach(cleanup);

//---------------------------------------------------------
// Add
//---------------------------------------------------------
const TYPED_ADD = {Name: 'edge-gw-2', Host: '198.51.100.20'};

async function openAdd(user: ReturnType<typeof userEvent.setup>) {
	await user.click(await screen.findByText('Add New Instance'));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	for (const [label, value] of Object.entries(TYPED_ADD)) await user.type(field(label), value);
	await waitFor(() => expect(formButton('Create')).toHaveProperty('disabled', false));
}

/** The add form is the one typed into, with the error over it; OK returns to it with Create usable. */
async function expectAddFormKept(user: ReturnType<typeof userEvent.setup>, text: string) {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(errorDialog()!.textContent).toContain(text);
	expect(formDialog()).not.toBeNull();
	for (const [label, value] of Object.entries(TYPED_ADD)) expect(field(label).value, label).toBe(value);

	await closeError(user);
	expect(formDialog()).not.toBeNull();
	await waitFor(() => expect(formButton('Create')).toHaveProperty('disabled', false));
}

describe('instance add', () => {
	it('pin: sends the typed instance without the form state and closes on a confirmed create', async () => {
		const user = userEvent.setup();
		mount();
		await openAdd(user);
		create.mockResolvedValueOnce(result('confirmed', 'instance.create.ok', 201, 'Operation completed successfully.'));

		await user.click(formButton('Create'));
		await screen.findByText('Instance created successfully.');
		expect(create).toHaveBeenCalledTimes(1);
		expect(create.mock.calls[0][0]).toMatchObject({name: 'edge-gw-2', host: '198.51.100.20', port: '8091'});
		expect(create.mock.calls[0][0]).not.toHaveProperty('isValid');
		expect(create.mock.calls[0][0]).not.toHaveProperty('errors');
	});

	it.each([
		['refused as invalid (400)', result('invalid', 'instance.create.rejected', 400, REJECTED), REJECTED],
		['refused as a duplicate endpoint (409)', result('invalid', 'instance.create.conflict', 409, CONFLICT, 'Error 1062: Duplicate entry for key api_endpoint'), 'Another instance is already registered at this protocol/host/port/version.'],
		['a server error (500)', result('failed', 'instance.create.failed', 500), FAILED],
	])('keeps the form as typed after %s, with the error over it and Create usable again', async (_name, answer, text) => {
		const user = userEvent.setup();
		mount();
		await openAdd(user);
		create.mockResolvedValueOnce(answer);

		await user.click(formButton('Create'));
		await expectAddFormKept(user, text);

		create.mockResolvedValueOnce(result('confirmed', 'instance.create.ok', 201, 'Operation completed successfully.'));
		await user.click(formButton('Create'));
		await screen.findByText('Instance created successfully.');
		expect(create).toHaveBeenCalledTimes(2);
	});

	it('keeps the form after a create with no answer, and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		await openAdd(user);
		create.mockResolvedValueOnce(result('unknown', 'instance.create.outcome_unknown', undefined, UNKNOWN));

		await user.click(formButton('Create'));
		await expectAddFormKept(user, UNKNOWN);
		expect(env.refetch).toHaveBeenCalled();
	});

	it('keeps the form when the request itself throws', async () => {
		const user = userEvent.setup();
		mount();
		await openAdd(user);
		create.mockRejectedValueOnce(new Error('socket closed'));

		await user.click(formButton('Create'));
		await expectAddFormKept(user, FAILED);
	});
});

//---------------------------------------------------------
// Modify
//---------------------------------------------------------
const EDITED_NAME = 'edge-gw-1b';

async function openModify(user: ReturnType<typeof userEvent.setup>) {
	await user.click(await screen.findByRole('button', {name: 'Settings'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	await user.clear(field('Name'));
	await user.type(field('Name'), EDITED_NAME);
	await waitFor(() => expect(formButton('Apply')).toHaveProperty('disabled', false));
}

describe('instance modify', () => {
	it.each([
		['refused as invalid (400)', result('invalid', 'instance.update.rejected', 400, REJECTED), REJECTED],
		['refused as a duplicate name (409)', result('invalid', 'instance.update.conflict', 409, CONFLICT, 'Error 1062: Duplicate entry for key name'), 'An instance with this name already exists.'],
		['a server error (500)', result('failed', 'instance.update.failed', 500), FAILED],
	])('keeps the form as edited after %s, with the error over it', async (_name, answer, text) => {
		const user = userEvent.setup();
		mount();
		await openModify(user);
		update.mockResolvedValueOnce(answer);

		await user.click(formButton('Apply'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain(text);
		expect(formDialog()).not.toBeNull();
		expect(field('Name').value).toBe(EDITED_NAME);

		await closeError(user);
		expect(formDialog()).not.toBeNull();
		await waitFor(() => expect(formButton('Apply')).toHaveProperty('disabled', false));
		update.mockResolvedValueOnce(result('confirmed', 'instance.update.ok', 200, 'Operation completed successfully.'));
		await user.click(formButton('Apply'));
		await screen.findByText('Updated successfully.');
		expect(update).toHaveBeenCalledTimes(2);
		expect(update.mock.calls[1][0]).toBe(listed.id);
		expect(update.mock.calls[1][1]).toMatchObject({name: EDITED_NAME});
	});

	it('an instance no longer registered (404) closes the form, reads the list again, and the error outlives the removed card', async () => {
		const user = userEvent.setup();
		mount();
		await openModify(user);
		env.after = () => [];
		update.mockResolvedValueOnce(result('failed', 'instance.update.failed', 404));

		await user.click(formButton('Apply'));
		await waitFor(() => expect(env.refetch).toHaveBeenCalled());
		await waitFor(() => expect(screen.queryByRole('button', {name: 'Settings'})).toBeNull());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain(FAILED);
		await waitFor(() => expect(formDialog()).toBeNull());

		await closeError(user);
		expect(formDialog()).toBeNull();
	});

	it('an instance no longer registered (404) still shows its error when the list cannot be read again', async () => {
		const user = userEvent.setup();
		mount();
		await openModify(user);
		env.after = () => undefined;
		update.mockResolvedValueOnce(result('failed', 'instance.update.failed', 404));

		await user.click(formButton('Apply'));
		await waitFor(() => expect(env.refetch).toHaveBeenCalled());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain(FAILED);
		await waitFor(() => expect(formDialog()).toBeNull());
	});

	it('a modify with no answer closes the form, reads the list again and says the outcome is not known', async () => {
		const user = userEvent.setup();
		mount();
		await openModify(user);
		update.mockResolvedValueOnce(result('unknown', 'instance.update.outcome_unknown', undefined, UNKNOWN));

		await user.click(formButton('Apply'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain(UNKNOWN);
		await waitFor(() => expect(formDialog()).toBeNull());
		expect(env.refetch).toHaveBeenCalled();
	});
});

//---------------------------------------------------------
// Delete
//---------------------------------------------------------
describe('instance delete', () => {
	it('pin: a confirmed delete reads the list again and says so', async () => {
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(result('confirmed', 'instance.delete.ok', 200, 'Operation completed successfully.'));

		await user.click(await screen.findByRole('button', {name: 'Delete permanently'}));
		await user.click(formButton('Delete'));
		await screen.findByText('Instance deleted successfully.');
		expect(remove).toHaveBeenCalledWith(listed.id);
		expect(env.refetch).toHaveBeenCalled();
	});

	it.each([
		['refused (409)', result('invalid', 'instance.delete.conflict', 409, CONFLICT), CONFLICT],
		['a server error (500)', result('failed', 'instance.delete.failed', 500), FAILED],
		['refused for the role (403)', result('denied', 'instance.delete.denied', 403, 'Permission denied'), 'Your role does not permit managing instances.'],
	])('a delete %s shows its text in the page error popup', async (_name, answer, text) => {
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(answer);

		await user.click(await screen.findByRole('button', {name: 'Delete permanently'}));
		await user.click(formButton('Delete'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain(text);
		expect(screen.getByRole('button', {name: 'Delete permanently', hidden: true})).toBeTruthy();
	});
});
