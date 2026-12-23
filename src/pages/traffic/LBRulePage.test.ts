import {describe, expect, it} from 'vitest';
import {lbServiceArgumentsPatch, ruleStillAsSelected, selectLBEditStrategy} from './LBRulePage';
import {buildLBCreateBody} from 'connector/instance/load_balancer';
import {buildFullproxyReplaceBody, planFullproxyReplace} from 'types/lb_fullproxy_replace';
import {lbRuleRowId} from 'types/lb_identity';
import {IServiceConfiguration} from 'types/load_balancer';

describe('selectLBEditStrategy', () => {
	it('replaces a same-key fullproxy rule on the gateway instead of selecting the L4 merge PATCH route', () => {
		expect(
			selectLBEditStrategy({
				keyChanged: false,
				hasCompositeKey: true,
				mode: 4,
				canMergePatch: true,
			}),
		).toBe('replace-fullproxy');
	});

	// Upstream loxilb has no replace for a fullproxy rule, and a client-side
	// delete + create would interrupt traffic without saying so.
	it('still blocks a same-key fullproxy edit where the gateway replace is not available', () => {
		expect(selectLBEditStrategy({keyChanged: false, hasCompositeKey: true, mode: 4, canMergePatch: false})).toBe('block-fullproxy');
	});

	it('preserves merge PATCH for ordinary L4 edits when the capability is available', () => {
		expect(
			selectLBEditStrategy({
				keyChanged: false,
				hasCompositeKey: true,
				mode: 1,
				canMergePatch: true,
			}),
		).toBe('merge-patch');
	});

	it('preserves create-new-rule behavior for composite-key changes, including fullproxy', () => {
		expect(
			selectLBEditStrategy({
				keyChanged: true,
				hasCompositeKey: true,
				mode: 4,
				canMergePatch: true,
			}),
		).toBe('create');
	});
});

describe('lbServiceArgumentsPatch', () => {
	// A read-back from a newer gateway carries keys this UI does not model
	// (fc_effective with live counters, a future field). The form copies them
	// through unchanged, so they must not reach the PATCH body: the gateway's
	// restricted overlay would ignore them at best, and a widened patch is what
	// escalates an L4 edit on loxilb into delete + re-create.
	const readBack = {
		name: 'web',
		externalIP: '192.0.2.10',
		port: 80,
		protocol: 'tcp',
		inactiveTimeOut: 30,
		fc_effective: {mode: 'observe', inflight: 3, queued: 0, source: {max_outstanding: 'env'}},
		future_field: 'kept',
	};

	it('sends only the edited field when unknown read-back keys are carried through', () => {
		const edited = {...readBack, fc_effective: {...readBack.fc_effective}, inactiveTimeOut: 60};
		expect(lbServiceArgumentsPatch(edited, readBack)).toEqual({inactiveTimeOut: 60});
	});

	it('sends nothing when the form only echoes the read-back', () => {
		expect(lbServiceArgumentsPatch({...readBack}, readBack)).toEqual({});
	});

	it('never sends an immutable field, even when it differs', () => {
		expect(lbServiceArgumentsPatch({...readBack, mode: 4, security: 1, port: 81}, readBack)).toEqual({});
	});

	it('treats zero values and form defaults over an absent read-back field as no change', () => {
		const edited = {...readBack, probeTimeout: 1800, backend_protocol: 'http1', sel: 0, monitor: false, probetype: ''};
		expect(lbServiceArgumentsPatch(edited, readBack)).toEqual({});
	});

	it('treats the mTLS dropdown default over an absent read-back as no change, but not a real mode', () => {
		const disabled = {client_cert_mode: 'disabled', ca_pem: '', verify_depth: 0};
		expect(lbServiceArgumentsPatch({...readBack, mtls_frontend: disabled}, readBack)).toEqual({});
		const required = {client_cert_mode: 'required', ca_pem: 'PEM', verify_depth: 0};
		expect(lbServiceArgumentsPatch({...readBack, mtls_frontend: required}, readBack)).toEqual({mtls_frontend: required});
	});

	// A disabled object over a rule read without one is not sent, whatever
	// else the operator left in it, so it is no change either.
	it('treats a disabled or mode-less frontend mTLS object over an absent read-back as no change, whatever else it holds', () => {
		expect(lbServiceArgumentsPatch({...readBack, mtls_frontend: {client_cert_mode: 'disabled', client_ca_path: '/opt/loxilb/cert/ca.crt'}}, readBack)).toEqual({});
		expect(lbServiceArgumentsPatch({...readBack, mtls_frontend: {client_ca_path: '/opt/loxilb/cert/ca.crt'}}, readBack)).toEqual({});
	});

	describe('a fullproxy rule read with a disabled frontend mTLS object', () => {
		const plan = (patch: Record<string, unknown>) =>
			planFullproxyReplace({changedArguments: Object.keys(patch), endpointsChanged: false, secondaryChanged: false, allowedChanged: false, selectors: [2, 2]}).kind;
		const stored = (mtls_frontend: Record<string, unknown>) => ({
			...readBack,
			mode: 4,
			security: 1,
			sel: 2,
			sse_mode: true,
			fc_mode: 'observe',
			fc_max_outstanding: 64,
			backend_protocol: 'http1',
			mtls_frontend,
		});

		// The mode select leaves a mode that is set alone, so the form carries
		// the object as it was read (the gateway returns both switches).
		it('names no frontend mTLS change when another field is edited, so an admission change alone is planned in place', () => {
			const read = stored({client_cert_mode: 'disabled', require_client_cn: false});
			const patch = lbServiceArgumentsPatch({...read, mtls_frontend: {...read.mtls_frontend}, fc_max_outstanding: 32}, read);
			expect(patch).toEqual({fc_max_outstanding: 32});
			expect(plan(patch)).toBe('apply');
		});

		// A rule stored without a mode reads back with an empty one, and the
		// mode select fills an empty mode with `disabled`. That is a change of
		// the stored object: the plan announces a rebuild and the request
		// carries the object, so the gateway rebuilds as announced.
		it('names the object when the mode select fills an empty stored mode, and sends it: plan and request both say rebuild', () => {
			const read = stored({client_cert_mode: '', require_client_cn: false});
			const filled = {client_cert_mode: 'disabled', require_client_cn: false};
			const patch = lbServiceArgumentsPatch({...read, mtls_frontend: filled}, read);
			expect(patch).toEqual({mtls_frontend: filled});
			expect(plan(patch)).toBe('recreate');
			const fresh = {serviceArguments: read, endpoints: [{endpointIP: '10.0.1.1', targetPort: 8000, weight: 1}], secondaryIPs: null, allowedSources: null} as unknown as IServiceConfiguration;
			const body = buildLBCreateBody(buildFullproxyReplaceBody(fresh, {argumentsPatch: patch}), 'inference-gateway', {keepFrontendMtls: true});
			expect((body.serviceArguments as unknown as Record<string, unknown>).mtls_frontend).toEqual(filled);
		});
	});

	// A mode-4 edit that keeps the key is a replace built from this diff — so
	// an fc_* change must appear in it, and the read-back's fc_effective (live
	// counters) must not.
	it('names an admission change on a fullproxy rule, and never the read-only fc_effective', () => {
		const ai = {...readBack, mode: 4, sse_mode: true, fc_mode: 'observe', fc_max_outstanding: 64};
		expect(lbServiceArgumentsPatch({...ai, fc_effective: {...readBack.fc_effective}, fc_max_outstanding: 32}, ai)).toEqual({fc_max_outstanding: 32});
		expect(selectLBEditStrategy({keyChanged: false, hasCompositeKey: true, mode: 4, canMergePatch: true})).toBe('replace-fullproxy');
	});

	it('does not count a cleared admission field over an absent read-back as a change', () => {
		const ai = {...readBack, mode: 4, sse_mode: true};
		expect(lbServiceArgumentsPatch({...ai, fc_max_outstanding: undefined, fc_mode: undefined}, ai)).toEqual({});
	});

	// Arguments the form has no control for ride in its state as they were
	// read, so an edit of another field names none of them.
	it('names none of the arguments the form has no control for when another field is edited', () => {
		const carried = {
			...readBack,
			mode: 4,
			security: 1,
			forwarded_for: true,
			prefix_affinity_mode: 'radix',
			prefix_affinity_match_pct: 35,
			prefix_affinity_balance_abs: 5,
			mtls_frontend: {client_cert_mode: 'required', client_ca_cert_id: 'client-ca'},
			frontend_tls_effective: {status: 'applied', client_cert_mode: 'required'},
		};
		const edited = {...carried, mtls_frontend: {...carried.mtls_frontend}, frontend_tls_effective: {...carried.frontend_tls_effective}, inactiveTimeOut: 60};
		expect(lbServiceArgumentsPatch(edited, carried)).toEqual({inactiveTimeOut: 60});
	});

	it('sends a form default when the read-back holds a different value', () => {
		expect(lbServiceArgumentsPatch({...readBack, probeTimeout: 1800}, {...readBack, probeTimeout: 60})).toEqual({probeTimeout: 1800});
	});
});

describe('LB page selection identity', () => {
	const make = (model_name?: string): IServiceConfiguration => ({
		serviceArguments: {
			name: '',
			externalIP: '192.0.2.10',
			inactiveTimeOut: 0,
			port: 8000,
			protocol: 'tcp',
			...(model_name ? {model_name} : {}),
		},
		endpoints: [],
		secondaryIPs: [],
		allowedSources: [],
	});

	it('keeps model-less and model-keyed peers independently selectable', () => {
		const modelLess = make();
		const modelNamed = make('llama-3');
		const rows = [modelLess, modelNamed];

		const selected = rows.find(row => lbRuleRowId(row) === lbRuleRowId(modelNamed));
		expect(selected).toBe(modelNamed);
		expect(lbRuleRowId(modelLess)).not.toBe(lbRuleRowId(modelNamed));
	});
});

// After a write that did not confirm, the edit form is kept only while the
// rule reads back as it was selected. The selected row and the read-back are
// the same gateway answer here, shaped the way the gateway serializes a rule:
// zeros left out, null lists, read-only members, endpoint state and counters.
describe('ruleStillAsSelected', () => {
	const ep = (endpointIP: string, weight: number) => ({endpointIP, targetPort: 8000, weight, state: 'active', counter: '4:400', backup: false});
	const served = (args: Record<string, unknown> = {}, rest: Record<string, unknown> = {}) =>
		({
			serviceArguments: {
				id: '0b6c1f0e-1111-4222-8333-444455556666',
				managed: true,
				adminStateUp: true,
				externalIP: '203.0.113.75',
				port: 8443,
				protocol: 'tcp',
				mode: 4,
				name: 'chat',
				sel: 2,
				inactiveTimeOut: 240,
				security: 1,
				host: 'api.example',
				path_prefix: '/v1/chat',
				path_match_mode: 'prefix',
				backend_protocol: 'http1',
				sockMapMode: 'off',
				api_key_auth: 'required',
				fc_mode: 'enforce',
				fc_max_outstanding: 8,
				backend_tls_server_name: 'backend.internal',
				alpn_protocols: null,
				fc_effective: {mode: 'enforce', max_outstanding: 8},
				...args,
			},
			endpoints: [ep('10.0.0.2', 1), ep('10.0.0.1', 3)],
			secondaryIPs: null,
			allowedSources: null,
			...rest,
		}) as unknown as IServiceConfiguration;
	const l4 = (args: Record<string, unknown> = {}, rest: Record<string, unknown> = {}) =>
		({
			serviceArguments: {externalIP: '192.0.2.10', port: 8000, protocol: 'tcp', mode: 0, name: 'r1', sel: 0, inactiveTimeOut: 30, ...args},
			endpoints: [{endpointIP: '10.0.0.1', targetPort: 9000, weight: 1, state: 'active', counter: '0:0'}],
			secondaryIPs: null,
			allowedSources: [{prefix: '10.1.2.0/24'}],
			...rest,
		}) as unknown as IServiceConfiguration;

	it.each([
		['a fullproxy rule', served()],
		['an L4 rule', l4()],
	])('holds for %s read back unchanged on the gateway', (_name, row) => {
		expect(ruleStillAsSelected(row, 'inference-gateway')([row])).toBe(true);
	});

	it.each([
		['a changed timeout', served({inactiveTimeOut: 60})],
		['a changed host', served({host: 'other.example'})],
		['a changed credential policy', served({api_key_auth: 'off'})],
		['a changed endpoint weight', served({}, {endpoints: [ep('10.0.0.2', 1), ep('10.0.0.1', 9)]})],
		['an added endpoint', served({}, {endpoints: [ep('10.0.0.2', 1), ep('10.0.0.1', 3), ep('10.0.0.3', 1)]})],
		['added allowed sources', served({}, {allowedSources: [{prefix: '10.9.0.0/16'}]})],
	])('fails on the gateway for %s', (_name, row) => {
		expect(ruleStillAsSelected(served(), 'inference-gateway')([row])).toBe(false);
	});

	it('fails when the rule is no longer listed', () => {
		expect(ruleStillAsSelected(served(), 'inference-gateway')([])).toBe(false);
		expect(ruleStillAsSelected(l4(), 'loxilb')([])).toBe(false);
	});

	// Plain loxilb is judged by identity alone, so a changed value is not
	// seen there; the page closes the form after an in-place write instead.
	it('sees only the identity on plain loxilb', () => {
		expect(ruleStillAsSelected(l4(), 'loxilb')([l4({inactiveTimeOut: 99})])).toBe(true);
	});
});
