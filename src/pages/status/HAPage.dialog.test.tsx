//---------------------------------------------------------
// HA state update dialog: what the operator is left with when the update does
// not go through.
//
// A refusal keeps the form as edited, with the error over it: the gateway
// refuses before it writes the state. An update with no answer may have been
// applied, so the form closes, the state is read again and the operator is
// told that the outcome is not known.
//
// The page, the shared dialog and the real VIP form are mounted. The table,
// the connector and the query hooks are stubbed.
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
import * as statusApi from 'connector/instance/status';
import HAPage from './HAPage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => ({
	rows: [] as any[],
	refetch: undefined as any,
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/queryHooks', () => ({
	useHAState: () => ({data: env.rows, refetch: env.refetch, dataUpdatedAt: 0, error: null}),
}));
vi.mock('hooks/query/reconcileReport', async () => {
	const {usePopUp} = await import('hooks/popupHook');
	return {
		useReconcileReporter: () => {
			const {openPopUp} = usePopUp();
			return {
				report: async (spec: {refetch: () => Promise<unknown>}, message: string) => {
					await spec.refetch();
					openPopUp('Success', message, 'OK');
					return 'confirmed';
				},
				reconcile: async (spec: {refetch: () => Promise<unknown>}) => {
					await spec.refetch();
					return 'confirmed';
				},
			};
		},
	};
});
vi.mock('connector/instance/status', async importOriginal => ({
	...(await importOriginal<object>()),
	request_update_ha_state: vi.fn(),
}));
vi.mock('components/table/status/HATable', () => ({
	// The page reads the selection as row positions.
	default: (props: {onEdit?: () => void; onChangeSelectedRows: (ids: number[]) => void}) => (
		<div>
			<button type="button" onClick={() => props.onChangeSelectedRows([0])}>
				table-select
			</button>
			<button type="button" onClick={() => props.onEdit?.()}>
				table-edit
			</button>
		</div>
	),
}));

const update = vi.mocked(statusApi.request_update_ha_state);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', extra: Partial<OpResult> = {}): OpResult => ({status, code, localeKey, retryable: false, httpStatus, ...extra});
const confirmed = result('confirmed', 'status.update_ha_state.ok', 200, 'Operation completed successfully.');
const UNKNOWN_TEXT = 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.';
const PRECONDITION_TEXT = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const GATEWAY_SENTENCE = 'the gateway names what blocks this HA change';

const REFUSALS: [string, OpResult][] = [
	['refused as invalid (400)', result('invalid', 'status.update_ha_state.rejected', 400, 'The request was rejected as invalid.')],
	['a server error (500)', result('failed', 'status.update_ha_state.failed', 500)],
	['unavailable (503)', result('unavailable', 'status.update_ha_state.unavailable', 503, 'The service is temporarily unavailable. Please try again later.')],
];

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<HAPage />
					<PopUp />
				</MemoryRouter>
			</QueryClientProvider>
		</RecoilRoot>,
	);
}

/** The shared form dialog (not the error popup, which is a dialog too). */
const formDialog = () => (document.getElementById('app-dialog-body')?.closest('[role="dialog"]') as HTMLElement | undefined) ?? null;
const errorDialog = () => screen.queryAllByRole('dialog').find(dialog => dialog.getAttribute('aria-labelledby') === 'app-error-dialog-title') ?? null;
const vipField = () => (formDialog() ? (within(formDialog()!).queryByLabelText(/^VIP Address( \*)?$/) as HTMLInputElement | null) : null);
const updateButton = () => within(formDialog()!).getByRole('button', {name: 'Update'});

const EDITED_VIP = '192.0.2.50';

async function openEdit(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select'}));
	await user.click(screen.getByRole('button', {name: 'table-edit'}));
	await waitFor(() => expect(vipField()).not.toBeNull());
	await user.clear(vipField()!);
	await user.type(vipField()!, EDITED_VIP);
	await waitFor(() => expect(updateButton()).toHaveProperty('disabled', false));
}

/** The form is the one the operator edited, with the error over it; OK returns to it. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>) {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(vipField()?.value).toBe(EDITED_VIP);

	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(vipField()?.value).toBe(EDITED_VIP);
	await waitFor(() => expect(updateButton()).toHaveProperty('disabled', false));
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	env.rows = [{instance: 'default', state: 'MASTER', vip: '192.0.2.10'}];
	env.refetch = vi.fn(async () => ({data: env.rows, isError: false}));
	update.mockReset();
});

afterEach(cleanup);

//---------------------------------------------------------
// Update
//---------------------------------------------------------
describe('HA state update', () => {
	it.each(REFUSALS)('keeps the form as edited after %s, with the error over it, and sends it again', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		update.mockResolvedValueOnce(answer);

		await user.click(updateButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain(i18n.t(answer.localeKey));
		await expectFormKept(user);

		update.mockResolvedValueOnce(confirmed);
		await user.click(updateButton());
		await screen.findByText('Updated successfully.');
		expect(update).toHaveBeenCalledTimes(2);
		expect(update.mock.calls[1][1]).toMatchObject({instance: 'default', vip: EDITED_VIP});
	});

	it('a precondition refusal (412) keeps the form and shows the gateway sentence', async () => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		update.mockResolvedValueOnce(result('failed', 'status.update_ha_state.precondition_failed', 412, PRECONDITION_TEXT, {rawDetail: GATEWAY_SENTENCE}));

		await user.click(updateButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain(PRECONDITION_TEXT);
		expect(errorDialog()!.textContent).toContain(GATEWAY_SENTENCE);
		await expectFormKept(user);
	});

	it('a refusal that names a wait (503) keeps the form and shows the wait', async () => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		update.mockResolvedValueOnce(result('unavailable', 'status.update_ha_state.unavailable', 503, 'The service is temporarily unavailable. Please try again later.', {retryable: true, retryAfterSeconds: 5}));

		await user.click(updateButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain('Try again in 5 s.');
		await expectFormKept(user);
	});

	it('an update with no answer closes the form, reads the state again and says the outcome is not known', async () => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		update.mockResolvedValueOnce(result('unknown', 'status.update_ha_state.outcome_unknown', undefined, UNKNOWN_TEXT));

		await user.click(updateButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain(UNKNOWN_TEXT);
		await waitFor(() => expect(vipField()).toBeNull());
		expect(env.refetch).toHaveBeenCalled();
		expect(update).toHaveBeenCalledTimes(1);
	});

	it('pin: a confirmed update closes the form and reports success', async () => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		update.mockResolvedValueOnce(confirmed);

		await user.click(updateButton());
		await screen.findByText('Updated successfully.');
		expect(vipField()).toBeNull();
		expect(errorDialog()).toBeNull();
	});
});
