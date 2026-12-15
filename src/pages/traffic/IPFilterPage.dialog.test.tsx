//---------------------------------------------------------
// IP filter rule add dialog and delete errors: what the operator is left with
// when a change does not go through.
//
// A refused add keeps the form as typed, with the error over it; an add with
// no answer keeps the form too and reads the list again. A refused delete
// shows the gateway's sentence for a precondition failure and the wait the
// server named. A delete where some rules went and others did not keeps its
// counts and its read-back, and also says why the first one failed.
//
// The page, the shared dialog and the real rule form are mounted. The table,
// the connector, the query hook and the read-back reporter are stubbed.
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
import * as ipfilter from 'connector/instance/ipfilter';
import {IIPFilterEntry} from 'types/security';
import IPFilterPage from './IPFilterPage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => ({
	rows: [] as any[],
	refetch: undefined as any,
	reconcile: undefined as any,
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/queryHooks', () => ({
	useIPFilterRules: () => ({data: env.rows, refetch: env.refetch, dataUpdatedAt: 0, error: null}),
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
				reconcile: env.reconcile,
			};
		},
	};
});
vi.mock('connector/instance/ipfilter', async importOriginal => ({
	...(await importOriginal<object>()),
	request_create_ipfilter_rule: vi.fn(),
	request_delete_ipfilter_rule: vi.fn(),
}));
vi.mock('components/table/traffic/IPFilterTable', () => ({
	// Row ids as the page derives them.
	default: (props: {onAdd?: () => void; onDelete?: () => void; onChangeSelectedRows: (ids: number[]) => void; data: IIPFilterEntry[]}) => (
		<div>
			<button type="button" onClick={() => props.onAdd?.()}>
				table-add
			</button>
			<button type="button" onClick={() => props.onChangeSelectedRows(props.data.map(row => getStableHash(`${row.filterType}_${row.cidr}_${row.zone ?? 0}_${row.priority ?? 100}`)))}>
				table-select-all
			</button>
			<button type="button" onClick={() => props.onDelete?.()}>
				table-delete
			</button>
		</div>
	),
}));
vi.mock('components/layout/LowerSection', () => ({default: () => null}));

const create = vi.mocked(ipfilter.request_create_ipfilter_rule);
const remove = vi.mocked(ipfilter.request_delete_ipfilter_rule);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', extra: Partial<OpResult> = {}): OpResult => ({status, code, localeKey, retryable: false, httpStatus, ...extra});
const UNKNOWN_TEXT = 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.';
const PRECONDITION_TEXT = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const UNAVAILABLE_TEXT = 'The service is temporarily unavailable. Please try again later.';
const GATEWAY_SENTENCE = 'the gateway names what blocks this filter change';

const REFUSALS: [string, OpResult][] = [
	['refused as invalid (400)', result('invalid', 'ipfilter.create_ipfilter_rule.rejected', 400, 'The request was rejected as invalid.')],
	['a server error (500)', result('failed', 'ipfilter.create_ipfilter_rule.failed', 500)],
	['unavailable (503)', result('unavailable', 'ipfilter.create_ipfilter_rule.unavailable', 503, UNAVAILABLE_TEXT)],
];

// A precondition refusal and a refusal that names a wait: two separate answers.
const DELETE_REFUSALS: [string, OpResult, string][] = [
	['a precondition refusal (412)', result('failed', 'ipfilter.delete_ipfilter_rule.precondition_failed', 412, PRECONDITION_TEXT, {rawDetail: GATEWAY_SENTENCE}), GATEWAY_SENTENCE],
	['unavailable, with a wait (503)', result('unavailable', 'ipfilter.delete_ipfilter_rule.unavailable', 503, UNAVAILABLE_TEXT, {retryable: true, retryAfterSeconds: 5}), 'Try again in 5 s.'],
];
const deleted = result('confirmed', 'ipfilter.delete_ipfilter_rule.ok', 200, 'Operation completed successfully.');

const listed: IIPFilterEntry = {filterType: 'blacklist', cidr: '203.0.113.0/24', zone: 0, priority: 100, action: 'drop'};
const second: IIPFilterEntry = {filterType: 'blacklist', cidr: '198.51.100.0/24', zone: 0, priority: 100, action: 'drop'};

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<IPFilterPage />
					<PopUp />
				</MemoryRouter>
			</QueryClientProvider>
		</RecoilRoot>,
	);
}

/** The shared form dialog (not the error popup, which is a dialog too). */
const formDialog = () => (document.getElementById('app-dialog-body')?.closest('[role="dialog"]') as HTMLElement | undefined) ?? null;
const errorDialog = () => screen.queryAllByRole('dialog').find(dialog => dialog.getAttribute('aria-labelledby') === 'app-error-dialog-title') ?? null;
const cidrField = () => (formDialog() ? (within(formDialog()!).queryByLabelText(/^CIDR( \*)?$/) as HTMLInputElement | null) : null);
const addButton = () => within(formDialog()!).getByRole('button', {name: 'Add'});

const TYPED_CIDR = '10.1.0.0/16';

async function openAdd(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-add'}));
	await waitFor(() => expect(cidrField()).not.toBeNull());
	await user.type(cidrField()!, TYPED_CIDR);
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

/** The form is the one the operator typed into, with the error over it; OK returns to it. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>) {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(cidrField()?.value).toBe(TYPED_CIDR);

	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(cidrField()?.value).toBe(TYPED_CIDR);
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

async function deleteAll(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select-all'}));
	await user.click(screen.getByRole('button', {name: 'table-delete'}));
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	env.rows = [listed];
	env.refetch = vi.fn(async () => ({data: env.rows, isError: false}));
	env.reconcile = vi.fn(async (spec: {refetch: () => Promise<unknown>}) => {
		await spec.refetch();
		return 'confirmed';
	});
	create.mockReset();
	remove.mockReset();
});

afterEach(cleanup);

//---------------------------------------------------------
// Add
//---------------------------------------------------------
describe('IP filter rule add', () => {
	it.each(REFUSALS)('keeps the form as typed after %s, with the error over it, and sends it again', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openAdd(user);
		create.mockResolvedValueOnce(answer);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain(i18n.t(answer.localeKey));
		await expectFormKept(user);

		create.mockResolvedValueOnce(result('confirmed', 'ipfilter.create_ipfilter_rule.ok', 200, 'Operation completed successfully.'));
		await user.click(addButton());
		await screen.findByText('IP filter rule added successfully.');
		expect(create).toHaveBeenCalledTimes(2);
		expect(create.mock.calls[1][1]).toMatchObject({filterType: 'whitelist', cidr: TYPED_CIDR, action: 'allow'});
	});

	it('a precondition refusal (412) keeps the form and shows the gateway sentence', async () => {
		const user = userEvent.setup();
		mount();
		await openAdd(user);
		create.mockResolvedValueOnce(result('failed', 'ipfilter.create_ipfilter_rule.precondition_failed', 412, PRECONDITION_TEXT, {rawDetail: GATEWAY_SENTENCE}));

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain(GATEWAY_SENTENCE);
		await expectFormKept(user);
	});

	it('a refusal that names a wait (503) keeps the form and shows the wait', async () => {
		const user = userEvent.setup();
		mount();
		await openAdd(user);
		create.mockResolvedValueOnce(result('unavailable', 'ipfilter.create_ipfilter_rule.unavailable', 503, UNAVAILABLE_TEXT, {retryable: true, retryAfterSeconds: 5}));

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain('Try again in 5 s.');
		await expectFormKept(user);
	});

	it('an add with no answer keeps the form and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		await openAdd(user);
		create.mockResolvedValueOnce(result('unknown', 'ipfilter.create_ipfilter_rule.outcome_unknown', undefined, UNKNOWN_TEXT));

		await user.click(addButton());
		await expectFormKept(user);
		expect(env.refetch).toHaveBeenCalled();
	});

	it('pin: a confirmed add closes the form and reports success', async () => {
		const user = userEvent.setup();
		mount();
		await openAdd(user);
		create.mockResolvedValueOnce(result('confirmed', 'ipfilter.create_ipfilter_rule.ok', 200, 'Operation completed successfully.'));

		await user.click(addButton());
		await screen.findByText('IP filter rule added successfully.');
		expect(cidrField()).toBeNull();
		expect(errorDialog()).toBeNull();
	});
});

//---------------------------------------------------------
// Delete
//---------------------------------------------------------
describe('IP filter rule delete', () => {
	it.each(DELETE_REFUSALS)('a delete refused with %s shows the mapped text and what the server added, in the error popup', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(answer);

		await deleteAll(user);
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain(i18n.t(answer.localeKey));
		expect(errorDialog()!.textContent).toContain(added);
		await waitFor(() => expect(env.reconcile).toHaveBeenCalled());
	});

	it.each(DELETE_REFUSALS)('a delete of two rules with one refused with %s keeps its counts and says why the other failed', async (_name, answer, added) => {
		env.rows = [listed, second];
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(deleted).mockResolvedValueOnce(answer);

		await deleteAll(user);
		await waitFor(() => expect(document.body.textContent).toContain('Accepted 1 deletion request(s); 1 failed. Refresh to confirm removal.'));
		await waitFor(() => expect(document.body.textContent).toContain(added));
		expect(document.body.textContent).toContain(i18n.t(answer.localeKey));
		expect(remove).toHaveBeenCalledTimes(2);
		await waitFor(() => expect(env.reconcile).toHaveBeenCalledTimes(1));
	});

	it('pin: a delete of two rules with one refused counts both and reads back only the accepted one', async () => {
		env.rows = [listed, second];
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(deleted).mockResolvedValueOnce(result('invalid', 'ipfilter.delete_ipfilter_rule.rejected', 400, 'The request was rejected as invalid.'));

		await deleteAll(user);
		await waitFor(() => expect(document.body.textContent).toContain('Accepted 1 deletion request(s); 1 failed. Refresh to confirm removal.'));
		await waitFor(() => expect(env.reconcile).toHaveBeenCalledTimes(1));
		const {confirm} = env.reconcile.mock.calls[0][0] as {confirm: (rows: IIPFilterEntry[]) => boolean};
		// The accepted delete is confirmed once its rule is gone; the refused one may stay.
		expect(confirm([second])).toBe(true);
		expect(confirm([listed])).toBe(false);
	});

	it('pin: a delete refused as invalid shows the mapped text and not the server prose', async () => {
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(result('invalid', 'ipfilter.delete_ipfilter_rule.rejected', 400, 'The request was rejected as invalid.', {rawDetail: 'internal server prose'}));

		await deleteAll(user);
		await waitFor(() => expect(document.body.textContent).toContain('The request was rejected as invalid.'));
		expect(document.body.textContent).not.toContain('internal server prose');
	});
});
