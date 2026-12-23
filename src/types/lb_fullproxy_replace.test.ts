import {describe, expect, it} from 'vitest';
import {buildFullproxyReplaceBody, changedFullproxyIdentity, FULLPROXY_IN_PLACE_FIELDS, fullproxyReplaceableChanges, FullproxyChangeSet, planFullproxyReplace} from './lb_fullproxy_replace';
import {buildLBCreateBody} from 'connector/instance/load_balancer';
import {LB_FIELD_CONFIRMATION} from 'hooks/query/lbRuleApplied';
import {IServiceConfiguration} from './load_balancer';

const change = (over: Partial<FullproxyChangeSet> = {}): FullproxyChangeSet => ({
	changedArguments: [],
	endpointsChanged: false,
	secondaryChanged: false,
	allowedChanged: false,
	selectors: [0, 0],
	...over,
});

describe('what a fullproxy replace does to the running rule', () => {
	it('is nothing when nothing changed', () => {
		expect(planFullproxyReplace(change())).toEqual({kind: 'none'});
	});

	it('applies in place when only the admission gate, half-close or backend TLS changed', () => {
		const plan = planFullproxyReplace(change({changedArguments: ['fc_max_outstanding', 'half_close_mode', 'backend_ca_cert_id', 'mtls_backend']}));
		expect(plan.kind).toBe('apply');
	});

	// The gateway takes the in-place road only when NOTHING else changed.
	it('builds the endpoint pool again as soon as one other field rides along', () => {
		expect(planFullproxyReplace(change({changedArguments: ['fc_max_outstanding', 'max_stream_duration_sec']})).kind).toBe('recreate');
		expect(planFullproxyReplace(change({changedArguments: ['backend_protocol']})).kind).toBe('recreate');
		expect(planFullproxyReplace(change({changedArguments: ['api_key_auth', 'jwt_auth_profile']})).kind).toBe('recreate');
	});

	it('builds the endpoint pool again for an endpoint or allowed-source change, even alongside an in-place field', () => {
		expect(planFullproxyReplace(change({endpointsChanged: true})).kind).toBe('recreate');
		expect(planFullproxyReplace(change({allowedChanged: true})).kind).toBe('recreate');
		expect(planFullproxyReplace(change({changedArguments: ['fc_mode'], endpointsChanged: true})).kind).toBe('recreate');
	});

	it('names every changed field, lists included', () => {
		expect(planFullproxyReplace(change({changedArguments: ['backend_protocol'], endpointsChanged: true, allowedChanged: true}))).toEqual({
			kind: 'recreate',
			fields: ['serviceArguments.backend_protocol', 'endpoints', 'allowedSources'],
		});
	});

	it('does not announce a re-creation for a consistent-hash rule, before or after the edit', () => {
		expect(planFullproxyReplace(change({endpointsChanged: true, selectors: [8, 8]})).kind).toBe('apply');
		expect(planFullproxyReplace(change({changedArguments: ['sel'], selectors: [0, 10]})).kind).toBe('apply');
	});

	describe('changes the gateway cannot make on an existing rule', () => {
		it('refuses a secondary IP change before anything else', () => {
			expect(planFullproxyReplace(change({changedArguments: ['name'], secondaryChanged: true}))).toMatchObject({kind: 'refused', reason: 'secondary-ips'});
		});
	});

	describe('changes the gateway makes by building the endpoint pool again', () => {
		// The gateway assigns the name on a replace; the form does not offer the
		// field on an existing rule, and a name that arrives is not held back.
		it('carries a new name', () => {
			expect(planFullproxyReplace(change({changedArguments: ['name']}))).toEqual({kind: 'recreate', fields: ['serviceArguments.name']});
		});

		it('changes frontend mTLS, alone or with something else', () => {
			expect(planFullproxyReplace(change({changedArguments: ['mtls_frontend']}))).toEqual({kind: 'recreate', fields: ['serviceArguments.mtls_frontend']});
			expect(planFullproxyReplace(change({changedArguments: ['mtls_frontend', 'backend_protocol']})).kind).toBe('recreate');
		});
	});

	// The gateway's in-place group at the supported floor (rules.go:4935-4945)
	// holds these three as well.
	it('applies a change of no_endpoint_status alone in place (rules.go:4942)', () => {
		expect(planFullproxyReplace(change({changedArguments: ['no_endpoint_status']})).kind).toBe('apply');
	});

	it('applies a change of ai_default_reservation alone in place (rules.go:4940)', () => {
		expect(planFullproxyReplace(change({changedArguments: ['ai_default_reservation']})).kind).toBe('apply');
	});

	it('applies a change of ai_objective_strict alone in place (rules.go:4941)', () => {
		expect(planFullproxyReplace(change({changedArguments: ['ai_objective_strict']})).kind).toBe('apply');
	});

	// Emptying or refilling a rule that may stand with no endpoints is taken
	// in place when nothing else that rebuilds the pool rides along
	// (rules.go:5008-5009, :5023): the in-place fields may, the backend TLS
	// policy, the allowed sources and every other field may not.
	describe('a list that goes from no endpoints to some, or from some to none', () => {
		it('alone is applied in place', () => {
			expect(planFullproxyReplace(change({endpointsChanged: true, zeroEndpointEdge: true})).kind).toBe('apply');
		});

		it.each(['no_endpoint_status', 'fc_max_queue_depth', 'half_close_mode', 'ai_objective_strict'])('with %s is applied in place', field => {
			expect(planFullproxyReplace(change({changedArguments: [field], endpointsChanged: true, zeroEndpointEdge: true})).kind).toBe('apply');
		});

		it.each(['backend_ca_cert_id', 'backend_client_cert_id', 'backend_tls_server_name', 'mtls_backend'])('pin: with the backend TLS field %s builds the pool again', field => {
			expect(planFullproxyReplace(change({changedArguments: [field], endpointsChanged: true, zeroEndpointEdge: true})).kind).toBe('recreate');
		});

		it('pin: with an allowed-source change builds the pool again', () => {
			expect(planFullproxyReplace(change({endpointsChanged: true, zeroEndpointEdge: true, allowedChanged: true})).kind).toBe('recreate');
		});

		it('pin: with any other field builds the pool again', () => {
			expect(planFullproxyReplace(change({changedArguments: ['probetype'], endpointsChanged: true, zeroEndpointEdge: true})).kind).toBe('recreate');
		});

		it('names the endpoints among the fields', () => {
			expect(planFullproxyReplace(change({changedArguments: ['no_endpoint_status'], endpointsChanged: true, zeroEndpointEdge: true}))).toEqual({
				kind: 'apply',
				fields: ['serviceArguments.no_endpoint_status', 'endpoints'],
			});
		});
	});

	it('pin: an endpoint change that keeps some endpoints builds the pool again', () => {
		expect(planFullproxyReplace(change({endpointsChanged: true, zeroEndpointEdge: false})).kind).toBe('recreate');
	});

	// A field renamed in the contract would silently stop matching and turn an
	// in-place change into an announced re-creation.
	it('lists only fields the gateway contract declares', () => {
		for (const field of FULLPROXY_IN_PLACE_FIELDS) expect(Object.keys(LB_FIELD_CONFIRMATION), field).toContain(field);
	});
});

describe('which fullproxy rule an edit names', () => {
	const original = {externalIP: '10.0.0.1', port: 8443, protocol: 'tcp', host: 'a.example', path_prefix: '/v1', path_match_mode: 'prefix', model_name: 'm1'} as const;

	it('is the same rule when nothing in the identity moved', () => {
		expect(changedFullproxyIdentity({...original}, original)).toEqual([]);
	});

	it('is another rule when the host, path, match mode or model changed', () => {
		expect(changedFullproxyIdentity({...original, host: 'b.example'}, original)).toEqual(['host']);
		expect(changedFullproxyIdentity({...original, path_prefix: '/v2'}, original)).toEqual(['path_prefix']);
		expect(changedFullproxyIdentity({...original, path_match_mode: 'exact'}, original)).toEqual(['path_match_mode']);
		expect(changedFullproxyIdentity({...original, model_name: 'm2'}, original)).toEqual(['model_name']);
	});

	// The form materialises these over a read-back that omits them.
	it('does not take a form default over an absent field for a change', () => {
		const bare = {externalIP: '10.0.0.1', port: 8443, protocol: 'tcp'} as const;
		expect(changedFullproxyIdentity({...bare, host: '', path_prefix: '', path_match_mode: 'disabled', model_name: '', portMax: 0, protocol: 'TCP'}, bare)).toEqual([]);
		expect(changedFullproxyIdentity({...bare, portMax: 8443}, bare)).toEqual([]);
	});

	it('takes a port range that reaches past the port for a change', () => {
		expect(changedFullproxyIdentity({externalIP: '10.0.0.1', port: 8443, portMax: 8450, protocol: 'tcp'}, {externalIP: '10.0.0.1', port: 8443, protocol: 'tcp'})).toEqual(['portMax']);
	});
});

describe('the body of a fullproxy replace', () => {
	const fresh = {
		serviceArguments: {
			id: 'abc',
			managed: true,
			name: 'svc',
			externalIP: '10.0.0.1',
			port: 8443,
			protocol: 'tcp',
			mode: 4,
			security: 1,
			egress: false,
			max_stream_duration_sec: 600,
			api_key_auth: 'required',
			fc_effective: {mode: 'enforce'},
			half_close_effective: {mode: 'off', source: 'default'},
			backend_tls_effective: {status: 'applied'},
		},
		endpoints: [{endpointIP: '10.0.1.1', targetPort: 8000, weight: 1, state: 'active', counter: '0:0', ep_role: 1}],
		secondaryIPs: null,
		allowedSources: [{prefix: '10.9.0.0/16'}],
	} as unknown as IServiceConfiguration;

	// The replace clears what it leaves out: a field the operator never
	// touched has to travel, at the value the gateway holds now.
	it('carries every stored field, with only the changed ones replaced', () => {
		const body = buildFullproxyReplaceBody(fresh, {argumentsPatch: {max_stream_duration_sec: 900} as any});
		expect(body.serviceArguments).toMatchObject({name: 'svc', api_key_auth: 'required', max_stream_duration_sec: 900, security: 1, egress: false});
		expect(body.allowedSources).toEqual([{prefix: '10.9.0.0/16'}]);
		expect(body.secondaryIPs).toEqual([]);
	});

	it('keeps an Endpoint Picker declaration the form does not show', () => {
		// A replace clears what the body leaves out, so dropping these would turn
		// an unrelated edit into removing the picker from the rule.
		const epp = {eppEndpoint: 'picker.example:9002', eppFailureMode: 'FailOpen', eppTimeoutMs: 1500, eppPlaintext: true};
		const withPicker = {...fresh, serviceArguments: {...fresh.serviceArguments, ...epp}} as IServiceConfiguration;
		expect(buildFullproxyReplaceBody(withPicker, {argumentsPatch: {max_stream_duration_sec: 900} as any}).serviceArguments).toMatchObject(epp);
	});

	it('leaves out what the gateway derives or observes', () => {
		const args = buildFullproxyReplaceBody(fresh, {argumentsPatch: {}}).serviceArguments as unknown as Record<string, unknown>;
		for (const field of ['id', 'managed', 'fc_effective', 'half_close_effective', 'backend_tls_effective']) expect(args, field).not.toHaveProperty(field);
	});

	it('keeps the stored endpoints without their observed state when the operator left them alone', () => {
		expect(buildFullproxyReplaceBody(fresh, {argumentsPatch: {}}).endpoints).toEqual([{endpointIP: '10.0.1.1', targetPort: 8000, weight: 1, ep_role: 1}]);
	});

	it('sends the edited lists as edited', () => {
		const endpoints = [{endpointIP: '10.0.1.2', targetPort: 8000, weight: 3}] as any;
		const body = buildFullproxyReplaceBody(fresh, {argumentsPatch: {}, endpoints, allowedSources: []});
		expect(body.endpoints).toBe(endpoints);
		expect(body.allowedSources).toEqual([]);
	});
});

// On a replace the gateway keeps an admission value the body leaves out, so
// an omission cannot carry "the operator cleared this".
describe('a blanked admission field on a replace', () => {
	it('sends a selector returned to the gateway default as inherit', () => {
		expect(fullproxyReplaceableChanges({fc_mode: undefined, fc_adaptive: '', fc_expose_headers: undefined})).toEqual({
			fc_mode: 'inherit',
			fc_adaptive: 'inherit',
			fc_expose_headers: 'inherit',
		});
	});

	it('drops a blanked number: it is no change, and never becomes a 0', () => {
		const changes = fullproxyReplaceableChanges({fc_max_outstanding: undefined, fc_max_queue_depth: ''});
		expect(changes).toEqual({});
		expect(Object.keys(changes)).toEqual([]);
	});

	it('keeps every value the operator gave, an explicit 0 included', () => {
		expect(fullproxyReplaceableChanges({fc_max_outstanding: 0, fc_mode: 'off', fc_max_queue_depth: 8})).toEqual({fc_max_outstanding: 0, fc_mode: 'off', fc_max_queue_depth: 8});
	});

	it('leaves a blank on any other field as the form gave it', () => {
		const changes = fullproxyReplaceableChanges({host: '', model_name: undefined, half_close_mode: undefined});
		expect(Object.keys(changes).sort()).toEqual(['half_close_mode', 'host', 'model_name']);
		expect(changes.host).toBe('');
	});
});

// A rule may carry arguments the form has no control for, set through the API
// or the CLI. A replace clears what its body leaves out, so an edit of another
// field has to carry them as they were read.
describe('arguments the form has no control for, on an edit of another field', () => {
	const stored = {forwarded_for: true, prefix_affinity_mode: 'radix', prefix_affinity_match_pct: 35, prefix_affinity_balance_abs: 5};
	const verifying = {client_cert_mode: 'required', client_ca_cert_id: 'client-ca', require_client_cn: false};
	const read = (mtls_frontend: Record<string, unknown>): IServiceConfiguration =>
		({
			serviceArguments: {
				id: 'abc',
				name: 'chat',
				externalIP: '203.0.113.75',
				port: 8443,
				protocol: 'tcp',
				mode: 4,
				security: 1,
				sel: 2,
				sse_mode: true,
				fc_mode: 'observe',
				backend_protocol: 'http1',
				max_stream_duration_sec: 600,
				...stored,
				mtls_frontend,
				frontend_tls_effective: {status: 'applied', client_cert_mode: mtls_frontend.client_cert_mode},
			},
			endpoints: [{endpointIP: '10.0.1.1', targetPort: 8000, weight: 1, state: 'active', counter: '0:0'}],
			secondaryIPs: null,
			allowedSources: null,
		}) as unknown as IServiceConfiguration;
	const wire = (rule: IServiceConfiguration) => buildLBCreateBody(rule, 'inference-gateway').serviceArguments as unknown as Record<string, unknown>;
	const replaced = (fresh: IServiceConfiguration) => wire(buildFullproxyReplaceBody(fresh, {argumentsPatch: {max_stream_duration_sec: 900} as any}));

	it('keeps forwarded_for and the three prefix affinity arguments on a replace', () => {
		expect(replaced(read(verifying))).toMatchObject({...stored, max_stream_duration_sec: 900});
	});

	it('keeps the client CA certificate ID of frontend mTLS that verifies', () => {
		expect(replaced(read(verifying)).mtls_frontend).toEqual(verifying);
	});

	// What the code does today, not a wish. The form's mode select defaults to
	// `disabled`, so the serializer leaves out a frontend mTLS object in that
	// mode, and a replace stores what its body carries. Under `disabled` the
	// gateway verifies no client certificate, so no verification is lost; the
	// stored members are. The replace then differs from the stored object,
	// which the gateway takes as a change that creates the rule's endpoint
	// pool again, and the dialog gives no warning of it (recorded in
	// api-spec/KNOWN_CONTRACT_GAPS.json).
	it('does not send a disabled frontend mTLS object, its client CA certificate ID with it', () => {
		const off = {client_cert_mode: 'disabled', client_ca_cert_id: 'client-ca', require_client_cn: false};
		expect(replaced(read(off))).not.toHaveProperty('mtls_frontend');
	});

	// An edit that changes the rule's key is sent as a create built from the
	// form's state, which was seeded with the rule as read.
	it('keeps them on a create from a form seeded with the rule as read', () => {
		const sent = wire(read(verifying));
		expect(sent).toMatchObject(stored);
		expect(sent.mtls_frontend).toEqual(verifying);
	});

	it('does not send frontend_tls_effective back, on a replace or on such a create', () => {
		expect(replaced(read(verifying))).not.toHaveProperty('frontend_tls_effective');
		expect(wire(read(verifying))).not.toHaveProperty('frontend_tls_effective');
	});
});
