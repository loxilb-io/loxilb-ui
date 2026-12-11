import {beforeEach, describe, expect, it, vi} from 'vitest';
import {IInstance} from 'types/oam';
import {DELETE_INST, GET_INST, PATCH_INST, POST_INST} from '../fetcher/fetcher_inst';
import {query_get_apikey, query_get_ratelimit_defaults, query_get_ratelimit_defaults_for, query_get_user_ratelimit, query_get_user_ratelimits, request_create_apikey, request_delete_ratelimit_defaults, request_delete_user_ratelimit, request_patch_apikey, request_set_ratelimit_defaults, request_set_tenant_ratelimit, request_set_user_ratelimit} from './ai';

vi.mock('../fetcher/fetcher_inst', () => ({
	DELETE_INST: vi.fn(),
	GET_INST: vi.fn(),
	PATCH_INST: vi.fn(),
	POST_INST: vi.fn(),
}));

const instance = {id: 1, name: 'gateway'} as IInstance;

describe('AI write connector wire contracts', () => {
	const post = vi.mocked(POST_INST);

	beforeEach(() => {
		post.mockReset();
	});

	it('sends an imported key exactly once and accepts an empty raw_key', async () => {
		post.mockResolvedValue({code: 201, data: {key_id: 'key-1', raw_key: ''}, message: 'Created'});
		const request = {tenant_id: 'tenant-a', api_key: 'imported-key-1234', enabled: true};

		const result = await request_create_apikey(instance, request);
		expect(result.status).toBe('confirmed');
		expect(result.data).toEqual({key_id: 'key-1', raw_key: ''});
		expect(post).toHaveBeenCalledOnce();
		expect(post).toHaveBeenCalledWith(instance, '/config/ai/apikey', request);
	});

	it('preserves burst and model tombstones in the tenant upsert payload', async () => {
		post.mockResolvedValue({code: 204, data: null, message: ''});
		const result = await request_set_tenant_ratelimit(instance, {
			tenant_id: ' tenant-a ',
			tokens_per_min: 1000,
			burst_pct: 250,
			model_limits: [{model: ' retired-model ', tokens_per_min: 0}],
		});

		expect(result.status).toBe('confirmed');
		expect(post).toHaveBeenCalledWith(instance, '/config/ai/tenant/ratelimit', {
			tenant_id: 'tenant-a',
			tokens_per_min: 1000,
			burst_pct: 250,
			model_limits: [{model: 'retired-model', tokens_per_min: 0}],
		});
	});

	it('normalizes model names and preserves the model quota array', async () => {
		post.mockResolvedValue({code: 200, data: null, message: ''});
		const result = await request_set_tenant_ratelimit(instance, {
			tenant_id: ' tenant-a ',
			rps: 10,
			tokens_per_min: 1000,
			model_limits: [{model: ' llama-70b ', tokens_per_min: 500}],
		});

		expect(result.status).toBe('confirmed');
		expect(post).toHaveBeenCalledWith(instance, '/config/ai/tenant/ratelimit', {
			tenant_id: 'tenant-a',
			rps: 10,
			tokens_per_min: 1000,
			model_limits: [{model: 'llama-70b', tokens_per_min: 500}],
		});
	});

	it('preserves multiple zero-valued model tombstones in the POST payload', async () => {
		post.mockResolvedValue({code: 200, data: null, message: ''});
		const model_limits = [
			{model: 'llama-70b', tokens_per_min: 0},
			{model: 'mixtral', tokens_per_min: 0},
		];
		const result = await request_set_tenant_ratelimit(instance, {tenant_id: 'tenant-a', model_limits});

		expect(result.status).toBe('confirmed');
		expect(post).toHaveBeenCalledWith(instance, '/config/ai/tenant/ratelimit', {tenant_id: 'tenant-a', model_limits});
	});

	it('blocks duplicate model names before POST', async () => {
		const result = await request_set_tenant_ratelimit(instance, {
			tenant_id: 'tenant-a',
			model_limits: [
				{model: 'llama-70b', tokens_per_min: 500},
				{model: ' llama-70b ', tokens_per_min: 250},
			],
		});

		expect(result.status).toBe('invalid');
		// Field detail is diagnostics-only under OpResult (never rendered raw).
		expect(result.rawDetail).toContain('duplicated');
		expect(post).not.toHaveBeenCalled();
	});

	it('rejects invalid burst locally without sending a request', async () => {
		const result = await request_set_tenant_ratelimit(instance, {tenant_id: 'tenant-a', burst_pct: 1001});
		expect(result.status).toBe('invalid');
		expect(post).not.toHaveBeenCalled();
	});
});

//---------------------------------------------------------
// The QoS defaults read (Stage 3.6)
//---------------------------------------------------------
// ⚠️⚠️ This read is the ONE list-shaped read in this file that must NOT throw
// on a server failure, and these tests exist to keep it that way. A 503
// `ai_key_store_unavailable` is the signal that token quotas have silently
// stopped being enforced; `assertOk` would convert it into a generic banner
// and the panel could no longer tell it from a gateway with nothing
// configured. See `observability/tokenQuota.ts`.

describe('query_get_ratelimit_defaults', () => {
	const get = vi.mocked(GET_INST);

	beforeEach(() => {
		get.mockReset();
	});

	it('carries an unconfigured store back as data instead of throwing', async () => {
		get.mockResolvedValue({code: 503, data: {result: 'ai_key_store_unconfigured'}, message: 'Service Unavailable'} as never);
		await expect(query_get_ratelimit_defaults(instance)).resolves.toEqual({
			storeState: 'unconfigured', global: null, rule: null,
		});
	});

	// ⚠️⚠️ The dangerous one: quotas are configured and not being enforced.
	it('carries an unavailable store back distinctly from an unconfigured one', async () => {
		get.mockResolvedValue({code: 503, data: {result: 'ai_key_store_unavailable'}, message: 'Service Unavailable'} as never);
		const read = await query_get_ratelimit_defaults(instance);
		expect(read.storeState).toBe('unavailable');
	});

	it('reads an unrecognised failure as unknown rather than as either answer', async () => {
		get.mockResolvedValue({code: 500, data: {result: 'internal error'}, message: 'Internal Server Error'} as never);
		expect((await query_get_ratelimit_defaults(instance)).storeState).toBe('unknown');
	});

	// ⚠️ 404 means the store ANSWERED and holds no row — readable, not failed.
	it('treats a missing global row as readable with no defaults', async () => {
		get.mockResolvedValue({code: 404, data: undefined, message: 'Not Found'} as never);
		await expect(query_get_ratelimit_defaults(instance)).resolves.toEqual({
			storeState: 'readable', global: null, rule: null,
		});
	});

	it('returns the global row and does not read a rule row unless asked', async () => {
		get.mockResolvedValue({code: 200, data: {scope: 'global', default_tenant_tpm: 100}, message: 'OK'} as never);
		const read = await query_get_ratelimit_defaults(instance);
		expect(read.global).toEqual({scope: 'global', default_tenant_tpm: 100});
		expect(get).toHaveBeenCalledOnce();
		expect(get).toHaveBeenCalledWith(instance, '/config/ai/ratelimit/defaults/global', undefined);
	});

	it('passes rule_ident as a query parameter for the rule row', async () => {
		get.mockImplementation((async (_i: unknown, path: string) => (
			path.endsWith('/global')
				? {code: 200, data: {scope: 'global', default_tenant_tpm: 100}, message: 'OK'}
				: {code: 200, data: {scope: 'rule', rule_ident: 'svc-1', vip_shared_tpm: 50}, message: 'OK'}
		)) as never);
		const read = await query_get_ratelimit_defaults(instance, 'svc-1');
		expect(get).toHaveBeenCalledWith(instance, '/config/ai/ratelimit/defaults/rule', {rule_ident: 'svc-1'});
		expect(read.rule).toEqual({scope: 'rule', rule_ident: 'svc-1', vip_shared_tpm: 50});
	});

	// ⚠️ A rule row is optional and its absence is routine, so it must never
	// downgrade the store state the global read established.
	it('keeps the store readable when only the rule row is missing', async () => {
		get.mockImplementation((async (_i: unknown, path: string) => (
			path.endsWith('/global')
				? {code: 200, data: {scope: 'global', default_tenant_tpm: 100}, message: 'OK'}
				: {code: 404, data: undefined, message: 'Not Found'}
		)) as never);
		const read = await query_get_ratelimit_defaults(instance, 'svc-1');
		expect(read.storeState).toBe('readable');
		expect(read.rule).toBeNull();
	});

	// ⚠️⚠️ A 200 whose body never arrived (cut off mid-read, or unparseable) is
	// a FAILED read. Reported as `readable` with no row, the page would state
	// that no defaults are configured — the one reading this read exists to
	// keep apart from "could not tell".
	it('reads a 200 whose body could not be read as unknown, not as no defaults', async () => {
		get.mockResolvedValue({code: 200, data: null, message: 'OK', parse_failed: true} as never);
		await expect(query_get_ratelimit_defaults(instance)).resolves.toEqual({
			storeState: 'unknown', global: null, rule: null,
		});
	});

	// ⚠️ Missing (404) is routine for a rule row; FAILING is not. A rule read
	// that failed says nothing about whether the service has its own row.
	it.each([
		['whose body could not be read', {code: 200, data: null, message: 'OK', parse_failed: true}],
		['that the server failed', {code: 500, data: {result: 'internal error'}, message: 'Internal Server Error'}],
	])('does not report a rule row read %s as a readable absence', async (_label, ruleResp) => {
		get.mockImplementation((async (_i: unknown, path: string) => (
			path.endsWith('/global')
				? {code: 200, data: {scope: 'global', default_tenant_tpm: 100}, message: 'OK'}
				: ruleResp
		)) as never);
		const read = await query_get_ratelimit_defaults(instance, 'svc-1');
		expect(read.storeState).toBe('unknown');
		expect(read.rule).toBeNull();
	});
});

//---------------------------------------------------------
// PATCH /config/ai/apikey/{key_id} — Stage 4.1
//---------------------------------------------------------
// The contract's presence semantics are the opposite of the create path's, and
// the two 400 classes mean opposite things. Both are pinned here.

describe('API key patch wire contract', () => {
	const patch = vi.mocked(PATCH_INST);

	beforeEach(() => {
		patch.mockReset();
	});

	//---------------------------------------------------------
	// ⭐⭐ The inversion: 0 is a VALUE here, not a sentinel for "unset"
	//---------------------------------------------------------

	it('sends an explicit 0 rather than omitting it — on PATCH, 0 means "no limit" and omission means "unchanged"', async () => {
		patch.mockResolvedValue({code: 204, data: null, message: ''});

		const result = await request_patch_apikey(instance, 'key-1', {rate_limit_rps: 0});

		expect(result.status).toBe('confirmed');
		// The create projection drops a 0 (`rps > 0 &&`). Doing that here would
		// turn "make this key unlimited" into "change nothing" and still report
		// success — the one failure mode that looks exactly like a win.
		expect(patch).toHaveBeenCalledWith(instance, '/config/ai/apikey/key-1', {rate_limit_rps: 0});
	});

	it('sends every one of the five patchable fields, zeros included', async () => {
		patch.mockResolvedValue({code: 204, data: null, message: ''});

		await request_patch_apikey(instance, 'key-1', {
			allowed_models: ['org/a'],
			enabled: false,
			rate_limit_rps: 0,
			burst_size: 0,
			tokens_per_min: 0,
		});

		expect(patch).toHaveBeenCalledWith(instance, '/config/ai/apikey/key-1', {
			allowed_models: ['org/a'],
			enabled: false,
			rate_limit_rps: 0,
			burst_size: 0,
			tokens_per_min: 0,
		});
	});

	it('sends enabled:false, which must not be dropped as falsy', async () => {
		patch.mockResolvedValue({code: 204, data: null, message: ''});
		await request_patch_apikey(instance, 'key-1', {enabled: false});
		expect(patch).toHaveBeenCalledWith(instance, '/config/ai/apikey/key-1', {enabled: false});
	});

	it('sends an explicit empty allowed_models, which CLEARS the restriction and is not "nothing asked"', async () => {
		patch.mockResolvedValue({code: 204, data: null, message: ''});

		const result = await request_patch_apikey(instance, 'key-1', {allowed_models: []});

		expect(result.status).toBe('confirmed');
		expect(patch).toHaveBeenCalledWith(instance, '/config/ai/apikey/key-1', {allowed_models: []});
	});

	//---------------------------------------------------------
	// The pre-lookup 400 class, kept off the wire
	//---------------------------------------------------------

	it('refuses a body naming no patchable field WITHOUT sending it', async () => {
		const result = await request_patch_apikey(instance, 'key-1', {});

		expect(result.status).toBe('invalid');
		expect(result.code).toBe('ai.apikey.patch.client_invalid');
		// The gateway would answer 400 before looking the key up, which is
		// indistinguishable on the wire from the post-lookup 400 that CAN follow
		// a committed write. Not sending it is what keeps the two apart.
		expect(patch).not.toHaveBeenCalled();
	});

	it('treats an all-null body as naming nothing, exactly as the gateway does', async () => {
		const result = await request_patch_apikey(instance, 'key-1', {
			rate_limit_rps: undefined,
			burst_size: undefined,
			tokens_per_min: undefined,
			enabled: undefined,
			allowed_models: undefined,
		});

		expect(result.status).toBe('invalid');
		expect(patch).not.toHaveBeenCalled();
	});

	it('refuses a whitespace-only key id without sending it', async () => {
		const result = await request_patch_apikey(instance, '   ', {rate_limit_rps: 5});

		expect(result.status).toBe('invalid');
		expect(result.code).toBe('ai.apikey.patch.client_invalid');
		expect(patch).not.toHaveBeenCalled();
	});

	it('refuses a negative rate before sending it', async () => {
		const result = await request_patch_apikey(instance, 'key-1', {rate_limit_rps: -1});
		expect(result.status).toBe('invalid');
		expect(patch).not.toHaveBeenCalled();
	});

	it('refuses a model name containing a comma, which the store would split into two names', async () => {
		const result = await request_patch_apikey(instance, 'key-1', {allowed_models: ['org/a,org/b']});
		expect(result.status).toBe('invalid');
		expect(patch).not.toHaveBeenCalled();
	});

	it('refuses an empty model name, which the store would read as "allow all"', async () => {
		const result = await request_patch_apikey(instance, 'key-1', {allowed_models: ['']});
		expect(result.status).toBe('invalid');
		expect(patch).not.toHaveBeenCalled();
	});

	//---------------------------------------------------------
	// The post-lookup 400, and why it is not 404
	//---------------------------------------------------------

	it('reports a 400 as a rejected value and says the list is read again, claiming nothing about what is stored', async () => {
		patch.mockResolvedValue({code: 400, data: {error: 'invalid value'}, message: 'Bad Request'});

		const result = await request_patch_apikey(instance, 'key-1', {tokens_per_min: 1000});

		expect(result.status).toBe('invalid');
		expect(result.code).toBe('ai.apikey.patch.rejected');
		expect(result.localeKey).toBe('The gateway rejected one of these values. The list is read again to show what is stored.');
		// Gateways the UI serves describe this write differently, so the text
		// states neither a partial save nor that nothing was saved.
		expect(result.localeKey).not.toMatch(/separate steps|without a transaction|may already be saved/i);
		expect(result.localeKey).not.toMatch(/nothing was saved/i);
	});

	it('keeps 404 distinct from 400 — a 400 never means the key exists', async () => {
		patch.mockResolvedValue({code: 404, data: {error: 'not found'}, message: 'Not Found'});

		const result = await request_patch_apikey(instance, 'missing-key', {rate_limit_rps: 5});

		expect(result.code).not.toBe('ai.apikey.patch.rejected');
		expect(result.httpStatus).toBe(404);
	});

	it('reports an unconfigured key store as its own condition, not as a bad request', async () => {
		patch.mockResolvedValue({code: 503, data: {error: 'ai_key_store_unconfigured'}, message: 'Service Unavailable'});

		const result = await request_patch_apikey(instance, 'key-1', {rate_limit_rps: 5});

		expect(result.httpStatus).toBe(503);
		expect(result.code).not.toBe('ai.apikey.patch.rejected');
	});

	it('percent-encodes the key id into the path', async () => {
		patch.mockResolvedValue({code: 204, data: null, message: ''});
		await request_patch_apikey(instance, 'key..evil id&x=1', {rate_limit_rps: 1});
		expect(patch).toHaveBeenCalledWith(instance, '/config/ai/apikey/key..evil%20id%26x%3D1', {rate_limit_rps: 1});
	});

	// An encoded "/" is refused by the management backend, which forwards
	// nothing: the id never reaches the gateway, encoded or not.
	it('does not send a key id that holds a path separator', async () => {
		const result = await request_patch_apikey(instance, 'key/../evil id', {rate_limit_rps: 1});
		expect(result.code).toBe('ai.apikey.patch.client_invalid_path');
		expect(patch).not.toHaveBeenCalled();
	});

	it('degrades a thrown transport error instead of escaping', async () => {
		patch.mockRejectedValue(new Error('boom'));
		const result = await request_patch_apikey(instance, 'key-1', {rate_limit_rps: 1});
		expect(result.status).not.toBe('confirmed');
	});
});

//---------------------------------------------------------
// Per-user rate limits — Stage 4.2
//---------------------------------------------------------

describe('user rate-limit wire contract', () => {
	const post = vi.mocked(POST_INST);
	const get = vi.mocked(GET_INST);
	const del = vi.mocked(DELETE_INST);

	beforeEach(() => {
		post.mockReset();
		get.mockReset();
		del.mockReset();
	});

	it('refuses an all-zero entry WITHOUT sending it, naming delete as the remedy', async () => {
		const result = await request_set_user_ratelimit(instance, {tenant_id: 't', user_id: 'u', rps: 0, burst_size: 0, tokens_per_min: 0});

		expect(result.status).toBe('invalid');
		expect(result.code).toBe('ai.user_ratelimit.client_invalid');
		// A zero here means "fall through to the defaults", so an all-zero row
		// constrains nothing. The gateway refuses it 400; not sending it lets
		// the UI explain the remedy instead of surfacing a raw rejection.
		expect(result.rawDetail).toMatch(/delete the entry/i);
		expect(post).not.toHaveBeenCalled();
	});

	it('ACCEPTS zero scalars when a per-model quota carries the limit', async () => {
		// ⭐ Settled against the running gateway rather than the prose, which
		// does not say whether model_limits are "limit fields": rps/burst/tpm
		// all 0 plus one model row at 100 tokens/min answers 204.
		post.mockResolvedValue({code: 204, data: null, message: ''});

		const result = await request_set_user_ratelimit(instance, {
			tenant_id: 't', user_id: 'u', rps: 0, burst_size: 0, tokens_per_min: 0,
			model_limits: [{model: 'org/m', tokens_per_min: 100}],
		});

		expect(result.status).toBe('confirmed');
		expect(post).toHaveBeenCalledWith(instance, '/config/ai/user/ratelimit', {
			tenant_id: 't', user_id: 'u', rps: 0, burst_size: 0, tokens_per_min: 0,
			model_limits: [{model: 'org/m', tokens_per_min: 100}],
		});
	});

	it('refuses an identity containing the bucket-key delimiter before sending it', async () => {
		const result = await request_set_user_ratelimit(instance, {tenant_id: 't', user_id: 'u|3', tokens_per_min: 100});
		expect(result.status).toBe('invalid');
		expect(post).not.toHaveBeenCalled();
	});

	it('refuses an identity beginning with a reserved scope prefix before sending it', async () => {
		// `u:` would let this user's bucket round-trip into another scope.
		for (const user_id of ['u:4', 'uq:x', 'ver:1', 'kq:a']) {
			const result = await request_set_user_ratelimit(instance, {tenant_id: 't', user_id, tokens_per_min: 100});
			expect(result.status, user_id).toBe('invalid');
		}
		expect(post).not.toHaveBeenCalled();
	});

	it('trims identities and drops nameless model rows before sending', async () => {
		post.mockResolvedValue({code: 204, data: null, message: ''});

		await request_set_user_ratelimit(instance, {
			tenant_id: ' t ', user_id: ' u ', tokens_per_min: 100,
			model_limits: [{model: '  ', tokens_per_min: 5}, {model: ' org/m ', tokens_per_min: 7}],
		});

		expect(post).toHaveBeenCalledWith(instance, '/config/ai/user/ratelimit', {
			tenant_id: 't', user_id: 'u', tokens_per_min: 100,
			model_limits: [{model: 'org/m', tokens_per_min: 7}],
		});
	});

	it('preserves an EMPTY model list, which is how model rows are cleared', async () => {
		post.mockResolvedValue({code: 204, data: null, message: ''});

		await request_set_user_ratelimit(instance, {tenant_id: 't', user_id: 'u', tokens_per_min: 100, model_limits: []});

		// ⚠️ `model_limits` replaces the set, so an empty list is a request to
		// clear the user's model rows — dropping the key would silently keep
		// quotas the operator just removed.
		expect(post).toHaveBeenCalledWith(instance, '/config/ai/user/ratelimit', {
			tenant_id: 't', user_id: 'u', tokens_per_min: 100, model_limits: [],
		});
	});

	it('reads a user with no explicit entry as null rather than as a failure', async () => {
		get.mockResolvedValue({code: 404, data: undefined, message: 'Not Found'} as never);
		// Inheriting the defaults is the normal case, not an error.
		await expect(query_get_user_ratelimit(instance, 't', 'u')).resolves.toBeNull();
	});

	it('percent-encodes both path segments', async () => {
		get.mockResolvedValue({code: 200, data: {tenant_id: 't/x', user_id: 'u x'}, message: ''} as never);
		await query_get_user_ratelimit(instance, 't/x', 'u x');
		expect(get).toHaveBeenCalledWith(instance, '/config/ai/user/ratelimit/t%2Fx/u%20x');
	});

	it('never passes a non-array list through', async () => {
		get.mockResolvedValue({code: 200, data: {error: 'not a list'}, message: ''} as never);
		await expect(query_get_user_ratelimits(instance, 't')).resolves.toEqual([]);
	});

	it('deletes by tenant and user, encoded', async () => {
		del.mockResolvedValue({code: 204, data: null, message: ''});
		const result = await request_delete_user_ratelimit(instance, 't&x', 'u x');
		expect(result.status).toBe('confirmed');
		expect(del).toHaveBeenCalledWith(instance, '/config/ai/user/ratelimit/t%26x/u%20x');
	});

	it('does not send a tenant or user that holds a path separator', async () => {
		expect((await request_delete_user_ratelimit(instance, 't/x', 'u')).code).toBe('ai.user_ratelimit.delete.client_invalid_path');
		expect((await request_delete_user_ratelimit(instance, 't', 'u/x')).code).toBe('ai.user_ratelimit.delete.client_invalid_path');
		expect(del).not.toHaveBeenCalled();
	});
});

describe('rate-limit defaults wire contract (Stage 4.2b)', () => {
	const post = vi.mocked(POST_INST);
	const get = vi.mocked(GET_INST);
	const del = vi.mocked(DELETE_INST);

	beforeEach(() => {
		post.mockReset();
		get.mockReset();
		del.mockReset();
	});

	it('drops rule_ident on the global scope, which the gateway refuses outright', async () => {
		post.mockResolvedValue({code: 204, data: null, message: ''});
		// ⚠️ Live behaviour: POST answers 400 `scope 'global' does not take a
		// rule_ident` with fields:["rule_ident"], even though GET happily
		// IGNORES the same parameter. A leftover ident from a scope switch must
		// therefore never reach the wire.
		const result = await request_set_ratelimit_defaults(instance, {scope: 'global', rule_ident: 'svc-1', default_user_rps: 5} as never);
		expect(result.status).toBe('invalid');
		expect(post).not.toHaveBeenCalled();
	});

	it('sends every limit field, because the POST replaces the row rather than merging', async () => {
		post.mockResolvedValue({code: 204, data: null, message: ''});
		// Verified live: posting `{scope:'global', default_user_tpm:5000}` over a
		// row holding `default_user_rps:7` left the rps limit GONE. A caller that
		// sends only what changed silently destroys the rest, so the projection
		// must carry all six — zeros included.
		const body = {
			scope: 'global' as const,
			default_user_rps: 0,
			default_user_tpm: 5000,
			default_tenant_rps: 0,
			default_tenant_tpm: 0,
			vip_shared_rps: 0,
			vip_shared_tpm: 0,
		};
		await request_set_ratelimit_defaults(instance, body);
		expect(post).toHaveBeenCalledWith(instance, '/config/ai/ratelimit/defaults', body);
	});

	it('refuses an all-zero row before the wire, naming delete as the remedy', async () => {
		const result = await request_set_ratelimit_defaults(instance, {
			scope: 'global', default_user_rps: 0, default_user_tpm: 0, default_tenant_rps: 0,
			default_tenant_tpm: 0, vip_shared_rps: 0, vip_shared_tpm: 0,
		});
		expect(result.status).toBe('invalid');
		expect(result.rawDetail).toMatch(/delete the row/i);
		expect(post).not.toHaveBeenCalled();
	});

	it('refuses a rule row with no service, which would post an unsendable body', async () => {
		const result = await request_set_ratelimit_defaults(instance, {scope: 'rule', default_user_rps: 5});
		expect(result.status).toBe('invalid');
		expect(post).not.toHaveBeenCalled();
	});

	it('refuses a reserved-prefix service the gateway would reject', async () => {
		const result = await request_set_ratelimit_defaults(instance, {scope: 'rule', rule_ident: 'uq:evil', default_user_rps: 5});
		expect(result.status).toBe('invalid');
		expect(post).not.toHaveBeenCalled();
	});

	it('carries the service in the DELETE query string, not in a body', async () => {
		del.mockResolvedValue({code: 204, data: null, message: ''});
		const result = await request_delete_ratelimit_defaults(instance, 'rule', 'svc a');
		expect(result.status).toBe('confirmed');
		// ⚠️ `DELETE_INST`'s third argument is a BODY. Passing the ident there
		// would leave the identless URL, which answers 404 — a "not found" for a
		// row the operator can see on screen.
		expect(del).toHaveBeenCalledWith(instance, '/config/ai/ratelimit/defaults/rule?rule_ident=svc%20a');
	});

	it('deletes the global row without a query string', async () => {
		del.mockResolvedValue({code: 204, data: null, message: ''});
		await request_delete_ratelimit_defaults(instance, 'global');
		expect(del).toHaveBeenCalledWith(instance, '/config/ai/ratelimit/defaults/global');
	});

	it('refuses a rule delete with no service instead of hitting the collection URL', async () => {
		const result = await request_delete_ratelimit_defaults(instance, 'rule', '  ');
		expect(result.status).toBe('invalid');
		expect(del).not.toHaveBeenCalled();
	});

	it('omits services that have no row and de-duplicates the asked-for set', async () => {
		get.mockImplementation((async (_i: unknown, _u: string, params?: {rule_ident?: string}) => (
			params?.rule_ident === 'svc-1'
				? {code: 200, data: {scope: 'rule', rule_ident: 'svc-1', default_user_rps: 3}, message: ''}
				: {code: 404, data: undefined, message: 'Not Found'}
		)) as never);

		// A service with no row is the normal case — it uses the global
		// defaults — so it contributes nothing rather than failing the read.
		const rows = await query_get_ratelimit_defaults_for(instance, ['svc-1', ' svc-1 ', '', 'svc-absent']);
		expect(rows).toEqual([{scope: 'rule', rule_ident: 'svc-1', default_user_rps: 3}]);
		expect(get).toHaveBeenCalledTimes(2);
	});
});

describe('one API key by its ID', () => {
	const get = vi.mocked(GET_INST);

	beforeEach(() => {
		get.mockReset();
	});

	it('reads the key from its own path, with the ID encoded', async () => {
		get.mockResolvedValue({code: 200, data: {key_id: 'k 1', tenant_id: 'tenant-a', enabled: true}, message: ''});
		expect(await query_get_apikey(instance, 'k 1')).toEqual({key_id: 'k 1', tenant_id: 'tenant-a', enabled: true});
		expect(get).toHaveBeenCalledWith(instance, '/config/ai/apikey/k%201');
	});

	it('answers null for a key the gateway does not hold', async () => {
		get.mockResolvedValue({code: 404, data: {code: 404, message: 'Resource not found'}, message: 'Not Found'});
		expect(await query_get_apikey(instance, 'gone')).toBeNull();
	});

	it('throws for any other refusal, so a failed read is never an empty key', async () => {
		for (const code of [401, 403, 500, 503]) {
			get.mockResolvedValue({code, data: {code, message: 'no'}, message: 'no'});
			await expect(query_get_apikey(instance, 'k1')).rejects.toThrow();
		}
	});

	it('throws for a 200 whose body is not a key', async () => {
		for (const data of [null, [], 'ok']) {
			get.mockResolvedValue({code: 200, data, message: ''});
			await expect(query_get_apikey(instance, 'k1')).rejects.toThrow();
		}
	});

	it('sends nothing for an ID that cannot be a path segment', async () => {
		for (const id of ['', 'a/b', 'a?b', 'a#b', 'a\\b']) await expect(query_get_apikey(instance, id)).rejects.toThrow();
		expect(get).not.toHaveBeenCalled();
	});
});
