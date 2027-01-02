//---------------------------------------------------------
// LB rule create and update dialogs: what the operator is left with when a
// save does not go through.
//
// A refused save keeps the form as typed (same mounted form, sections as the
// operator left them) with the error over it, as long as the rule on the
// gateway is still the one the form was opened on. Where a write may have
// changed or removed the rule, the form closes and the list is read again.
//
// The page and the shared dialog are mounted for real, and so are the Basic
// and Advanced sections of the form. The table, the detail panels, the AI,
// endpoint and address-list sections and the connector are stubbed.
//---------------------------------------------------------
import 'locales/i18n';
import i18n from 'i18next';
import {useEffect} from 'react';
import {cleanup, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import PopUp from 'components/modal/PopUp';
import {OpResult} from 'connector/fetcher/opResult';
import {fromSimpleResponse} from 'connector/fetcher/opResultAdapter';
import {IServiceConfiguration} from 'types/load_balancer';
import {lbRuleRowId} from 'types/lb_identity';
import * as lb from 'connector/instance/load_balancer';
import * as profiles from 'connector/instance/model_profile';
import LBRulePage, {lbServiceArgumentsPatch} from './LBRulePage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => ({
	flavor: 'inference-gateway' as 'inference-gateway' | 'loxilb',
	rows: [] as any[],
	// What the list reads after a write; `undefined` = the read failed.
	rowsAfter: undefined as undefined | (() => any[] | undefined),
	refetch: undefined as any,
	aiSeed: undefined as undefined | Record<string, unknown>,
	// The instance's /meta describes `no_endpoint_status`.
	describesNoEndpointStatus: false,
	// The endpoint stub fills an empty list at mount, as a create needs.
	seedEndpoint: true,
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/flavorHook', () => ({
	useInstanceCapabilities: () => ({
		resolved: true,
		flavor: env.flavor,
		hasMethod: () => env.flavor === 'inference-gateway',
		hasField: () => env.flavor === 'inference-gateway',
		hasFeature: () => true,
		allowedEnum: (_site: string, values: unknown[]) => values,
		resolution: {state: 'resolved', flavor: env.flavor},
	}),
}));
vi.mock('hooks/query/queryHooks', () => ({
	useLoadBalancerConfig: () => ({data: env.rows, refetch: env.refetch, dataUpdatedAt: 0, error: null}),
	useMirrors: () => ({data: []}),
	useQOSPolicies: () => ({data: []}),
	useModelProfiles: () => ({data: undefined}),
}));
vi.mock('hooks/query/statusHook', async importOriginal => ({
	...(await importOriginal<object>()),
	useGatewayCapabilities: () => ({data: undefined}),
}));
vi.mock('hooks/inputFormHook', () => ({
	default: () => ({
		params: {
			serviceArguments: {
				name: {type: 'string'},
				port: {type: 'integer'},
				portMax: {type: 'integer'},
				inactiveTimeOut: {type: 'integer', format: 'int32'},
				host: {type: 'string'},
				path_prefix: {type: 'string'},
				...(env.describesNoEndpointStatus ? {no_endpoint_status: {type: 'integer', format: 'int32', enum: [503, 500]}} : {}),
			},
			endpoints: {},
		},
	}),
}));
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
vi.mock('connector/instance/load_balancer', async importOriginal => ({
	...(await importOriginal<object>()),
	request_create_load_balancer_config: vi.fn(),
	request_patch_load_balancer_config: vi.fn(),
	request_delete_lb_by_name: vi.fn(),
	request_delete_lb_by_full_key: vi.fn(),
	query_get_load_balancer_config_all: vi.fn(),
}));
vi.mock('connector/instance/model_profile', () => ({query_get_model_profile: vi.fn()}));
vi.mock('components/table/traffic/LBTable', () => ({
	default: (props: {onAdd?: () => void; onUpdate?: () => void; onDelete?: () => void; onChangeSelectedRows: (ids: (string | number)[]) => void; data: {lbAttr: any[]}}) => (
		<div>
			<button type="button" onClick={() => props.onAdd?.()}>
				table-add
			</button>
			<button type="button" onClick={() => props.onChangeSelectedRows(props.data.lbAttr.map(row => lbRuleRowId(row)))}>
				table-select
			</button>
			<button type="button" onClick={() => props.onUpdate?.()}>
				table-update
			</button>
			<button type="button" onClick={() => props.onDelete?.()}>
				table-delete
			</button>
		</div>
	),
}));
vi.mock('components/layout/LowerSection', () => ({default: () => null}));
vi.mock('components/input/subforms/AIGatewaySettingsForm', () => ({
	default: function AISectionStub(props: {onChange: (delta: Record<string, unknown>) => void; onBlockSizeConfirmed: (confirmed: boolean) => void}) {
		useEffect(() => {
			if (env.aiSeed) {
				props.onChange(env.aiSeed);
				props.onBlockSizeConfirmed(true);
			}
			// eslint-disable-next-line react-hooks/exhaustive-deps -- once, at mount
		}, []);
		return (
			<>
				<button type="button" onClick={() => props.onChange({sel: 8})}>
					stub-sel-chwbl
				</button>
				<button type="button" onClick={() => props.onChange({sel: 0})}>
					stub-sel-rr
				</button>
			</>
		);
	},
}));
// Creates start with no endpoint; the stub supplies one so the form is valid.
vi.mock('components/input/subforms/EndpointListForm', () => ({
	default: function EndpointSectionStub(props: {values: unknown[]; onChange: (value: unknown[]) => void; onServiceArgumentsChange?: (delta: Record<string, unknown>) => void}) {
		useEffect(() => {
			if (props.values.length > 0 || !env.seedEndpoint) return;
			// A profile-bound rule routes KV-exact over a prefill/decode pair.
			props.onChange(
				env.aiSeed?.pd_disagg_mode
					? [{endpointIP: '10.0.0.1', targetPort: 9000, weight: 1, ep_role: 1}, {endpointIP: '10.0.0.2', targetPort: 9000, weight: 1, ep_role: 2}]
					: [{endpointIP: '10.0.0.1', targetPort: 9000, weight: 1}],
			);
			// eslint-disable-next-line react-hooks/exhaustive-deps -- once, at mount
		}, []);
		const change = () => props.onChange((props.values as Record<string, unknown>[]).map(endpoint => ({...endpoint, weight: 5})));
		return (
			<>
				<button type="button" onClick={change}>
					stub-change-endpoint-weight
				</button>
				<button type="button" onClick={() => props.onChange([])}>
					stub-remove-endpoints
				</button>
				<button type="button" onClick={() => props.onChange([...props.values, {endpointIP: '10.0.0.9', targetPort: 9000, weight: 1}])}>
					stub-add-endpoint
				</button>
				<button type="button" onClick={() => props.onServiceArgumentsChange?.({no_endpoint_status: 500})}>
					stub-answer-500
				</button>
			</>
		);
	},
}));
vi.mock('components/input/IPListInputForm', () => ({
	SecondaryIPListInputForm: (props: {values: unknown[]; onChange: (value: unknown[]) => void}) => (
		<button type="button" onClick={() => props.onChange([...props.values, {secondaryIP: '198.51.100.9'}])}>
			stub-add-secondary-ip
		</button>
	),
	AllowedSourcesListInputForm: () => null,
}));


const create = vi.mocked(lb.request_create_load_balancer_config);
const patch = vi.mocked(lb.request_patch_load_balancer_config);
const deleteByName = vi.mocked(lb.request_delete_lb_by_name);
const deleteByKey = vi.mocked(lb.request_delete_lb_by_full_key);
const readAll = vi.mocked(lb.query_get_load_balancer_config_all);
const readProfile = vi.mocked(profiles.query_get_model_profile);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.'): OpResult => ({status, code, localeKey, retryable: false, httpStatus});
const confirmed = result('confirmed', 'lb.create.ok', 200, 'Operation completed successfully.');

const rule = (over: Record<string, unknown> = {}): IServiceConfiguration =>
	({
		serviceArguments: {name: 'r1', externalIP: '192.0.2.10', port: 8000, protocol: 'tcp', mode: 0, sel: 0, inactiveTimeOut: 30, ...over},
		endpoints: [{endpointIP: '10.0.0.1', targetPort: 9000, weight: 1}],
		secondaryIPs: [],
		allowedSources: [],
	}) as unknown as IServiceConfiguration;

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

let queryClient: QueryClient;

function mount() {
	queryClient = new QueryClient({defaultOptions: {queries: {retry: false}}});
	render(
		<>
			<QueryClientProvider client={queryClient}>
				<MemoryRouter>
					<LBRulePage />
					<PopUp />
				</MemoryRouter>
			</QueryClientProvider>
		</>,
	);
}

/** The shared form dialog (not the error popup, which is a dialog too). */
const formDialog = () => (document.getElementById('app-dialog-body')?.closest('[role="dialog"]') as HTMLElement | undefined) ?? null;
const errorDialog = () => screen.queryAllByRole('dialog').find(dialog => dialog.getAttribute('aria-labelledby') === 'app-error-dialog-title') ?? null;
const field = (label: string) => within(formDialog()!).getByLabelText(label) as HTMLInputElement;
// The section header takes its accessible name from its tooltip, so it is
// found by its visible title.
const advancedSummary = () => within(formDialog()!).getByText(/^Advanced Settings/).closest('[aria-expanded]') as HTMLElement;

async function fill(user: ReturnType<typeof userEvent.setup>, label: string, value: string) {
	const input = field(label);
	await user.clear(input);
	await user.type(input, value);
}

/** Open Add, type a valid rule, open the Advanced section. */
async function openCreate(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-add'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	await fill(user, 'Rule Name', 'typed-rule');
	await fill(user, 'External IP', '192.0.2.20');
	await fill(user, 'Port Min', '8080');
	await user.click(advancedSummary());
	await fill(user, 'Inactive Timeout', '45');
	await waitFor(() => expect(within(formDialog()!).getByRole('button', {name: 'Create'})).toHaveProperty('disabled', false));
}

/** The form is the one the operator typed into, and it can be sent again. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>, yes: string, typed: Record<string, string>) {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(formDialog()).not.toBeNull();
	for (const [label, value] of Object.entries(typed)) expect(field(label).value).toBe(value);
	expect(advancedSummary().getAttribute('aria-expanded')).toBe('true');

	// The error closes; the operator is back in the form.
	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(formDialog()).not.toBeNull();
	await waitFor(() => expect(formDialog()!.contains(document.activeElement)).toBe(true));
	await waitFor(() => expect(within(formDialog()!).getByRole('button', {name: yes})).toHaveProperty('disabled', false));
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	env.flavor = 'inference-gateway';
	env.rows = [rule()];
	env.rowsAfter = () => env.rows;
	env.aiSeed = undefined;
	env.describesNoEndpointStatus = false;
	env.seedEndpoint = true;
	env.refetch = vi.fn(async () => {
		const rows = env.rowsAfter?.();
		return rows === undefined ? {data: env.rows, isError: true} : {data: rows, isError: false};
	});
	create.mockReset();
	patch.mockReset();
	deleteByName.mockReset();
	deleteByKey.mockReset();
	readAll.mockReset();
	readProfile.mockReset();
});

afterEach(cleanup);

//---------------------------------------------------------
// Create
//---------------------------------------------------------
// A create on the key of a listed rule would replace that rule, so the list
// is read before it is sent: the key is address, port (with the range),
// protocol, host (ASCII case folded), path prefix, match mode and model.
const SAME_KEY = (name: string) => `A rule with the same address, port, protocol, host, path and model already exists (${name}). Nothing was sent. Edit that rule instead.`;
const LIST_UNREAD = 'The rule list could not be read, so nothing was sent. Try again.';
const IDENTITY_FIXED = 'An edit cannot change the address, port, protocol, host, path or model of a rule; these identify the rule. Nothing was sent. To move the rule, add a rule with the new values and delete this one; when only the path match mode changes, delete this one first.';
// The error dialog shows a message in two parts, split at its first ": ".
const NOT_LISTED = ['This rule is no longer on the gateway as it was selected', 'it was removed or its identity changed. Nothing was sent for it. The list is being read again.'];
const HOST_ANY = 'The host of this rule is the word "any", which the server reads as no host in a delete by address, so the request could remove another rule. Nothing was sent. This rule can be deleted only by its name, when no other rule has that name.';
const CREATE_TYPED = {'Rule Name': 'typed-rule', 'External IP': '192.0.2.20', 'Port Min': '8080', 'Inactive Timeout': '45'};

describe('LB rule create', () => {
	beforeEach(() => {
		readAll.mockImplementation(async () => env.rows);
	});

	it.each([
		['refused as invalid (400)', result('invalid', 'lb.create.rejected', 400, 'The request was rejected as invalid.')],
		['a conflict (409)', result('invalid', 'lb.create.conflict', 409, 'The request conflicts with an existing item.')],
		['a server error (500)', result('failed', 'lb.create.failed', 500)],
		['a precondition refusal (412)', result('failed', 'lb.create.precondition_failed', 412, 'This gateway is not configured to accept this request. The request is valid; its deployment must change.')],
		['unavailable (503)', result('unavailable', 'lb.create.unavailable', 503, 'The service is temporarily unavailable. Please try again later.')],
	])('keeps the form as typed after %s, with the error over it', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(answer);

		await user.click(within(formDialog()!).getByRole('button', {name: 'Create'}));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(i18n.t(answer.localeKey), {exact: false})).toBeTruthy();
		await expectFormKept(user, 'Create', {'Rule Name': 'typed-rule', 'External IP': '192.0.2.20', 'Port Min': '8080', 'Inactive Timeout': '45'});
		expect(create).toHaveBeenCalledTimes(1);
	});

	it('keeps the form after a network failure, reads the list again, and can be sent again', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(result('unknown', 'lb.create.outcome_unknown', undefined, 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.'));

		await user.click(within(formDialog()!).getByRole('button', {name: 'Create'}));
		await expectFormKept(user, 'Create', {'Rule Name': 'typed-rule', 'Port Min': '8080'});
		expect(env.refetch).toHaveBeenCalled();

		create.mockResolvedValueOnce(confirmed);
		await user.click(within(formDialog()!).getByRole('button', {name: 'Create'}));
		await screen.findByText('Added successfully.');
		expect(create).toHaveBeenCalledTimes(2);
	});

	it('Escape with the error up closes only the error', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(result('invalid', 'lb.create.rejected', 400, 'The request was rejected as invalid.'));
		await user.click(within(formDialog()!).getByRole('button', {name: 'Create'}));
		await waitFor(() => expect(errorDialog()).not.toBeNull());

		await user.keyboard('{Escape}');
		await waitFor(() => expect(errorDialog()).toBeNull());
		expect(formDialog()).not.toBeNull();
		expect(field('Rule Name').value).toBe('typed-rule');
	});

	it('a confirmed create closes the form and reports success', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(confirmed);

		await user.click(within(formDialog()!).getByRole('button', {name: 'Create'}));
		await screen.findByText('Added successfully.');
		expect(screen.queryByLabelText('Rule Name')).toBeNull();
		expect(errorDialog()).toBeNull();
	});

	it('a profile that is no longer published keeps the form and refreshes the profile list', async () => {
		env.aiSeed = {mode: 4, kvEngineType: 'vllm', pd_disagg_mode: true, kvExactMode: 1, kvBlockSize: 16, model_name: 'm', kvModelProfile: 'gone-profile', kvExactApiMode: 'chat'};
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
		readProfile.mockRejectedValueOnce(Object.assign(new Error('not found'), {status: 404}));

		await user.click(within(formDialog()!).getByRole('button', {name: 'Create'}));
		await expectFormKept(user, 'Create', {'Rule Name': 'typed-rule', 'Inactive Timeout': '45'});
		expect(create).not.toHaveBeenCalled();
		expect(invalidate).toHaveBeenCalledWith({queryKey: ['ai_model_profiles']});
	});

	it('an unexpected throw shows an error, reads the list again and closes', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockRejectedValueOnce(new Error('boom'));
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});

		await user.click(within(formDialog()!).getByRole('button', {name: 'Create'}));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(/it is not known whether this change was applied/)).toBeTruthy();
		await waitFor(() => expect(formDialog()).toBeNull());
		expect(env.refetch).toHaveBeenCalled();
		log.mockRestore();
	});

	it('refuses a create on the key of a listed rule with another name; nothing is sent and the form is kept', async () => {
		env.rows = [rule(), rule({name: 'serving', externalIP: '192.0.2.20', port: 8080})];
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValue(confirmed);

		await user.click(within(formDialog()!).getByRole('button', {name: 'Create'}));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(SAME_KEY('serving'))).toBeTruthy();
		await expectFormKept(user, 'Create', CREATE_TYPED);
		expect(create).not.toHaveBeenCalled();
	});

	it('refuses a create whose host differs from a listed rule only in ASCII capitals', async () => {
		env.rows = [rule(), rule({name: 'serving', externalIP: '192.0.2.20', port: 8080, mode: 4, host: 'api.example'})];
		env.aiSeed = {mode: 4, host: 'API.Example'};
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValue(confirmed);

		await user.click(within(formDialog()!).getByRole('button', {name: 'Create'}));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(SAME_KEY('serving'))).toBeTruthy();
		await expectFormKept(user, 'Create', CREATE_TYPED);
		expect(create).not.toHaveBeenCalled();
	});

	it('pin: sends a create beside a listed rule on the same address and port with another host', async () => {
		env.rows = [rule(), rule({name: 'serving', externalIP: '192.0.2.20', port: 8080, mode: 4, host: 'other.example'})];
		env.aiSeed = {mode: 4, host: 'api.example'};
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(confirmed);

		await user.click(within(formDialog()!).getByRole('button', {name: 'Create'}));
		await screen.findByText('Added successfully.');
		expect(create).toHaveBeenCalledTimes(1);
	});

	it('pin: sends a create beside a listed rule on the same address, port and host with a model', async () => {
		env.rows = [rule(), rule({name: 'serving', externalIP: '192.0.2.20', port: 8080, mode: 4, host: 'api.example', model_name: 'llama'})];
		env.aiSeed = {mode: 4, host: 'api.example'};
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(confirmed);

		await user.click(within(formDialog()!).getByRole('button', {name: 'Create'}));
		await screen.findByText('Added successfully.');
		expect(create).toHaveBeenCalledTimes(1);
	});

	// The block is a member of the rule key, and the form sends block 0.
	it('sends a create beside a listed rule on the same key with another block', async () => {
		env.rows = [rule(), rule({name: 'serving', externalIP: '192.0.2.20', port: 8080, block: 7})];
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(confirmed);

		await user.click(within(formDialog()!).getByRole('button', {name: 'Create'}));
		await screen.findByText('Added successfully.');
		expect(create).toHaveBeenCalledTimes(1);
	});

	it('a list that cannot be read before a create keeps the form; nothing is sent', async () => {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		readAll.mockRejectedValueOnce(new Error('read failed'));
		create.mockResolvedValue(confirmed);

		await user.click(within(formDialog()!).getByRole('button', {name: 'Create'}));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain(LIST_UNREAD);
		await expectFormKept(user, 'Create', CREATE_TYPED);
		expect(create).not.toHaveBeenCalled();
	});

	it('refuses a create on the key of a listed rule on plain loxilb too', async () => {
		env.flavor = 'loxilb';
		env.rows = [rule(), rule({name: 'serving', externalIP: '192.0.2.20', port: 8080})];
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValue(confirmed);

		await user.click(within(formDialog()!).getByRole('button', {name: 'Create'}));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(SAME_KEY('serving'))).toBeTruthy();
		await expectFormKept(user, 'Create', CREATE_TYPED);
		expect(create).not.toHaveBeenCalled();
	});

	// Plain loxilb keys the host as it was sent, so there a host that differs
	// only in ASCII case names another rule.
	it('pin: sends a create on plain loxilb whose host differs from a listed rule only in ASCII case', async () => {
		env.flavor = 'loxilb';
		env.rows = [rule(), rule({name: 'serving', externalIP: '192.0.2.20', port: 8080, mode: 4, host: 'api.example'})];
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		await user.click(within(formDialog()!).getByRole('combobox', {name: 'Mode'}));
		await user.click(within(await screen.findByRole('listbox')).getByText('fullproxy'));
		await fill(user, 'Host', 'API.Example');
		await waitFor(() => expect(within(formDialog()!).getByRole('button', {name: 'Create'})).toHaveProperty('disabled', false));
		create.mockResolvedValue(confirmed);

		await user.click(within(formDialog()!).getByRole('button', {name: 'Create'}));
		await screen.findByText('Added successfully.');
		expect(create).toHaveBeenCalledTimes(1);
		expect(create.mock.calls[0][1].serviceArguments).toMatchObject({mode: 4, host: 'API.Example'});
		expect(errorDialog()).toBeNull();
	});
});


//---------------------------------------------------------
// Update
//---------------------------------------------------------
const fullproxy = (over: Record<string, unknown> = {}) => rule({name: 'fp1', mode: 4, host: 'api.example', ...over});

/** Select the only rule, open Update, open Advanced, set Inactive Timeout. */
async function openUpdate(user: ReturnType<typeof userEvent.setup>, timeout = '45') {
	await user.click(screen.getByRole('button', {name: 'table-select'}));
	await user.click(screen.getByRole('button', {name: 'table-update'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	await user.click(advancedSummary());
	if (timeout) await fill(user, 'Inactive Timeout', timeout);
	await waitFor(() => expect(within(formDialog()!).getByRole('button', {name: 'Update'})).toHaveProperty('disabled', false));
}

const clickUpdate = (user: ReturnType<typeof userEvent.setup>) => user.click(within(formDialog()!).getByRole('button', {name: 'Update'}));

/** The form is gone, the list was read again, and the error says what was found. */
async function expectClosed(found: RegExp) {
	await waitFor(() => expect(formDialog()).toBeNull());
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(within(errorDialog()!).getByText(found)).toBeTruthy();
	expect(env.refetch).toHaveBeenCalled();
}

const invalid = result('invalid', 'lb.patch.rejected', 400, 'The request was rejected as invalid.');
const serverError = result('failed', 'lb.patch.failed', 500);

describe('LB rule update on the gateway, merge-patch', () => {
	it('no change sends nothing and says so', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user, '');
		await clickUpdate(user);
		await screen.findByText('No changes to apply.');
		expect(patch).not.toHaveBeenCalled();
	});

	it('a refused patch keeps the form while the rule reads back as selected', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user);
		patch.mockResolvedValueOnce(invalid);

		await clickUpdate(user);
		await expectFormKept(user, 'Update', {'Inactive Timeout': '45'});
		expect(env.refetch).toHaveBeenCalled();

		// Sent again from the same form.
		patch.mockResolvedValueOnce(result('confirmed', 'lb.patch.ok', 200));
		await clickUpdate(user);
		await screen.findByText('Load balancer rule updated successfully.');
		expect(patch).toHaveBeenCalledTimes(2);
	});

	it('a failed patch that changed the rule closes the form and says what was found', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user);
		patch.mockResolvedValueOnce(serverError);
		env.rowsAfter = () => [rule({inactiveTimeOut: 45})];

		await clickUpdate(user);
		await expectClosed(/reads back with the submitted values even though the gateway reported a failure/);
	});

	it('a patch with no answer and a list that cannot be read closes the form: state unknown', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user);
		patch.mockResolvedValueOnce(result('unknown', 'lb.patch.outcome_unknown', undefined, 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.'));
		env.rowsAfter = () => undefined;

		await clickUpdate(user);
		await expectClosed(/could not be read back, so its current state is unknown/);
	});

	it('an unexpected throw shows an error, reads the list again and closes', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user);
		patch.mockRejectedValueOnce(new Error('boom'));
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});

		await clickUpdate(user);
		await expectClosed(/it is not known whether this change was applied/);
		log.mockRestore();
	});
});

describe('LB rule update on the gateway, fullproxy replace', () => {
	beforeEach(() => {
		env.rows = [fullproxy()];
		env.rowsAfter = () => env.rows;
		readAll.mockImplementation(async () => env.rows);
	});

	it('a change to the secondary IPs is refused before sending and keeps the form', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user, '');
		await user.click(within(formDialog()!).getByRole('button', {name: 'stub-add-secondary-ip'}));
		await clickUpdate(user);
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(/refuses a change to the secondary IPs/)).toBeTruthy();
		await expectFormKept(user, 'Update', {});
		expect(create).not.toHaveBeenCalled();
	});

	it('a failed read before the replace keeps the form; nothing is sent', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user);
		readAll.mockRejectedValueOnce(new Error('read failed'));
		await clickUpdate(user);
		await expectFormKept(user, 'Update', {'Inactive Timeout': '45'});
		expect(create).not.toHaveBeenCalled();
	});

	it('a rule gone before the replace closes the form and reads the list', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user);
		readAll.mockResolvedValueOnce([]);
		await clickUpdate(user);
		await expectClosed(/no longer on the gateway as it was selected/);
		expect(create).not.toHaveBeenCalled();
	});

	// An endpoint change keeps the pool of a consistent-hash rule and builds
	// the pool of any other rule again, so it is sent with no confirmation.
	describe('applied in place (consistent-hash rule)', () => {
		const reweighted = () => [{...fullproxy({sel: 8}), endpoints: [{endpointIP: '10.0.0.1', targetPort: 9000, weight: 5}]} as unknown as IServiceConfiguration];
		const changeWeight = (user: ReturnType<typeof userEvent.setup>) => user.click(within(formDialog()!).getByRole('button', {name: 'stub-change-endpoint-weight'}));

		beforeEach(() => {
			env.rows = [fullproxy({sel: 8})];
		});

		it('a refused replace keeps the form while the rule reads back as selected', async () => {
			const user = userEvent.setup();
			mount();
			await openUpdate(user, '');
			await changeWeight(user);
			create.mockResolvedValueOnce(serverError);
			await clickUpdate(user);
			await expectFormKept(user, 'Update', {});
			expect(create).toHaveBeenCalledTimes(1);
		});

		it('a refused replace that changed the rule closes the form', async () => {
			const user = userEvent.setup();
			mount();
			await openUpdate(user, '');
			await changeWeight(user);
			create.mockResolvedValueOnce(serverError);
			env.rowsAfter = reweighted;
			await clickUpdate(user);
			await expectClosed(/reads back with the submitted values even though the gateway reported a failure/);
		});

		it('a 409 on a rule that already holds the values is a success', async () => {
			const user = userEvent.setup();
			mount();
			await openUpdate(user, '');
			await changeWeight(user);
			create.mockResolvedValueOnce(result('invalid', 'lb.create.conflict', 409, 'The request conflicts with an existing item.'));
			env.rowsAfter = reweighted;
			await clickUpdate(user);
			await screen.findByText('The gateway reported no change, and the rule already reads back with these values.');
		});
	});

	// The gateway builds the pool of a consistent-hash rule again for a value
	// it sets only when it creates the pool (rules.go:4979).
	it('asks for the rebuild when Inactive Timeout changes on a consistent-hash rule; nothing is sent before it', async () => {
		env.rows = [fullproxy({sel: 8})];
		const user = userEvent.setup();
		mount();
		await openUpdate(user);
		create.mockResolvedValue(confirmed);

		await clickUpdate(user);
		await screen.findByRole('button', {name: 'Rebuild endpoint pool'});
		expect(create).not.toHaveBeenCalled();
	});

	// The plan is judged on the rule read before the write, not on the rule
	// the dialog opened with.
	it('asks for the rebuild when another writer set rr after a chwbl rule was opened and the operator changes an endpoint weight; nothing is sent before it', async () => {
		env.rows = [fullproxy({sel: 8})];
		const user = userEvent.setup();
		mount();
		await openUpdate(user, '');
		await user.click(within(formDialog()!).getByRole('button', {name: 'stub-change-endpoint-weight'}));
		readAll.mockResolvedValueOnce([fullproxy({sel: 0})]);
		create.mockResolvedValue(confirmed);

		await clickUpdate(user);
		await screen.findByRole('button', {name: 'Rebuild endpoint pool'});
		expect(create).not.toHaveBeenCalled();
	});

	describe('after "Rebuild endpoint pool"', () => {
		it('"Back to the form" reopens the form from the draft', async () => {
			const user = userEvent.setup();
			mount();
			await openUpdate(user);
			await clickUpdate(user);
			await user.click(await screen.findByRole('button', {name: 'Back to the form'}));
			await waitFor(() => expect(formDialog()).not.toBeNull());
			expect(field('Inactive Timeout').value).toBe('45');
			expect(create).not.toHaveBeenCalled();
		});

		it('a failure reopens the form from the draft while the rule reads back as selected', async () => {
			const user = userEvent.setup();
			mount();
			await openUpdate(user);
			create.mockResolvedValueOnce(serverError);
			await clickUpdate(user);
			await user.click(await screen.findByRole('button', {name: 'Rebuild endpoint pool'}));
			await waitFor(() => expect(errorDialog()).not.toBeNull());
			await waitFor(() => expect(screen.queryByLabelText('Inactive Timeout')).not.toBeNull());
			expect(field('Inactive Timeout').value).toBe('45');
			expect(env.refetch).toHaveBeenCalledTimes(1);
		});

		it('a failure that changed the rule closes and does not reopen', async () => {
			const user = userEvent.setup();
			mount();
			await openUpdate(user);
			create.mockResolvedValueOnce(serverError);
			env.rowsAfter = () => [fullproxy({inactiveTimeOut: 45})];
			await clickUpdate(user);
			await user.click(await screen.findByRole('button', {name: 'Rebuild endpoint pool'}));
			await expectClosed(/reads back with the submitted values even though the gateway reported a failure/);
			expect(screen.queryByLabelText('Inactive Timeout')).toBeNull();
		});
	});

	// A different host, path or model names a different rule, and the gateway
	// refuses a create that carries the id of the rule that was read. The edit
	// is refused in the dialog: no list is read and nothing is sent.
	it('a changed host is refused before anything is sent and keeps the form', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user, '');
		await fill(user, 'Host', 'other.example');
		create.mockResolvedValue(confirmed);
		const reads = readAll.mock.calls.length;

		await clickUpdate(user);
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(IDENTITY_FIXED)).toBeTruthy();
		await expectFormKept(user, 'Update', {Host: 'other.example'});
		expect(create).not.toHaveBeenCalled();
		expect(readAll.mock.calls.length).toBe(reads);
	});

	it('a changed path prefix is refused before anything is sent and keeps the form', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user, '');
		await fill(user, 'Path Prefix', '/v1');
		create.mockResolvedValue(confirmed);
		const reads = readAll.mock.calls.length;

		await clickUpdate(user);
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(IDENTITY_FIXED)).toBeTruthy();
		await expectFormKept(user, 'Update', {'Path Prefix': '/v1'});
		expect(create).not.toHaveBeenCalled();
		expect(readAll.mock.calls.length).toBe(reads);
	});

	// A create that repeats the host, path prefix and model of a listed rule
	// with another match mode is refused by the gateway, so the sentence says
	// to delete the rule first.
	it('a changed path match mode alone is refused with the sentence that says to delete this rule first', async () => {
		env.rows = [fullproxy({path_prefix: '/v1', path_match_mode: 'prefix'})];
		env.aiSeed = {path_match_mode: 'exact'};
		const user = userEvent.setup();
		mount();
		await openUpdate(user, '');
		create.mockResolvedValue(confirmed);

		await clickUpdate(user);
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(IDENTITY_FIXED)).toBeTruthy();
		await expectFormKept(user, 'Update', {});
		expect(create).not.toHaveBeenCalled();
	});

	// The gateway folds the host's ASCII capitals before it keys the rule, so
	// this names the rule being edited: there is nothing to change.
	it('an edit that changes only the ASCII case of the host has no change to send', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user, '');
		await fill(user, 'Host', 'API.Example');
		create.mockResolvedValue(confirmed);

		await clickUpdate(user);
		await screen.findByText('No changes to apply.');
		expect(create).not.toHaveBeenCalled();
	});
});

//---------------------------------------------------------
// A rule with no endpoints (gateway v0.9.9.2)
//---------------------------------------------------------
// A fullproxy IPv4 tcp rule with a host may stand with no endpoints where the
// instance's /meta describes `no_endpoint_status`. Emptying or refilling it,
// or changing only its answer, the gateway applies in place
// (rules.go:4935-4945, :5008-5009, :5023): no "Rebuild endpoint pool".
describe('LB rule with no endpoints, on a gateway that describes the answer', () => {
	const sentBody = () => JSON.parse(JSON.stringify(create.mock.calls.at(-1)?.[1])) as {serviceArguments: Record<string, unknown>; endpoints: unknown[]};
	const emptyRule = (over: Record<string, unknown> = {}) => ({...fullproxy({no_endpoint_status: 503, ...over}), endpoints: []}) as unknown as IServiceConfiguration;

	beforeEach(() => {
		env.describesNoEndpointStatus = true;
		env.rows = [fullproxy({no_endpoint_status: 503})];
		env.rowsAfter = () => env.rows;
		readAll.mockImplementation(async () => env.rows);
	});

	it('creates a rule with no endpoints', async () => {
		const user = userEvent.setup();
		env.seedEndpoint = false;
		env.aiSeed = {mode: 4, host: 'api.example'};
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(confirmed);
		await user.click(within(formDialog()!).getByRole('button', {name: 'Create'}));
		await screen.findByText('Added successfully.');
		expect(sentBody().endpoints).toEqual([]);
	});

	it('sends the removal of the last endpoint with no rebuild confirmation', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user, '');
		await user.click(within(formDialog()!).getByRole('button', {name: 'stub-remove-endpoints'}));
		create.mockResolvedValueOnce(confirmed);
		await clickUpdate(user);
		await screen.findByText('Load balancer rule updated successfully.');
		expect(screen.queryByRole('button', {name: 'Rebuild endpoint pool'})).toBeNull();
		expect(sentBody().endpoints).toEqual([]);
	});

	it('sends a refill of a rule with no endpoints with no rebuild confirmation', async () => {
		const user = userEvent.setup();
		env.seedEndpoint = false;
		env.rows = [emptyRule()];
		mount();
		await openUpdate(user, '');
		await user.click(within(formDialog()!).getByRole('button', {name: 'stub-add-endpoint'}));
		create.mockResolvedValueOnce(confirmed);
		await clickUpdate(user);
		await screen.findByText('Load balancer rule updated successfully.');
		expect(screen.queryByRole('button', {name: 'Rebuild endpoint pool'})).toBeNull();
		expect(sentBody().endpoints).toHaveLength(1);
	});

	it('sends a change of the answer alone with no rebuild confirmation', async () => {
		const user = userEvent.setup();
		env.seedEndpoint = false;
		env.rows = [emptyRule()];
		mount();
		await openUpdate(user, '');
		await user.click(within(formDialog()!).getByRole('button', {name: 'stub-answer-500'}));
		create.mockResolvedValueOnce(confirmed);
		await clickUpdate(user);
		await screen.findByText('Load balancer rule updated successfully.');
		expect(screen.queryByRole('button', {name: 'Rebuild endpoint pool'})).toBeNull();
		expect(sentBody().serviceArguments.no_endpoint_status).toBe(500);
		expect(sentBody().endpoints).toEqual([]);
	});

	it('keeps the form after a refused write while the rule with no endpoints reads back as selected', async () => {
		const user = userEvent.setup();
		env.seedEndpoint = false;
		env.rows = [emptyRule()];
		mount();
		await openUpdate(user, '');
		await user.click(within(formDialog()!).getByRole('button', {name: 'stub-answer-500'}));
		create.mockResolvedValueOnce(serverError);
		await clickUpdate(user);
		await expectFormKept(user, 'Update', {});
	});

	// The gateway refuses 500 on a rule that may not stand empty
	// (rules_no_endpoint.go:78-81). The replace is built on the fresh read,
	// which still holds 500; the edit must take it out.
	it('sends no answer when a rule read with 500 is edited to the chwbl selector', async () => {
		const user = userEvent.setup();
		env.rows = [fullproxy({no_endpoint_status: 500})];
		env.aiSeed = {sel: 8};
		mount();
		await openUpdate(user, '');
		create.mockResolvedValueOnce(confirmed);
		await clickUpdate(user);
		// A selector that moves to a consistent-hash one builds the pool again.
		await user.click(await screen.findByRole('button', {name: 'Rebuild endpoint pool'}));
		await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
		expect(sentBody().serviceArguments.sel).toBe(8);
		expect(sentBody().serviceArguments).not.toHaveProperty('no_endpoint_status');
	});

	it('refuses an empty create on the key of a listed rule that has endpoints; nothing is sent', async () => {
		env.rows = [fullproxy({externalIP: '192.0.2.20', port: 8080, no_endpoint_status: 503})];
		env.seedEndpoint = false;
		env.aiSeed = {mode: 4, host: 'api.example'};
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValue(confirmed);

		await user.click(within(formDialog()!).getByRole('button', {name: 'Create'}));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(SAME_KEY('fp1'))).toBeTruthy();
		expect(create).not.toHaveBeenCalled();
	});

	// An endpoint change is judged on the rule the gateway holds when the body
	// is built, not on the one the dialog opened with. Its endpoints changed
	// since, or it can no longer be sent with no endpoints (the gateway refuses
	// that before it changes anything): nothing is sent.
	const A = {endpointIP: '10.0.0.5', targetPort: 9000, weight: 1};
	const RULE_MOVED = /^This rule changed since the dialog opened\. Nothing was sent\. The list has been read again; open the rule and make the change again\.$/;

	it('sends nothing when another writer filled the rule after the dialog opened and the operator added an endpoint', async () => {
		env.seedEndpoint = false;
		env.rows = [emptyRule()];
		const user = userEvent.setup();
		mount();
		await openUpdate(user, '');
		await user.click(within(formDialog()!).getByRole('button', {name: 'stub-add-endpoint'}));
		readAll.mockResolvedValueOnce([{...emptyRule(), endpoints: [A]} as unknown as IServiceConfiguration]);
		create.mockResolvedValue(confirmed);

		await clickUpdate(user);
		await expectClosed(RULE_MOVED);
		expect(create).not.toHaveBeenCalled();
	});

	it('sends nothing when another writer set chwbl after the dialog opened and the operator removes the endpoints', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user, '');
		await user.click(within(formDialog()!).getByRole('button', {name: 'stub-remove-endpoints'}));
		readAll.mockResolvedValueOnce([fullproxy({sel: 8})]);
		create.mockResolvedValue(confirmed);

		await clickUpdate(user);
		await expectClosed(RULE_MOVED);
		expect(screen.queryByRole('button', {name: 'Rebuild endpoint pool'})).toBeNull();
		expect(create).not.toHaveBeenCalled();
	});

	it('pin: keeps the plan when the list read before the write holds the same endpoints in another order, with their state', async () => {
		const B = {endpointIP: '10.0.0.1', targetPort: 9000, weight: 1};
		env.rows = [{...fullproxy({no_endpoint_status: 503}), endpoints: [B, A]} as unknown as IServiceConfiguration];
		const user = userEvent.setup();
		mount();
		await openUpdate(user, '');
		await user.click(within(formDialog()!).getByRole('button', {name: 'stub-remove-endpoints'}));
		readAll.mockResolvedValueOnce([{...fullproxy({no_endpoint_status: 503}), endpoints: [{...A, state: 'active', counter: '0:0'}, {...B, state: 'active', counter: '0:0'}]} as unknown as IServiceConfiguration]);
		create.mockResolvedValueOnce(confirmed);

		await clickUpdate(user);
		await screen.findByText('Load balancer rule updated successfully.');
		expect(screen.queryByRole('button', {name: 'Rebuild endpoint pool'})).toBeNull();
		expect(sentBody().endpoints).toEqual([]);
	});

	it('pin: sends a change that leaves the endpoints alone with the list read before the write', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user, '');
		await user.click(within(formDialog()!).getByRole('button', {name: 'stub-answer-500'}));
		readAll.mockResolvedValueOnce([{...fullproxy({no_endpoint_status: 503}), endpoints: [{endpointIP: '10.0.0.1', targetPort: 9000, weight: 1}, A]} as unknown as IServiceConfiguration]);
		create.mockResolvedValueOnce(confirmed);

		await clickUpdate(user);
		await screen.findByText('Load balancer rule updated successfully.');
		expect(sentBody().serviceArguments.no_endpoint_status).toBe(500);
		expect(sentBody().endpoints).toEqual([{endpointIP: '10.0.0.1', targetPort: 9000, weight: 1}, A]);
	});

	it('pin: a create with the answer 500 chosen and then the chwbl selector sends no answer', async () => {
		env.aiSeed = {mode: 4, host: 'api.example'};
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		await user.click(within(formDialog()!).getByRole('button', {name: 'stub-answer-500'}));
		await user.click(within(formDialog()!).getByRole('button', {name: 'stub-sel-chwbl'}));
		create.mockResolvedValueOnce(confirmed);

		await user.click(within(formDialog()!).getByRole('button', {name: 'Create'}));
		await screen.findByText('Added successfully.');
		expect(sentBody().serviceArguments.sel).toBe(8);
		expect(sentBody().serviceArguments).not.toHaveProperty('no_endpoint_status');
	});

	it('an edit of a rule read with 500 whose selector goes to chwbl and back to rr has no change to send', async () => {
		env.rows = [fullproxy({no_endpoint_status: 500})];
		const user = userEvent.setup();
		mount();
		await openUpdate(user, '');
		await user.click(within(formDialog()!).getByRole('button', {name: 'stub-sel-chwbl'}));
		await user.click(within(formDialog()!).getByRole('button', {name: 'stub-sel-rr'}));
		create.mockResolvedValue(confirmed);

		await clickUpdate(user);
		await screen.findByText('No changes to apply.');
		expect(create).not.toHaveBeenCalled();
	});
});

describe('the serviceArguments an edit changed', () => {
	// The answer control shows 503 over a read-back that has no value (a
	// gateway from before the field): that is not an edit.
	it('does not take 503 over an absent answer for a change', () => {
		expect(lbServiceArgumentsPatch({no_endpoint_status: 503}, {})).toEqual({});
	});

	it('pin: takes 500 over an absent answer for a change', () => {
		expect(lbServiceArgumentsPatch({no_endpoint_status: 500}, {})).toEqual({no_endpoint_status: 500});
	});

	it('pin: carries a dropped answer as a change', () => {
		expect(Object.keys(lbServiceArgumentsPatch({no_endpoint_status: undefined}, {no_endpoint_status: 500}))).toEqual(['no_endpoint_status']);
	});
});

describe('LB rule update on plain loxilb', () => {
	beforeEach(() => {
		env.flavor = 'loxilb';
		readAll.mockImplementation(async () => env.rows);
	});

	it('a fullproxy edit it cannot make keeps the form; nothing is sent', async () => {
		env.rows = [fullproxy()];
		const user = userEvent.setup();
		mount();
		await openUpdate(user);
		await clickUpdate(user);
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(/cannot be updated in place/)).toBeTruthy();
		await expectFormKept(user, 'Update', {'Inactive Timeout': '45'});
		expect(create).not.toHaveBeenCalled();
		expect(deleteByName).not.toHaveBeenCalled();
	});

	it('a failed read before the change keeps the form; nothing is sent', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user);
		readAll.mockRejectedValueOnce(new Error('read failed'));
		await clickUpdate(user);
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(/could not be read from the gateway before the change/)).toBeTruthy();
		await expectFormKept(user, 'Update', {'Inactive Timeout': '45'});
		expect(deleteByName).not.toHaveBeenCalled();
	});

	it('a delete that did not go through keeps the form while the rule is still listed', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user);
		deleteByName.mockResolvedValueOnce(result('failed', 'lb.delete.failed', 500));
		await clickUpdate(user);
		await expectFormKept(user, 'Update', {'Inactive Timeout': '45'});
		expect(create).not.toHaveBeenCalled();
	});

	it('a delete with no answer after which the rule is gone closes the form', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user);
		deleteByName.mockResolvedValueOnce(result('unknown', 'lb.delete.outcome_unknown'));
		env.rowsAfter = () => [];
		await clickUpdate(user);
		await expectClosed(/no longer listed on the gateway/);
		expect(create).not.toHaveBeenCalled();
	});

	it('a rule deleted and not created again closes the form and says it is no longer listed', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user);
		deleteByName.mockResolvedValueOnce(result('confirmed', 'lb.delete.ok', 200));
		create.mockResolvedValueOnce(serverError);
		env.rowsAfter = () => [];
		await clickUpdate(user);
		await expectClosed(/no longer listed on the gateway/);
	});

	// The delete by name removes every rule that has the name. table-select
	// selects every row of the list, so the other rule is only in the list
	// read before the write.
	it('an edit that deletes and re-creates a rule whose name another listed rule has deletes it by full key', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user);
		readAll.mockResolvedValueOnce([rule(), rule({externalIP: '192.0.2.11'})]);
		deleteByName.mockResolvedValue(result('confirmed', 'lb.delete.ok', 200));
		deleteByKey.mockResolvedValue(result('confirmed', 'lb.delete.ok', 200));
		create.mockResolvedValue(confirmed);
		await clickUpdate(user);

		await waitFor(() => expect(create).toHaveBeenCalled());
		expect(deleteByName).not.toHaveBeenCalled();
		expect(deleteByKey).toHaveBeenCalledTimes(1);
		expect(deleteByKey.mock.calls[0][1]).toEqual(rule());
	});

	// A rule on the same address, port and protocol with another host is
	// another rule: the rule to create again is found by its full identity.
	it('re-creates the rule from its own values, not from a sibling on the same address, port and protocol', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user);
		readAll.mockResolvedValueOnce([rule({name: 'sibling', host: 'other.example', inactiveTimeOut: 99}), rule()]);
		deleteByName.mockResolvedValue(result('confirmed', 'lb.delete.ok', 200));
		deleteByKey.mockResolvedValue(result('confirmed', 'lb.delete.ok', 200));
		create.mockResolvedValue(confirmed);
		await clickUpdate(user);

		await waitFor(() => expect(create).toHaveBeenCalled());
		expect(deleteByName.mock.calls.map(call => call[1])).toEqual(['r1']);
		expect(deleteByKey).not.toHaveBeenCalled();
		expect(create.mock.calls[0][1].serviceArguments).toMatchObject({name: 'r1', inactiveTimeOut: 45});
		expect(create.mock.calls[0][1].serviceArguments.host).toBeUndefined();
	});

	it('a rule that is no longer listed before the delete and re-create gets no request and the form closes with the reason', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user);
		readAll.mockResolvedValueOnce([rule({name: 'sibling', host: 'other.example'})]);
		deleteByName.mockResolvedValue(result('confirmed', 'lb.delete.ok', 200));
		deleteByKey.mockResolvedValue(result('confirmed', 'lb.delete.ok', 200));
		create.mockResolvedValue(confirmed);
		await clickUpdate(user);

		await expectClosed(/no longer on the gateway as it was selected/);
		expect(deleteByName).not.toHaveBeenCalled();
		expect(deleteByKey).not.toHaveBeenCalled();
		expect(create).not.toHaveBeenCalled();
	});

	// The delete routes by address read the host "any" as no host, so such a
	// rule is not deleted by its full key.
	it('an edit that deletes and re-creates a rule whose host is the word any and whose name another listed rule has sends nothing and keeps the form', async () => {
		env.rows = [rule({host: 'any'})];
		const user = userEvent.setup();
		mount();
		await openUpdate(user);
		readAll.mockResolvedValueOnce([rule({host: 'any'}), rule({externalIP: '192.0.2.11'})]);
		deleteByName.mockResolvedValue(result('confirmed', 'lb.delete.ok', 200));
		deleteByKey.mockResolvedValue(result('confirmed', 'lb.delete.ok', 200));
		create.mockResolvedValue(confirmed);
		await clickUpdate(user);

		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(HOST_ANY)).toBeTruthy();
		await expectFormKept(user, 'Update', {'Inactive Timeout': '45'});
		expect(deleteByName).not.toHaveBeenCalled();
		expect(deleteByKey).not.toHaveBeenCalled();
		expect(create).not.toHaveBeenCalled();
	});

	// Identity is all plain loxilb can be compared by, and it cannot show an
	// unchanged endpoint set, so the form closes; and nothing is claimed
	// about the values of a rule that is still listed.
	it('an endpoint-only change sent again in place closes the form on failure, the rule still listed', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user, '');
		await user.click(within(formDialog()!).getByRole('button', {name: 'stub-change-endpoint-weight'}));
		create.mockResolvedValueOnce(serverError);
		await clickUpdate(user);
		await expectClosed(/could not be completed/);
		expect(within(errorDialog()!).queryByText(/submitted values/)).toBeNull();
		expect(deleteByName).not.toHaveBeenCalled();
	});
});

//---------------------------------------------------------
// Delete
//---------------------------------------------------------
// The delete runs from the table's own confirm. A precondition refusal shows
// the gateway's own sentence and a refusal that names a wait shows the wait,
// for one rule and for a selection where the other rule went.
const DELETE_PRECONDITION_TEXT = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const DELETE_GATEWAY_SENTENCE = 'the gateway names what blocks this delete';
const DELETE_REFUSALS: [string, OpResult, string][] = [
	['a precondition refusal (412)', {status: 'failed', code: 'lb.delete.precondition_failed', localeKey: DELETE_PRECONDITION_TEXT, retryable: false, httpStatus: 412, rawDetail: DELETE_GATEWAY_SENTENCE}, DELETE_GATEWAY_SENTENCE],
	['unavailable, with a wait (503)', {status: 'unavailable', code: 'lb.delete.unavailable', localeKey: 'The service is temporarily unavailable. Please try again later.', retryable: true, httpStatus: 503, retryAfterSeconds: 5}, 'Try again in 5 s.'],
];
const deleteHeadline = () => i18n.t('Failed to delete {{resourceType}}.', {resourceType: i18n.t('load balancer rule(s)')});

/** Select every listed rule, delete, and return what the error says. */
async function deleteSelected(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select'}));
	await user.click(screen.getByRole('button', {name: 'table-delete'}));
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	return errorDialog()!.textContent ?? '';
}

describe('LB rule delete', () => {
	beforeEach(() => {
		readAll.mockImplementation(async () => env.rows);
	});

	it.each(DELETE_REFUSALS)('a delete refused with %s shows the mapped text and what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		deleteByName.mockResolvedValueOnce(answer);

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it.each(DELETE_REFUSALS)('a delete of two rules with one refused with %s counts both and shows what the server added', async (_name, answer, added) => {
		env.rows = [rule(), rule({name: 'r2', externalIP: '192.0.2.11'})];
		const user = userEvent.setup();
		mount();
		deleteByName.mockResolvedValueOnce({status: 'confirmed', code: 'lb.delete.ok', localeKey: 'Operation completed successfully.', retryable: false, httpStatus: 200}).mockResolvedValueOnce(answer);

		const text = await deleteSelected(user);
		expect(deleteByName).toHaveBeenCalledTimes(2);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain('1 succeeded, 1 failed.');
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(added);
	});

	it('pin: a delete refused as invalid shows the mapped text and not the server prose', async () => {
		const user = userEvent.setup();
		mount();
		deleteByName.mockResolvedValueOnce({status: 'invalid', code: 'lb.delete.rejected', localeKey: 'The request was rejected as invalid.', retryable: false, httpStatus: 400, rawDetail: 'internal server prose'});

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain('The request was rejected as invalid.');
		expect(text).not.toContain('internal server prose');
	});
});

// The delete by name removes every rule that has the name, so the list is
// read before a delete and a rule goes by name only when no other listed
// rule has its name. table-select selects every row of the table, so a rule
// that is only in the list read before the delete is not selected.
describe('LB rule delete, exactly the selected rule', () => {
	const deleted = result('confirmed', 'lb.delete.ok', 200, 'Operation completed successfully.');
	const sameName = rule({externalIP: '192.0.2.11'});

	beforeEach(() => {
		readAll.mockImplementation(async () => env.rows);
		deleteByName.mockResolvedValue(deleted);
		deleteByKey.mockResolvedValue(deleted);
	});

	async function deleteAndWait(user: ReturnType<typeof userEvent.setup>, count: number) {
		await user.click(screen.getByRole('button', {name: 'table-select'}));
		await user.click(screen.getByRole('button', {name: 'table-delete'}));
		await screen.findByText(`Deleted ${count} item(s) successfully.`);
	}

	it('pin: a rule whose name no other listed rule has is deleted by name', async () => {
		env.rows = [rule({id: 'id-1'})];
		readAll.mockResolvedValueOnce([rule({id: 'id-1', inactiveTimeOut: 60}), rule({id: 'id-2', name: 'r2', externalIP: '192.0.2.11'})]);
		const user = userEvent.setup();
		mount();

		await deleteAndWait(user, 1);
		expect(deleteByName).toHaveBeenCalledTimes(1);
		expect(deleteByName.mock.calls[0][1]).toBe('r1');
		expect(deleteByKey).not.toHaveBeenCalled();
	});

	it('a rule whose name another listed rule has is deleted by its full key', async () => {
		readAll.mockResolvedValueOnce([rule(), sameName]);
		const user = userEvent.setup();
		mount();

		await deleteAndWait(user, 1);
		expect(deleteByName).not.toHaveBeenCalled();
		expect(deleteByKey).toHaveBeenCalledTimes(1);
		expect(deleteByKey.mock.calls[0][1]).toEqual(rule());
	});

	it('two selected rules of one name are each deleted by full key', async () => {
		env.rows = [rule(), sameName];
		const user = userEvent.setup();
		mount();

		await deleteAndWait(user, 2);
		expect(deleteByName).not.toHaveBeenCalled();
		expect(deleteByKey.mock.calls.map(call => call[1])).toEqual([rule(), sameName]);
	});

	// Another client may have deleted the selected rule and made one on the
	// same key: a rule the list just read does not hold gets no request.
	it('a rule that is no longer listed gets no request and the error says so', async () => {
		readAll.mockResolvedValueOnce([sameName]);
		const user = userEvent.setup();
		mount();

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		for (const part of NOT_LISTED) expect(text).toContain(part);
		expect(deleteByName).not.toHaveBeenCalled();
		expect(deleteByKey).not.toHaveBeenCalled();
		expect(env.refetch).toHaveBeenCalled();
	});

	it('of two selected rules the one no longer listed gets no request and the other is deleted', async () => {
		const other = rule({id: 'id-9', name: 'r2', externalIP: '192.0.2.11'});
		env.rows = [rule({id: 'id-1'}), other];
		readAll.mockResolvedValueOnce([rule({id: 'id-2'}), other]);
		const user = userEvent.setup();
		mount();

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain('1 succeeded, 1 failed.');
		for (const part of NOT_LISTED) expect(text).toContain(part);
		expect(deleteByName.mock.calls.map(call => call[1])).toEqual(['r2']);
		expect(deleteByKey).not.toHaveBeenCalled();
		expect(env.refetch).toHaveBeenCalled();
	});

	// Rules read without an id that differ only in block are two rules.
	it('of two rules of one name that differ only in block the selected one is deleted by its full key', async () => {
		env.rows = [rule({block: 1})];
		readAll.mockResolvedValueOnce([rule({block: 1}), rule({block: 2})]);
		const user = userEvent.setup();
		mount();

		await deleteAndWait(user, 1);
		expect(deleteByName).not.toHaveBeenCalled();
		expect(deleteByKey).toHaveBeenCalledTimes(1);
		expect(deleteByKey.mock.calls[0][1]).toEqual(rule({block: 1}));
	});

	// The delete routes by address read the host "any" as no host.
	it('a rule whose host is the word any and whose name another listed rule has is refused before anything is sent', async () => {
		env.rows = [rule({host: 'any'})];
		readAll.mockResolvedValueOnce([rule({host: 'any'}), sameName]);
		const user = userEvent.setup();
		mount();

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain(HOST_ANY);
		expect(deleteByName).not.toHaveBeenCalled();
		expect(deleteByKey).not.toHaveBeenCalled();
	});

	it('pin: a rule whose host is the word any and whose name no other listed rule has is deleted by name', async () => {
		env.rows = [rule({host: 'any'})];
		const user = userEvent.setup();
		mount();

		await deleteAndWait(user, 1);
		expect(deleteByName.mock.calls.map(call => call[1])).toEqual(['r1']);
		expect(deleteByKey).not.toHaveBeenCalled();
	});

	it('a list that cannot be read before a delete sends nothing', async () => {
		readAll.mockRejectedValueOnce(new Error('read failed'));
		const user = userEvent.setup();
		mount();

		const text = await deleteSelected(user);
		expect(text).toContain(deleteHeadline());
		expect(text).toContain('The rule list could not be read, so nothing was sent. Try again.');
		expect(deleteByName).not.toHaveBeenCalled();
		expect(deleteByKey).not.toHaveBeenCalled();
	});
});

// An edit plain loxilb cannot make in place deletes the rule and creates it
// again. A refused delete reads the list again: the form stays while the
// rule is listed as selected, and closes when it is gone. Either way the
// error carries what the server added.
describe('LB rule update on plain loxilb, a refused delete', () => {
	beforeEach(() => {
		env.flavor = 'loxilb';
		readAll.mockImplementation(async () => env.rows);
	});

	it.each(DELETE_REFUSALS)('a delete refused with %s while the rule is still listed keeps the form and shows what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user);
		deleteByName.mockResolvedValueOnce(answer);
		await clickUpdate(user);

		await waitFor(() => expect(errorDialog()).not.toBeNull());
		const text = errorDialog()!.textContent ?? '';
		expect(text).toContain('Failed to update load balancer rule.');
		expect(text).toContain(i18n.t(answer.localeKey).replace(/[.\s]+$/, ''));
		expect(text).toContain(added);
		await expectFormKept(user, 'Update', {'Inactive Timeout': '45'});
		expect(create).not.toHaveBeenCalled();
	});

	it.each(DELETE_REFUSALS)('a delete refused with %s after which the rule is gone closes the form and shows what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user);
		deleteByName.mockResolvedValueOnce(answer);
		env.rowsAfter = () => [];
		await clickUpdate(user);

		await expectClosed(/no longer listed on the gateway/);
		const text = errorDialog()!.textContent ?? '';
		expect(text).toContain('Failed to update load balancer rule.');
		expect(text).toContain(added.replace(/[.\s]+$/, ''));
		expect(create).not.toHaveBeenCalled();
	});
});

//---------------------------------------------------------
// A 400 of the gateway on a create or update
//---------------------------------------------------------
// The gateway names the argument it refuses and the mapped text cannot, so
// its sentence stands under the mapped text, in the details of the error
// dialog, as sent. Only for a 400 that the management backend marks as the
// gateway's. The answers go through the real adapter, from the body and the
// header on the wire.
const REJECTED = 'The request was rejected as invalid.';
const MALFORMED = 'Malformed arguments for API call';
const LIMIT_CONFLICT = 'connectionLimit: the rule with host "b.example" is already on this address, port and protocol with a different value; rules that share a listener share its connection limit, header deadline and backend timeouts';
// The sentence of v0.9.9.2, which compares fewer arguments.
const SECURITY_CONFLICT_V0992 = 'security: the rule with host "b.example" is already on this address, port and protocol with a different value; rules that share a listener share its security mode and backend TLS policy';
// The in-place update is answered with one sentence in both fields.
const PATCH_REFUSAL = 'clearing all members via PATCH is not allowed; use DELETE to remove the rule';

const answered = (op: string, code: number, data: unknown, origin?: 'gateway' | 'oam', message = 'Bad Request'): OpResult =>
	fromSimpleResponse({code, data, message, headers: new Headers(origin ? {'X-Loxi-Error-Origin': origin} : {})}, op);
const conflict = (sentence: string) => ({code: 400, message: MALFORMED, result: sentence});

describe('LB rule refused by the gateway with 400', () => {
	beforeEach(() => {
		readAll.mockImplementation(async () => env.rows);
	});

	async function errorText() {
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		return errorDialog()!.textContent ?? '';
	}

	async function refusedCreate(answer: OpResult) {
		const user = userEvent.setup();
		mount();
		await openCreate(user);
		create.mockResolvedValueOnce(answer);
		await user.click(within(formDialog()!).getByRole('button', {name: 'Create'}));
		return errorText();
	}

	it('a create shows the sentence of the gateway under the mapped text', async () => {
		const text = await refusedCreate(answered('lb.create', 400, conflict(LIMIT_CONFLICT), 'gateway'));
		expect(text).toContain(`${REJECTED}Details: ${MALFORMED}: ${LIMIT_CONFLICT}`);
		expect(formDialog()).not.toBeNull();
	});

	it('an in-place update that keeps the form shows the sentence', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user);
		patch.mockResolvedValueOnce(answered('lb.patch', 400, {code: 400, message: PATCH_REFUSAL, result: PATCH_REFUSAL}, 'gateway'));
		await clickUpdate(user);

		expect(await errorText()).toContain(`${REJECTED}Details: ${PATCH_REFUSAL}`);
		await expectFormKept(user, 'Update', {'Inactive Timeout': '45'});
	});

	it('an in-place update that closes the form shows the sentence and what was read back', async () => {
		const user = userEvent.setup();
		mount();
		await openUpdate(user);
		patch.mockResolvedValueOnce(answered('lb.patch', 400, {code: 400, message: PATCH_REFUSAL, result: PATCH_REFUSAL}, 'gateway'));
		env.rowsAfter = () => [];
		await clickUpdate(user);

		expect(await errorText()).toContain(`${REJECTED} The rule is no longer listed on the gateway.Details: ${PATCH_REFUSAL}`);
		await waitFor(() => expect(formDialog()).toBeNull());
	});

	it('a replace of a fullproxy rule shows the sentence and what was read back', async () => {
		env.rows = [fullproxy({sel: 8})];
		const user = userEvent.setup();
		mount();
		await openUpdate(user, '');
		await user.click(within(formDialog()!).getByRole('button', {name: 'stub-change-endpoint-weight'}));
		create.mockResolvedValueOnce(answered('lb.create', 400, conflict(LIMIT_CONFLICT), 'gateway'));
		await clickUpdate(user);

		expect(await errorText()).toContain(`${REJECTED} The rule is still listed and does not hold the submitted values.Details: ${MALFORMED}: ${LIMIT_CONFLICT}`);
		await expectFormKept(user, 'Update', {});
	});

	it('a create refused by v0.9.9.2 for its security mode shows the sentence of that version', async () => {
		const text = await refusedCreate(answered('lb.create', 400, conflict(SECURITY_CONFLICT_V0992), 'gateway'));
		expect(text).toContain(`${REJECTED}Details: ${MALFORMED}: ${SECURITY_CONFLICT_V0992}`);
	});

	it.each([
		['a 400 without a marker', answered('lb.create', 400, conflict(LIMIT_CONFLICT)), REJECTED],
		['a 400 of the management backend', answered('lb.create', 400, {error: 'Failed to read request body'}, 'oam'), REJECTED],
		['a 409 of the gateway', answered('lb.create', 409, {code: 409, message: 'Resource conflict', result: 'lbrule-exists error'}, 'gateway', 'Conflict'), 'The request conflicts with an existing item.'],
		['a 400 of the gateway with no text in its body or status line', answered('lb.create', 400, null, 'gateway', ''), REJECTED],
		['a refusal made before sending', {status: 'invalid', code: 'lb.create.client_invalid', localeKey: REJECTED, retryable: false, rawDetail: 'Enter an integer.'} as OpResult, REJECTED],
	])('pin: a create shows the mapped text alone for %s', async (_name, answer, mapped) => {
		const text = await refusedCreate(answer);
		expect(text).toContain(mapped);
		expect(text).not.toContain('Details');
		if (answer.rawDetail) expect(text).not.toContain(answer.rawDetail);
	});

	it('pin: a delete refused with 400 by the gateway shows the mapped text alone', async () => {
		const user = userEvent.setup();
		mount();
		deleteByName.mockResolvedValueOnce(answered('lb.delete', 400, conflict('malformed-service error'), 'gateway'));

		const text = await deleteSelected(user);
		expect(text).toContain(REJECTED);
		expect(text).not.toContain('Details');
		expect(text).not.toContain('malformed-service error');
	});
});
