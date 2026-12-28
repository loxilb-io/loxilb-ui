//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import vendored from '../api/gen/metric-manifest.json';

//---------------------------------------------------------
// Vendored gateway metric manifest
//---------------------------------------------------------
// The gateway's deploy/monitoring/manifest/metric-manifest.json is the only
// durable gateway-side metrics contract artifact (its METRICS.md is
// git-ignored and stale). It is vendored verbatim into api-spec/ and wrapped
// with a UI-owned version envelope by scripts/gen-metric-manifest.mjs because
// upstream ships no version/generated-at field.
//
// Two upstream quirks this module normalizes, never leaks:
// - The extraction mechanism and the Prometheus runtime type are separate
//   concerns, and the UI keeps them in separate fields. Gateway 27680379
//   started saying so upstream too (`definition_mechanism` alongside a real
//   `type`); before it, a custom-collector family arrived as `type: "desc"`
//   and the type had to be pinned in DESC_RUNTIME_TYPES. Both inputs are
//   still accepted, and `desc` must never enter the runtime type union.
// - Applicability is class+packaged, not a flavor field: only
//   `class == "default" && packaged` families are on the gateway scrape.
//   Look-alikes (`loxilb_kv_fetch_*` on the standalone KV agent,
//   `loxilb_pd_ctrl_*` on the aictrl bridge) are real families of OTHER
//   scrape targets and must never be treated as gateway-applicable.

export type ManifestClass =
	| 'default'
	| 'dpu-doca'
	| 'aictrl-bridge'
	| 'kv-agent-health'
	| 'standalone-controller'
	| 'standalone-kv-agent';

// Prometheus runtime family types only. `unknown` is a deny sentinel: a
// family whose exposition/manifest type the UI cannot map keeps its raw
// token in `rawType` for diagnostics and can never satisfy a capability
// requirement.
export type RuntimeMetricType = 'counter' | 'gauge' | 'histogram' | 'summary' | 'untyped' | 'unknown';

// How the upstream generator found a family. Since gateway 27680379 the
// manifest states this itself; before that it had to be inferred from a
// `type: "desc"` sentinel, and 'direct' is what that inference produced for
// everything else. Both vocabularies are kept so a manifest vendored from an
// older gateway still loads.
export type DefinitionMechanism = 'promauto' | 'manual' | 'desc' | 'direct';

const DEFINITION_MECHANISMS: ReadonlySet<string> = new Set(['promauto', 'manual', 'desc', 'direct']);

// How confident the gateway's own contract is that a family WORKS.
//
// ⚠️ This answers a DIFFERENT question from `activation`, and conflating the
// two is the trap this stage exists to avoid:
//   `activation` (+ precondition) -> is ABSENCE expected?
//   `implementationStatus`        -> how much is a PRESENT value worth?
// A `writer-mapped` family is registered exactly as eagerly as a
// `verified-runtime` one; the difference is that nothing has ever proven its
// writer fires. So it informs how to caption a zero, never whether a missing
// series is a fault.
export type ImplementationStatus =
	// Observed incrementing on a live bed.
	| 'verified-runtime'
	// Proven by unit test / source reading, not on a bed.
	| 'verified-static'
	// Has a proven writer, and needs `activationPrecondition` to hold first.
	// ⭐ The generator REFUSES this status without a precondition, so the text
	// is always there for these; metricManifest.test.ts checks it on the
	// vendored manifest.
	| 'conditional-with-proven-writer'
	// A writer was located but never verified to fire.
	| 'writer-mapped'
	// Reviewed upstream as having no pushed writer to map, e.g. a gauge whose
	// callback runs at scrape time. Nothing here proves the value.
	| 'definition-only'
	// Deny sentinel for an upstream token this build does not know.
	| 'unknown';

const IMPLEMENTATION_STATUSES: ReadonlySet<string> = new Set([
	'verified-runtime',
	'verified-static',
	'conditional-with-proven-writer',
	'writer-mapped',
	'definition-only',
]);

/**
 * What the `activation` code says about when a family reaches the exposition.
 *
 * The codes are the gateway overlay's own vocabulary
 * (`deploy/monitoring/ci/manifest-overlay.json`, `_comment`):
 * `E` eager scalar · `V` lazy vector children · `P` pre-created children ·
 * `C` QoS custom collector (sample-lazy) · `H` eager TTFB histogram ·
 * `Q` quota-lazy collector · `DP` datapath-gated scalar · `D` runtime
 * DPU-gated · `BD` doca-build-gated · `T` TTFT-window-lazy · `S`
 * startup-created child. Combined codes (`D+P`) apply both behaviours.
 */
export type ActivationKind =
	// Registered at init: the family is in the exposition from process start,
	// so its ABSENCE is not laziness. ⚠️ See `activationPrecondition` — an
	// eager COLLECTOR can still emit no series until its precondition holds.
	| 'eager'
	// A child exists only once written, so absence is expected until used.
	| 'lazy'
	// Behind a datapath / DPU / build gate. Without a scrape the datapath gate
	// counts as closed; see `DatapathGate`.
	| 'gated'
	// Unrecognised code — deny rather than guess.
	| 'unknown';

const EAGER_CODES: ReadonlySet<string> = new Set(['E', 'H', 'P', 'S']);
const LAZY_CODES: ReadonlySet<string> = new Set(['V', 'C', 'Q', 'T']);
const GATED_CODES: ReadonlySet<string> = new Set(['D', 'DP', 'BD']);

/**
 * The native-datapath gate (`DP`), which the gateway exports as
 * loxilb_datapath_metrics_available. `open` only when a scrape says so; the
 * `D` and `BD` gates have no such signal and always stay closed.
 */
export type DatapathGate = 'open' | 'closed';

/**
 * Map an `activation` code to its kind.
 *
 * ⚠️ Precedence is GATED > LAZY > EAGER for a combined code. A closed gate
 * makes a family absent no matter how eagerly it would otherwise register, so
 * reading `D+P` as "pre-created, must be present" would turn a correctly
 * gated-off family into a reported fault.
 *
 * With the datapath gate `open`, the `DP` part is dropped and the rest of the
 * code decides; a bare `DP` then has no part left and reads `unknown`.
 */
export function activationKindOf(code: string, datapath: DatapathGate = 'closed'): ActivationKind {
	const parts = code.split('+').map(p => p.trim()).filter(p => p.length > 0 && !(datapath === 'open' && p === 'DP'));
	if (parts.length === 0) return 'unknown';
	// An unrecognised part denies the whole code: a code this build cannot
	// fully read must not be answered from the half it happens to know.
	if (parts.some(p => !EAGER_CODES.has(p) && !LAZY_CODES.has(p) && !GATED_CODES.has(p))) return 'unknown';
	if (parts.some(p => GATED_CODES.has(p))) return 'gated';
	if (parts.some(p => LAZY_CODES.has(p))) return 'lazy';
	return 'eager';
}

export interface IManifestFamily {
	name: string;
	owner: string;
	class: ManifestClass;
	packaged: boolean;
	runtimeType: RuntimeMetricType;
	// Present when runtimeType is 'unknown': the unrecognized upstream token.
	rawType?: string;
	definitionMechanism: DefinitionMechanism;
	labels: string[];
	activation: string;
	/** Derived from `activation`; see `activationKindOf`. */
	activationKind: ActivationKind;
	/**
	 * What must be true before this family emits anything, verbatim from the
	 * manifest; `''` when unconditional.
	 *
	 * ⚠️⚠️ NOT implied by `activationKind`. Some gateway-scrape families are
	 * EAGER and still carry a precondition — `loxilb_ai_jwks_*` is registered
	 * at init but emits one series per configured JWT profile, so with no
	 * profile the family is legitimately absent. Any reading of absence must
	 * therefore check the precondition BEFORE the activation kind.
	 */
	activationPrecondition: string;
	implementationStatus: ImplementationStatus;
	/** Present when implementationStatus is 'unknown': the raw token. */
	rawImplementationStatus?: string;
	priority: string;
	privacy: string;
	waiver: string;
}

/** Normalize the upstream status token, denying anything unrecognised. */
export function normalizeImplementationStatus(upstream: string | undefined): Pick<IManifestFamily, 'implementationStatus' | 'rawImplementationStatus'> {
	if (upstream !== undefined && IMPLEMENTATION_STATUSES.has(upstream)) {
		return {implementationStatus: upstream as ImplementationStatus};
	}
	// A manifest vendored before the field existed lands here too, which is
	// correct: "this build cannot tell" rather than a fabricated status.
	return {implementationStatus: 'unknown', rawImplementationStatus: upstream ?? ''};
}

// Pinned runtime types for the custom-collector (`desc`) families: the
// generator cannot see past the Desc, but the collector sources fix them as
// 20 counters + 28 gauges + 2 histograms. On a manifest that predates
// `definition_mechanism` this table IS the type source, and a `desc` family
// missing from it surfaces as runtimeType 'unknown' (deny) until pinned. On a
// modern manifest the family carries a real type and this table is the
// cross-check that denies on disagreement — so an unpinned family would load
// unchecked rather than denied.
//
// Completeness is NOT left to discipline: `every desc family is pinned` in
// metricManifest.test.ts fails the build when a re-vendor introduces a `desc`
// family this table does not name. That gate exists because the failure it
// catches is silent — an unpinned family is adopted, not denied, so the
// cross-check goes quiet on exactly the families nobody has reviewed. Two
// consecutive gateway waves added `desc` families, and the manual check was
// missed once; enforce it, do not remember it.
//
// Each entry is verified against the collector source (the `prometheus.Desc`
// declaration and the `MustNewConstMetric` value type), never copied from the
// manifest's own `type` — a pin copied from the artifact it checks is no
// check at all.
export const DESC_RUNTIME_TYPES: Readonly<Record<string, RuntimeMetricType>> = {
	// QoS shaper collector: 4 counters + 4 gauges
	loxilb_proxy_qos_bytes_delayed_total: 'counter',
	loxilb_proxy_qos_bytes_passed_total: 'counter',
	loxilb_proxy_qos_park_seconds_total: 'counter',
	loxilb_proxy_qos_parks_total: 'counter',
	loxilb_proxy_qos_cbs_bytes: 'gauge',
	loxilb_proxy_qos_cir_bytes_per_second: 'gauge',
	loxilb_proxy_qos_parked_connections: 'gauge',
	loxilb_proxy_qos_tokens_bytes: 'gauge',
	// AI token-quota collector: 12 gauges across five identity scopes. All
	// emit prometheus.GaugeValue from tokenQuotaCollector.Collect
	// (api/prometheus/ai_metrics.go) and are computed AT SCRAPE TIME from
	// live rate-limiter state, so utilization is legitimately > 1.0 while a
	// bucket is in post-hoc debt — a consumer must not clamp it to 100% nor
	// read it as an error. A series is also absent until an identity has
	// both a quota bound and a charge, and is cleaned up after inactivity:
	// absent never means "no quota configured".
	loxilb_ai_token_quota_utilization: 'gauge',
	loxilb_ai_token_quota_limit_tokens: 'gauge',
	loxilb_ai_token_quota_model_utilization: 'gauge',
	loxilb_ai_token_quota_model_limit_tokens: 'gauge',
	loxilb_ai_user_token_quota_utilization: 'gauge',
	loxilb_ai_user_token_quota_limit_tokens: 'gauge',
	loxilb_ai_user_model_token_quota_utilization: 'gauge',
	loxilb_ai_user_model_token_quota_limit_tokens: 'gauge',
	// `key_id` is the store's opaque identifier, never key material.
	loxilb_ai_key_token_quota_utilization: 'gauge',
	loxilb_ai_key_token_quota_limit_tokens: 'gauge',
	loxilb_ai_vip_token_quota_utilization: 'gauge',
	loxilb_ai_vip_token_quota_limit_tokens: 'gauge',
	// TTFB ConstHistogram
	loxilb_proxy_http_ttfb_seconds: 'histogram',
	// JWKS key-store collector: 3 gauges
	loxilb_ai_jwks_keys: 'gauge',
	loxilb_ai_jwks_last_success_timestamp_seconds: 'gauge',
	loxilb_ai_jwks_usable: 'gauge',
	// Policer attachment collector: 1 gauge
	loxilb_policer_attached: 'gauge',
	// AI admission collector (api/prometheus/ai_admission_metrics.go):
	// 9 gauges + 1 ConstHistogram + 3 counters. adapt_state / adapt_reason are
	// one-hot state sets (0/1 per label value); adapt_moves_total is a counter
	// split by direction (Collect, gateway 64d95c2e); tenants_active is a gauge
	// (Collect, gateway 314fd6e8).
	loxilb_ai_admission_mode: 'gauge',
	loxilb_ai_admission_inflight: 'gauge',
	loxilb_ai_admission_limit: 'gauge',
	loxilb_ai_admission_queued: 'gauge',
	loxilb_ai_admission_queue_wait_seconds: 'histogram',
	loxilb_ai_admission_decisions_total: 'counter',
	loxilb_ai_admission_anomalies_total: 'counter',
	loxilb_ai_admission_effective_limit: 'gauge',
	loxilb_ai_admission_adapt_state: 'gauge',
	loxilb_ai_admission_adapt_reason: 'gauge',
	loxilb_ai_admission_warming_endpoints: 'gauge',
	loxilb_ai_admission_adapt_moves_total: 'counter',
	loxilb_ai_admission_tenants_active: 'gauge',
	// Audit writer collector (api/restapi/handler/audit_metrics.go):
	// 4 gauges + 14 counters. The two timestamps are Unix seconds, and
	// `reserve_breached` / `writer_up` are 0/1 states — gauges, not counters.
	loxilb_audit_writer_up: 'gauge',
	loxilb_audit_last_write_timestamp_seconds: 'gauge',
	loxilb_audit_last_heartbeat_timestamp_seconds: 'gauge',
	loxilb_audit_reserve_breached: 'gauge',
	loxilb_audit_records_written_total: 'counter',
	loxilb_audit_records_dropped_total: 'counter',
	loxilb_audit_result_write_failures_total: 'counter',
	loxilb_audit_write_failures_total: 'counter',
	loxilb_audit_sync_failures_total: 'counter',
	loxilb_audit_mgmt_timeouts_total: 'counter',
	loxilb_audit_writer_panics_total: 'counter',
	loxilb_audit_writer_restarts_total: 'counter',
	loxilb_audit_records_unattributed_total: 'counter',
	loxilb_audit_orphaned_intents_total: 'counter',
	loxilb_audit_segment_seal_failures_total: 'counter',
	loxilb_audit_segments_pruned_total: 'counter',
	loxilb_audit_originator_dropped_total: 'counter',
	loxilb_audit_delegation_lookups_total: 'counter',
	// Same collector, added at gateway 080d8b1b: the retention loss counter
	// and the per-sink export set (label `sink`). `sink_connected` is a 0/1
	// state and the two cursor lags are current distances — gauges.
	loxilb_audit_records_lost_to_retention_total: 'counter',
	loxilb_audit_sink_connected: 'gauge',
	loxilb_audit_sink_records_exported_total: 'counter',
	loxilb_audit_sink_export_failures_total: 'counter',
	loxilb_audit_sink_poison_total: 'counter',
	loxilb_audit_sink_lag_drops_total: 'counter',
	loxilb_audit_sink_cursor_lag_bytes: 'gauge',
	loxilb_audit_sink_cursor_lag_seconds: 'gauge',
	// Half-close collector (api/prometheus/halfclose_metrics.go):
	// 5 counters + 3 histograms. The three `_seconds` families are emitted
	// with MustNewConstHistogram, not as gauges.
	loxilb_proxy_halfclose_fin_gap_seconds: 'histogram',
	loxilb_proxy_halfclose_fin_total: 'counter',
	loxilb_proxy_halfclose_accel_early_fin_total: 'counter',
	loxilb_proxy_halfclose_tls_fin_total: 'counter',
	loxilb_proxy_client_reset_total: 'counter',
	loxilb_proxy_halfclose_user_agent_total: 'counter',
	loxilb_proxy_response_first_write_gap_seconds: 'histogram',
	loxilb_proxy_response_max_write_gap_seconds: 'histogram',
	// Half-close hold collector (api/prometheus/halfclose_hold_metrics.go):
	// 5 gauges + 6 counters. `hold_allowed`, `hold_cap_seconds` and
	// `hold_default_mode` report configuration, `held` / `held_oldest_seconds`
	// the current holds — all gauges.
	loxilb_proxy_halfclose_held: 'gauge',
	loxilb_proxy_halfclose_held_oldest_seconds: 'gauge',
	loxilb_proxy_halfclose_hold_allowed: 'gauge',
	loxilb_proxy_halfclose_hold_cap_seconds: 'gauge',
	loxilb_proxy_halfclose_hold_default_mode: 'gauge',
	loxilb_proxy_halfclose_hold_total: 'counter',
	loxilb_proxy_halfclose_hold_ended_total: 'counter',
	loxilb_proxy_halfclose_hold_expired_total: 'counter',
	loxilb_proxy_halfclose_hold_refused_total: 'counter',
	loxilb_proxy_halfclose_hold_spurious_wakeups_total: 'counter',
	loxilb_proxy_halfclose_accel_skipped_total: 'counter',
	// Gateway 9f5017e2 collectors, each read from its Collect (not the manifest):
	// api/prometheus/ai_class_config_metrics.go — CounterValue
	loxilb_ai_class_config_lkg_intervals_total: 'counter',
	// api/prometheus/ai_fc_band_metrics.go — CounterValue
	loxilb_ai_fc_band_total: 'counter',
	// api/prometheus/ai_admission_metrics.go — GaugeValue (kind=used|max)
	loxilb_ai_fc_tenant_slots: 'gauge',
	// api/prometheus/ai_key_lookup_metrics.go — histogram + 2 GaugeValue
	loxilb_ai_key_store_lookup_seconds: 'histogram',
	loxilb_ai_key_store_circuit_open: 'gauge',
	loxilb_ai_key_store_lookup_inflight: 'gauge',
	// api/prometheus/ai_store_write_metrics.go — CounterValue
	loxilb_ai_store_write_outcome_unknown_total: 'counter',
	// api/prometheus/kv_exact_metrics.go — 3 MustNewConstHistogram
	loxilb_kv_exact_stage_seconds: 'histogram',
	loxilb_kv_exact_prompt_blocks: 'histogram',
	loxilb_kv_exact_overlap_blocks: 'histogram',
	// api/prometheus/log_lines_dropped_metrics.go — CounterValue
	loxilb_log_lines_dropped_total: 'counter',
	// api/prometheus/sockproxy_pd_occupancy_metrics.go — 3 GaugeValue
	loxilb_pd_prefill_inflight: 'gauge',
	loxilb_pd_decode_inflight: 'gauge',
	loxilb_pd_parked_connections: 'gauge',
	// api/prometheus/sockproxy_pool_metrics.go — GaugeValue + CounterValue
	loxilb_proxy_pools_live: 'gauge',
	loxilb_proxy_pools_freed_total: 'counter',
	// api/prometheus/stream_abandon_metrics.go — counter, histogram, gauge
	loxilb_proxy_stream_abandoned_total: 'counter',
	loxilb_proxy_stream_abandon_age_seconds: 'histogram',
	loxilb_proxy_sse_stall_abort_seconds: 'gauge',
	// Gateway v0.9.9.2 (b02763e3), api/prometheus/lb_conn_count_metrics.go — CounterValue
	loxilb_lb_conn_count_corrections_total: 'counter',
	// Gateway 00c49706, api/prometheus/radix_metrics.go Collect — CounterValue, all three
	loxilb_ai_prefix_affinity_decisions_total: 'counter',
	loxilb_ai_prefix_affinity_learn_total: 'counter',
	loxilb_ai_prefix_affinity_scan_skip_total: 'counter',
};

const RUNTIME_TYPES: ReadonlySet<string> = new Set(['counter', 'gauge', 'histogram', 'summary', 'untyped']);

// Exported for fixture tests: future upstream tokens must degrade to the
// 'unknown' deny sentinel, never widen the runtime union.
//
// `mechanism` is the upstream `definition_mechanism` when the vendored
// manifest carries one. When it does, `type` is already a real Prometheus
// type even for custom-collector families, so DESC_RUNTIME_TYPES stops being
// the source of truth and becomes a cross-check — disagreement means upstream
// changed a collector's type under us, which is a contract change the UI has
// to see rather than silently adopt.
export function normalizeManifestType(name: string, upstream: string, mechanism?: string): Pick<IManifestFamily, 'runtimeType' | 'rawType' | 'definitionMechanism'> {
	if (mechanism !== undefined) {
		const declared: DefinitionMechanism = DEFINITION_MECHANISMS.has(mechanism) ? (mechanism as DefinitionMechanism) : 'direct';
		if (!RUNTIME_TYPES.has(upstream)) return {runtimeType: 'unknown', rawType: upstream, definitionMechanism: declared};
		const runtimeType = upstream as RuntimeMetricType;
		const pinned = DESC_RUNTIME_TYPES[name];
		// Deny on disagreement rather than trusting either side blindly.
		if (pinned !== undefined && pinned !== runtimeType) return {runtimeType: 'unknown', rawType: upstream, definitionMechanism: declared};
		return {runtimeType, definitionMechanism: declared};
	}
	if (RUNTIME_TYPES.has(upstream)) {
		return {runtimeType: upstream as RuntimeMetricType, definitionMechanism: 'direct'};
	}
	if (upstream === 'desc') {
		const pinned = DESC_RUNTIME_TYPES[name];
		return pinned
			? {runtimeType: pinned, definitionMechanism: 'desc'}
			: {runtimeType: 'unknown', rawType: upstream, definitionMechanism: 'desc'};
	}
	return {runtimeType: 'unknown', rawType: upstream, definitionMechanism: 'direct'};
}

interface IVendoredFamily {
	name: string;
	owner: string;
	class: string;
	packaged: boolean;
	type: string;
	// Absent in manifests vendored before gateway 27680379.
	definition_mechanism?: string;
	labels: string[];
	activation: string;
	// Both absent in manifests vendored before the writer-status wave.
	activation_precondition?: string;
	implementation_status?: string;
	priority: string;
	privacy: string;
	waiver: string;
}

export const manifestEnvelope = {
	schemaVersion: vendored.schemaVersion,
	sourceCommit: vendored.source.commit,
	vendoredAt: vendored.source.vendoredAt,
};

const families: ReadonlyMap<string, IManifestFamily> = new Map(
	(vendored.manifest.families as IVendoredFamily[]).map(f => [f.name, {
		name: f.name,
		owner: f.owner,
		class: f.class as ManifestClass,
		packaged: f.packaged,
		...normalizeManifestType(f.name, f.type, f.definition_mechanism),
		labels: f.labels,
		activation: f.activation,
		activationKind: activationKindOf(f.activation),
		activationPrecondition: f.activation_precondition ?? '',
		...normalizeImplementationStatus(f.implementation_status),
		priority: f.priority,
		privacy: f.privacy,
		waiver: f.waiver,
	}]),
);

export function getManifestFamily(name: string): IManifestFamily | undefined {
	return families.get(name);
}

export function allManifestFamilies(): IManifestFamily[] {
	return [...families.values()];
}

// Whether a family is part of the gateway scrape contract: listed, class
// "default", packaged, and with a known Prometheus runtime type. Deny by
// default — an unlisted name, an excluded class (standalone-*, aictrl-bridge,
// kv-agent-health, dpu-doca), or an unknown runtime type can never satisfy a
// capability requirement.
export function isGatewayScrapeFamily(name: string): boolean {
	const f = families.get(name);
	return f !== undefined && f.class === 'default' && f.packaged && f.runtimeType !== 'unknown';
}
