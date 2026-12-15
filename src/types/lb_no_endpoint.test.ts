//---------------------------------------------------------
// Which load balancer rules the gateway lets stand with no endpoints.
//
// A copy of the gateway's shape rule (pkg/loxinet/rules_no_endpoint.go,
// lbZeroEndpointsRefusal), condition by condition and in its order: the form
// judges an empty list with it before anything is sent, and the write
// confirmation and the detail view use it to know whether the rule reports
// what it answers. The gateway stays the authority.
//---------------------------------------------------------
import {describe, expect, it} from 'vitest';
import en from 'locales/en.json';
import {NO_ENDPOINT_REFUSAL_MESSAGES, noEndpointRefusal} from './lb_no_endpoint';

const eligible = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
	externalIP: '192.0.2.10',
	port: 8080,
	protocol: 'tcp',
	mode: 4,
	sel: 0,
	host: 'api.example',
	...over,
});

describe('a rule that may stand with no endpoints', () => {
	it('is a fullproxy IPv4 tcp rule with a host', () => {
		expect(noEndpointRefusal(eligible())).toBeNull();
	});

	it('may have a path prefix in place of a host', () => {
		expect(noEndpointRefusal(eligible({host: '', path_prefix: '/v1'}))).toBeNull();
	});

	// Only n2, chwbl and wrr-hash are excluded (common.go:750-772: 5, 8, 10).
	it.each([0, 1, 2, 3, 4, 6, 9])('keeps selector %s', sel => {
		expect(noEndpointRefusal(eligible({sel}))).toBeNull();
	});
});

describe('a rule that keeps at least one endpoint, by the first condition it fails', () => {
	it.each([
		['an L4 rule', {mode: 0}, 'not-fullproxy'],
		['no host and no path prefix', {host: '', path_prefix: ''}, 'no-routing'],
		['an IPv6 address', {externalIP: '2001:db8::10'}, 'not-ipv4-tcp'],
		['a udp rule', {protocol: 'udp'}, 'not-ipv4-tcp'],
		['a model name', {model_name: 'llama'}, 'model-name'],
		['P/D disaggregation', {pd_disagg_mode: true}, 'pd-disagg'],
		['KV-exact routing', {kvExactMode: 1}, 'kv-exact'],
		['an Endpoint Picker', {eppEndpoint: 'epp.example:9002'}, 'endpoint-picker'],
		['an MCP protocol version', {mcp_protocol_version: '2026-07-28'}, 'mcp'],
		['the n2 selector', {sel: 5}, 'selector'],
		['the chwbl selector', {sel: 8}, 'selector'],
		['the wrr-hash selector', {sel: 10}, 'selector'],
	] as const)('%s', (_name, over, refusal) => {
		expect(noEndpointRefusal(eligible(over))).toBe(refusal);
	});

	// The gateway checks the mode before anything else.
	it('names the mode first when an L4 rule also has no host', () => {
		expect(noEndpointRefusal(eligible({mode: 0, host: ''}))).toBe('not-fullproxy');
	});
});

describe('the reason the form gives', () => {
	// The full-proxy reason is never shown: on an L4 rule an empty list is a
	// list not filled in yet, and only the existing sentence is said.
	it('has a sentence for every refusal but the mode, each in the English catalogue', () => {
		expect(Object.keys(NO_ENDPOINT_REFUSAL_MESSAGES).sort()).toEqual(['endpoint-picker', 'kv-exact', 'mcp', 'model-name', 'no-routing', 'not-ipv4-tcp', 'pd-disagg', 'selector']);
		for (const message of Object.values(NO_ENDPOINT_REFUSAL_MESSAGES)) expect(en).toHaveProperty([message]);
	});
});
