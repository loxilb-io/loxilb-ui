//---------------------------------------------------------
// BGP policy add dialog: what the operator is left with when a save does not
// go through, and the delete errors of the same page.
//
// A refused add keeps the form as typed, statements included, with the error
// over it; an add with no answer keeps the form and reads the list again. The
// kept form sends the same policy again. A refused delete shows the gateway's
// own sentence for a precondition failure and the wait the server named.
//
// The page, the shared dialog and the policy form are mounted for real; the
// form's schema metadata is shaped as the gateway's /meta serves it. The
// tables, the read and the connector are stubbed.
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
import {bgpPolicyFields} from 'components/input/bgpPolicyMetaStub';
import {OpResult} from 'connector/fetcher/opResult';
import * as bgp from 'connector/instance/bgp';
import {EMMPTY_STATEMENT} from 'types/bgp_policy';
import BGPDefinitionPage from './BGPDefinitionPage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => ({
	rows: [] as any[],
	refetch: undefined as any,
	// One object per test: a new object per render would render forever.
	query: undefined as any,
	meta: undefined as any,
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/queryHooks', () => ({useMetadata: () => env.meta}));
vi.mock('hooks/query/bgpHooks', () => ({useBGPPolicyDefs: () => env.query}));
vi.mock('components/state/pageState', async importOriginal => ({
	...(await importOriginal<typeof import('components/state/pageState')>()),
	toPageState: () => ({kind: 'data'}),
}));
vi.mock('connector/instance/bgp', async importOriginal => ({
	...(await importOriginal<object>()),
	request_create_bgp_policy_definition: vi.fn(),
	request_delete_bgp_policy_definition: vi.fn(),
}));
vi.mock('components/table/networks/BGPConditionTable', () => ({
	default: (props: {onAdd?: () => void; onDelete?: () => void; onChangeSelectedRows: (ids: number[]) => void}) => (
		<>
			<button type="button" onClick={() => props.onAdd?.()}>
				table-add
			</button>
			<button type="button" onClick={() => props.onChangeSelectedRows([0])}>
				table-select
			</button>
			<button type="button" onClick={() => props.onDelete?.()}>
				table-delete
			</button>
		</>
	),
}));
vi.mock('components/table/networks/BGPActionTable', () => ({default: () => null}));

const create = vi.mocked(bgp.request_create_bgp_policy_definition);
const remove = vi.mocked(bgp.request_delete_bgp_policy_definition);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', extra: Partial<OpResult> = {}): OpResult => ({status, code, localeKey, retryable: false, httpStatus, ...extra});
const PRECONDITION_TEXT = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const UNAVAILABLE_TEXT = 'The service is temporarily unavailable. Please try again later.';
const GATEWAY_SENTENCE = 'the gateway names what its deployment lacks';
const UNKNOWN_TEXT = 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.';
const confirmedAdd = result('confirmed', 'bgp.create_bgp_policy_definition.ok', 200, 'Operation completed successfully.');

// [name, answer, what the error adds to the mapped text]
const REFUSALS: [string, OpResult, string | undefined][] = [
	['refused as invalid (400)', result('invalid', 'bgp.create_bgp_policy_definition.rejected', 400, 'The request was rejected as invalid.'), undefined],
	['a conflict (409)', result('invalid', 'bgp.create_bgp_policy_definition.conflict', 409, 'The request conflicts with an existing item.'), undefined],
	['a server error (500)', result('failed', 'bgp.create_bgp_policy_definition.failed', 500), undefined],
	['unavailable, with a wait (503)', result('unavailable', 'bgp.create_bgp_policy_definition.unavailable', 503, UNAVAILABLE_TEXT, {retryable: true, retryAfterSeconds: 5}), 'Try again in 5 s.'],
	['a precondition refusal (412)', result('failed', 'bgp.create_bgp_policy_definition.precondition_failed', 412, PRECONDITION_TEXT, {rawDetail: GATEWAY_SENTENCE}), GATEWAY_SENTENCE],
];

const NEW_POLICY = 'pol-new';
const LISTED = {name: 'pol-1', statements: [{...EMMPTY_STATEMENT, name: 'stmt-1'}]};

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	env.query = {data: env.rows, refetch: env.refetch, isSuccess: true, dataUpdatedAt: 0, error: null};
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<BGPDefinitionPage />
					<PopUp />
				</MemoryRouter>
			</QueryClientProvider>
		</RecoilRoot>,
	);
}

/** The shared form dialog (not the error popup, which is a dialog too). */
const formDialog = () => (document.getElementById('app-dialog-body')?.closest('[role="dialog"]') as HTMLElement | undefined) ?? null;
const formBody = () => document.getElementById('app-dialog-body')!;
const errorDialog = () => screen.queryAllByRole('dialog').find(dialog => dialog.getAttribute('aria-labelledby') === 'app-error-dialog-title') ?? null;
const field = (label: string) => within(formDialog()!).getByLabelText(new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( \\*)?$`)) as HTMLInputElement;
/** The dialog's own Add, not the form's statement Add. */
const addButton = () => within(formDialog()!).getAllByRole('button', {name: 'Add'}).find(button => !formBody().contains(button))!;
const sent = (call: number) => JSON.parse(JSON.stringify(create.mock.calls[call][1]));

/** A policy name and one statement. */
async function openCreate(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-add'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	fireEvent.change(field('Policy Name'), {target: {value: NEW_POLICY}});
	await user.click(within(formBody()).getByRole('button', {name: 'Add'}));
	await waitFor(() => expect(field('Statement Name').value).toBe('Statement_1'));
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

/** The form is the one the operator typed into, and it can be sent again. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>) {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(formDialog()).not.toBeNull();
	expect(field('Policy Name').value).toBe(NEW_POLICY);
	expect(field('Statement Name').value).toBe('Statement_1');

	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(formDialog()).not.toBeNull();
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	const fields = bgpPolicyFields();
	env.meta = {full_metadata: {}, is_fetched: true, param_fields: fields, get_param: () => fields};
	env.rows = [LISTED];
	env.refetch = vi.fn(async () => ({data: env.rows, isError: false}));
	create.mockReset();
	remove.mockReset();
});

afterEach(cleanup);

//---------------------------------------------------------
// Add
//---------------------------------------------------------
describe('BGP policy add', () => {
	it('pin: a confirmed add sends the policy with its statement and closes the form', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(confirmedAdd);

		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(create).toHaveBeenCalledTimes(1);
		expect(sent(0)).toMatchObject({name: NEW_POLICY, statements: [{name: 'Statement_1'}]});
	});

	it.each(REFUSALS)('keeps the form as typed after %s, with the error over it, and sends the same policy again', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(answer);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		const text = errorDialog()!.textContent ?? '';
		expect(text).toContain(i18n.t(answer.localeKey));
		if (added) expect(text).toContain(added);
		await expectFormKept(user);

		create.mockResolvedValueOnce(confirmedAdd);
		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(create).toHaveBeenCalledTimes(2);
		expect(sent(1)).toEqual(sent(0));
	});

	it('keeps the form after an add with no answer, and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(result('unknown', 'bgp.create_bgp_policy_definition.outcome_unknown', undefined, UNKNOWN_TEXT));

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain(UNKNOWN_TEXT);
		await expectFormKept(user);
		expect(env.refetch).toHaveBeenCalled();
	});
});

//---------------------------------------------------------
// Delete
//---------------------------------------------------------
// A selected statement row deletes the policy shown.
const DELETE_REFUSALS: [string, OpResult, string][] = [
	['a precondition refusal (412)', result('failed', 'bgp.delete_bgp_policy_definition.precondition_failed', 412, PRECONDITION_TEXT, {rawDetail: 'the gateway names what blocks this delete'}), 'the gateway names what blocks this delete'],
	['unavailable, with a wait (503)', result('unavailable', 'bgp.delete_bgp_policy_definition.unavailable', 503, UNAVAILABLE_TEXT, {retryable: true, retryAfterSeconds: 5}), 'Try again in 5 s.'],
];

async function selectAndDelete(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select'}));
	await user.click(screen.getByRole('button', {name: 'table-delete'}));
}

describe('BGP policy delete', () => {
	it.each(DELETE_REFUSALS)('a delete refused with %s shows the mapped text and what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(answer);

		await selectAndDelete(user);
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		const text = errorDialog()!.textContent ?? '';
		expect(remove).toHaveBeenCalledWith(expect.anything(), 'pol-1');
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it('pin: a delete refused as invalid shows the mapped text and not the server prose', async () => {
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(result('invalid', 'bgp.delete_bgp_policy_definition.rejected', 400, 'The request was rejected as invalid.', {rawDetail: 'internal server prose'}));

		await selectAndDelete(user);
		await screen.findByText(/The request was rejected as invalid\./);
		expect(remove).toHaveBeenCalledWith(expect.anything(), 'pol-1');
		expect(document.body.textContent).not.toContain('internal server prose');
	});
});
