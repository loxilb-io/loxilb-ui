//---------------------------------------------------------
// User create and edit dialogs: a save the management service refuses
// leaves the dialog open with what was typed, both password fields
// included, and the reason shown inside it.
//
// The page, its edit dialog and the real user form are mounted; the user
// list, the signed-in user, the table and the connectors are stubbed. The
// management service answers a taken username with 409 and a password it
// does not accept with 400, on create and on edit alike.
//---------------------------------------------------------
import 'locales/i18n';
import i18n from 'i18next';
import {cleanup, render, screen, waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {RecoilRoot} from 'recoil';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {getStableHash} from 'common';
import PopUp from 'components/modal/PopUp';
import {OpResult} from 'connector/fetcher/opResult';
import * as oam from 'connector/oam/oam';
import * as userConnector from 'connector/user';
import {IUser} from 'types/oam';
import UserManagementPage from './UserManagementPage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => {
	const users = [
		{id: 1, username: 'site_admin', email: 'admin@example.com', role: 'admin', password: ''},
		{id: 2, username: 'ops_member', email: 'ops@example.com', role: 'operator', password: ''},
	];
	const refetch = () => Promise.resolve({data: users});
	const query = {data: users, error: null, dataUpdatedAt: 1, isFetching: false, isPending: false};
	return {
		me: users[0],
		users,
		allUsers: {users, refetch, isLoading: false, error: null, query},
	};
});

vi.mock('hooks/query/oamHooks', async importOriginal => ({
	...(await importOriginal<object>()),
	useMyInfo: () => env.me,
}));
vi.mock('hooks/query/userManagementHooks', async importOriginal => ({
	...(await importOriginal<object>()),
	useAllUsers: () => env.allUsers,
}));
vi.mock('connector/oam/oam', async importOriginal => ({
	...(await importOriginal<object>()),
	request_update_user: vi.fn(),
}));
vi.mock('connector/user', async importOriginal => ({
	...(await importOriginal<object>()),
	create_user: vi.fn(),
}));
vi.mock('components/table/managers/UserManagementTable', () => ({
	// Row ids as the page derives them.
	default: (props: {onAdd?: () => void; onUpdate?: () => void; onChangeSelectedRows: (ids: number[]) => void; data: {users: IUser[]}}) => (
		<>
			<button type="button" onClick={() => props.onAdd?.()}>
				table-add
			</button>
			<button type="button" onClick={() => props.onChangeSelectedRows(props.data.users.filter(u => u.id === 2).map(u => getStableHash(`${u.id || ''}_${u.username || ''}_${u.email || ''}`)))}>
				table-select-member
			</button>
			<button type="button" onClick={() => props.onUpdate?.()}>
				table-edit
			</button>
		</>
	),
}));

const createUser = vi.mocked(userConnector.create_user);
const updateUser = vi.mocked(oam.request_update_user);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
// Built at run time: a fixture value only, never a credential.
const TYPED_PASSWORD = ['Fixture', 'only', '9x'].join('-');
const result = (status: OpResult['status'], code: string, httpStatus: number, localeKey: string, rawDetail?: string): OpResult => ({status, code, localeKey, retryable: false, httpStatus, rawDetail, origin: 'oam'});

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<UserManagementPage />
					<PopUp />
				</MemoryRouter>
			</QueryClientProvider>
		</RecoilRoot>,
	);
}

const field = (label: string) => screen.getByLabelText(new RegExp(`^${label}(\\s*\\*)*$`), {selector: 'input'}) as HTMLInputElement;
/** The dialog's error message, not its password hint (also an alert). */
const errorAlert = () => screen.queryAllByRole('alert').find(alert => alert.className.includes('MuiAlert-colorError')) ?? null;
const passwordFields = () => Array.from(document.querySelectorAll('input[type="password"]')) as HTMLInputElement[];

async function openUserList(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('tab', {name: 'User List'}));
	await screen.findByRole('button', {name: 'table-add'});
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	createUser.mockReset();
	updateUser.mockReset();
});

afterEach(cleanup);

//---------------------------------------------------------
// Create
//---------------------------------------------------------
describe('user create', () => {
	it.each([
		['a password the service does not accept (400)', 'password must not contain the username'],
		['a username that is taken (409)', 'Username already exists'],
	])('pin: keeps the typed user and both password fields after %s', async (_name, refusal) => {
		const user = userEvent.setup();
		mount();
		await openUserList(user);
		await user.click(screen.getByRole('button', {name: 'table-add'}));
		await user.type(field('Username'), 'new_member');
		await user.type(field('Email'), 'new.member@example.com');
		await user.type(field('Password'), TYPED_PASSWORD);
		await user.type(field('Confirm Password'), TYPED_PASSWORD);
		await waitFor(() => expect(screen.getByRole('button', {name: 'Create User'})).toHaveProperty('disabled', false));
		createUser.mockRejectedValueOnce(new Error(refusal));

		await user.click(screen.getByRole('button', {name: 'Create User'}));
		await waitFor(() => expect(errorAlert()).not.toBeNull());
		expect(createUser).toHaveBeenCalledTimes(1);
		expect(field('Username').value).toBe('new_member');
		expect(field('Email').value).toBe('new.member@example.com');
		expect(passwordFields().map(input => input.value)).toEqual([TYPED_PASSWORD, TYPED_PASSWORD]);
		await waitFor(() => expect(screen.getByRole('button', {name: 'Create User'})).toHaveProperty('disabled', false));
	});
});

//---------------------------------------------------------
// Edit
//---------------------------------------------------------
describe('user edit', () => {
	it.each([
		['a password the service does not accept (400)', result('invalid', 'user.update.rejected', 400, 'The request was rejected as invalid.', 'password must not contain the username')],
		['a username that is taken (409)', result('invalid', 'user.update.conflict', 409, 'The request conflicts with an existing item.', 'Username already exists')],
	])('pin: keeps the edited user and both password fields after %s', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openUserList(user);
		await user.click(screen.getByRole('button', {name: 'table-select-member'}));
		await user.click(screen.getByRole('button', {name: 'table-edit'}));
		await waitFor(() => expect(field('Username').value).toBe('ops_member'));
		await user.clear(field('Username'));
		await user.type(field('Username'), 'ops_renamed');
		await user.click(screen.getByRole('button', {name: 'Change Password'}));
		await user.type(field('New Password'), TYPED_PASSWORD);
		await user.type(field('Confirm New Password'), TYPED_PASSWORD);
		await waitFor(() => expect(screen.getByRole('button', {name: 'Update User'})).toHaveProperty('disabled', false));
		updateUser.mockResolvedValueOnce(answer);

		await user.click(screen.getByRole('button', {name: 'Update User'}));
		await waitFor(() => expect(errorAlert()).not.toBeNull());
		expect(errorAlert()!.textContent).toContain(i18n.t(answer.localeKey));
		expect(updateUser).toHaveBeenCalledTimes(1);
		expect(updateUser.mock.calls[0][0]).toBe(2);
		expect(field('Username').value).toBe('ops_renamed');
		expect(field('Email').value).toBe('ops@example.com');
		expect(passwordFields().map(input => input.value)).toEqual([TYPED_PASSWORD, TYPED_PASSWORD]);
		await waitFor(() => expect(screen.getByRole('button', {name: 'Update User'})).toHaveProperty('disabled', false));
	});
});
