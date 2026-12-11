//---------------------------------------------------------
// JWT auth profile dialog (create and edit share one create-or-replace POST):
// what the operator is left with when a save does not go through.
//
// A save the gateway answers with a refusal keeps the form as typed, with the
// error over it, and the same form can be sent again: the gateway stores a
// profile only after it accepted it. A create that got no answer keeps the
// form and reads the list again. An edit that got no answer reads the profile
// back: the form stays only while the profile still reads as it was when the
// edit started.
//
// The page, the shared dialog and the profile form are mounted for real. The
// table, the detail panel, the health panel and the connector are stubbed.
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
import * as jwt from 'connector/instance/ai_jwt';
import {IJWTAuthProfileEntry} from 'types/ai_jwt';
import JWTAuthProfilePage from './JWTAuthProfilePage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => ({
	rows: [] as any[],
	// What the list reads after a write; `undefined` = the read failed.
	rowsAfter: undefined as undefined | (() => any[] | undefined),
	refetch: undefined as any,
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/queryHooks', () => ({
	useJWTAuthProfiles: () => ({data: env.rows, refetch: env.refetch, dataUpdatedAt: 0, error: null}),
	useLoadBalancerConfig: () => ({data: [], refetch: vi.fn()}),
}));
vi.mock('hooks/query/observabilityHooks', () => ({
	useMetricsSnapshot: () => ({snapshot: undefined, history: [], cadenceMs: 15_000, refetch: vi.fn()}),
}));
vi.mock('pages/observability/common', () => ({useObservabilityApplicable: () => false}));
// The reconciler polls; its own tests cover it. Here a confirmed write only
// has to end in the success popup.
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
vi.mock('connector/instance/ai_jwt', async importOriginal => ({
	...(await importOriginal<object>()),
	request_upsert_jwtauthprofile: vi.fn(),
}));
vi.mock('components/table/ai/JWTAuthProfileTable', () => ({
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

const upsert = vi.mocked(jwt.request_upsert_jwtauthprofile);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', rawDetail?: string): OpResult => ({status, code, localeKey, retryable: false, httpStatus, rawDetail});
const confirmed = result('confirmed', 'ai.jwtprofile.upsert.ok', 200, 'Operation completed successfully.');
const unknown = result('unknown', 'ai.jwtprofile.upsert.outcome_unknown', undefined, 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.');
const GATEWAY_SENTENCE = 'JWT admission requires the user service';

const stored: IJWTAuthProfileEntry = {name: 'idp1', issuer: 'https://idp.example/realms/a'};
const EDITED_ISSUER = 'https://idp.example/realms/b';

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<JWTAuthProfilePage />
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

const TYPED_CREATE = {Name: 'typed-idp', Issuer: 'https://typed.example/realms/x'};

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
	await fill(user, 'Issuer', EDITED_ISSUER);
	await waitFor(() => expect(within(formDialog()!).getByRole('button', {name: 'Save'})).toHaveProperty('disabled', false));
}

const yes = (name: string) => within(formDialog()!).getByRole('button', {name});

/** The form is the one the operator typed into, with the error over it; OK returns to it. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>, name: string, typed: Record<string, string>) {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(formDialog()).not.toBeNull();
	for (const [label, value] of Object.entries(typed)) expect(field(label).value, label).toBe(value);

	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(formDialog()).not.toBeNull();
	await waitFor(() => expect(yes(name)).toHaveProperty('disabled', false));
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	env.rows = [stored];
	env.rowsAfter = () => env.rows;
	env.refetch = vi.fn(async () => {
		const rows = env.rowsAfter?.();
		return rows === undefined ? {data: env.rows, isError: true} : {data: rows, isError: false};
	});
	upsert.mockReset();
});

afterEach(cleanup);

//---------------------------------------------------------
// Create
//---------------------------------------------------------
describe('JWT auth profile create', () => {
	it.each([
		['refused as invalid (400)', result('invalid', 'ai.jwtprofile.upsert.rejected', 400, 'The request was rejected as invalid.')],
		['a server error (500)', result('failed', 'ai.jwtprofile.upsert.failed', 500)],
		['unavailable (503)', result('unavailable', 'ai.jwtprofile.upsert.unavailable', 503, 'The service is temporarily unavailable. Please try again later.')],
	])('keeps the form as typed after %s, with the error over it', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		upsert.mockResolvedValueOnce(answer);

		await user.click(yes('Add'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add JWT auth profile.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(i18n.t(answer.localeKey), {exact: false})).toBeTruthy();
		await expectFormKept(user, 'Add', TYPED_CREATE);
		expect(upsert).toHaveBeenCalledTimes(1);
	});

	it('Save again after a refusal sends again, with nothing retyped', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		upsert.mockResolvedValueOnce(result('invalid', 'ai.jwtprofile.upsert.rejected', 400, 'The request was rejected as invalid.'));
		await user.click(yes('Add'));
		await expectFormKept(user, 'Add', TYPED_CREATE);

		upsert.mockResolvedValueOnce(confirmed);
		await user.click(yes('Add'));
		await screen.findByText('Saved successfully.');
		expect(upsert).toHaveBeenCalledTimes(2);
		expect(upsert.mock.calls[1][1]).toMatchObject({name: 'typed-idp', issuer: 'https://typed.example/realms/x'});
	});

	it('a precondition refusal (412) keeps the form and names what the gateway is missing', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		upsert.mockResolvedValueOnce(result('failed', 'ai.jwtprofile.upsert.precondition_failed', 412, 'This gateway is not configured to accept this request. The request is valid; its deployment must change.', GATEWAY_SENTENCE));

		await user.click(yes('Add'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(GATEWAY_SENTENCE, {exact: false})).toBeTruthy();
		await expectFormKept(user, 'Add', TYPED_CREATE);
	});

	it('keeps the form after a create with no answer, and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		upsert.mockResolvedValueOnce(unknown);

		await user.click(yes('Add'));
		await expectFormKept(user, 'Add', TYPED_CREATE);
		expect(env.refetch).toHaveBeenCalled();
	});

	it('pin: a confirmed save closes the form and reports success', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		upsert.mockResolvedValueOnce(confirmed);

		await user.click(yes('Add'));
		await screen.findByText('Saved successfully.');
		expect(formDialog()?.querySelector('input[value="typed-idp"]') ?? null).toBeNull();
		expect(errorDialog()).toBeNull();
	});
});

//---------------------------------------------------------
// Edit
//---------------------------------------------------------
describe('JWT auth profile edit', () => {
	it('keeps the form as edited after a refusal, names the update, and sends it again', async () => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		upsert.mockResolvedValueOnce(result('invalid', 'ai.jwtprofile.upsert.rejected', 400, 'The request was rejected as invalid.'));

		await user.click(yes('Save'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to update JWT auth profile.', {exact: false})).toBeTruthy();
		await expectFormKept(user, 'Save', {Name: 'idp1', Issuer: EDITED_ISSUER});

		upsert.mockResolvedValueOnce(confirmed);
		await user.click(yes('Save'));
		await screen.findByText('Saved successfully.');
		expect(upsert).toHaveBeenCalledTimes(2);
	});

	it('no answer, and the profile reads back unchanged: the form stays', async () => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		upsert.mockResolvedValueOnce(unknown);

		await user.click(yes('Save'));
		await expectFormKept(user, 'Save', {Issuer: EDITED_ISSUER});
		expect(env.refetch).toHaveBeenCalled();
	});

	it('no answer, and the profile reads back as sent: closes as saved', async () => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		env.rowsAfter = () => [{...stored, issuer: EDITED_ISSUER}];
		upsert.mockResolvedValueOnce(unknown);

		await user.click(yes('Save'));
		await screen.findByText('Saved successfully.');
		await waitFor(() => expect(formDialog()?.textContent ?? '').not.toContain('Issuer'));
		expect(errorDialog()).toBeNull();
	});

	it('no answer, and the profile reads back changed otherwise: closes and says so', async () => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		env.rowsAfter = () => [{...stored, issuer: 'https://idp.example/realms/someone-else'}];
		upsert.mockResolvedValueOnce(unknown);

		await user.click(yes('Save'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(/neither the values sent nor the ones the edit started from/)).toBeTruthy();
		await waitFor(() => expect(formDialog()).toBeNull());
	});

	it('no answer, and the profile is gone: closes and says so', async () => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		env.rowsAfter = () => [];
		upsert.mockResolvedValueOnce(unknown);

		await user.click(yes('Save'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(/The profile is no longer listed on the gateway\./)).toBeTruthy();
		await waitFor(() => expect(formDialog()).toBeNull());
	});

	it('no answer, and the read-back fails: closes, state not known', async () => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		env.rowsAfter = () => undefined;
		upsert.mockResolvedValueOnce(unknown);

		await user.click(yes('Save'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(/The profile could not be read back, so its current state is unknown\./)).toBeTruthy();
		await waitFor(() => expect(formDialog()).toBeNull());
	});
});
