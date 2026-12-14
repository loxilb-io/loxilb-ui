//---------------------------------------------------------
// Objective create and replace dialog: what the operator is left with when a
// save does not go through.
//
// The gateway writes an objective in one statement, create or replace by
// name, so a refusal stored nothing and sending the same objective again is
// safe. A refused save keeps the form as typed, with the error over it. A
// save with no answer keeps the form and reads the list again.
//
// The page, the shared dialog and the objective form are mounted for real.
// The table, the reads and the connector are stubbed.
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
import * as objectiveConnector from 'connector/instance/ai_objective';
import AIObjectivesPage from './AIObjectivesPage';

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
	useAIObjectives: () => ({data: {objectives: env.rows}, refetch: env.refetch, dataUpdatedAt: 0, error: null}),
	useApiKeys: () => ({data: [], refetch: vi.fn()}),
}));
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
vi.mock('connector/instance/ai_objective', async importOriginal => ({
	...(await importOriginal<object>()),
	request_upsert_objective: vi.fn(),
	request_delete_objective: vi.fn(),
}));
vi.mock('components/table/ai/ObjectiveTable', async importOriginal => ({
	...(await importOriginal<object>()),
	default: (props: {onAdd?: () => void; onEdit?: () => void; onDelete?: () => void; onChangeSelectedRows: (ids: number[]) => void; data: {name?: string}[]}) => (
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
			<button type="button" onClick={() => props.onDelete?.()}>
				table-delete
			</button>
		</div>
	),
}));
vi.mock('components/layout/LowerSection', () => ({default: () => null}));

const upsert = vi.mocked(objectiveConnector.request_upsert_objective);
const remove = vi.mocked(objectiveConnector.request_delete_objective);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', rawDetail?: string): OpResult => ({status, code, localeKey, retryable: false, httpStatus, rawDetail});
const confirmed = result('confirmed', 'ai_objective.upsert.ok', 200, 'Operation completed successfully.');
const UNKNOWN_TEXT = 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.';
const PRECONDITION_TEXT = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const GATEWAY_SENTENCE = 'no AI key store is configured';

const REFUSALS: [string, OpResult][] = [
	['refused as invalid (400)', result('invalid', 'ai_objective.upsert.rejected', 400, 'The request was rejected as invalid.')],
	['a conflict (409)', result('invalid', 'ai_objective.upsert.conflict', 409, 'The request conflicts with an existing item.')],
	['a server error (500)', result('failed', 'ai_objective.upsert.failed', 500)],
	['unavailable (503)', result('unavailable', 'ai_objective.upsert.unavailable', 503, 'The service is temporarily unavailable. Please try again later.')],
];

const listed = {name: 'gold', priority: 10, services: ['192.0.2.1:80']};

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<AIObjectivesPage />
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
const yesButton = (name: string) => within(formDialog()!).getByRole('button', {name});

async function fill(user: ReturnType<typeof userEvent.setup>, label: string, value: string) {
	await user.clear(field(label));
	await user.type(field(label), value);
}

const TYPED_CREATE = {Name: 'silver', Priority: '-3', 'Services (comma-separated VIP:port)': '192.0.2.7:8080'};
const TYPED_EDIT = {Name: 'gold', Priority: '25'};

async function openCreate(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-add'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	for (const [label, value] of Object.entries(TYPED_CREATE)) await fill(user, label, value);
	await waitFor(() => expect(yesButton('Add')).toHaveProperty('disabled', false));
}

async function openEdit(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select'}));
	await user.click(screen.getByRole('button', {name: 'table-edit'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	await fill(user, 'Priority', '25');
	await waitFor(() => expect(yesButton('Save')).toHaveProperty('disabled', false));
}

/** The form is the one the operator typed into, and it can be sent again. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>, yes: string, typed: Record<string, string>) {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(formDialog()).not.toBeNull();
	for (const [label, value] of Object.entries(typed)) expect(field(label).value, label).toBe(value);

	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(formDialog()).not.toBeNull();
	await waitFor(() => expect(yesButton(yes)).toHaveProperty('disabled', false));
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	env.rows = [listed];
	env.refetch = vi.fn(async () => ({data: {objectives: env.rows}, isError: false}));
	upsert.mockReset();
	remove.mockReset();
});

afterEach(cleanup);

//---------------------------------------------------------
// Create
//---------------------------------------------------------
describe('objective create', () => {
	it.each(REFUSALS)('keeps the form as typed after %s, and Save again sends again', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		upsert.mockResolvedValueOnce(answer);

		await user.click(yesButton('Add'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to add Objective.', {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(i18n.t(answer.localeKey), {exact: false})).toBeTruthy();
		await expectFormKept(user, 'Add', TYPED_CREATE);

		upsert.mockResolvedValueOnce(confirmed);
		await user.click(yesButton('Add'));
		await screen.findByText('Saved successfully.');
		expect(upsert).toHaveBeenCalledTimes(2);
		expect(upsert.mock.calls[1][1]).toEqual({name: 'silver', priority: -3, services: ['192.0.2.7:8080']});
	});

	it('a precondition refusal (412) keeps the form and names what the gateway is missing', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		upsert.mockResolvedValueOnce(result('failed', 'ai_objective.upsert.precondition_failed', 412, PRECONDITION_TEXT, GATEWAY_SENTENCE));

		await user.click(yesButton('Add'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(GATEWAY_SENTENCE, {exact: false})).toBeTruthy();
		await expectFormKept(user, 'Add', TYPED_CREATE);
	});

	it('keeps the form after a save with no answer, reads the list again, and can be sent again', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		upsert.mockResolvedValueOnce(result('unknown', 'ai_objective.upsert.outcome_unknown', undefined, UNKNOWN_TEXT));

		await user.click(yesButton('Add'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(UNKNOWN_TEXT, {exact: false})).toBeTruthy();
		await expectFormKept(user, 'Add', TYPED_CREATE);
		expect(env.refetch).toHaveBeenCalled();

		upsert.mockResolvedValueOnce(confirmed);
		await user.click(yesButton('Add'));
		await screen.findByText('Saved successfully.');
		expect(upsert).toHaveBeenCalledTimes(2);
	});

	it('pin: a confirmed save closes the form and reports success', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		upsert.mockResolvedValueOnce(confirmed);

		await user.click(yesButton('Add'));
		await screen.findByText('Saved successfully.');
		expect(screen.queryByLabelText(/^Priority/)).toBeNull();
		expect(errorDialog()).toBeNull();
	});
});

//---------------------------------------------------------
// Replace (edit)
//---------------------------------------------------------
describe('objective edit', () => {
	it.each(REFUSALS)('keeps the form as edited after %s, and names the update', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		upsert.mockResolvedValueOnce(answer);

		await user.click(yesButton('Save'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to update Objective.', {exact: false})).toBeTruthy();
		await expectFormKept(user, 'Save', TYPED_EDIT);

		upsert.mockResolvedValueOnce(confirmed);
		await user.click(yesButton('Save'));
		await screen.findByText('Saved successfully.');
		expect(upsert).toHaveBeenCalledTimes(2);
		expect(upsert.mock.calls[1][1]).toEqual({name: 'gold', priority: 25, services: ['192.0.2.1:80']});
	});

	it('an edit with no answer keeps the form and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		upsert.mockResolvedValueOnce(result('unknown', 'ai_objective.upsert.outcome_unknown', undefined, UNKNOWN_TEXT));

		await user.click(yesButton('Save'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to update Objective.', {exact: false})).toBeTruthy();
		await expectFormKept(user, 'Save', TYPED_EDIT);
		expect(env.refetch).toHaveBeenCalled();
	});
});

//---------------------------------------------------------
// Delete
//---------------------------------------------------------
// The delete runs from the table's own confirm. A precondition refusal shows
// the gateway's own sentence and a refusal that names a wait shows the wait.
const DELETE_PRECONDITION_TEXT = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const DELETE_GATEWAY_SENTENCE = 'the gateway names what blocks this delete';
const DELETE_REFUSALS: [string, OpResult, string][] = [
	['a precondition refusal (412)', {status: 'failed', code: 'ai_objective.delete.precondition_failed', localeKey: DELETE_PRECONDITION_TEXT, retryable: false, httpStatus: 412, rawDetail: DELETE_GATEWAY_SENTENCE}, DELETE_GATEWAY_SENTENCE],
	['unavailable, with a wait (503)', {status: 'unavailable', code: 'ai_objective.delete.unavailable', localeKey: 'The service is temporarily unavailable. Please try again later.', retryable: true, httpStatus: 503, retryAfterSeconds: 5}, 'Try again in 5 s.'],
];
const deleteHeadline = () => i18n.t('Failed to delete {{resourceType}}.', {resourceType: i18n.t('Objective')});

/** Select the objective, delete, and return what the error says. */
async function deleteSelected(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select'}));
	await user.click(screen.getByRole('button', {name: 'table-delete'}));
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	return errorDialog()!.textContent ?? '';
}

describe('objective delete', () => {
	it.each(DELETE_REFUSALS)('a delete refused with %s shows the mapped text and what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(answer);

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it('pin: a delete refused as invalid shows the mapped text and not the server prose', async () => {
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce({status: 'invalid', code: 'ai_objective.delete.rejected', localeKey: 'The request was rejected as invalid.', retryable: false, httpStatus: 400, rawDetail: 'internal server prose'});

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain('The request was rejected as invalid.');
		expect(text).not.toContain('internal server prose');
	});
});
