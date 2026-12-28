import {describe, expect, it} from 'vitest';
import envelope from '../api/gen/metric-manifest.json';
import {
	DESC_RUNTIME_TYPES,
	activationKindOf,
	allManifestFamilies,
	getManifestFamily,
	isGatewayScrapeFamily,
	manifestEnvelope,
	normalizeImplementationStatus,
	normalizeManifestType,
} from './metricManifest';

// Exercised against the REAL vendored manifest (src/api/gen/
// metric-manifest.json) — these tests double as the contract check that a
// re-vendor keeps the shapes the observability gating relies on. Counts are
// pinned to the manifest generation this code was verified against; a
// re-vendor that changes them must re-verify the per-page family sets before
// bumping the numbers.
//
// 194 (was 193) since the re-vendor to gateway 662c5ca2. The one added family
// is `loxilb_ai_worker_scrape_total` — the vLLM worker scraper's per-outcome
// counter. What the bump was re-verified against, because a count is the one
// assertion that can be made green by editing a digit:
//   - it is class `default` + packaged, so `isGatewayScrapeFamily` admits it
//     for the right reason and not by accident (asserted just below);
//   - activation `P` with an EMPTY precondition, so `absenceReading` calls it
//     `unexpected` when missing. That is correct rather than incidental: the
//     family exists to report "the scraper produced no sample at all", and the
//     gateway pre-creates its children at init precisely so that state is a
//     zero rather than an absence;
//   - no registry entry references it, which `capabilityRegistry.test.ts`
//     ("a manifest family no entry references has no effect on applicability")
//     already holds as a property rather than as a list — so the per-page
//     family sets are unchanged, and their own pins below stay put.
// It is `priority: diagnostic` and no panel surfaces it. That is a decision,
// not an oversight: surfacing worker-scrape health is new UI work, and it is
// recorded as a follow-up rather than smuggled into a re-vendor.
//
// 222 (was 194) since the re-vendor to gateway 2313d051. The 28 added families
// are the admission gate (`loxilb_ai_admission_*`, 7), the audit writer
// (`loxilb_audit_*`, 18) and the proxy accept/header drops
// (`loxilb_proxy_{listen_drops,listen_overflows,header_deadline_drops}_total`).
// Re-verified the same way:
//   - all 28 are class `default` + packaged, so they are admitted for the
//     right reason (asserted just below);
//   - the three proxy drop counters are activation `E` with an EMPTY
//     precondition, so `absenceReading` calls them `unexpected` when missing —
//     correct, they are registered at init. The other 25 are `C` (lazy); the
//     admission set carries a precondition (an AI-gateway service with a
//     model), the audit set none;
//   - none of the 250 families already vendored changed type, labels,
//     activation, precondition or implementation status — only source line
//     references moved — so the absence reading of every existing panel is
//     unchanged;
//   - no registry entry references the new families, so the per-page family
//     sets below stay put. Surfacing them is the follow-up UI work.
//
// 230 (was 222) since the re-vendor to gateway 64d95c2e. The 8 added families
// are the adaptive admission state (`loxilb_ai_admission_{effective_limit,
// adapt_state,adapt_reason,adapt_moves_total,warming_endpoints}`) and the
// proxy accept valve (`loxilb_proxy_{accept_blocked_total,accept_bound,
// context_inflight}`). Re-verified the same way:
//   - all 8 are class `default` + packaged;
//   - the 3 proxy families are activation `E` with an EMPTY precondition
//     (registered at init, so a missing one is `unexpected`); the 5 admission
//     families are `C` with the AI-gateway-service precondition;
//   - the 5 admission families are custom-collector (`desc`) families, their
//     types pinned in DESC_RUNTIME_TYPES from the gateway's Collect, not from
//     the manifest;
//   - none of the 222 families already vendored changed type, labels,
//     activation, precondition or implementation status — only source line
//     references and consumer lists moved;
//   - no registry entry references the new families. Whether an urgent signal
//     needs any of them is decided with the admission read-back work.
//
// 231 (was 230) since the re-vendor to gateway 314fd6e8: the per-pool tenant
// count `loxilb_ai_admission_tenants_active` (class `default`, packaged,
// activation `C`, a `desc` gauge pinned from Collect). No existing family
// changed beyond source line references.
//
// 258 (was 231) since the re-vendor to gateway 080d8b1b. The 27 added families
// are the audit trail's retention loss and per-sink export set
// (`loxilb_audit_records_lost_to_retention_total`, `loxilb_audit_sink_*`, 8)
// and the proxy half-close accounting (`loxilb_proxy_halfclose_*`,
// `loxilb_proxy_client_reset_total`,
// `loxilb_proxy_response_{first,max}_write_gap_seconds`, 19). Re-verified the
// same way:
//   - all 27 are class `default` + packaged;
//   - the 8 audit families are activation `C`; of the 19 proxy families 9 are
//     `E` and 10 are `P`. None carries a precondition;
//   - all 27 are custom-collector (`desc`) families, their types pinned in
//     DESC_RUNTIME_TYPES from the three collectors' Collect — 16 counters,
//     8 gauges and 3 histograms (MustNewConstHistogram);
//   - none of the 231 families already vendored changed type, labels,
//     activation, precondition or implementation status — source line
//     references moved, and 6 KV families gained verification evidence;
//   - no registry entry references the new families, so the per-page family
//     sets below stay put. Whether the audit panel needs a sink signal is
//     decided as its own UI work, not in a re-vendor.
//
// 293 (was 258) since the re-vendor to gateway 9f5017e2. The 35 added families
// are all class `default` + packaged. 19 are custom-collector (`desc`) families
// whose types were read from each collector's Collect at that commit, not from
// the manifest: 6 counters (ai_class_config_lkg_intervals_total,
// ai_fc_band_total, ai_store_write_outcome_unknown_total,
// log_lines_dropped_total, proxy_pools_freed_total,
// proxy_stream_abandoned_total), 8 gauges (ai_fc_tenant_slots,
// ai_key_store_circuit_open, ai_key_store_lookup_inflight,
// pd_{prefill,decode}_inflight, pd_parked_connections, proxy_pools_live,
// proxy_sse_stall_abort_seconds) and 5 histograms emitted with
// MustNewConstHistogram (ai_key_store_lookup_seconds,
// kv_exact_{stage_seconds,prompt_blocks,overlap_blocks},
// proxy_stream_abandon_age_seconds). Registry entries for the band-outcome,
// log-loss and pool families are added with the QoS tiles, not here.
//
// 304 (was 298) since the re-vendor to gateway v0.9.9.2 (b02763e3). The 6
// added families are all class `default` + packaged + `priority: diagnostic`:
// bgp_adoption_dropped_attributes, bgp_daemon_config_pending,
// boot_bgp_pending, datapath_metrics_available (gauges, promauto),
// ha_election_events_total (counter, promauto) and
// lb_conn_count_corrections_total (counter, `desc`; its type was read from
// api/prometheus/lb_conn_count_metrics.go Collect at that commit, CounterValue).
// No registry entry references them. Of the families already vendored, none
// changed type, labels, class, packaging, mechanism, priority or
// implementation status; 192 gained the activation prefix `DP+` (gated on the
// native datapath, see `loxilb_datapath_metrics_available`), 118 gained a
// precondition that names that gate, and token_quota_cold_open_total's
// precondition was reworded. The absence of a DP-gated family is judged
// against loxilb_datapath_metrics_available in the same scrape (see
// familyActivation.test.ts); the new precondition of 69 families only
// restated that gate, until the re-vendor to gateway 901db0b6 emptied it.
//
// 298 (was 293) since the re-vendor to gateway 55523449. The 5 added families
// are the Endpoint Picker set (`loxilb_ai_epp_*`). Re-verified the same way:
//   - all 5 are class `default` + packaged and `priority: diagnostic`;
//   - requests_total and candidates_rejected_total are activation `V` and
//     duration_seconds is `E`, all three conditional on a rule with an Endpoint
//     Picker; inflight and pending are `E` with no precondition, because each
//     is a gauge callback that answers from init;
//   - inflight and pending introduced the upstream status `definition-only`
//     (no pushed writer to map). `valueTrust` reads it as unverified;
//   - no registry entry references them and no panel surfaces them. The
//     decision is recorded in api-spec/KNOWN_CONTRACT_GAPS.json.
//
// 312 (was 304) since the re-vendor to gateway 00c49706. The 8 added families
// are the prefix affinity set (`loxilb_ai_prefix_affinity_{decisions,learn,
// scan_skip}_total`), the backend connection pool
// (`loxilb_proxy_backend_pool_{idle_connections,reuse_total,
// unanswered_total}`) and the TLS handshake pair
// (`loxilb_proxy_tls_handshake_drops_total`,
// `loxilb_proxy_tls_handshakes_pending`). Re-verified the same way:
//   - all 8 are class `default` + packaged and `priority: diagnostic`;
//   - the 3 prefix affinity families are activation `DP+C`, conditional on a
//     full-proxy AI rule with prefix_affinity_mode radix. They are
//     custom-collector (`desc`) families; their types were read from
//     api/prometheus/radix_metrics.go Collect at that commit, CounterValue for
//     all three, not from the manifest. That makes 106 `desc` families, 47 of
//     them counters;
//   - the other 5 are promauto families (api/prometheus/sockproxy_metrics.go):
//     idle_connections, reuse_total, unanswered_total and handshakes_pending
//     are `DP+E`, handshake_drops_total is `DP+P`. Each carries a precondition
//     that names the datapath gate and then says the family is present at 0
//     from the first collection, so an absent one reads conditional whatever
//     the gate says (recorded in api-spec/KNOWN_CONTRACT_GAPS.json);
//   - 201 families (was 193) now carry `DP`. All 8 added ones have a
//     precondition, so the 59 the gate decides and the 69 whose precondition
//     only restates the gate are unchanged (familyActivation.test.ts);
//   - none of the 360 families already vendored changed type, labels, class,
//     packaging, mechanism, priority, activation, precondition or
//     implementation status; source line references moved and two notes were
//     reworded;
//   - no registry entry references the new families and no panel surfaces
//     them.
//
// Still 312 since the re-vendor to gateway 901db0b6: no family was added or
// removed, and none changed type, labels, class, packaging, mechanism,
// priority or implementation status. Re-verified the same way:
//   - the precondition that only restated the datapath gate is empty for all
//     69 families that carried it, so the gate decides 128 families (was 59)
//     and an absent one reads as a fault or as not yet used when the gate is
//     open (familyActivation.test.ts);
//   - lb_conn_count_corrections_total is activation `E` (was `C`): its
//     collector sends one unlabelled value on every scrape. Its type is
//     unchanged;
//   - the other changes are source line references, notes and evidence texts.

describe('vendored envelope', () => {
	it('carries UI-owned provenance the upstream artifact lacks', () => {
		expect(manifestEnvelope.schemaVersion).toBe(1);
		expect(manifestEnvelope.sourceCommit).toMatch(/^[0-9a-f]{40}$/);
		expect(manifestEnvelope.vendoredAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
	});

	it('is internally consistent with the upstream contract block', () => {
		expect(envelope.manifest.contract.total).toBe(envelope.manifest.families.length);
		expect(allManifestFamilies()).toHaveLength(envelope.manifest.contract.total);
	});
});

describe('gateway scrape applicability (class + packaged)', () => {
	it('marks exactly the packaged default class as gateway-applicable', () => {
		const applicable = allManifestFamilies().filter(f => isGatewayScrapeFamily(f.name));
		expect(applicable).toHaveLength(312);
		for (const f of applicable) {
			expect(f.class).toBe('default');
			expect(f.packaged).toBe(true);
		}
	});

	it('denies unlisted family names (deny-by-default)', () => {
		expect(isGatewayScrapeFamily('loxilb_no_such_family_total')).toBe(false);
		// Dependency families are on the scrape but are not contract families.
		expect(isGatewayScrapeFamily('go_goroutines')).toBe(false);
		expect(isGatewayScrapeFamily('process_cpu_seconds_total')).toBe(false);
		expect(isGatewayScrapeFamily('promhttp_metric_handler_requests_total')).toBe(false);
	});

	it('denies every excluded-class family, including the gateway look-alikes', () => {
		// These names LOOK like gateway families but live on other scrape
		// targets: the standalone KV agent, its health probe, and the AI
		// controller bridge. They must never become gateway-applicable.
		const traps = [
			'loxilb_kv_fetch_total',
			'loxilb_kv_fetch_errors_total',
			'loxilb_kv_bytes_transferred_total',
			'loxilb_kv_evictions_total',
			'loxilb_kv_agent_up',
			'loxilb_pd_ctrl_alpha',
			'loxilb_pd_ctrl_applied_epoch',
			'loxilb_pd_ctrl_effective_weight',
			'loxilb_pd_ctrl_mode',
			'loxilb_pd_ctrl_nacks_total',
			'loxilb_pd_ctrl_override_events_total',
			'loxilb_pd_ctrl_snapshots_applied_total',
			'loxilb_pd_ctrl_state',
		];
		for (const name of traps) {
			expect(getManifestFamily(name), `${name} should exist in the manifest`).toBeDefined();
			expect(isGatewayScrapeFamily(name), `${name} must not be gateway-applicable`).toBe(false);
		}

		const excluded = ['standalone-controller', 'standalone-kv-agent', 'kv-agent-health', 'aictrl-bridge', 'dpu-doca'];
		for (const f of allManifestFamilies()) {
			if (excluded.includes(f.class)) {
				expect(isGatewayScrapeFamily(f.name), `${f.name} (class ${f.class})`).toBe(false);
			}
		}
	});
});

describe('desc normalization (definition mechanism vs runtime type)', () => {
	it('pins the 106 custom-collector families to 47 counters + 49 gauges + 10 histograms', () => {
		const desc = allManifestFamilies().filter(f => f.definitionMechanism === 'desc');
		expect(desc.map(f => f.name).sort()).toEqual([
			'loxilb_ai_admission_adapt_moves_total',
			'loxilb_ai_admission_adapt_reason',
			'loxilb_ai_admission_adapt_state',
			'loxilb_ai_admission_anomalies_total',
			'loxilb_ai_admission_decisions_total',
			'loxilb_ai_admission_effective_limit',
			'loxilb_ai_admission_inflight',
			'loxilb_ai_admission_limit',
			'loxilb_ai_admission_mode',
			'loxilb_ai_admission_queue_wait_seconds',
			'loxilb_ai_admission_queued',
			'loxilb_ai_admission_tenants_active',
			'loxilb_ai_admission_warming_endpoints',
			'loxilb_ai_class_config_lkg_intervals_total',
			'loxilb_ai_fc_band_total',
			'loxilb_ai_fc_tenant_slots',
			'loxilb_ai_jwks_keys',
			'loxilb_ai_jwks_last_success_timestamp_seconds',
			'loxilb_ai_jwks_usable',
			'loxilb_ai_key_store_circuit_open',
			'loxilb_ai_key_store_lookup_inflight',
			'loxilb_ai_key_store_lookup_seconds',
			'loxilb_ai_key_token_quota_limit_tokens',
			'loxilb_ai_key_token_quota_utilization',
			'loxilb_ai_prefix_affinity_decisions_total',
			'loxilb_ai_prefix_affinity_learn_total',
			'loxilb_ai_prefix_affinity_scan_skip_total',
			'loxilb_ai_store_write_outcome_unknown_total',
			'loxilb_ai_token_quota_limit_tokens',
			'loxilb_ai_token_quota_model_limit_tokens',
			'loxilb_ai_token_quota_model_utilization',
			'loxilb_ai_token_quota_utilization',
			'loxilb_ai_user_model_token_quota_limit_tokens',
			'loxilb_ai_user_model_token_quota_utilization',
			'loxilb_ai_user_token_quota_limit_tokens',
			'loxilb_ai_user_token_quota_utilization',
			'loxilb_ai_vip_token_quota_limit_tokens',
			'loxilb_ai_vip_token_quota_utilization',
			'loxilb_audit_delegation_lookups_total',
			'loxilb_audit_last_heartbeat_timestamp_seconds',
			'loxilb_audit_last_write_timestamp_seconds',
			'loxilb_audit_mgmt_timeouts_total',
			'loxilb_audit_originator_dropped_total',
			'loxilb_audit_orphaned_intents_total',
			'loxilb_audit_records_dropped_total',
			'loxilb_audit_records_lost_to_retention_total',
			'loxilb_audit_records_unattributed_total',
			'loxilb_audit_records_written_total',
			'loxilb_audit_reserve_breached',
			'loxilb_audit_result_write_failures_total',
			'loxilb_audit_segment_seal_failures_total',
			'loxilb_audit_segments_pruned_total',
			'loxilb_audit_sink_connected',
			'loxilb_audit_sink_cursor_lag_bytes',
			'loxilb_audit_sink_cursor_lag_seconds',
			'loxilb_audit_sink_export_failures_total',
			'loxilb_audit_sink_lag_drops_total',
			'loxilb_audit_sink_poison_total',
			'loxilb_audit_sink_records_exported_total',
			'loxilb_audit_sync_failures_total',
			'loxilb_audit_write_failures_total',
			'loxilb_audit_writer_panics_total',
			'loxilb_audit_writer_restarts_total',
			'loxilb_audit_writer_up',
			'loxilb_kv_exact_overlap_blocks',
			'loxilb_kv_exact_prompt_blocks',
			'loxilb_kv_exact_stage_seconds',
			'loxilb_lb_conn_count_corrections_total',
			'loxilb_log_lines_dropped_total',
			'loxilb_pd_decode_inflight',
			'loxilb_pd_parked_connections',
			'loxilb_pd_prefill_inflight',
			'loxilb_policer_attached',
			'loxilb_proxy_client_reset_total',
			'loxilb_proxy_halfclose_accel_early_fin_total',
			'loxilb_proxy_halfclose_accel_skipped_total',
			'loxilb_proxy_halfclose_fin_gap_seconds',
			'loxilb_proxy_halfclose_fin_total',
			'loxilb_proxy_halfclose_held',
			'loxilb_proxy_halfclose_held_oldest_seconds',
			'loxilb_proxy_halfclose_hold_allowed',
			'loxilb_proxy_halfclose_hold_cap_seconds',
			'loxilb_proxy_halfclose_hold_default_mode',
			'loxilb_proxy_halfclose_hold_ended_total',
			'loxilb_proxy_halfclose_hold_expired_total',
			'loxilb_proxy_halfclose_hold_refused_total',
			'loxilb_proxy_halfclose_hold_spurious_wakeups_total',
			'loxilb_proxy_halfclose_hold_total',
			'loxilb_proxy_halfclose_tls_fin_total',
			'loxilb_proxy_halfclose_user_agent_total',
			'loxilb_proxy_http_ttfb_seconds',
			'loxilb_proxy_pools_freed_total',
			'loxilb_proxy_pools_live',
			'loxilb_proxy_qos_bytes_delayed_total',
			'loxilb_proxy_qos_bytes_passed_total',
			'loxilb_proxy_qos_cbs_bytes',
			'loxilb_proxy_qos_cir_bytes_per_second',
			'loxilb_proxy_qos_park_seconds_total',
			'loxilb_proxy_qos_parked_connections',
			'loxilb_proxy_qos_parks_total',
			'loxilb_proxy_qos_tokens_bytes',
			'loxilb_proxy_response_first_write_gap_seconds',
			'loxilb_proxy_response_max_write_gap_seconds',
			'loxilb_proxy_sse_stall_abort_seconds',
			'loxilb_proxy_stream_abandon_age_seconds',
			'loxilb_proxy_stream_abandoned_total',
		]);

		const byType = (t: string) => desc.filter(f => f.runtimeType === t).map(f => f.name).sort();
		expect(byType('counter')).toEqual([
			'loxilb_ai_admission_adapt_moves_total',
			'loxilb_ai_admission_anomalies_total',
			'loxilb_ai_admission_decisions_total',
			'loxilb_ai_class_config_lkg_intervals_total',
			'loxilb_ai_fc_band_total',
			'loxilb_ai_prefix_affinity_decisions_total',
			'loxilb_ai_prefix_affinity_learn_total',
			'loxilb_ai_prefix_affinity_scan_skip_total',
			'loxilb_ai_store_write_outcome_unknown_total',
			'loxilb_audit_delegation_lookups_total',
			'loxilb_audit_mgmt_timeouts_total',
			'loxilb_audit_originator_dropped_total',
			'loxilb_audit_orphaned_intents_total',
			'loxilb_audit_records_dropped_total',
			'loxilb_audit_records_lost_to_retention_total',
			'loxilb_audit_records_unattributed_total',
			'loxilb_audit_records_written_total',
			'loxilb_audit_result_write_failures_total',
			'loxilb_audit_segment_seal_failures_total',
			'loxilb_audit_segments_pruned_total',
			'loxilb_audit_sink_export_failures_total',
			'loxilb_audit_sink_lag_drops_total',
			'loxilb_audit_sink_poison_total',
			'loxilb_audit_sink_records_exported_total',
			'loxilb_audit_sync_failures_total',
			'loxilb_audit_write_failures_total',
			'loxilb_audit_writer_panics_total',
			'loxilb_audit_writer_restarts_total',
			'loxilb_lb_conn_count_corrections_total',
			'loxilb_log_lines_dropped_total',
			'loxilb_proxy_client_reset_total',
			'loxilb_proxy_halfclose_accel_early_fin_total',
			'loxilb_proxy_halfclose_accel_skipped_total',
			'loxilb_proxy_halfclose_fin_total',
			'loxilb_proxy_halfclose_hold_ended_total',
			'loxilb_proxy_halfclose_hold_expired_total',
			'loxilb_proxy_halfclose_hold_refused_total',
			'loxilb_proxy_halfclose_hold_spurious_wakeups_total',
			'loxilb_proxy_halfclose_hold_total',
			'loxilb_proxy_halfclose_tls_fin_total',
			'loxilb_proxy_halfclose_user_agent_total',
			'loxilb_proxy_pools_freed_total',
			'loxilb_proxy_qos_bytes_delayed_total',
			'loxilb_proxy_qos_bytes_passed_total',
			'loxilb_proxy_qos_park_seconds_total',
			'loxilb_proxy_qos_parks_total',
			'loxilb_proxy_stream_abandoned_total',
		]);
		expect(byType('gauge')).toEqual([
			'loxilb_ai_admission_adapt_reason',
			'loxilb_ai_admission_adapt_state',
			'loxilb_ai_admission_effective_limit',
			'loxilb_ai_admission_inflight',
			'loxilb_ai_admission_limit',
			'loxilb_ai_admission_mode',
			'loxilb_ai_admission_queued',
			'loxilb_ai_admission_tenants_active',
			'loxilb_ai_admission_warming_endpoints',
			'loxilb_ai_fc_tenant_slots',
			'loxilb_ai_jwks_keys',
			'loxilb_ai_jwks_last_success_timestamp_seconds',
			'loxilb_ai_jwks_usable',
			'loxilb_ai_key_store_circuit_open',
			'loxilb_ai_key_store_lookup_inflight',
			'loxilb_ai_key_token_quota_limit_tokens',
			'loxilb_ai_key_token_quota_utilization',
			'loxilb_ai_token_quota_limit_tokens',
			'loxilb_ai_token_quota_model_limit_tokens',
			'loxilb_ai_token_quota_model_utilization',
			'loxilb_ai_token_quota_utilization',
			'loxilb_ai_user_model_token_quota_limit_tokens',
			'loxilb_ai_user_model_token_quota_utilization',
			'loxilb_ai_user_token_quota_limit_tokens',
			'loxilb_ai_user_token_quota_utilization',
			'loxilb_ai_vip_token_quota_limit_tokens',
			'loxilb_ai_vip_token_quota_utilization',
			'loxilb_audit_last_heartbeat_timestamp_seconds',
			'loxilb_audit_last_write_timestamp_seconds',
			'loxilb_audit_reserve_breached',
			'loxilb_audit_sink_connected',
			'loxilb_audit_sink_cursor_lag_bytes',
			'loxilb_audit_sink_cursor_lag_seconds',
			'loxilb_audit_writer_up',
			'loxilb_pd_decode_inflight',
			'loxilb_pd_parked_connections',
			'loxilb_pd_prefill_inflight',
			'loxilb_policer_attached',
			'loxilb_proxy_halfclose_held',
			'loxilb_proxy_halfclose_held_oldest_seconds',
			'loxilb_proxy_halfclose_hold_allowed',
			'loxilb_proxy_halfclose_hold_cap_seconds',
			'loxilb_proxy_halfclose_hold_default_mode',
			'loxilb_proxy_pools_live',
			'loxilb_proxy_qos_cbs_bytes',
			'loxilb_proxy_qos_cir_bytes_per_second',
			'loxilb_proxy_qos_parked_connections',
			'loxilb_proxy_qos_tokens_bytes',
			'loxilb_proxy_sse_stall_abort_seconds',
		]);
		expect(byType('histogram')).toEqual([
			'loxilb_ai_admission_queue_wait_seconds',
			'loxilb_ai_key_store_lookup_seconds',
			'loxilb_kv_exact_overlap_blocks',
			'loxilb_kv_exact_prompt_blocks',
			'loxilb_kv_exact_stage_seconds',
			'loxilb_proxy_halfclose_fin_gap_seconds',
			'loxilb_proxy_http_ttfb_seconds',
			'loxilb_proxy_response_first_write_gap_seconds',
			'loxilb_proxy_response_max_write_gap_seconds',
			'loxilb_proxy_stream_abandon_age_seconds',
		]);
	});

	// ---------------------------------------------------------------
	// The self-policing gate.
	//
	// Since the manifest started carrying `definition_mechanism`, a `desc`
	// family arrives with a real Prometheus type, so DESC_RUNTIME_TYPES is a
	// cross-check rather than the type source. A cross-check only fires where
	// a pin exists: an UNPINNED desc family is therefore adopted on upstream's
	// word alone — silently, with no unknown type and no failing assertion to
	// notice it. The guard goes quiet on precisely the families nobody has
	// reviewed.
	//
	// The list assertions above do catch this, but only because someone
	// remembered to extend them; two consecutive gateway waves added desc
	// families and the manual check was missed once already. These two tests
	// make completeness structural, so the next re-vendor cannot widen the
	// blind spot by omission.
	describe('pin-table completeness is enforced, not remembered', () => {
		it('pins every desc family in the vendored manifest', () => {
			const unpinned = allManifestFamilies()
				.filter(f => f.definitionMechanism === 'desc')
				.map(f => f.name)
				.filter(name => DESC_RUNTIME_TYPES[name] === undefined)
				.sort();

			expect(
				unpinned,
				`Unpinned custom-collector (desc) families: ${unpinned.join(', ')}.\n` +
				'A re-vendor introduced these and they are being adopted UNCHECKED — ' +
				'the manifest type is taken on trust because no pin exists to disagree ' +
				'with it. For each one, read the prometheus.NewDesc declaration AND the ' +
				'MustNewConstMetric value type in the gateway collector source, then add ' +
				'the verified type to DESC_RUNTIME_TYPES. Do not copy the type from the ' +
				'manifest: a pin copied from the artifact it checks is not a check.',
			).toEqual([]);
		});

		it('carries no pin for a family the vendored manifest no longer declares', () => {
			// A stale pin is the same blind spot wearing the opposite face: if
			// upstream renames a collector family, the old name keeps a pin that
			// can never fire while the new name has none. Requiring the table to
			// describe exactly the vendored manifest turns a rename into a
			// failure on both halves.
			const declared = new Set(
				allManifestFamilies().filter(f => f.definitionMechanism === 'desc').map(f => f.name),
			);
			const stale = Object.keys(DESC_RUNTIME_TYPES).filter(name => !declared.has(name)).sort();

			expect(
				stale,
				`DESC_RUNTIME_TYPES pins families absent from the vendored manifest: ${stale.join(', ')}.\n` +
				'Either upstream removed them (drop the pins) or renamed them (pin the ' +
				'new names after verifying their types at the collector source).',
			).toEqual([]);
		});

		it('agrees with the manifest on the type of every family it pins', () => {
			// Redundant with normalizeManifestType's deny-on-disagreement only in
			// effect: that path reports a disagreement as runtimeType 'unknown',
			// which reads as "UI cannot map this type" rather than "upstream
			// changed a collector's type under us". Assert it where the diagnosis
			// is unambiguous.
			const disagreements = allManifestFamilies()
				.filter(f => f.definitionMechanism === 'desc')
				.filter(f => {
					const pinned = DESC_RUNTIME_TYPES[f.name];
					return pinned !== undefined && pinned !== f.runtimeType;
				})
				.map(f => `${f.name}: pinned ${DESC_RUNTIME_TYPES[f.name]}, manifest ${f.rawType ?? f.runtimeType}`);

			expect(
				disagreements,
				`Pinned type disagrees with the vendored manifest:\n${disagreements.join('\n')}\n` +
				'Upstream changed a collector\'s runtime type. Confirm the change at the ' +
				'collector source and re-pin deliberately — this is a contract change, ' +
				'not a pin that drifted.',
			).toEqual([]);
		});
	});

	it('never leaks "desc" or any other extractor token into the runtime type union', () => {
		const runtime = ['counter', 'gauge', 'histogram', 'summary', 'untyped', 'unknown'];
		for (const f of allManifestFamilies()) {
			expect(runtime, `${f.name} runtimeType ${f.runtimeType}`).toContain(f.runtimeType);
			if (f.runtimeType !== 'unknown') expect(f.rawType).toBeUndefined();
		}
		// The current vendored generation has no unknown-typed family at all.
		expect(allManifestFamilies().filter(f => f.runtimeType === 'unknown')).toEqual([]);
	});

	// Gateway 27680379 began stating the mechanism upstream instead of
	// smuggling it through `type: "desc"`. These pin that the UI reads it, and
	// that the two vocabularies coexist — a manifest vendored from an older
	// gateway must keep loading identically.
	it('takes the mechanism from upstream when the manifest declares one', () => {
		expect(normalizeManifestType('loxilb_lb_rules', 'gauge', 'promauto')).toEqual({
			runtimeType: 'gauge', definitionMechanism: 'promauto',
		});
		expect(normalizeManifestType('loxilb_kv_agent_up', 'gauge', 'manual')).toEqual({
			runtimeType: 'gauge', definitionMechanism: 'manual',
		});
		// A declared desc family now carries a real type instead of the sentinel.
		expect(normalizeManifestType('loxilb_proxy_qos_parks_total', 'counter', 'desc')).toEqual({
			runtimeType: 'counter', definitionMechanism: 'desc',
		});
	});

	it('denies when upstream contradicts a pinned custom-collector type', () => {
		// The pins were derived from the collector sources independently. If
		// upstream ever disagrees, one of the two is wrong about the wire —
		// deny rather than pick a side and compute a wrong rate from it.
		expect(normalizeManifestType('loxilb_proxy_qos_parks_total', 'gauge', 'desc')).toEqual({
			runtimeType: 'unknown', rawType: 'gauge', definitionMechanism: 'desc',
		});
	});

	it('keeps an unrecognized mechanism from widening the vocabulary', () => {
		expect(normalizeManifestType('loxilb_x', 'counter', 'someNewMechanism')).toEqual({
			runtimeType: 'counter', definitionMechanism: 'direct',
		});
		// An unusable type is still denied no matter what the mechanism says.
		expect(normalizeManifestType('loxilb_x', 'info', 'promauto')).toEqual({
			runtimeType: 'unknown', rawType: 'info', definitionMechanism: 'promauto',
		});
	});

	it('degrades unrecognized future tokens to the unknown deny sentinel', () => {
		// A future desc family the UI has not pinned yet: mechanism recorded,
		// runtime type denied until explicitly contracted.
		expect(normalizeManifestType('loxilb_future_collector_thing', 'desc')).toEqual({
			runtimeType: 'unknown', rawType: 'desc', definitionMechanism: 'desc',
		});
		// A wholly new upstream token must not widen the union.
		expect(normalizeManifestType('loxilb_whatever', 'info')).toEqual({
			runtimeType: 'unknown', rawType: 'info', definitionMechanism: 'direct',
		});
		// Known runtime tokens pass through untouched.
		expect(normalizeManifestType('loxilb_x', 'counter')).toEqual({
			runtimeType: 'counter', definitionMechanism: 'direct',
		});
		expect(normalizeManifestType('loxilb_x', 'untyped')).toEqual({
			runtimeType: 'untyped', definitionMechanism: 'direct',
		});
	});
});

//---------------------------------------------------------
// Activation kind and implementation status
//---------------------------------------------------------

describe('activationKindOf', () => {
	it('maps the overlay vocabulary to when a family reaches the exposition', () => {
		// Codes from deploy/monitoring/ci/manifest-overlay.json's own _comment.
		for (const eager of ['E', 'H', 'P', 'S']) expect(activationKindOf(eager), eager).toBe('eager');
		for (const lazy of ['V', 'C', 'Q', 'T']) expect(activationKindOf(lazy), lazy).toBe('lazy');
		for (const gated of ['D', 'DP', 'BD']) expect(activationKindOf(gated), gated).toBe('gated');
	});

	it('⭐ ranks a gate above eagerness in a combined code', () => {
		// A closed gate makes a family absent no matter how eagerly it would
		// register, so reading `D+P` as "pre-created, must be present" would
		// turn a correctly gated-off family into a reported fault.
		expect(activationKindOf('D+P')).toBe('gated');
		expect(activationKindOf('D+E')).toBe('gated');
		expect(activationKindOf('BD+P')).toBe('gated');
		expect(activationKindOf('D+V')).toBe('gated');
	});

	it('⭐ reads the rest of the code when the datapath gate is open', () => {
		expect(activationKindOf('DP+E', 'open')).toBe('eager');
		expect(activationKindOf('DP+P', 'open')).toBe('eager');
		expect(activationKindOf('DP+V', 'open')).toBe('lazy');
		expect(activationKindOf('DP+C', 'open')).toBe('lazy');
		// Nothing is left of a bare `DP`: no part, no answer.
		expect(activationKindOf('DP', 'open')).toBe('unknown');
		expect(activationKindOf('DP+Z', 'open')).toBe('unknown');
	});

	it('⭐ keeps the gates it cannot see closed when the datapath gate is open', () => {
		expect(activationKindOf('D+E', 'open')).toBe('gated');
		expect(activationKindOf('BD+P', 'open')).toBe('gated');
		expect(activationKindOf('D+DP+E', 'open')).toBe('gated');
		expect(activationKindOf('BD+DP+V', 'open')).toBe('gated');
	});

	it('reads the datapath gate as closed unless told it is open', () => {
		for (const code of ['DP', 'DP+E', 'DP+C']) {
			expect(activationKindOf(code), code).toBe('gated');
			expect(activationKindOf(code, 'closed'), code).toBe('gated');
		}
	});

	it('⚠️ denies a code containing any part it does not know', () => {
		// Answering from the half it recognises would adopt an unreviewed
		// upstream behaviour silently — the same deny-by-default rule the
		// runtime-type union follows.
		expect(activationKindOf('E+Z')).toBe('unknown');
		expect(activationKindOf('Z')).toBe('unknown');
		expect(activationKindOf('')).toBe('unknown');
		expect(activationKindOf('+')).toBe('unknown');
	});
});

describe('normalizeImplementationStatus', () => {
	it('accepts the four upstream statuses and denies anything else', () => {
		for (const ok of ['verified-runtime', 'verified-static', 'conditional-with-proven-writer', 'writer-mapped']) {
			expect(normalizeImplementationStatus(ok), ok).toEqual({implementationStatus: ok});
		}
		expect(normalizeImplementationStatus('provisional')).toEqual({
			implementationStatus: 'unknown', rawImplementationStatus: 'provisional',
		});
	});

	it('reads a manifest that predates the field as unknown, not as verified', () => {
		// "This build cannot tell" is the honest answer; inventing a status
		// would let an unverified family caption itself as proven.
		expect(normalizeImplementationStatus(undefined)).toEqual({
			implementationStatus: 'unknown', rawImplementationStatus: '',
		});
	});
});

describe('the real vendored manifest carries activation and implementation metadata', () => {
	const gateway = allManifestFamilies().filter(f => isGatewayScrapeFamily(f.name));

	it('classifies the activation of every gateway-scrape family', () => {
		// An 'unknown' here means a re-vendor introduced an activation code
		// this build cannot read — which silently degrades every absence
		// explanation, so it must fail the build instead.
		const unknown = gateway.filter(f => f.activationKind === 'unknown').map(f => `${f.name}=${f.activation}`);
		expect(unknown).toEqual([]);
	});

	it('gives every gateway-scrape family a known implementation status', () => {
		const unknown = gateway.filter(f => f.implementationStatus === 'unknown').map(f => f.name);
		expect(unknown).toEqual([]);
	});

	it('⭐ upholds the generator rule that a conditional status carries a precondition', () => {
		// gen-metric-manifest.py fails on "conditional status with no
		// activation precondition", so `absenceReading` can rely on the text
		// being there for these. Pinned here because the UI depends on it.
		const missing = gateway
			.filter(f => f.implementationStatus === 'conditional-with-proven-writer' && f.activationPrecondition.trim() === '')
			.map(f => f.name);
		expect(missing).toEqual([]);
	});

	it('⚠️⚠️ still has EAGER families that carry a precondition', () => {
		// The ordering trap absenceReading exists for: eager does NOT mean
		// always-present. If this ever becomes empty, the precondition-first
		// ordering is no longer load-bearing and the reasoning should be
		// re-read rather than the test deleted.
		const eagerConditional = gateway.filter(f => f.activationKind === 'eager' && f.activationPrecondition.trim() !== '');
		expect(eagerConditional.length).toBeGreaterThan(0);
		// The JWKS set is the known example, and the one that once led to a
		// false-alarm design.
		expect(eagerConditional.map(f => f.name)).toContain('loxilb_ai_jwks_keys');
	});

	it('pins the admission families as datapath-gated eager (DP+E) since gateway v0.9.9.2', () => {
		// Observed on the testbed: all three present at 0 from process start.
		// Gateway v0.9.9.2 prefixes their activation with the native-datapath
		// gate `DP`. Loaded without a scrape they read `gated`; with
		// loxilb_datapath_metrics_available at 1 in the scrape, an absent one
		// reads as a fault again (familyActivation.test.ts).
		for (const name of [
			'loxilb_pd_admission_shed_total',
			'loxilb_pd_admission_queued_total',
			'loxilb_pd_admission_overflow_shed_total',
		]) {
			const f = getManifestFamily(name);
			expect(f?.activation, name).toBe('DP+E');
			expect(f?.activationKind, name).toBe('gated');
			expect(f?.activationPrecondition, name).toBe('');
		}
	});
});
