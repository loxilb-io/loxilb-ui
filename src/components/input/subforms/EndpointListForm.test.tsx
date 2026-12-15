//---------------------------------------------------------
// Endpoint list — row lifecycle under P/D mode
// (npm test src/components/input/subforms/EndpointListForm.test.tsx)
//
// Pins the fix for the vanishing-row defect: a freshly added row has no IP
// yet, so it lives only in local state; editing ANY of its fields (EP Role
// first is the natural P/D order) must not delete it. The old values→local
// sync effect did exactly that — the parent echoed back the IP-filtered
// list and clobbered the empty row.
//---------------------------------------------------------
import i18n from 'locales/i18n';
import EndpointListForm from './EndpointListForm';
import userEvent from '@testing-library/user-event';
import {cleanup, render, screen, within} from '@testing-library/react';
import {IEndpoint, IServiceArguments} from 'types/load_balancer';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const caps = vi.hoisted(() => ({flavor: 'inference-gateway' as 'inference-gateway' | 'loxilb'}));

vi.mock('hooks/query/flavorHook', () => ({
	useInstanceCapabilities: () => ({
		resolved: true,
		flavor: caps.flavor,
		hasField: () => true,
		hasFeature: () => true,
		allowedEnum: (_site: string, values: unknown[]) => values,
		resolution: {state: 'resolved'},
	}),
}));

const PD_ARGS = {probetype: '', kvEngineType: 'vllm', pd_disagg_mode: true} as IServiceArguments;

// The parent contract mirrors LBInputForm: it stores whatever onChange
// emits and hands it back as `values` on re-render.
function Harness({onChange}: {onChange: (values: IEndpoint[]) => void}) {
	return <EndpointListForm values={[]} onChange={onChange} params={{}} serviceArguments={PD_ARGS} onServiceArgumentsChange={() => {}} />;
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	caps.flavor = 'inference-gateway';
});
afterEach(cleanup);

describe('P/D row lifecycle', () => {
	it('a fresh row survives having its EP Role set before its IP', async () => {
		const user = userEvent.setup();
		const onChange = vi.fn();
		render(<Harness onChange={onChange} />);

		// The AccordionBox mounts collapsed; open it to reach the Add button.
		await user.click(screen.getByRole('heading', {level: 6, name: 'Endpoints'}));
		await user.click(screen.getByRole('button', {name: /^Add$/}));
		expect(screen.getByLabelText(/^IP( \*)?$/)).toBeTruthy();

		// Natural P/D order: say WHAT the endpoint is before WHERE it lives.
		await user.click(screen.getByLabelText('EP Role'));
		await user.click(within(await screen.findByRole('listbox')).getByText('prefill'));

		// The row is still there, role applied, and the parent has not been
		// handed the incomplete row.
		expect(screen.getByLabelText(/^IP( \*)?$/)).toBeTruthy();
		expect(screen.getByLabelText('EP Role').textContent).toContain('prefill');
		for (const call of onChange.mock.calls) {
			expect(call[0]).toEqual([]);
		}
	});

	it('the row reaches the parent once its IP is filled, with the earlier role intact', async () => {
		const user = userEvent.setup();
		const onChange = vi.fn();
		render(<Harness onChange={onChange} />);

		// The AccordionBox mounts collapsed; open it to reach the Add button.
		await user.click(screen.getByRole('heading', {level: 6, name: 'Endpoints'}));
		await user.click(screen.getByRole('button', {name: /^Add$/}));
		await user.click(screen.getByLabelText('EP Role'));
		await user.click(within(await screen.findByRole('listbox')).getByText('decode'));
		await user.type(screen.getByLabelText(/^IP( \*)?$/), '198.51.100.9');

		const last = onChange.mock.calls.at(-1)?.[0] as IEndpoint[];
		expect(last).toHaveLength(1);
		expect(last[0].endpointIP).toBe('198.51.100.9');
		expect(last[0].ep_role).toBe(2);
	});
});

// A row with no IP is not handed to the parent (above), so the list says on
// its own that one is there; the form keeps its submit off until the row is
// filled or deleted. Without it a blank row next to a filled one was dropped
// without a word, and on a rule that may have no endpoints a lone blank row
// would send an empty rule.
describe('blank rows', () => {
	const FILLED: IEndpoint = {endpointIP: '198.51.100.1', targetPort: 8000, weight: 1, state: '', counter: ''};

	async function openWithOneRow(onBlankRowsChange: (blank: boolean) => void, onChange = vi.fn()) {
		const user = userEvent.setup();
		render(<EndpointListForm values={[FILLED]} onChange={onChange} params={{}} serviceArguments={{probetype: ''} as IServiceArguments} onServiceArgumentsChange={() => {}} onBlankRowsChange={onBlankRowsChange} />);
		await user.click(screen.getByRole('heading', {level: 6, name: 'Endpoints'}));
		return user;
	}

	it('a blank row beside a filled one is reported, and the parent still gets only the filled one', async () => {
		const onBlankRowsChange = vi.fn();
		const onChange = vi.fn();
		const user = await openWithOneRow(onBlankRowsChange, onChange);
		await user.click(screen.getByRole('button', {name: /^Add$/}));
		expect(onBlankRowsChange).toHaveBeenLastCalledWith(true);
		for (const call of onChange.mock.calls) expect(call[0]).toEqual([FILLED]);
	});

	it('is no longer reported once its IP is filled', async () => {
		const onBlankRowsChange = vi.fn();
		const user = await openWithOneRow(onBlankRowsChange);
		await user.click(screen.getByRole('button', {name: /^Add$/}));
		await user.type(screen.getAllByLabelText(/^IP( \*)?$/)[1], '198.51.100.2');
		expect(onBlankRowsChange).toHaveBeenLastCalledWith(false);
	});

	it('is no longer reported once it is deleted', async () => {
		const onBlankRowsChange = vi.fn();
		const user = await openWithOneRow(onBlankRowsChange);
		await user.click(screen.getByRole('button', {name: /^Add$/}));
		// Rows are in order; the blank one is the second.
		await user.click(screen.getAllByRole('button', {name: 'Delete'})[1]);
		expect(screen.getAllByLabelText(/^IP( \*)?$/)).toHaveLength(1);
		expect(onBlankRowsChange).toHaveBeenLastCalledWith(false);
	});

	it('counts a row whose IP is only spaces as blank, as the filter that keeps it from the parent does', async () => {
		const onBlankRowsChange = vi.fn();
		const onChange = vi.fn();
		const user = await openWithOneRow(onBlankRowsChange, onChange);
		await user.click(screen.getByRole('button', {name: /^Add$/}));
		await user.type(screen.getAllByLabelText(/^IP( \*)?$/)[1], '   ');
		expect(onBlankRowsChange).toHaveBeenLastCalledWith(true);
		for (const call of onChange.mock.calls) expect(call[0]).toEqual([FILLED]);
	});
});

// The answer of a rule with no endpoints: offered where the instance's /meta
// carries the field and the rule's shape may stand with no endpoints.
describe('the answer with no endpoints', () => {
	const ELIGIBLE = {probetype: '', mode: 4, protocol: 'tcp', externalIP: '192.0.2.10', host: 'api.example', sel: 0} as IServiceArguments;
	const PARAMS = {no_endpoint_status: {type: 'integer', format: 'int32', enum: [503, 500]}};

	async function open(serviceArguments: IServiceArguments, serviceArgumentsParams: Record<string, unknown>, onServiceArgumentsChange = vi.fn()) {
		const user = userEvent.setup();
		render(<EndpointListForm values={[]} onChange={vi.fn()} params={{}} serviceArguments={serviceArguments} onServiceArgumentsChange={onServiceArgumentsChange} serviceArgumentsParams={serviceArgumentsParams} />);
		await user.click(screen.getByRole('heading', {level: 6, name: 'Endpoints'}));
		return user;
	}

	it('shows 503 by default on a rule that may have no endpoints', async () => {
		await open(ELIGIBLE, PARAMS);
		expect(screen.getByRole('combobox', {name: 'Answer with no endpoints'}).textContent).toBe('503 Service Unavailable (no_healthy_backend)');
	});

	it('shows the value the rule holds', async () => {
		await open({...ELIGIBLE, no_endpoint_status: 500} as IServiceArguments, PARAMS);
		expect(screen.getByRole('combobox', {name: 'Answer with no endpoints'}).textContent).toBe('500 Internal Server Error (no_backend)');
	});

	it('sends 500 when it is chosen', async () => {
		const onServiceArgumentsChange = vi.fn();
		const user = await open(ELIGIBLE, PARAMS, onServiceArgumentsChange);
		await user.click(screen.getByRole('combobox', {name: 'Answer with no endpoints'}));
		await user.click(within(await screen.findByRole('listbox')).getByText('500 Internal Server Error (no_backend)'));
		expect(onServiceArgumentsChange).toHaveBeenLastCalledWith({no_endpoint_status: 500});
	});

	it('pin: is not offered on a rule that keeps at least one endpoint', async () => {
		await open({...ELIGIBLE, sel: 8} as IServiceArguments, PARAMS);
		expect(screen.queryByRole('combobox', {name: 'Answer with no endpoints'})).toBeNull();
	});

	it('pin: is not offered when the instance does not describe the field', async () => {
		await open(ELIGIBLE, {});
		expect(screen.queryByRole('combobox', {name: 'Answer with no endpoints'})).toBeNull();
	});

	// The same test as the form's, which allows an empty list only on the gateway.
	it('is not offered on plain loxilb, even where the field is described', async () => {
		caps.flavor = 'loxilb';
		await open(ELIGIBLE, PARAMS);
		expect(screen.queryByRole('combobox', {name: 'Answer with no endpoints'})).toBeNull();
	});
});
