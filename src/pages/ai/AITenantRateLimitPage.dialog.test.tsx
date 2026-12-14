//---------------------------------------------------------
// Tenant limit, user limit and rate-limit defaults dialogs: what the operator
// is left with when a save does not go through.
//
// Each of the three writes is create or replace with absolute values, so
// sending the same form again is safe. A refused save keeps the form as typed,
// with the error over it; a save with no answer keeps the form and reads the
// table again. The tenant write stores the limits and the priority fields in
// two steps, so a refusal can follow stored limits: its table is read again
// after every save that is not confirmed.
//
// The page, the shared dialog and the three forms are mounted for real. The
// tables, the reads and the connector are stubbed.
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
import * as ai from 'connector/instance/ai';
import AITenantRateLimitPage from './AITenantRateLimitPage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => ({
	tenants: [] as any[],
	users: [] as any[],
	defaults: undefined as any,
	refetch: {} as Record<string, any>,
	queries: {} as Record<string, any>,
}));

const NONE = vi.hoisted(() => [] as never[]);
vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/oamHooks', () => ({useRole: () => ({can_write_gateway: true})}));
vi.mock('hooks/query/queryHooks', () => {
	const keys = {data: [{key_id: 'k1', tenant_id: 'acme'}], refetch: () => undefined};
	const empty = {data: NONE, refetch: () => undefined};
	return {
		useApiKeys: () => keys,
		useAIObjectives: () => ({data: {objectives: NONE}}),
		useJWTAuthProfiles: () => empty,
		useLoadBalancerConfig: () => empty,
	};
});
// One stable answer per read, as React Query hands back.
vi.mock('hooks/query/common', () => ({
	useQueryInstanceData: (key: string[]) => {
		const name = key[0];
		const data = name === 'ai_ratelimits' ? env.tenants : name === 'ai_user_ratelimits' ? env.users : name === 'ai_ratelimit_defaults' ? env.defaults : NONE;
		const current = env.queries[name];
		if (current?.data === data) return current;
		env.queries[name] = {data, refetch: env.refetch[name], isSuccess: true, dataUpdatedAt: 0, error: null};
		return env.queries[name];
	},
}));
vi.mock('hooks/query/observabilityHooks', () => ({useMetricsSnapshot: () => ({snapshot: undefined, refetch: () => undefined})}));
vi.mock('pages/observability/common', () => ({useObservabilityApplicable: () => false, PanelPaper: () => null}));
vi.mock('components/observability/TokenQuotaPanel', () => ({default: () => null}));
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
vi.mock('connector/instance/ai', async importOriginal => ({
	...(await importOriginal<object>()),
	request_set_tenant_ratelimit: vi.fn(),
	request_set_user_ratelimit: vi.fn(),
	request_set_ratelimit_defaults: vi.fn(),
	request_delete_user_ratelimit: vi.fn(),
	request_delete_ratelimit_defaults: vi.fn(),
	query_get_user_ratelimit: vi.fn(),
}));

function tableStub(prefix: string, rowId: (row: any) => string) {
	return (props: {onAdd?: () => void; onEdit?: () => void; onDelete?: () => void; onChangeSelectedRows: (ids: number[]) => void; data: any[]}) => (
		<div>
			<button type="button" onClick={() => props.onAdd?.()}>
				{`${prefix}-add`}
			</button>
			<button type="button" onClick={() => props.onChangeSelectedRows(props.data.map(row => getStableHash(rowId(row))))}>
				{`${prefix}-select`}
			</button>
			<button type="button" onClick={() => props.onEdit?.()}>
				{`${prefix}-edit`}
			</button>
			<button type="button" onClick={() => props.onDelete?.()}>
				{`${prefix}-delete`}
			</button>
		</div>
	);
}
vi.mock('components/table/ai/TenantRateLimitTable', () => ({default: tableStub('tenant', row => String(row.tenant_id ?? ''))}));
vi.mock('components/table/ai/UserRateLimitTable', () => ({default: tableStub('user', row => `${row.tenant_id ?? ''}|${row.user_id ?? ''}`)}));
vi.mock('components/table/ai/RateLimitDefaultsTable', () => ({default: tableStub('defaults', row => `${row.scope ?? ''}|${row.rule_ident ?? ''}`)}));

const setTenant = vi.mocked(ai.request_set_tenant_ratelimit);
const setUser = vi.mocked(ai.request_set_user_ratelimit);
const setDefaults = vi.mocked(ai.request_set_ratelimit_defaults);
const readUser = vi.mocked(ai.query_get_user_ratelimit);
const removeUser = vi.mocked(ai.request_delete_user_ratelimit);
const removeDefaults = vi.mocked(ai.request_delete_ratelimit_defaults);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', rawDetail?: string): OpResult => ({status, code, localeKey, retryable: false, httpStatus, rawDetail});
const confirmed = result('confirmed', 'ai.ratelimit.ok', 200, 'Operation completed successfully.');
const UNKNOWN_TEXT = 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.';
const GATEWAY_SENTENCE = 'no AI key store is configured';

const REFUSALS: [string, OpResult][] = [
	['refused as invalid (400)', result('invalid', 'ai.ratelimit.rejected', 400, 'The request was rejected as invalid.')],
	['a server error (500)', result('failed', 'ai.ratelimit.failed', 500)],
	['unavailable (503)', result('unavailable', 'ai.ratelimit.unavailable', 503, 'The service is temporarily unavailable. Please try again later.')],
	['a precondition refusal (412)', result('failed', 'ai.ratelimit.precondition_failed', 412, 'This gateway is not configured to accept this request. The request is valid; its deployment must change.', GATEWAY_SENTENCE)],
	['no answer', result('unknown', 'ai.ratelimit.outcome_unknown', undefined, UNKNOWN_TEXT)],
];
const expectedText = (answer: OpResult) => (answer.rawDetail ? answer.rawDetail : i18n.t(answer.localeKey));

const tenantRow = {tenant_id: 'acme', rps: 5, tokens_per_min: 100, burst_pct: 0, model_limits: []};
const userRow = {tenant_id: 'acme', user_id: 'alice', rps: 2, burst_size: 0, tokens_per_min: 0, model_limits: []};
const globalRow = {scope: 'global', default_user_rps: 1, default_user_tpm: 0, default_tenant_rps: 0, default_tenant_tpm: 0, vip_shared_rps: 0, vip_shared_tpm: 0};

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<AITenantRateLimitPage />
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
const applyButton = () => within(formDialog()!).getByRole('button', {name: 'Apply'});

async function fill(user: ReturnType<typeof userEvent.setup>, label: string, value: string) {
	await user.clear(field(label));
	await user.type(field(label), value);
}

async function open(user: ReturnType<typeof userEvent.setup>, buttons: string[], typed: Record<string, string>) {
	for (const name of buttons) await user.click(screen.getByRole('button', {name}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	for (const [label, value] of Object.entries(typed)) await fill(user, label, value);
	await waitFor(() => expect(applyButton()).toHaveProperty('disabled', false));
}

/** The form is the one the operator typed into, and it can be sent again. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>, typed: Record<string, string>) {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(formDialog()).not.toBeNull();
	for (const [label, value] of Object.entries(typed)) expect(field(label).value, label).toBe(value);

	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(formDialog()).not.toBeNull();
	await waitFor(() => expect(applyButton()).toHaveProperty('disabled', false));
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	env.tenants = [tenantRow];
	env.users = [userRow];
	env.defaults = {global: globalRow, storeState: 'readable'};
	env.queries = {};
	env.refetch = {
		ai_ratelimits: vi.fn(async () => ({data: env.tenants})),
		ai_user_ratelimits: vi.fn(async () => ({data: env.users})),
		ai_ratelimit_defaults: vi.fn(async () => ({data: env.defaults})),
		ai_ratelimit_defaults_rules: vi.fn(async () => ({data: []})),
	};
	setTenant.mockReset();
	setUser.mockReset();
	setDefaults.mockReset();
	readUser.mockReset();
	removeUser.mockReset();
	removeDefaults.mockReset();
	readUser.mockResolvedValue(userRow as any);
});

afterEach(cleanup);

//---------------------------------------------------------
// The three dialogs, add and edit
//---------------------------------------------------------
const DIALOGS = [
	{
		name: 'tenant limit add',
		buttons: ['tenant-add'],
		typed: {'Tenant ID': 'globex', 'Rate Limit (req/s)': '7'} as Record<string, string>,
		send: () => setTenant,
		failed: 'Failed to add AI tenant rate limit.',
		body: {tenant_id: 'globex', rps: 7},
		readsAgain: 'ai_ratelimits',
		// Two writes: a refusal can follow stored limits.
		alwaysReadsAgain: true,
	},
	{
		name: 'tenant limit edit',
		buttons: ['tenant-select', 'tenant-edit'],
		typed: {'Rate Limit (req/s)': '9'} as Record<string, string>,
		send: () => setTenant,
		failed: 'Failed to update AI tenant rate limit.',
		body: {tenant_id: 'acme', rps: 9},
		readsAgain: 'ai_ratelimits',
		// Two writes: a refusal can follow stored limits.
		alwaysReadsAgain: true,
	},
	{
		name: 'user limit add',
		buttons: ['user-add'],
		typed: {'User ID': 'bob', 'Rate Limit (req/s)': '4'} as Record<string, string>,
		send: () => setUser,
		failed: 'Failed to add AI user rate limit.',
		body: {tenant_id: 'acme', user_id: 'bob', rps: 4},
		readsAgain: 'ai_user_ratelimits',
		alwaysReadsAgain: false,
	},
	{
		name: 'user limit edit',
		buttons: ['user-select', 'user-edit'],
		typed: {'Rate Limit (req/s)': '6'} as Record<string, string>,
		send: () => setUser,
		failed: 'Failed to update AI user rate limit.',
		body: {tenant_id: 'acme', user_id: 'alice', rps: 6},
		readsAgain: 'ai_user_ratelimits',
		alwaysReadsAgain: false,
	},
	{
		name: 'defaults add',
		buttons: ['defaults-add'],
		typed: {'User Requests per Second': '3'} as Record<string, string>,
		send: () => setDefaults,
		failed: 'Failed to add AI rate limit defaults.',
		body: {scope: 'global', default_user_rps: 3},
		readsAgain: 'ai_ratelimit_defaults',
		alwaysReadsAgain: false,
	},
	{
		name: 'defaults edit',
		buttons: ['defaults-select', 'defaults-edit'],
		typed: {'User Requests per Second': '8'} as Record<string, string>,
		send: () => setDefaults,
		failed: 'Failed to update AI rate limit defaults.',
		body: {scope: 'global', default_user_rps: 8},
		readsAgain: 'ai_ratelimit_defaults',
		alwaysReadsAgain: false,
	},
];

describe.each(DIALOGS)('$name', dialog => {
	it.each(REFUSALS)('keeps the form as typed after %s, and Apply sends again', async (_name, answer) => {
		const user = userEvent.setup();
		const send = dialog.send() as ReturnType<typeof vi.fn>;
		mount();
		await open(user, dialog.buttons, dialog.typed);
		send.mockResolvedValueOnce(answer);

		await user.click(applyButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(dialog.failed, {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(expectedText(answer), {exact: false})).toBeTruthy();
		await expectFormKept(user, dialog.typed);
		if (dialog.alwaysReadsAgain || answer.status === 'unknown') expect(env.refetch[dialog.readsAgain]).toHaveBeenCalled();

		send.mockResolvedValueOnce(confirmed);
		await user.click(applyButton());
		await screen.findByText('Applied successfully.');
		expect(send).toHaveBeenCalledTimes(2);
		expect(send.mock.calls[1][1]).toMatchObject(dialog.body);
		expect(send.mock.calls[1][1]).toEqual(send.mock.calls[0][1]);
	});

	it('pin: a confirmed save closes the form and reports success', async () => {
		const user = userEvent.setup();
		const send = dialog.send() as ReturnType<typeof vi.fn>;
		mount();
		await open(user, dialog.buttons, dialog.typed);
		send.mockResolvedValueOnce(confirmed);

		await user.click(applyButton());
		await screen.findByText('Applied successfully.');
		expect(send.mock.calls[0][1]).toMatchObject(dialog.body);
		expect(errorDialog()).toBeNull();
		await waitFor(() => expect(screen.queryByLabelText(new RegExp(`^${escapeRe(Object.keys(dialog.typed)[0])}( \\*)?$`))).toBeNull());
	});
});

//---------------------------------------------------------
// Delete
//---------------------------------------------------------
// The user-limit and defaults deletes run from their tables' own confirm. A
// refused delete is named as a delete; a precondition refusal shows the
// gateway's own sentence and a refusal that names a wait shows the wait.
const DELETE_GATEWAY_SENTENCE = 'the gateway names what blocks this delete';
const DELETE_REFUSALS: [string, OpResult, string][] = [
	['a precondition refusal (412)', {...result('failed', 'ai.ratelimit.delete.precondition_failed', 412, 'This gateway is not configured to accept this request. The request is valid; its deployment must change.'), rawDetail: DELETE_GATEWAY_SENTENCE}, DELETE_GATEWAY_SENTENCE],
	['unavailable, with a wait (503)', {...result('unavailable', 'ai.ratelimit.delete.unavailable', 503, 'The service is temporarily unavailable. Please try again later.'), retryAfterSeconds: 5}, 'Try again in 5 s.'],
];
const DELETES = [
	{name: 'user limit delete', prefix: 'user', send: () => removeUser, failed: 'Failed to delete AI user rate limit.'},
	{name: 'defaults delete', prefix: 'defaults', send: () => removeDefaults, failed: 'Failed to delete AI rate limit defaults.'},
];

// Named by %s: a $name title would print the name in quotes.
describe.each(DELETES.map(del => [del.name, del] as const))('%s', (_label, del) => {
	/** Select the row, delete, and return what the error says. */
	async function deleteSelected(user: ReturnType<typeof userEvent.setup>) {
		await user.click(screen.getByRole('button', {name: `${del.prefix}-select`}));
		await user.click(screen.getByRole('button', {name: `${del.prefix}-delete`}));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		return errorDialog()!.textContent ?? '';
	}

	it.each(DELETE_REFUSALS)('a delete refused with %s is named as a delete and shows what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		del.send().mockResolvedValueOnce(answer);

		const text = await deleteSelected(user);
		expect(del.send()).toHaveBeenCalledTimes(1);
		expect(text).toContain(del.failed);
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it('pin: a delete refused as invalid shows the mapped text and not the server prose', async () => {
		const user = userEvent.setup();
		mount();
		del.send().mockResolvedValueOnce(result('invalid', 'ai.ratelimit.delete.rejected', 400, 'The request was rejected as invalid.', 'internal server prose'));

		const text = await deleteSelected(user);
		expect(text).toContain('The request was rejected as invalid.');
		expect(text).not.toContain('internal server prose');
	});
});
