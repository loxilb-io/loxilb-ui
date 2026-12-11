//---------------------------------------------------------
// Firewall rule create dialog: what the operator is left with when a save
// does not go through, and the delete errors of the same page.
//
// Errors open the page's error popup over the form, never a second dialog in
// its place. A refused create keeps the form as typed. A rule whose match
// fields equal a listed rule is refused before anything is sent: the gateway
// answers such a create with a conflict after it has rewritten the listed
// rule's mark. A conflict that comes back anyway is read back: the form stays
// only while the list still holds no rule with those match fields.
//
// The page, the shared dialog and the real firewall form are mounted; the
// form's schema metadata is built from the vendored gateway specification.
// The table and the connector are stubbed.
//---------------------------------------------------------
import 'locales/i18n';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import i18n from 'i18next';
import {cleanup, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {RecoilRoot} from 'recoil';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import PopUp from 'components/modal/PopUp';
import {OpResult} from 'connector/fetcher/opResult';
import * as fw from 'connector/instance/firewall';
import {IFirewallRule} from 'types/firewall';
import {firewallRowId} from 'types/firewall_policy';
import FirewallPage from './FirewallPage';

//---------------------------------------------------------
// Schema metadata from the vendored specification
//---------------------------------------------------------
const metadata = vi.hoisted(() => ({fields: undefined as unknown}));
{
	const spec = YAML.parse(fs.readFileSync(path.resolve(process.cwd(), 'api-spec/gateway-swagger.yml'), 'utf8'));
	const resolve = (node: any): any => (node?.$ref ? resolve(spec.definitions[node.$ref.split('/').pop()]) : node);
	const entry = spec.definitions.FirewallEntry;
	metadata.fields = Object.fromEntries(
		Object.entries(entry.properties).map(([key, ref]) => {
			const schema = resolve(ref);
			return [key, {type: 'object', properties: schema.properties}];
		}),
	);
}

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
vi.mock('hooks/query/queryHooks', () => {
	const getParam = () => undefined;
	return {
		useFirewallRules: () => ({data: env.rows, refetch: env.refetch, dataUpdatedAt: 0, error: null}),
		useMetadata: () => ({is_fetched: true, param_fields: metadata.fields, get_param: getParam}),
	};
});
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
vi.mock('connector/instance/firewall', async importOriginal => ({
	...(await importOriginal<object>()),
	request_create_firewall_rule: vi.fn(),
	request_delete_all_firewall_rules: vi.fn(),
}));
vi.mock('components/table/traffic/FirewallTable', () => ({
	default: (props: {onAdd?: () => void; onDelete?: () => void; onChangeSelectedRows: (ids: number[]) => void; data: {fwAttr: IFirewallRule[]}}) => (
		<div>
			<button type="button" onClick={() => props.onAdd?.()}>
				table-add
			</button>
			<button type="button" onClick={() => props.onChangeSelectedRows(props.data.fwAttr.map(firewallRowId))}>
				table-select
			</button>
			<button type="button" onClick={() => props.onDelete?.()}>
				table-delete
			</button>
		</div>
	),
}));
vi.mock('components/layout/LowerSection', () => ({default: () => null}));

const create = vi.mocked(fw.request_create_firewall_rule);
const remove = vi.mocked(fw.request_delete_all_firewall_rules);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', rawDetail?: string): OpResult => ({status, code, localeKey, retryable: false, httpStatus, rawDetail});
const confirmed = result('confirmed', 'firewall.create_firewall_rule.ok', 200, 'Operation completed successfully.');
const conflict = result('invalid', 'firewall.create_firewall_rule.conflict', 409, 'The request conflicts with an existing item.');
const GATEWAY_SENTENCE = 'firewall rules are unavailable in proxy-only mode';

// A listed rule on another source than the one typed below.
const other: IFirewallRule = {
	ruleArguments: {sourceIP: '203.0.113.0/24', destinationIP: '198.51.100.1/32', protocol: 1, preference: 0, minSourcePort: 0, maxSourcePort: 0, minDestinationPort: 0, maxDestinationPort: 0, portName: ''},
	opts: {drop: true, fwMark: 3},
} as IFirewallRule;
// The rule the typed form collides with, as the gateway lists it (masked).
const colliding: IFirewallRule = {
	ruleArguments: {...other.ruleArguments, sourceIP: '10.0.0.0/24'},
	opts: {drop: true, fwMark: 7},
} as IFirewallRule;

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<FirewallPage />
					<PopUp />
				</MemoryRouter>
			</QueryClientProvider>
		</RecoilRoot>,
	);
}

/** The shared dialog (not the error popup, which is a dialog too). */
const formDialog = () => (document.getElementById('app-dialog-body')?.closest('[role="dialog"]') as HTMLElement | undefined) ?? null;
const errorDialog = () => screen.queryAllByRole('dialog').find(dialog => dialog.getAttribute('aria-labelledby') === 'app-error-dialog-title') ?? null;
const field = (label: string) => within(formDialog()!).getByLabelText(label) as HTMLInputElement;
const addButton = () => within(formDialog()!).getByRole('button', {name: 'Add'});

const TYPED = {'Source IP': '10.0.0.1/24', 'Destination IP': '198.51.100.1/32'};

async function openCreate(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-add'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	for (const [label, value] of Object.entries(TYPED)) await user.type(field(label), value);
	await user.click(field('Drop'));
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

/** The form is the one the operator typed into, with the error over it; OK returns to it. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>) {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(formDialog()).not.toBeNull();
	for (const [label, value] of Object.entries(TYPED)) expect(field(label).value, label).toBe(value);
	expect(field('Drop').checked).toBe(true);

	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(formDialog()).not.toBeNull();
	await waitFor(() => expect(addButton()).toHaveProperty('disabled', false));
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	env.rows = [other];
	env.rowsAfter = () => env.rows;
	env.refetch = vi.fn(async () => {
		const rows = env.rowsAfter?.();
		return rows === undefined ? {data: env.rows, isError: true} : {data: rows, isError: false};
	});
	create.mockReset();
	remove.mockReset();
});

afterEach(cleanup);

//---------------------------------------------------------
// Create
//---------------------------------------------------------
describe('firewall rule create', () => {
	it('pin: sends the typed rule with the protocol default the form shows', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(confirmed);

		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(create).toHaveBeenCalledTimes(1);
		expect(create.mock.calls[0][1]).toMatchObject({ruleArguments: {sourceIP: '10.0.0.1/24', destinationIP: '198.51.100.1/32', protocol: 1}, opts: {drop: true}});
		expect(Object.keys(create.mock.calls[0][1]).sort()).toEqual(['opts', 'ruleArguments']);
	});

	it.each([
		['refused as invalid (400)', result('invalid', 'firewall.create_firewall_rule.rejected', 400, 'The request was rejected as invalid.')],
		['a server error (500)', result('failed', 'firewall.create_firewall_rule.failed', 500)],
		['unavailable (503)', result('unavailable', 'firewall.create_firewall_rule.unavailable', 503, 'The service is temporarily unavailable. Please try again later.')],
	])('keeps the form as typed after %s, with the error over it', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(answer);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(i18n.t(answer.localeKey), {exact: false})).toBeTruthy();
		await expectFormKept(user);

		create.mockResolvedValueOnce(confirmed);
		await user.click(addButton());
		await screen.findByText('Added successfully.');
		expect(create).toHaveBeenCalledTimes(2);
	});

	it('a precondition refusal (412) keeps the form and names what the gateway is missing', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(result('failed', 'firewall.create_firewall_rule.precondition_failed', 412, 'This gateway is not configured to accept this request. The request is valid; its deployment must change.', GATEWAY_SENTENCE));

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(GATEWAY_SENTENCE, {exact: false})).toBeTruthy();
		await expectFormKept(user);
	});

	it('keeps the form after a create with no answer, and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(result('unknown', 'firewall.create_firewall_rule.outcome_unknown', undefined, 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.'));

		await user.click(addButton());
		await expectFormKept(user);
		expect(env.refetch).toHaveBeenCalled();
	});

	it('a rule with the match fields of a listed rule (host bits in the prefix) is refused before it is sent', async () => {
		const user = userEvent.setup();
		env.rows = [other, colliding];
		mount();
		await openCreate(user);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(/A rule with the same match fields is already listed, with mark 7\. Delete it first/)).toBeTruthy();
		expect(create).not.toHaveBeenCalled();
		await expectFormKept(user);
	});

	it('a conflict, and the read-back lists no such rule: the form stays', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(conflict);

		await user.click(addButton());
		await expectFormKept(user);
		expect(env.refetch).toHaveBeenCalled();
	});

	it('a conflict, and the read-back lists a rule with these match fields: closes and names its mark', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		env.rowsAfter = () => [other, colliding];
		create.mockResolvedValueOnce(conflict);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(/A rule with the same match fields is listed, with mark 7\. It was not in the list this page held/)).toBeTruthy();
		await waitFor(() => expect(formDialog()).toBeNull());
	});

	it('a conflict, and the read-back fails: closes, state not known', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		env.rowsAfter = () => undefined;
		create.mockResolvedValueOnce(conflict);

		await user.click(addButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(/The rule could not be read back, so its current state is unknown\./)).toBeTruthy();
		await waitFor(() => expect(formDialog()).toBeNull());
	});
});

//---------------------------------------------------------
// Delete
//---------------------------------------------------------
describe('firewall rule delete', () => {
	it('a refused delete is reported in the error popup', async () => {
		const user = userEvent.setup();
		mount();
		remove.mockResolvedValueOnce(result('failed', 'firewall.delete_all_firewall_rules.failed', 500));

		await user.click(screen.getByRole('button', {name: 'table-select'}));
		await user.click(screen.getByRole('button', {name: 'table-delete'}));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText('Failed to delete firewall rule.', {exact: false})).toBeTruthy();
		expect(formDialog()).toBeNull();
	});

	it('a partly refused delete says how many were accepted, in the error popup', async () => {
		const user = userEvent.setup();
		env.rows = [other, colliding];
		mount();
		remove.mockResolvedValueOnce(confirmed).mockResolvedValueOnce(result('failed', 'firewall.delete_all_firewall_rules.failed', 500));

		await user.click(screen.getByRole('button', {name: 'table-select'}));
		await user.click(screen.getByRole('button', {name: 'table-delete'}));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(/Accepted 1 deletion request\(s\); 1 failed\./)).toBeTruthy();
		expect(formDialog()).toBeNull();
	});
});
