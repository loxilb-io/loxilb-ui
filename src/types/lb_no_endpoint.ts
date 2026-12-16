//---------------------------------------------------------
// Load balancer rules that may stand with no endpoints (gateway v0.9.9.2).
//
// Such a rule answers the requests it takes itself, by `no_endpoint_status`
// (503 by default, or 500), and passes none to another rule. A copy of the
// gateway's shape rule, condition by condition and in its order
// (pkg/loxinet/rules_no_endpoint.go, lbZeroEndpointsRefusal): the form judges
// an empty endpoint list with it before anything is sent, and the write
// confirmation uses it to know whether the gateway reads the answer back. The
// gateway stays the authority.
//---------------------------------------------------------
import {t} from 'i18next';
import {IServiceConfiguration} from './load_balancer';

/**
 * Whether the instance takes `no_endpoint_status`: a resolved gateway whose
 * /meta describes the field (the breaker's gate, AdvancedSettingsForm). The
 * form allows an empty list and the endpoint list offers the answer only here.
 */
export function describesNoEndpointStatus(
	caps: {resolved: boolean; flavor: string | undefined; hasField: (context: string, field: string) => boolean},
	serviceArgumentsParams: unknown,
): boolean {
	return caps.resolved && caps.flavor === 'inference-gateway' && caps.hasField('LoadbalanceEntry.serviceArguments', 'no_endpoint_status')
		&& (serviceArgumentsParams as Record<string, unknown> | undefined)?.no_endpoint_status !== undefined;
}

/** Why a rule must keep at least one endpoint: its first failing condition. */
export type NoEndpointRefusal = 'not-fullproxy' | 'no-routing' | 'not-ipv4-tcp' | 'model-name' | 'pd-disagg' | 'kv-exact' | 'endpoint-picker' | 'mcp' | 'selector';

/** Selectors whose rule cannot stand empty: n2 (5), chwbl (8), wrr-hash (10). */
const KEEP_ENDPOINT_SELECTORS: ReadonlySet<unknown> = new Set([5, 8, 10]);

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const isIPv4 = (value: unknown): boolean => /^(\d{1,3})(\.\d{1,3}){3}$/.test(text(value)) && text(value).split('.').every(octet => Number(octet) <= 255);

/** The first condition that keeps this rule from standing with no endpoints, or null. */
export function noEndpointRefusal(args: Readonly<Record<string, unknown>>): NoEndpointRefusal | null {
	if (args.mode !== 4) return 'not-fullproxy';
	if (text(args.host) === '' && text(args.path_prefix) === '') return 'no-routing';
	if (text(args.protocol) !== 'tcp' || !isIPv4(args.externalIP)) return 'not-ipv4-tcp';
	if (text(args.model_name) !== '') return 'model-name';
	if (args.pd_disagg_mode === true) return 'pd-disagg';
	if (typeof args.kvExactMode === 'number' && args.kvExactMode !== 0) return 'kv-exact';
	if (text(args.eppEndpoint) !== '') return 'endpoint-picker';
	if (text(args.mcp_protocol_version) !== '') return 'mcp';
	if (KEEP_ENDPOINT_SELECTORS.has(args.sel)) return 'selector';
	return null;
}

/**
 * The rule as it is sent: without `no_endpoint_status` where its shape may
 * not stand with no endpoints, because the gateway refuses 500 there
 * (rules_no_endpoint.go:78-81) and reads nothing back. The form keeps the
 * answer, so a shape the operator passes through and leaves does not lose it.
 */
export function withNoEndpointStatusForShape(config: IServiceConfiguration): IServiceConfiguration {
	if (noEndpointRefusal(config.serviceArguments as unknown as Record<string, unknown>) === null) return config;
	const {no_endpoint_status, ...serviceArguments} = config.serviceArguments;
	return {...config, serviceArguments};
}

/**
 * What the form says after "At least one endpoint is required", on a
 * fullproxy rule where the field applies. The mode has no sentence: on an L4
 * rule an empty list is a list not filled in yet.
 */
export const NO_ENDPOINT_REFUSAL_MESSAGES: Readonly<Record<Exclude<NoEndpointRefusal, 'not-fullproxy'>, string>> = {
	'no-routing': 'Only a rule with a host or a path prefix may have no endpoints.',
	'not-ipv4-tcp': 'Only an IPv4 TCP rule may have no endpoints.',
	'model-name': 'A rule with a model name cannot be left with no endpoints.',
	'pd-disagg': 'A P/D disaggregation rule cannot be left with no endpoints.',
	'kv-exact': 'A KV-exact rule cannot be left with no endpoints.',
	'endpoint-picker': 'A rule with an Endpoint Picker cannot be left with no endpoints.',
	mcp: 'An MCP rule cannot be left with no endpoints.',
	selector: 'An n2, chwbl or wrr-hash rule cannot be left with no endpoints.',
};

/** The answers a rule with no endpoints may give, as the form offers and the detail shows them. */
export const NO_ENDPOINT_STATUS_LABELS: Readonly<Record<number, string>> = {
	503: '503 Service Unavailable (no_healthy_backend)',
	500: '500 Internal Server Error (no_backend)',
};

// The two maps are translated here, where they are declared, so that
// locale:literals can check every value against the catalogues.

/** The sentence that says why this rule must keep an endpoint. */
export function noEndpointReasonText(refusal: keyof typeof NO_ENDPOINT_REFUSAL_MESSAGES): string {
	return t(NO_ENDPOINT_REFUSAL_MESSAGES[refusal]);
}

/** An answer as the form and the detail show it; a value the gateway reports outside the two is shown as sent. */
export function noEndpointStatusText(status: number): string {
	const label = NO_ENDPOINT_STATUS_LABELS[status];
	return label === undefined ? String(status) : t(NO_ENDPOINT_STATUS_LABELS[status]);
}
