import {beforeEach, describe, expect, it, vi} from 'vitest';
import {IServiceConfiguration} from 'types/load_balancer';
import {IInstance} from 'types/oam';
import {DELETE_INST, GET_INST, POST_INST} from '../fetcher/fetcher_inst';
import {query_get_load_balancer_config_all, query_get_load_balancer_config_by_id, request_create_load_balancer_config, request_delete_lb_by_full_key, withoutBackendKey} from './load_balancer';

vi.mock('../fetcher/fetcher_inst', () => ({
	DELETE_INST: vi.fn(),
	GET_INST: vi.fn(),
	PATCH_INST: vi.fn(),
	POST_INST: vi.fn(),
}));

const instance = {id: 1, name: 'gateway'} as IInstance;
const baseConfiguration = (): IServiceConfiguration => ({
	serviceArguments: {
		name: 'ai-rule',
		externalIP: '192.0.2.10',
		inactiveTimeOut: 0,
		port: 8000,
		protocol: 'tcp',
		mode: 4,
	},
	endpoints: [{endpointIP: '10.0.0.10', targetPort: 8000, weight: 1, state: '', counter: ''}],
	secondaryIPs: [],
	allowedSources: [],
});

describe('load-balancer AI wire boundary', () => {
	const post = vi.mocked(POST_INST);

	beforeEach(() => {
		post.mockReset();
		post.mockResolvedValue({code: 200, data: null, message: ''});
	});

	it.each(['connectionLimit', 'timeoutTcpInspect'] as const)('rejects invalid %s before the wire call', async field => {
		for (const value of [-1, 1.5, NaN, Infinity, 4294967296]) {
			const data = baseConfiguration();
			data.serviceArguments[field] = value;
			expect((await request_create_load_balancer_config(instance, data, 'inference-gateway')).status).toBe('invalid');
			expect(post).not.toHaveBeenCalled();
		}
	});

	it.each([0, 4294967295])('preserves listener boundary %i on the wire', async value => {
		const data = baseConfiguration();
		data.serviceArguments.connectionLimit = value;
		data.serviceArguments.timeoutTcpInspect = value;
		expect((await request_create_load_balancer_config(instance, data, 'inference-gateway')).status).toBe('confirmed');
		const payload = post.mock.calls[0][2] as IServiceConfiguration;
		expect(payload.serviceArguments.connectionLimit).toBe(value);
		expect(payload.serviceArguments.timeoutTcpInspect).toBe(value);
	});

	it('does not send a known-invalid engine/topology combination', async () => {
		const data = baseConfiguration();
		data.serviceArguments.kvEngineType = 'llamacpp';
		data.serviceArguments.kvExactMode = 3;
		data.serviceArguments.kvBlockSize = 32;

		const result = await request_create_load_balancer_config(instance, data, 'inference-gateway');

		expect(result.status).toBe('invalid');
		// Field detail is diagnostics-only under OpResult (never rendered raw).
		expect(result.rawDetail).toContain('llama.cpp');
		expect(post).not.toHaveBeenCalled();
	});

	it('preserves SGLang P/D rank fan-out and strips endpoint fields the engine does not use', async () => {
		const data = baseConfiguration();
		data.serviceArguments.kvEngineType = 'sglang';
		data.serviceArguments.pd_disagg_mode = true;
		data.serviceArguments.kvExactMode = 1;
		data.serviceArguments.kvBlockSize = 32;
		data.serviceArguments.pdBootstrapPort = 8998;
		data.serviceArguments.kvDpRankCount = 4;
		data.endpoints = [
			{...data.endpoints[0], ep_role: 1, nixl_port: 55555},
			{...data.endpoints[0], endpointIP: '10.0.0.11', ep_role: 2},
		];

		const result = await request_create_load_balancer_config(instance, data, 'inference-gateway');

		expect(result.status).toBe('confirmed');
		expect(post).toHaveBeenCalledOnce();
		const payload = post.mock.calls[0][2] as IServiceConfiguration;
		expect(payload.serviceArguments.pdBootstrapPort).toBe(8998);
		expect(payload.serviceArguments.kvDpRankCount).toBe(4);
		expect(payload.endpoints[0]).not.toHaveProperty('nixl_port');
	});

	it('keeps plain non-AI rules backward compatible despite materialized defaults', async () => {
		const data = baseConfiguration();
		data.serviceArguments.mode = 0;
		data.serviceArguments.kvEngineType = 'vllm';
		data.serviceArguments.kvBlockSize = 16;
		data.serviceArguments.kvZmqPort = 5557;
		data.serviceArguments.kvDpRankCount = 1;

		const result = await request_create_load_balancer_config(instance, data, 'inference-gateway');

		expect(result.status).toBe('confirmed');
		const payload = post.mock.calls[0][2] as IServiceConfiguration;
		expect(payload.serviceArguments).not.toHaveProperty('kvEngineType');
		expect(payload.serviceArguments).not.toHaveProperty('kvBlockSize');
	});

	it('keeps absent, disabled and required API-key policies distinct on the wire', async () => {
		for (const policy of [undefined, 'disabled', 'required', 'jwt', 'apikey-or-jwt'] as const) {
			post.mockClear();
			const data = baseConfiguration();
			data.serviceArguments.api_key_auth = policy;
			if (policy === 'jwt' || policy === 'apikey-or-jwt') data.serviceArguments.jwt_auth_profile = 'configured-test-profile';

			await request_create_load_balancer_config(instance, data, 'inference-gateway');
			const payload = post.mock.calls[0][2] as IServiceConfiguration;
			if (policy === undefined) expect(payload.serviceArguments).not.toHaveProperty('api_key_auth');
			else expect(payload.serviceArguments.api_key_auth).toBe(policy);
		}
	});

	it('strips IGW auth and AI state before validating or sending to loxilb OSS', async () => {
		const data = baseConfiguration();
		data.serviceArguments.api_key_auth = 'required';
		data.serviceArguments.kvEngineType = 'llamacpp';
		data.serviceArguments.kvExactMode = 3;
		data.serviceArguments.kvBlockSize = 32;
		data.endpoints[0].ep_role = 1;
		data.endpoints[0].nixl_port = 5601;

		const result = await request_create_load_balancer_config(instance, data, 'loxilb');

		expect(result.status).toBe('confirmed');
		const payload = post.mock.calls[0][2] as IServiceConfiguration;
		expect(payload.serviceArguments).not.toHaveProperty('api_key_auth');
		expect(payload.serviceArguments).not.toHaveProperty('kvEngineType');
		expect(payload.serviceArguments).not.toHaveProperty('kvExactMode');
		expect(payload.serviceArguments).not.toHaveProperty('kvBlockSize');
		expect(payload.endpoints[0]).not.toHaveProperty('ep_role');
		expect(payload.endpoints[0]).not.toHaveProperty('nixl_port');
	});

	// An explicit false is the operator switching the breaker OFF on a rule the
	// gateway would otherwise default it ON for; it must survive every cleaner
	// between the form and the wire.
	it('posts an explicit circuit-breaker false to the gateway and never to loxilb OSS', async () => {
		const data = baseConfiguration();
		data.serviceArguments.cb_enable = false;

		await request_create_load_balancer_config(instance, data, 'inference-gateway');
		expect((post.mock.calls[0][2] as IServiceConfiguration).serviceArguments.cb_enable).toBe(false);

		await request_create_load_balancer_config(instance, data, 'loxilb');
		expect((post.mock.calls[1][2] as IServiceConfiguration).serviceArguments).not.toHaveProperty('cb_enable');
	});
});

describe('load-balancer full-key delete boundary', () => {
	const del = vi.mocked(DELETE_INST);

	beforeEach(() => {
		del.mockReset();
		del.mockResolvedValue({code: 204, data: null, message: ''});
	});

	it('sends model_name for a model-keyed non-host rule', async () => {
		const data = baseConfiguration();
		data.serviceArguments.name = '';
		data.serviceArguments.model_name = 'meta/llama 3';

		expect((await request_delete_lb_by_full_key(instance, data)).status).toBe('confirmed');
		expect(del).toHaveBeenCalledWith(
			instance,
			'/config/loadbalancer/externalipaddress/192.0.2.10/port/8000/protocol/tcp?model_name=meta%2Fllama+3',
		);
	});

	it('selects the host/range route and preserves path qualifiers', async () => {
		const data = baseConfiguration();
		Object.assign(data.serviceArguments, {
			name: '',
			host: 'api.example.test',
			portMax: 8010,
			path_prefix: '/v1/chat',
			path_match_mode: 'prefix',
			model_name: 'llama-3',
		});

		await request_delete_lb_by_full_key(instance, data);
		expect(del).toHaveBeenCalledWith(
			instance,
			'/config/loadbalancer/hosturl/api.example.test/externalipaddress/192.0.2.10/port/8000/portmax/8010/protocol/tcp?path_prefix=%2Fv1%2Fchat&path_match_mode=prefix&model_name=llama-3',
		);
	});

	it('deletes a host-less rule with a path prefix by the any-host route with its path members', async () => {
		const data = baseConfiguration();
		Object.assign(data.serviceArguments, {name: '', path_prefix: '/v1/chat', path_match_mode: 'prefix'});

		await request_delete_lb_by_full_key(instance, data);
		expect(del).toHaveBeenCalledWith(
			instance,
			'/config/loadbalancer/hosturl/any/externalipaddress/192.0.2.10/port/8000/protocol/tcp?path_prefix=%2Fv1%2Fchat&path_match_mode=prefix',
		);
	});
});

// A gateway may return an inline backend private key on every rule read. The
// rule list lives in the query cache, which is written to browser storage, so
// the key must be gone before the read returns.
describe('load-balancer read: backend client private key', () => {
	const get = vi.mocked(GET_INST);
	// A plain stand-in: the repository's gates refuse anything that looks like
	// key material or a secret, test fixtures included.
	const INLINE = 'stand-in for inline key data';
	const backend = {verify_server_cert: true, backend_ca_path: '/etc/ca.pem', client_cert_path: '/etc/c.pem', client_key_path: '/etc/c.key', client_cert_data: 'Y2VydA=='};
	const ruleWith = (mtls_backend?: Record<string, unknown>): IServiceConfiguration => {
		const rule = baseConfiguration();
		return mtls_backend === undefined ? rule : {...rule, serviceArguments: {...rule.serviceArguments, mtls_backend} as IServiceConfiguration['serviceArguments']};
	};

	beforeEach(() => {
		get.mockReset();
	});

	it('never returns the key from the rule list, on any rule', async () => {
		get.mockResolvedValue({code: 200, message: '', data: {lbAttr: [ruleWith(), ruleWith({...backend, client_key_data: INLINE}), ruleWith({client_key_data: INLINE})]}} as never);
		const rules = await query_get_load_balancer_config_all(instance);
		expect(rules).toHaveLength(3);
		expect(JSON.stringify(rules)).not.toContain(INLINE);
		expect(JSON.stringify(rules)).not.toContain('client_key_data');
	});

	it('keeps everything else as read', () => {
		const read = ruleWith({...backend, client_key_data: INLINE});
		const kept = withoutBackendKey(read);
		expect((kept.serviceArguments as {mtls_backend?: unknown}).mtls_backend).toEqual(backend);
		expect({...kept, serviceArguments: {...kept.serviceArguments, mtls_backend: undefined}}).toEqual({...read, serviceArguments: {...read.serviceArguments, mtls_backend: undefined}});
		// The response object itself is not modified.
		expect((read.serviceArguments as {mtls_backend?: {client_key_data?: string}}).mtls_backend?.client_key_data).toBe(INLINE);
	});

	it('returns a rule without the key untouched', () => {
		const plain = ruleWith();
		const noKey = ruleWith(backend);
		expect(withoutBackendKey(plain)).toBe(plain);
		expect(withoutBackendKey(noKey)).toBe(noKey);
	});

	it('drops an empty key field too, so the name never reaches the cache', () => {
		const kept = withoutBackendKey(ruleWith({...backend, client_key_data: ''}));
		expect((kept.serviceArguments as {mtls_backend?: unknown}).mtls_backend).toEqual(backend);
		expect(JSON.stringify(kept)).not.toContain('client_key_data');
	});
});

describe('one rule by its gateway ID', () => {
	const get = vi.mocked(GET_INST);

	beforeEach(() => {
		get.mockReset();
	});

	it('reads the rule from the by-ID path, with the ID encoded', async () => {
		const rule = {...baseConfiguration(), serviceArguments: {...baseConfiguration().serviceArguments, id: 'lb 1'}};
		get.mockResolvedValue({code: 200, data: rule, message: ''});
		expect(await query_get_load_balancer_config_by_id(instance, 'lb 1')).toEqual(rule);
		expect(get).toHaveBeenCalledWith(instance, '/config/loadbalancer/id/lb%201');
	});

	it('drops a backend client key the gateway should not have served, as the list read does', async () => {
		const rule = baseConfiguration();
		(rule.serviceArguments as any).mtls_backend = {client_cert_id: 'c1', client_key_data: 'not-for-the-ui'};
		get.mockResolvedValue({code: 200, data: rule, message: ''});
		const got = await query_get_load_balancer_config_by_id(instance, 'lb-1');
		expect((got?.serviceArguments as any).mtls_backend).toEqual({client_cert_id: 'c1'});
	});

	it('answers null for a rule the gateway does not hold', async () => {
		get.mockResolvedValue({code: 404, data: {code: 404, message: 'Resource not found'}, message: 'Not Found'});
		expect(await query_get_load_balancer_config_by_id(instance, 'gone')).toBeNull();
	});

	it('throws for any other refusal and for a body that is not a rule', async () => {
		get.mockResolvedValue({code: 503, data: {code: 503, message: 'store unavailable'}, message: ''});
		await expect(query_get_load_balancer_config_by_id(instance, 'lb-1')).rejects.toThrow();
		get.mockResolvedValue({code: 200, data: [], message: ''});
		await expect(query_get_load_balancer_config_by_id(instance, 'lb-1')).rejects.toThrow();
	});

	it('sends nothing for an ID that cannot be a path segment', async () => {
		for (const id of ['', 'a/b', 'a?b', 'a#b']) await expect(query_get_load_balancer_config_by_id(instance, id)).rejects.toThrow();
		expect(get).not.toHaveBeenCalled();
	});
});
