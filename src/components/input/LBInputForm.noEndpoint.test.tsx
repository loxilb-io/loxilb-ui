//---------------------------------------------------------
// LB rule form: a rule with no endpoints.
//
// A gateway lets a fullproxy IPv4 tcp rule with a host or a path prefix stand
// with no endpoints, unless it has a model name, P/D disaggregation, KV-exact
// routing, an Endpoint Picker, an MCP version or the n2, chwbl or wrr-hash
// selector. The form allows an empty list on that shape only, and only where
// the instance's /meta describes `no_endpoint_status`. On a fullproxy rule
// where the field applies, an empty list on any other shape says why; on an
// L4 rule, on plain loxilb, and where /meta lacks the field, the existing
// sentence alone.
//
// A blank endpoint row keeps the submit off on every LB form.
//
// The endpoint message draws each sentence as its own line, the reason after
// the required sentence, in the catalogue's own words: no sentence is joined
// to another in code. An empty list alone is information; a blank or an
// invalid row is an error.
//
// The endpoint, AI and address-list sections are stubbed; the stubs hand back
// the callbacks the form gives them.
//---------------------------------------------------------
import i18n from 'locales/i18n';
import {act, cleanup, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {IServiceArguments, IServiceConfiguration} from 'types/load_balancer';
import LBInputForm from './LBInputForm';

const env = vi.hoisted(() => ({
	flavor: 'inference-gateway' as 'inference-gateway' | 'loxilb',
	describesField: true,
	aiOnChange: undefined as undefined | ((delta: Partial<IServiceArguments>) => void),
	endpointProps: undefined as undefined | {onBlankRowsChange?: (blank: boolean) => void},
}));

vi.mock('hooks/inputFormHook', () => ({
	default: () => ({
		params: {
			serviceArguments: {
				name: {type: 'string'},
				port: {type: 'integer'},
				inactiveTimeOut: {type: 'integer', format: 'int32'},
				host: {type: 'string'},
				path_prefix: {type: 'string'},
				...(env.describesField ? {no_endpoint_status: {type: 'integer', format: 'int32', enum: [503, 500]}} : {}),
			},
			endpoints: {},
		},
	}),
}));
vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/flavorHook', () => ({
	useInstanceCapabilities: () => ({
		resolved: true,
		flavor: env.flavor,
		hasField: () => env.flavor === 'inference-gateway',
		hasFeature: () => true,
		allowedEnum: (_site: string, values: unknown[]) => values,
		resolution: {state: 'resolved'},
	}),
}));
vi.mock('hooks/query/queryHooks', () => ({useModelProfiles: () => ({data: undefined})}));
vi.mock('hooks/query/statusHook', () => ({useGatewayCapabilities: () => ({data: undefined})}));
vi.mock('./subforms/AIGatewaySettingsForm', () => ({
	default: (props: {onChange: (delta: Partial<IServiceArguments>) => void}) => {
		env.aiOnChange = props.onChange;
		return null;
	},
}));
vi.mock('./subforms/EndpointListForm', () => ({
	default: (props: {onBlankRowsChange?: (blank: boolean) => void}) => {
		env.endpointProps = props;
		return null;
	},
}));
vi.mock('./IPListInputForm', () => ({SecondaryIPListInputForm: () => null, AllowedSourcesListInputForm: () => null}));

const AT_LEAST_ONE = 'At least one endpoint is required';
const FILLED = {endpointIP: '10.0.0.1', targetPort: 9000, weight: 1, state: '', counter: ''};

/** A rule that may stand with no endpoints, with no endpoints. */
const rule = (over: Record<string, unknown> = {}, endpoints: IServiceConfiguration['endpoints'] = []): Partial<IServiceConfiguration> => ({
	serviceArguments: {name: 'r', externalIP: '192.0.2.10', port: 8000, protocol: 'tcp', mode: 4, sel: 0, host: 'api.example', inactiveTimeOut: 0, ...over} as IServiceConfiguration['serviceArguments'],
	endpoints,
});

function mount(initialData: Partial<IServiceConfiguration>, isEdit = false) {
	const onChange = vi.fn();
	const onValidation = vi.fn();
	render(<LBInputForm initialData={initialData} isEdit={isEdit} onChange={onChange} onValidation={onValidation} />);
	return {
		valid: () => onValidation.mock.calls.at(-1)?.[0] as boolean,
		sent: () => (onChange.mock.calls.at(-1)?.[0] as {serviceArguments: Record<string, unknown>}).serviceArguments,
	};
}

afterEach(async () => {
	cleanup();
	await i18n.changeLanguage('en');
	env.flavor = 'inference-gateway';
	env.describesField = true;
	env.aiOnChange = undefined;
	env.endpointProps = undefined;
});

describe('a rule that may stand with no endpoints', () => {
	it('is valid with no endpoints', () => {
		expect(mount(rule()).valid()).toBe(true);
		expect(screen.queryByText(AT_LEAST_ONE, {exact: false})).toBeNull();
	});

	it.each([503, 500])('is valid with no endpoints and the answer %s', status => {
		expect(mount(rule({no_endpoint_status: status})).valid()).toBe(true);
	});

	it('is valid with a path prefix and no host', () => {
		expect(mount(rule({host: '', path_prefix: '/v1'})).valid()).toBe(true);
	});
});

describe('a fullproxy rule that keeps at least one endpoint says why', () => {
	it.each([
		['no host and no path prefix', {host: '', path_prefix: ''}, 'Only a rule with a host or a path prefix may have no endpoints.'],
		['an IPv6 address', {externalIP: '2001:db8::10'}, 'Only an IPv4 TCP rule may have no endpoints.'],
		['a model name', {model_name: 'llama'}, 'A rule with a model name cannot be left with no endpoints.'],
		['P/D disaggregation', {pd_disagg_mode: true}, 'A P/D disaggregation rule cannot be left with no endpoints.'],
		['KV-exact routing', {kvExactMode: 1}, 'A KV-exact rule cannot be left with no endpoints.'],
		['an Endpoint Picker', {eppEndpoint: 'epp.example:9002'}, 'A rule with an Endpoint Picker cannot be left with no endpoints.'],
		['an MCP version', {mcp_protocol_version: '2026-07-28'}, 'An MCP rule cannot be left with no endpoints.'],
		['the chwbl selector', {sel: 8}, 'An n2, chwbl or wrr-hash rule cannot be left with no endpoints.'],
	] as const)('%s', (_name, over, reason) => {
		expect(mount(rule(over)).valid()).toBe(false);
		expect(document.body.textContent).toContain(AT_LEAST_ONE);
		expect(document.body.textContent).toContain(reason);
	});
});

describe('where the field does not apply, an empty list keeps the existing sentence alone', () => {
	const REASON = /may have no endpoints|cannot be left with no endpoints/;

	it('on a gateway whose /meta does not describe the field', () => {
		env.describesField = false;
		expect(mount(rule()).valid()).toBe(false);
		expect(document.body.textContent).toContain(AT_LEAST_ONE);
		expect(document.body.textContent).not.toMatch(REASON);
	});

	it('on an L4 rule', () => {
		expect(mount(rule({mode: 0})).valid()).toBe(false);
		expect(document.body.textContent).toContain(AT_LEAST_ONE);
		expect(document.body.textContent).not.toMatch(REASON);
	});

	it('on plain loxilb', () => {
		env.flavor = 'loxilb';
		expect(mount(rule()).valid()).toBe(false);
		expect(document.body.textContent).toContain(AT_LEAST_ONE);
		expect(document.body.textContent).not.toMatch(REASON);
	});
});

describe('a blank endpoint row', () => {
	const BLANK = 'Enter an IP for each endpoint row or delete the row.';

	it('beside a filled one keeps the form invalid until it is filled or deleted', () => {
		const form = mount(rule({}, [FILLED]));
		expect(form.valid()).toBe(true);
		act(() => env.endpointProps?.onBlankRowsChange?.(true));
		expect(form.valid()).toBe(false);
		expect(screen.getByText(BLANK)).toBeTruthy();
		act(() => env.endpointProps?.onBlankRowsChange?.(false));
		expect(form.valid()).toBe(true);
	});

	it('keeps a plain loxilb form invalid too', () => {
		env.flavor = 'loxilb';
		const form = mount(rule({mode: 0}, [FILLED]));
		act(() => env.endpointProps?.onBlankRowsChange?.(true));
		expect(form.valid()).toBe(false);
		expect(screen.getByText(BLANK)).toBeTruthy();
	});
});

// The gateway refuses 500 on a rule that may not stand empty
// (rules_no_endpoint.go:78-81). The form keeps the answer while the shape
// passes through one that may not; the body sent drops it on such a shape.
describe('an answer held by a rule whose shape changes', () => {
	it('keeps 500 while the selector goes to chwbl and back to rr', () => {
		const form = mount(rule({no_endpoint_status: 500}, [FILLED]), true);
		expect(form.sent().no_endpoint_status).toBe(500);
		act(() => env.aiOnChange?.({sel: 8}));
		act(() => env.aiOnChange?.({sel: 0}));
		expect(form.sent().no_endpoint_status).toBe(500);
	});

	it('pin: is kept while the shape still allows it', () => {
		const form = mount(rule({no_endpoint_status: 500}, [FILLED]), true);
		act(() => env.aiOnChange?.({inactiveTimeOut: 60}));
		expect(form.sent().no_endpoint_status).toBe(500);
	});
});

describe('the endpoint message', () => {
	const BLANK = 'Enter an IP for each endpoint row or delete the row.';
	const INVALID = 'Each endpoint needs a valid IP, target port (1-65535) and weight (>= 1)';
	const alertOf = (text: string) => screen.getByText(text).closest('[role="alert"]') as HTMLElement;
	const severity = (alert: HTMLElement) => /MuiAlert-(?:color|standard)(Info|Error|Warning|Success)\b/.exec(alert.className)?.[1];

	it('draws the required sentence and a blank row as two lines, each in its own words, on an empty create form', () => {
		mount({});
		act(() => env.endpointProps?.onBlankRowsChange?.(true));
		// getByText matches a whole element's text: each sentence is its own element.
		expect(screen.getByText(AT_LEAST_ONE)).toBeTruthy();
		expect(screen.getByText(BLANK)).toBeTruthy();
		expect(alertOf(AT_LEAST_ONE)).toBe(alertOf(BLANK));
	});

	it('draws the reason as its own line after the required sentence', () => {
		mount(rule({sel: 8}));
		const required = screen.getByText(AT_LEAST_ONE);
		const reason = screen.getByText('An n2, chwbl or wrr-hash rule cannot be left with no endpoints.');
		expect(required.compareDocumentPosition(reason) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it('adds no Western full stop between the sentences in Japanese', async () => {
		await act(() => i18n.changeLanguage('ja'));
		mount(rule({sel: 8}));
		const alert = screen.getAllByRole('alert').find(element => element.textContent?.includes('エンドポイントが 1 つ以上必要です'));
		expect(alert?.textContent).toContain('n2、chwbl、wrr-hash のルールはエンドポイントなしにできません。');
		expect(alert?.textContent).not.toContain('. ');
	});

	it('pin: is information for an empty list alone', () => {
		mount({});
		expect(severity(alertOf(AT_LEAST_ONE))).toBe('Info');
	});

	it('is an error with a blank row', () => {
		mount({});
		act(() => env.endpointProps?.onBlankRowsChange?.(true));
		expect(severity(alertOf(BLANK))).toBe('Error');
	});

	it('pin: is an error with an invalid row', () => {
		mount(rule({mode: 0}, [{...FILLED, targetPort: 0}]));
		expect(severity(alertOf(INVALID))).toBe('Error');
	});
});
