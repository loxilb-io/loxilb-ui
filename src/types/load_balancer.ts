import type {GwSchema} from '../api';
//---------------------------------------------------------
// Interfaces
//---------------------------------------------------------
// Frontend mTLS (client-certificate verification). Mirrors the gateway's
// serviceArguments.mtls_frontend schema. Only valid with mode=fullproxy and a
// TLS security (https/e2ehttps).
export interface IMtlsFrontend {
	// disabled: no verification (default) · optional: accept with/without cert ·
	// required: reject without a valid client cert.
	client_cert_mode?: 'disabled' | 'optional' | 'required';
	client_ca_path?: string;			// path to client CA bundle (PEM) on the gateway
	client_ca_cert_data?: string;		// inline base64 PEM (alternative to path)
	client_ca_cert_id?: string;			// ID of a stored CA bundle (alternative to path); absent on gateway v0.9.9.2
	require_client_cn?: boolean;		// additionally require a CN pattern match
	client_cn_pattern?: string;			// CN pattern, wildcard supported (require_client_cn)
	client_crl_path?: string;			// optional static CRL (PEM) for leaf revocation
}

// Backend TLS as a rule asks for it. The other members the gateway still
// returns here are retired: they are neither offered nor read.
export interface IMtlsBackend {
	verify_server_cert?: boolean;		// verify every endpoint's certificate against backend_ca_cert_id
}

// Declaration carried on an Inference Gateway fullproxy service. Omission is
// deliberately distinct from "disabled": omission leaves the backend's
// X-Api-Key namespace unmanaged, while explicit disabled claims and strips it.
//
// The two bearer modes arrived with the JWT feature and both REQUIRE
// jwt_auth_profile to name a configured profile:
//   jwt            — an Authorization Bearer JWT decides; X-Api-Key is not consulted.
//   apikey-or-jwt  — fixed precedence, NOT "try both": a present X-Api-Key
//                    decides ALONE and its rejection is FINAL with no JWT
//                    fallback; only a request without the header falls through
//                    to the Bearer arm, and one carrying neither is refused.
export type ApiKeyAuthPolicy = 'disabled' | 'required' | 'jwt' | 'apikey-or-jwt';

/** The modes whose Bearer arm needs a profile to point at. */
export const JWT_AUTH_POLICIES: readonly ApiKeyAuthPolicy[] = ['jwt', 'apikey-or-jwt'];

export function requiresJwtProfile(policy: ApiKeyAuthPolicy | undefined): boolean {
	return policy !== undefined && JWT_AUTH_POLICIES.includes(policy);
}

// Declared KV-exact API surface of a strict rule. Absent on a profile-less
// rule keeps the legacy behavior (both surfaces, unattested); with a bound
// profile an explicit value must be a subset of the profile's supportedApis.
export type KvExactApiMode = 'completions' | 'chat' | 'both';

export interface IServiceArguments {
	name: string;
	id?: string;					// stable opaque Gateway rule identifier when available

	externalIP: string;
	inactiveTimeOut: number;
	connectionLimit?: number;		// concurrent TCP connections; 0 / absent = unlimited
	timeoutTcpInspect?: number;		// L7 header accumulation deadline in ms, on a newer gateway also for the TLS handshake; 0 = 10000 ms
	port: number;
	protocol: string;
	privateIP?: string;
	portMax?: number;
	sel?: number;
	bgp?: boolean;
	monitor?: boolean;
	probetype?: string;
	probeport?: number;
	probereq?: string;
	proberesp?: string;
	managed?: boolean;				// Not required in Edit
	mode?: number;
	security?: number;
	block?: number;
	probeTimeout?: number;
	probeRetries?: number;
	snat?: boolean;
	oper?: number;
	host?: string;
	proxyprotocolv2?: boolean;
	egress?: boolean;
	path_prefix?: string;			// URL path prefix for L7 routing (e.g., /v1/users)
	path_match_mode?: 'disabled' | 'prefix' | 'exact';	// Path matching mode
	backend_protocol?: 'http1' | 'http2' | 'both';		// Backend protocol capability for ALPN negotiation
	mtls_frontend?: IMtlsFrontend;	// Frontend mTLS (client-cert verification); fullproxy + TLS only
	// Backend TLS leg; fullproxy + e2ehttps only (see types/backend_tls.ts).
	mtls_backend?: IMtlsBackend;
	backend_ca_cert_id?: string;		// /config/cert entry with usage "ca"; required by verify_server_cert
	backend_client_cert_id?: string;	// /config/cert entry with usage "client", presented to backends that ask
	backend_tls_server_name?: string;	// DNS name sent as SNI; a verified endpoint must carry it
	cb_enable?: boolean;			// per-endpoint circuit breaker; fullproxy only. Absent on create = gateway default (on for P/D, else off); absent on read-back = off

	// NOTE: Octavia lifecycle/limit fields (id, adminStateUp, projectId,
	// annotations, timeoutMember*) are
	// intentionally EXCLUDED — unstable in the gateway.

	// --- AI gateway: model routing / tracing ---
	model_name?: string;			// endpoint-pool selector for AI model routing
	api_key_auth?: ApiKeyAuthPolicy;	// absent = preserve/unmanaged; disabled = strip; required = enforce + strip; jwt / apikey-or-jwt = bearer arm
	jwt_auth_profile?: string;		// profile name the bearer arm resolves against; required by and only valid with the two JWT modes
	// What a rule with no endpoints answers (gateway v0.9.9.2); read back only on a rule that may have none.
	no_endpoint_status?: 503 | 500;
	// Endpoint Picker, read-only in this UI. An empty eppEndpoint keeps the rule's own selection.
	eppEndpoint?: string;
	eppFailureMode?: 'FailOpen' | 'FailClose';	// omitted resolves to FailClose
	eppTimeoutMs?: number;				// 0 or omitted resolves to 3000
	eppPlaintext?: boolean;				// false uses TLS without certificate verification
	// Read-only, on GET for rules with an eppEndpoint. Not in
	// READ_ONLY_SERVICE_ARGUMENTS: the spec does not mark them readOnly yet,
	// so a replace posts them back as read and the gateway ignores them.
	eppState?: string;				// up / connecting / down / unknown; any other value is shown as sent
	eppStateSince?: string;			// RFC3339 (UTC) time eppState last changed
	eppLastError?: string;			// last error on the picker connection; omitted when empty
	trace_type?: string;			// tracing catalog name for deep inspection
	session_header_name?: string;	// header carrying the session key (sel=persist)
	chwbl_prefix_hash_level?: number;	// CHWBL prefix hash level (sel=8)
	chwbl_prefix_hash_flags?: number;	// CHWBL prefix hash flags
	chwbl_mean_load_factor?: number;	// bounded-load factor in percent, 100..300 (sel=8/10; omitted = 175)
	chwbl_replication?: number;		// ring geometry, 1..1024: vnodes per endpoint (sel=8) or total vnode budget (sel=10); omitted = 256
	chwbl_enable_cache_salt?: boolean;	// require a cache_salt on every request and hash it (sel=8/10)

	// --- AI gateway: SSE streaming ---
	sse_mode?: boolean;				// SSE streaming mode (suppress idle timeout)
	max_stream_duration_sec?: number;	// absolute SSE stream cap (0 = 24h)
	backend_keepalive_interval_sec?: number;	// SO_KEEPALIVE/TCP_KEEPIDLE on backend

	// --- AI gateway: prefill/decode disaggregation + KV-cache routing ---
	pd_disagg_mode?: boolean;		// vLLM prefill/decode disaggregation
	pd_cache_aware_mode?: boolean;	// P/D cache-aware routing (requires pd_disagg_mode)
	pd_session_ttl_sec?: number;	// session stickiness TTL for P/D
	pd_prefill_timeout_sec?: number;	// P/D prefill wait bound, 0..3600 s (0 = gateway default)
	pd_cache_threshold?: number;	// P/D cache match threshold (0-100)
	pd_balance_abs_threshold?: number;	// P/D load-imbalance threshold
		kvExactMode?: number;			// KV-cache exact routing mode (0, 1, or 3; 2 is reserved)
		kvBlockSize?: number;			// token block size for KV hash (>=1)
		kvHashAlgo?: 'sha256_cbor' | 'xxhash_cbor' | 'sha256_sglang' | 'blockhash_trtllm';	// engine-coherent KV block hash algorithm
		kvZmqPort?: number;				// ZMQ PUB port on prefill endpoints (1-65535)
		kvWarmupSec?: number;			// inventory warmup before Tier-1.5 routing
		kvEngineType?: 'vllm' | 'sglang' | 'trtllm' | 'llamacpp';
		kvDpRankCount?: number;			// SGLang data-parallel rank count (1-8)
		pdBootstrapPort?: number;		// SGLang P/D bootstrap port (0 = engine default 8998)

		// --- AI gateway: KV-exact model-profile binding (strict rules) ---
		// Both are immutable after create (delete+recreate to change) and are
		// scalars by schema — arrays are rejected representations.
		kvModelProfile?: string;		// published ModelPromptProfile ID; absent = legacy profile-less rule
		kvExactApiMode?: KvExactApiMode;	// declared API surface; must be a subset of the bound profile's supportedApis

		// --- AI gateway: capacity admission gate (create / replace-POST only) ---
		// Blank is OMITTED (the gateway's environment or product default applies);
		// an explicit 0 resets to that default; null is refused. PATCH does not
		// reach fullproxy rules, so these change only by creating a rule.
		fc_mode?: GwServiceArguments['fc_mode'];
		fc_max_outstanding?: number;
		fc_ep_max_inflight?: number;
		fc_prefill_max_inflight?: number;	// P/D only
		fc_decode_max_inflight?: number;	// P/D only
		fc_max_queue_depth?: number;
		fc_max_queue_wait_ms?: number;		// required (> 0) whenever a depth is set
		fc_telemetry_stale_ms?: number;		// P/D only
		fc_adaptive?: GwServiceArguments['fc_adaptive'];
		/** Optional: offered only when the live Gateway metadata declares it. */
		fc_expose_headers?: 'on' | 'off' | 'inherit';
		fc_warmup_ms?: number;
		fc_ttft_target_ms?: number;
		fc_tenant_max_share_pct?: number;

		// --- AI gateway: expert admission arguments (CLI_ONLY_SERVICE_ARGUMENTS) ---
		// Set with loxicmd or the API, never by a UI control. The UI carries a
		// value it read back unchanged through an edit so a replace cannot clear
		// it, and shows what is in force from fc_effective.
		fc_wake_policy?: GwServiceArguments['fc_wake_policy'];
		fc_band_weights?: string;			// critical:standard:sheddable; 0:0:0 resets and reads back omitted
		fc_band_min_share_pct?: string;
		fc_band_queue_pct?: string;
		fc_band_wait_ms?: string;
		fc_critical_reserve_pct?: number;
		fc_shed_queue?: GwServiceArguments['fc_shed_queue'];
		fc_tenant_wake?: GwServiceArguments['fc_tenant_wake'];
		fc_llmd_headers?: GwServiceArguments['fc_llmd_headers'];
		ai_default_reservation?: GwServiceArguments['ai_default_reservation'];
		ai_default_max_tokens?: number;
		ai_objective_strict?: boolean;		// false may read back omitted; an explicit false still travels

		fc_effective?: IFcEffective;		// read-only: the gate's resolved state, never sent
		half_close_effective?: GwServiceArguments['half_close_effective'];	// read-only: the half-close mode in force, never sent
		backend_tls_effective?: GwServiceArguments['backend_tls_effective'];	// read-only: the backend TLS policy the listener has installed, never sent
		frontend_tls_effective?: GwServiceArguments['frontend_tls_effective'];	// read-only: the frontend TLS policy the listener has installed, never sent
		sockMapMode?: GwServiceArguments['sockMapMode'];	// declared sockmap acceleration; shown on the rule detail, no form control
	}

type GwServiceArguments = NonNullable<GwSchema<'LoadbalanceEntry'>['serviceArguments']>;
/** The admission gate's resolved state on an AI rule's model pool (read-back only). */
export type IFcEffective = NonNullable<GwServiceArguments['fc_effective']>;

export interface IEndpoint {
	endpointIP: string;
	weight: number;
	targetPort: number;
	state: string;					// Not required in Edit
	counter: string;				// Not required in Edit

	// --- AI gateway: P/D disaggregation (gateway field parity) ---
	// Octavia member fields (backup, subnetId, monitorAddress, httpMethod,
	// urlPath, expectedCodes, httpVersion, domainName) are EXCLUDED — unstable.
	ep_role?: number;				// P/D role: 0 normal, 1 prefill, 2 decode
	nixl_port?: number;				// NIXL side-channel port for KV transfer
}

export interface ISecondaryIP {
	secondaryIP?: string;
}

export interface IAllowedSource {
	prefix: string; // ip address
}

export interface IServiceConfiguration {
	serviceArguments: IServiceArguments;
	endpoints: IEndpoint[];
	secondaryIPs: ISecondaryIP[];
	allowedSources: IAllowedSource[];
}

export interface ILBData {
	lbAttr: IServiceConfiguration[];
}
