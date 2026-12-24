import {describe, expect, it} from 'vitest';
import {buildLBDeleteKey, buildLBDeletePath, canonicalLBRuleIdentity, foldHostCase, lbRuleRowId, sameLBRuleKey} from './lb_identity';
import {IServiceConfiguration} from './load_balancer';

const rule = (overrides: Partial<IServiceConfiguration['serviceArguments']> = {}): IServiceConfiguration => ({
	serviceArguments: {
		name: '',
		externalIP: '192.0.2.10',
		inactiveTimeOut: 0,
		port: 8000,
		protocol: 'tcp',
		...overrides,
	},
	endpoints: [],
	secondaryIPs: [],
	allowedSources: [],
});

describe('canonical LB rule identity', () => {
	it('distinguishes model, host, path and range peers sharing VIP/port/protocol', () => {
		const base = rule();
		const peers = [
			rule({model_name: 'llama/3'}),
			rule({host: 'api.example.test'}),
			rule({host: 'api.example.test', path_prefix: '/v1/chat', path_match_mode: 'prefix'}),
			rule({portMax: 8001}),
		];
		for (const peer of peers) {
			expect(canonicalLBRuleIdentity(peer)).not.toBe(canonicalLBRuleIdentity(base));
			expect(lbRuleRowId(peer)).not.toBe(lbRuleRowId(base));
		}
	});

	// The block is a member of the rule key on both servers.
	it('gives rules that differ only in block different row ids', () => {
		expect(canonicalLBRuleIdentity(rule({block: 1}))).not.toBe(canonicalLBRuleIdentity(rule({block: 2})));
		expect(lbRuleRowId(rule({block: 1}))).not.toBe(lbRuleRowId(rule({block: 2})));
	});

	it('counts an absent block as block 0', () => {
		expect(canonicalLBRuleIdentity(rule({block: 0}))).toBe(canonicalLBRuleIdentity(rule()));
		expect(canonicalLBRuleIdentity(rule({block: 1}))).not.toBe(canonicalLBRuleIdentity(rule()));
	});
});

describe('full-key LB delete path', () => {
	it('builds all four route shapes and omits model_name only for model-less rules', () => {
		expect(buildLBDeletePath(buildLBDeleteKey(rule()))).toBe(
			'/config/loadbalancer/externalipaddress/192.0.2.10/port/8000/protocol/tcp',
		);
		expect(buildLBDeletePath(buildLBDeleteKey(rule({portMax: 8010, model_name: 'llama 3'})))).toBe(
			'/config/loadbalancer/externalipaddress/192.0.2.10/port/8000/portmax/8010/protocol/tcp?model_name=llama+3',
		);
		expect(buildLBDeletePath(buildLBDeleteKey(rule({host: 'api.example.test', model_name: 'm/1'})))).toBe(
			'/config/loadbalancer/hosturl/api.example.test/externalipaddress/192.0.2.10/port/8000/protocol/tcp?model_name=m%2F1',
		);
		expect(buildLBDeletePath(buildLBDeleteKey(rule({
			host: 'api.example.test',
			portMax: 8010,
			path_prefix: '/v1/chat?debug=true',
			path_match_mode: 'exact',
			model_name: 'llama/3',
		})))).toBe(
			'/config/loadbalancer/hosturl/api.example.test/externalipaddress/192.0.2.10/port/8000/portmax/8010/protocol/tcp?path_prefix=%2Fv1%2Fchat%3Fdebug%3Dtrue&path_match_mode=exact&model_name=llama%2F3',
		);
	});

	// The routes without a host read no path member and take the match mode
	// as "disabled"; a rule with no host is reached with its path members only
	// as hosturl/any.
	it('reaches a host-less rule with a path prefix through the any-host route', () => {
		expect(buildLBDeletePath(buildLBDeleteKey(rule({path_prefix: '/v1/chat', path_match_mode: 'prefix', model_name: 'm'})))).toBe(
			'/config/loadbalancer/hosturl/any/externalipaddress/192.0.2.10/port/8000/protocol/tcp?path_prefix=%2Fv1%2Fchat&path_match_mode=prefix&model_name=m',
		);
		expect(buildLBDeletePath(buildLBDeleteKey(rule({path_prefix: '/v1'})))).toBe(
			'/config/loadbalancer/hosturl/any/externalipaddress/192.0.2.10/port/8000/protocol/tcp?path_prefix=%2Fv1',
		);
	});

	it('reaches a host-less rule with a path match mode and no prefix through the any-host route', () => {
		expect(buildLBDeletePath(buildLBDeleteKey(rule({path_match_mode: 'exact'})))).toBe(
			'/config/loadbalancer/hosturl/any/externalipaddress/192.0.2.10/port/8000/protocol/tcp?path_match_mode=exact',
		);
		expect(buildLBDeletePath(buildLBDeleteKey(rule({path_match_mode: 'prefix'})))).toBe(
			'/config/loadbalancer/hosturl/any/externalipaddress/192.0.2.10/port/8000/protocol/tcp?path_match_mode=prefix',
		);
	});

	it('reaches a host-less rule with a path prefix and a port range through the any-host range route', () => {
		expect(buildLBDeletePath(buildLBDeleteKey(rule({path_prefix: '/v1', portMax: 8010})))).toBe(
			'/config/loadbalancer/hosturl/any/externalipaddress/192.0.2.10/port/8000/portmax/8010/protocol/tcp?path_prefix=%2Fv1',
		);
	});

	it('pin: keeps the route without a host for a rule with no host, no path member and no block', () => {
		for (const plain of [rule(), rule({block: 0}), rule({path_match_mode: 'disabled'})]) {
			expect(buildLBDeletePath(buildLBDeleteKey(plain))).toBe(
				'/config/loadbalancer/externalipaddress/192.0.2.10/port/8000/protocol/tcp',
			);
		}
		expect(buildLBDeletePath(buildLBDeleteKey(rule({portMax: 8010})))).toBe(
			'/config/loadbalancer/externalipaddress/192.0.2.10/port/8000/portmax/8010/protocol/tcp',
		);
	});

	// The block number is part of the key a rule is filed under.
	it('sends block for a rule that has one, on every route', () => {
		expect(buildLBDeletePath(buildLBDeleteKey(rule({block: 3})))).toBe(
			'/config/loadbalancer/externalipaddress/192.0.2.10/port/8000/protocol/tcp?block=3',
		);
		expect(buildLBDeletePath(buildLBDeleteKey(rule({block: 3, portMax: 8010, model_name: 'm'})))).toBe(
			'/config/loadbalancer/externalipaddress/192.0.2.10/port/8000/portmax/8010/protocol/tcp?model_name=m&block=3',
		);
		expect(buildLBDeletePath(buildLBDeleteKey(rule({block: 3, host: 'api.example.test', path_prefix: '/v1'})))).toBe(
			'/config/loadbalancer/hosturl/api.example.test/externalipaddress/192.0.2.10/port/8000/protocol/tcp?path_prefix=%2Fv1&block=3',
		);
		expect(buildLBDeletePath(buildLBDeleteKey(rule({block: 3, path_prefix: '/v1', portMax: 8010})))).toBe(
			'/config/loadbalancer/hosturl/any/externalipaddress/192.0.2.10/port/8000/portmax/8010/protocol/tcp?path_prefix=%2Fv1&block=3',
		);
	});

	it('encodes bracketed IPv6 without losing its brackets or colons after decoding', () => {
		const path = buildLBDeletePath(buildLBDeleteKey(rule({externalIP: '[2001:db8::10]', model_name: 'm'})));
		expect(path).toContain('/externalipaddress/%5B2001%3Adb8%3A%3A10%5D/');
		expect(decodeURIComponent(path.split('/externalipaddress/')[1].split('/port/')[0])).toBe('[2001:db8::10]');
	});
});

// The gateway's canonicalLBHost (gateway v0.9.9.2): ASCII A-Z only, because
// the data plane folds the request host the same way.
describe('host case fold', () => {
	it('folds ASCII capitals', () => {
		expect(foldHostCase('API.Example.COM')).toBe('api.example.com');
		expect(foldHostCase('*.Example.com')).toBe('*.example.com');
	});

	it('leaves every other character as it is, and the byte length with it', () => {
		for (const host of ['ÄPI.example', 'İ.example', 'ΑΒΓ.example', 'api.例え.jp', 'a-b_c.0']) {
			const folded = foldHostCase(host);
			expect(folded.replace(/[a-z]/g, '')).toBe(host.replace(/[A-Za-z]/g, ''));
			expect(new TextEncoder().encode(folded).length).toBe(new TextEncoder().encode(host).length);
		}
		expect(foldHostCase('İ')).toBe('İ');
		expect(foldHostCase('Ä')).toBe('Ä');
	});
});

// Selection, the lookup before a replace, the edit seed and the delete key
// all start from the read-back, which already carries the lower-case host.
describe('a rule written as API.Example.com and read back in lower case', () => {
	const readBack = rule({host: 'api.example.com', model_name: 'm'});

	it('keeps one row id across reads', () => {
		expect(lbRuleRowId(readBack)).toBe(lbRuleRowId(rule({host: 'api.example.com', model_name: 'm'})));
	});

	it('is deleted by its lower-case host', () => {
		expect(buildLBDeletePath(buildLBDeleteKey(readBack))).toBe(
			'/config/loadbalancer/hosturl/api.example.com/externalipaddress/192.0.2.10/port/8000/protocol/tcp?model_name=m',
		);
	});
});

// The key the gateway files a rule under (rules.go ruleKey): a create on the
// key of a listed rule replaces that rule. Name and id are not part of it.
describe('the gateway key of a rule', () => {
	const routed = (overrides: Partial<IServiceConfiguration['serviceArguments']> = {}) => rule({mode: 4, host: 'api.example', ...overrides});

	it('matches a rule that differs only by name', () => {
		expect(sameLBRuleKey(routed({name: 'a'}), routed({name: 'b'}))).toBe(true);
	});

	it('matches a rule that differs only by id', () => {
		expect(sameLBRuleKey(routed({id: 'id-a'}), routed({id: 'id-b'}))).toBe(true);
	});

	it('folds ASCII capitals of the host, and no other letter', () => {
		expect(sameLBRuleKey(routed({host: 'API.Example'}), routed({host: 'api.example'}))).toBe(true);
		expect(sameLBRuleKey(routed({host: 'Äpi.example'}), routed({host: 'äpi.example'}))).toBe(false);
	});

	it('counts the match mode "disabled" as no match mode', () => {
		expect(sameLBRuleKey(routed({path_prefix: '/v1', path_match_mode: 'disabled'}), routed({path_prefix: '/v1'}))).toBe(true);
	});

	it('tells a port range from the single port, and a range that ends at the port is the single port', () => {
		expect(sameLBRuleKey(routed({portMax: 8010}), routed())).toBe(false);
		expect(sameLBRuleKey(routed({portMax: 8000}), routed())).toBe(true);
	});

	it('ignores the case of the protocol', () => {
		expect(sameLBRuleKey(routed({protocol: 'TCP'}), routed({protocol: 'tcp'}))).toBe(true);
	});

	it('tells another host apart', () => {
		expect(sameLBRuleKey(routed({host: 'api.example'}), routed({host: 'other.example'}))).toBe(false);
	});

	it('tells another model apart', () => {
		expect(sameLBRuleKey(routed({model_name: 'llama'}), routed())).toBe(false);
	});

	it('tells another path prefix apart', () => {
		expect(sameLBRuleKey(routed({path_prefix: '/v1'}), routed({path_prefix: '/v2'}))).toBe(false);
	});

	it('tells another block apart, an absent block being block 0', () => {
		expect(sameLBRuleKey(routed({block: 1}), routed({block: 2}))).toBe(false);
		expect(sameLBRuleKey(routed({block: 1}), routed())).toBe(false);
		expect(sameLBRuleKey(routed({block: 0}), routed())).toBe(true);
	});

	// Plain loxilb keys the host as it was sent.
	it('tells hosts that differ only in ASCII case apart when the host is not folded', () => {
		expect(sameLBRuleKey(routed({host: 'API.Example'}), routed({host: 'api.example'}), {foldHost: false})).toBe(false);
		expect(sameLBRuleKey(routed({host: 'api.example'}), routed({host: 'api.example'}), {foldHost: false})).toBe(true);
	});
});
