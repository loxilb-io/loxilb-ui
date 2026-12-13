//---------------------------------------------------------
// Route add dialog: what the operator is left with when a save does not
// go through.
//
// A refused save keeps the form as typed, with the error over it; a save
// with no answer keeps the form and reads the list again. The kept form
// sends what it shows.
//
// The page, the shared dialog and the route form are mounted for real; the
// form's schema metadata is shaped as the gateway's /meta serves it. The
// table, the reads and the connector are stubbed.
//---------------------------------------------------------
import 'locales/i18n';
import i18n from 'i18next';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {RecoilRoot} from 'recoil';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import PopUp from 'components/modal/PopUp';
import {OpResult} from 'connector/fetcher/opResult';
import * as routes from 'connector/instance/route_attr';
import RoutePage from './RoutePage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => ({
	rows: [] as any[],
	refetch: undefined as any,
	params: {
		destinationIPNet: {type: 'string', required: true},
		gateway: {type: 'string', required: true},
		protocol: {type: 'string', required: false},
	},
	ports: [
		{portName: 'eth0', portNo: 1},
		{portName: 'eth1', portNo: 2},
	],
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/queryHooks', () => {
	const meta = {is_fetched: true, param_fields: env.params, get_param: () => env.params};
	const ports = {data: env.ports};
	return {
		useRouteAttr: () => ({data: env.rows, refetch: env.refetch, isSuccess: true, dataUpdatedAt: 0, error: null}),
		useMetadata: () => meta,
		usePortAttr: () => ports,
	};
});
vi.mock('components/state/pageState', async importOriginal => ({
	...(await importOriginal<typeof import('components/state/pageState')>()),
	toPageState: () => ({kind: 'data'}),
}));
vi.mock('connector/instance/route_attr', async importOriginal => ({
	...(await importOriginal<object>()),
	request_create_route: vi.fn(),
}));
vi.mock('components/table/networks/RouteTable', () => ({
	default: (props: {onAdd?: () => void}) => (
		<button type="button" onClick={() => props.onAdd?.()}>
			table-add
		</button>
	),
}));

const create = vi.mocked(routes.request_create_route);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', rawDetail?: string): OpResult => ({status, code, localeKey, retryable: false, httpStatus, rawDetail});
const confirmed = result('confirmed', 'route_attr.create_route.ok', 200, 'Operation completed successfully.');
const UNKNOWN_TEXT = 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.';
const GATEWAY_SENTENCE = 'the gateway names what its deployment lacks';

const REFUSALS: [string, OpResult][] = [
	['refused as invalid (400)', result('invalid', 'route_attr.create_route.rejected', 400, 'The request was rejected as invalid.')],
	['a conflict (409)', result('invalid', 'route_attr.create_route.conflict', 409, 'The request conflicts with an existing item.')],
	['denied (403)', result('denied', 'route_attr.create_route.denied', 403, 'Permission denied')],
	['a server error (500)', result('failed', 'route_attr.create_route.failed', 500)],
	['unavailable (503)', result('unavailable', 'route_attr.create_route.unavailable', 503, 'The service is temporarily unavailable. Please try again later.')],
	['a precondition refusal (412)', result('failed', 'route_attr.create_route.precondition_failed', 412, 'This gateway is not configured to accept this request. The request is valid; its deployment must change.', GATEWAY_SENTENCE)],
];
const expectedText = (answer: OpResult) => (answer.rawDetail ? answer.rawDetail : i18n.t(answer.localeKey));

const DEST = '198.51.100.0/24';
const NEXT_HOP = '192.0.2.1';
const SENT = {destinationIPNet: DEST, gateway: NEXT_HOP};

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<RoutePage />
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
const body = (call: number) => JSON.parse(JSON.stringify(create.mock.calls[call][1]));

async function openCreate(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-add'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	fireEvent.change(field('Destination IP/Netmask'), {target: {value: DEST}});
	fireEvent.change(field('Gateway'), {target: {value: NEXT_HOP}});
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

/** The form is the one the operator typed into, and it can be sent again. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>) {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(formDialog()).not.toBeNull();
	expect(field('Destination IP/Netmask').value).toBe(DEST);
	expect(field('Gateway').value).toBe(NEXT_HOP);

	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(formDialog()).not.toBeNull();
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	env.rows = [{destinationIPNet: '203.0.113.0/24', gateway: '192.0.2.1', protocol: 'static', flags: '', hardwareMark: 0, sync: 0}];
	env.refetch = vi.fn(async () => ({data: env.rows, isError: false}));
	create.mockReset();
});

afterEach(cleanup);

describe('route add', () => {
	it.each(REFUSALS)('keeps the form as typed after %s, and sends the same body again', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(answer);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add route.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(expectedText(answer), {exact: false})).toBeTruthy();
		await expectFormKept(user);

		create.mockResolvedValueOnce(confirmed);
		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(create).toHaveBeenCalledTimes(2);
		expect(body(0)).toMatchObject(SENT);
		expect(body(1)).toEqual(body(0));
	});

	it('a save with no answer keeps the form and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(result('unknown', 'route_attr.create_route.outcome_unknown', undefined, UNKNOWN_TEXT));

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(UNKNOWN_TEXT, {exact: false})).toBeTruthy();
		await expectFormKept(user);
		expect(env.refetch).toHaveBeenCalled();
	});

	it('a request that cannot be built keeps the form and says the operation could not be completed', async () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockRejectedValueOnce(new Error('internal detail that is not for the operator'));

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add route.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText('The operation could not be completed.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).queryByText(/internal detail/)).toBeNull();
		await expectFormKept(user);
		expect(logged).toHaveBeenCalled();
		logged.mockRestore();
	});

	it('pin: a confirmed save closes the form and reports success', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(confirmed);

		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(body(0)).toMatchObject(SENT);
		expect(screen.queryByLabelText(/^Gateway/)).toBeNull();
		expect(errorDialog()).toBeNull();
	});
});
