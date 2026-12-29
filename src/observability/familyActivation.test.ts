import {describe, expect, it} from 'vitest';
import {IMetricsSnapshot} from 'types/observability';
import {absenceReading, explainAbsence, familyAbsence, valueTrust} from './familyActivation';
import {allManifestFamilies, getManifestFamily} from './metricManifest';
import {parseExposition} from './parser';

function snapshotOf(text: string, failure?: IMetricsSnapshot['failure']): IMetricsSnapshot {
	const parsed = parseExposition(text);
	return {
		instanceId: 1,
		flavor: 'inference-gateway',
		receivedAtMs: 1_700_000_000_000,
		available: true,
		failure,
		families: parsed.families,
		diagnostics: parsed.diagnostics,
	};
}

//---------------------------------------------------------
// Real families, chosen for what they prove
//---------------------------------------------------------
// Named rather than synthesised: the whole point of this module is that the
// VENDORED manifest answers these questions, so a fixture would test the
// fixture. Each is asserted to still have the shape it was picked for, so a
// re-vendor that changes it fails here instead of quietly weakening the test.
//
// Re-picked at gateway v0.9.9.2 (b02763e3): the former picks
// loxilb_pd_admission_shed_total, loxilb_proxy_qos_bytes_passed_total and
// loxilb_active_conntrack_entries gained the datapath gate `DP+`, so they no
// longer have the shape these tests need. Their new readings are pinned in
// "the datapath gate (DP)" below.
const EAGER_UNCONDITIONAL = 'loxilb_ai_worker_scrape_total';
const EAGER_WITH_PRECONDITION = 'loxilb_ai_jwks_keys';
const LAZY_UNCONDITIONAL = 'loxilb_audit_records_lost_to_retention_total';
// Eager and unconditional, but its writer has never been verified to fire.
const WRITER_MAPPED_EAGER = 'loxilb_config_dirty';
// ⭐ LAZY *and* carrying a precondition — most gateway-scrape families with a
// precondition are this shape, so the precondition-first ordering is
// load-bearing for the majority rather than just for the eager ones.
const LAZY_WITH_PRECONDITION = 'loxilb_ai_active_streams';

describe('the families these tests stand on still have the shape they were picked for', () => {
	it('holds an eager unconditional, an eager conditional, and a lazy one', () => {
		expect(getManifestFamily(EAGER_UNCONDITIONAL)?.activationKind).toBe('eager');
		expect(getManifestFamily(EAGER_UNCONDITIONAL)?.activationPrecondition).toBe('');

		// ⭐⭐ The whole reason absenceReading checks the precondition FIRST.
		expect(getManifestFamily(EAGER_WITH_PRECONDITION)?.activationKind).toBe('eager');
		expect(getManifestFamily(EAGER_WITH_PRECONDITION)?.activationPrecondition.trim().length).toBeGreaterThan(0);

		expect(getManifestFamily(LAZY_UNCONDITIONAL)?.activationKind).toBe('lazy');
		expect(getManifestFamily(LAZY_UNCONDITIONAL)?.activationPrecondition).toBe('');

		// Eager + unconditional + never verified: the case that proves the
		// absence reading and the trust reading are separate answers.
		expect(getManifestFamily(WRITER_MAPPED_EAGER)?.activationKind).toBe('eager');
		expect(getManifestFamily(WRITER_MAPPED_EAGER)?.activationPrecondition).toBe('');
		expect(getManifestFamily(WRITER_MAPPED_EAGER)?.implementationStatus).toBe('writer-mapped');

		expect(getManifestFamily(LAZY_WITH_PRECONDITION)?.activationKind).toBe('lazy');
		expect(getManifestFamily(LAZY_WITH_PRECONDITION)?.activationPrecondition.trim().length).toBeGreaterThan(0);
	});
});

// Gateway v0.9.9.2 gates families on the native datapath (activation `DP`)
// and exports the state of that gate as loxilb_datapath_metrics_available.
// An absent `DP` family is judged against that gauge in the SAME scrape: one
// sample of exactly 1 opens the gate and the rest of the activation code
// decides; anything else (absent, 0, another value, more than one sample)
// reads gated, so a closed or unknown gate never reports a fault.
const DATAPATH_GATE = 'loxilb_datapath_metrics_available';
// `DP+E` and `DP+C` with no precondition.
const DP_EAGER = 'loxilb_pd_admission_shed_total';
const DP_LAZY = 'loxilb_proxy_qos_bytes_passed_total';
// `DP+E` with a precondition that begins with the gate and then says the
// family is present at 0 from the first collection.
const DP_WITH_PRECONDITION = 'loxilb_proxy_tls_handshakes_pending';
// `DP+E` whose precondition only restated the gate, with the text below, until
// the re-vendor to gateway 901db0b6.
const DP_FORMER_GATE_ONLY = 'loxilb_active_conntrack_entries';
const GATE_ONLY_PRECONDITION = 'Native datapath initialized (loxilb_datapath_metrics_available = 1); metrics subsystem and existing child-series prerequisites enabled.';
// Gates the UI cannot see: runtime DPU (`D`) and DOCA build (`BD`).
const D_EAGER = 'doca_acl_entries_active';
const D_LAZY = 'doca_ct_pipe_utilization';
const BD_PRECREATED = 'loxilb_doca_collector_query_errors_total';

const gateOpen = snapshotOf(`${DATAPATH_GATE} 1\nother 1`);
const gateStates: ReadonlyArray<[string, IMetricsSnapshot]> = [
	['closed (0)', snapshotOf(`${DATAPATH_GATE} 0\nother 1`)],
	['not in the scrape', snapshotOf('other 1')],
	['declared with no sample', snapshotOf(`# HELP ${DATAPATH_GATE} x\n# TYPE ${DATAPATH_GATE} gauge\nother 1`)],
	['a value other than 0 or 1', snapshotOf(`${DATAPATH_GATE} 2\nother 1`)],
	['not a number', snapshotOf(`${DATAPATH_GATE} NaN\nother 1`)],
	['more than one sample', snapshotOf(`${DATAPATH_GATE}{a="1"} 1\n${DATAPATH_GATE}{a="2"} 1\nother 1`)],
];

describe('the datapath gate (DP) since gateway v0.9.9.2', () => {
	it('still has the families these tests stand on', () => {
		expect(getManifestFamily(DP_EAGER)?.activation).toBe('DP+E');
		expect(getManifestFamily(DP_EAGER)?.activationPrecondition).toBe('');
		expect(getManifestFamily(DP_LAZY)?.activation).toBe('DP+C');
		expect(getManifestFamily(DP_LAZY)?.activationPrecondition).toBe('');
		expect(getManifestFamily(DP_WITH_PRECONDITION)?.activation).toBe('DP+E');
		expect(getManifestFamily(DP_WITH_PRECONDITION)?.activationPrecondition).toMatch(/^Native datapath initialized \(loxilb_datapath_metrics_available = 1\)\. Present at 0 from the first collection;/);
		expect(getManifestFamily(DP_FORMER_GATE_ONLY)?.activation).toBe('DP+E');
		expect(getManifestFamily(DP_FORMER_GATE_ONLY)?.activationPrecondition).toBe('');
		expect(getManifestFamily(D_EAGER)?.activation).toBe('D+E');
		expect(getManifestFamily(D_LAZY)?.activation).toBe('D+V');
		expect(getManifestFamily(BD_PRECREATED)?.activation).toBe('BD+P');
		for (const name of [D_EAGER, D_LAZY, BD_PRECREATED]) expect(getManifestFamily(name)?.activationPrecondition, name).toBe('');
	});

	it('pins how many families the gate decides', () => {
		// 201 families carry `DP` (193 before the re-vendor to gateway 00c49706;
		// the 8 added ones all have a precondition). The 128 without a
		// precondition are the ones the gate decides: with it open, 114 read
		// unexpected and 14 until-used. They were 59 (47 and 12) before the
		// re-vendor to gateway 901db0b6, which emptied the 69 preconditions
		// that only restated the gate. The 73 with a precondition read
		// conditional whatever the gate says.
		const dp = allManifestFamilies().filter(f => f.activation.split('+').map(p => p.trim()).includes('DP'));
		expect(dp.length).toBe(201);
		const decided = dp.filter(f => f.activationPrecondition.trim() === '');
		expect(decided.length).toBe(128);
		const open = decided.map(f => absenceReading(f.name, 'open').kind);
		expect(open.filter(k => k === 'unexpected').length).toBe(114);
		expect(open.filter(k => k === 'until-used').length).toBe(14);
		expect(dp.filter(f => f.activationPrecondition === GATE_ONLY_PRECONDITION).length).toBe(0);
	});

	it('reads a datapath-gated family as gated when no scrape is given', () => {
		// The single-name form has no gate value in hand and keeps the
		// conservative answer.
		expect(getManifestFamily(DP_EAGER)?.activationKind).toBe('gated');
		expect(absenceReading(DP_EAGER)).toEqual({kind: 'gated'});
		expect(absenceReading(DP_LAZY)).toEqual({kind: 'gated'});
	});

	it('⭐⭐ reads an absent datapath-gated eager family as unexpected when the gate is open', () => {
		expect(familyAbsence(gateOpen, DP_EAGER)).toEqual({kind: 'unexpected'});
	});

	it('reads an absent datapath-gated lazy family as until-used when the gate is open', () => {
		expect(familyAbsence(gateOpen, DP_LAZY)).toEqual({kind: 'until-used'});
	});

	it.each(gateStates)('⚠️ reads an absent datapath-gated family as gated when the gate is %s', (_state, snapshot) => {
		expect(familyAbsence(snapshot, DP_EAGER)).toEqual({kind: 'gated'});
		expect(familyAbsence(snapshot, DP_LAZY)).toEqual({kind: 'gated'});
	});

	it('reads a D or BD family as gated whatever the datapath gate says', () => {
		for (const [state, snapshot] of [['open', gateOpen] as const, ...gateStates]) {
			for (const name of [D_EAGER, D_LAZY, BD_PRECREATED]) {
				expect(familyAbsence(snapshot, name), `${name}, gate ${state}`).toEqual({kind: 'gated'});
			}
		}
	});

	it('reads a family whose precondition begins with the gate as conditional even with the gate open', () => {
		// Today's limit: the precondition is checked first and its text is not
		// interpreted, so such a family stays quiet although it is present
		// whenever the gate is open.
		const reading = familyAbsence(gateOpen, DP_WITH_PRECONDITION);
		expect(reading).toEqual({kind: 'conditional', precondition: getManifestFamily(DP_WITH_PRECONDITION)?.activationPrecondition});
	});

	it('lets the gate decide a family whose precondition only restated it before', () => {
		expect(familyAbsence(gateOpen, DP_FORMER_GATE_ONLY)).toEqual({kind: 'unexpected'});
		expect(familyAbsence(snapshotOf(`${DATAPATH_GATE} 0\nother 1`), DP_FORMER_GATE_ONLY)).toEqual({kind: 'gated'});
	});

	it('judges each snapshot by its own gate', () => {
		expect(familyAbsence(gateOpen, DP_EAGER)).toEqual({kind: 'unexpected'});
		expect(familyAbsence(snapshotOf('other 1'), DP_EAGER)).toEqual({kind: 'gated'});
		expect(familyAbsence(gateOpen, DP_EAGER)).toEqual({kind: 'unexpected'});
	});

	it('lets a panel report the missing datapath family when the gate is open', () => {
		const families = [LAZY_UNCONDITIONAL, DP_EAGER];
		expect(explainAbsence(families, gateOpen)?.reading).toEqual({kind: 'unexpected'});
		expect(explainAbsence(families, snapshotOf(`${DATAPATH_GATE} 0`))?.reading).toEqual({kind: 'gated'});
	});

	it('keeps the gate signal itself eager and unconditional', () => {
		const f = getManifestFamily(DATAPATH_GATE);
		expect(f?.activation).toBe('E');
		expect(f?.activationPrecondition).toBe('');
		expect(absenceReading(DATAPATH_GATE)).toEqual({kind: 'unexpected'});
	});
});

describe('absenceReading — is absence expected?', () => {
	it('⭐⭐ reads an EAGER family with a precondition as conditional, not as a fault', () => {
		// The trap this ordering exists for. `loxilb_ai_jwks_keys` is
		// registered at init but emits one series per configured JWT profile,
		// so with no profile it is legitimately absent. Reading the activation
		// code first would call that an export defect — the exact false alarm
		// the JWKS panel once raised.
		const reading = absenceReading(EAGER_WITH_PRECONDITION);
		expect(reading.kind).toBe('conditional');
		if (reading.kind !== 'conditional') throw new Error('narrowing');
		// It carries the manifest's own operator-facing prose.
		expect(reading.precondition).toMatch(/JWT auth profile/i);
	});

	it('⭐⭐ reads an EAGER unconditional family as unexpected', () => {
		// Registered at init with nothing to wait for, and still missing: an
		// export or version gap, and the one reading that means something is
		// wrong rather than merely unused.
		expect(absenceReading(EAGER_UNCONDITIONAL)).toEqual({kind: 'unexpected'});
	});

	it('reads a lazy family as expected until used', () => {
		expect(absenceReading(LAZY_UNCONDITIONAL)).toEqual({kind: 'until-used'});
	});

	it('⭐⭐ prefers the precondition over "until used" for a LAZY conditional family', () => {
		// The ordering guard's majority case — 76 gateway-scrape families are
		// lazy AND carry a precondition. Both readings are benign, but only
		// `conditional` carries the manifest's operator-facing text saying
		// WHAT to configure; falling through to `until-used` would silently
		// throw that away and tell an operator to just wait.
		//
		// ⚠️ This test exists because a mutation that moved the precondition
		// check inside the `eager` arm passed the whole suite: the eager-only
		// tests could not tell the two orderings apart.
		const reading = absenceReading(LAZY_WITH_PRECONDITION);
		expect(reading.kind).toBe('conditional');
		if (reading.kind !== 'conditional') throw new Error('narrowing');
		expect(reading.precondition).toMatch(/streaming/i);
	});

	it('⚠️ denies a name the manifest does not list', () => {
		// Registry drift, not an explained absence — so it must not be
		// captioned as a benign "appears once used".
		expect(absenceReading('loxilb_not_a_real_family')).toEqual({kind: 'not-in-manifest'});
	});

	it('⚠️⚠️ does not excuse an UNVERIFIED eager family as expected-absent', () => {
		// ⭐ The orthogonality this module is built on, tested on a real
		// `writer-mapped` family that is eager and unconditional
		// (63 of them exist). Its writer has never been proven to fire — but
		// it is registered exactly as eagerly as a verified one, so its
		// ABSENCE is still an export gap. If implementation status leaked into
		// this reading, it would be captioned "unproven" and the gap hidden.
		const name = WRITER_MAPPED_EAGER;
		expect(getManifestFamily(name)?.implementationStatus).toBe('writer-mapped');
		expect(getManifestFamily(name)?.activationKind).toBe('eager');
		expect(absenceReading(name)).toEqual({kind: 'unexpected'});
		// And the trust reading DOES see it — the two are separate answers.
		expect(valueTrust(name)).toBe('unverified');
	});
});

describe('valueTrust — is a PRESENT value worth trusting?', () => {
	it('treats a proven writer as verified even when it is conditional', () => {
		// `conditional-with-proven-writer` HAS a proven writer; the condition
		// is already reported through absenceReading, so it must not discount
		// the value a second time.
		expect(getManifestFamily(EAGER_WITH_PRECONDITION)?.implementationStatus).toBe('conditional-with-proven-writer');
		expect(valueTrust(EAGER_WITH_PRECONDITION)).toBe('verified');
	});

	it('treats a runtime-verified family as verified', () => {
		expect(getManifestFamily(EAGER_UNCONDITIONAL)?.implementationStatus).toBe('verified-runtime');
		expect(valueTrust(EAGER_UNCONDITIONAL)).toBe('verified');
	});

	it('reports a writer that was never proven to fire as unverified', () => {
		expect(valueTrust(WRITER_MAPPED_EAGER)).toBe('unverified');
	});

	it('denies an unlisted family', () => {
		expect(valueTrust('loxilb_not_a_real_family')).toBe('unknown');
	});

	it('does not vouch for a definition-only family: no writer was ever proven', () => {
		expect(getManifestFamily('loxilb_ai_epp_inflight')?.implementationStatus).toBe('definition-only');
		expect(valueTrust('loxilb_ai_epp_inflight')).toBe('unverified');
	});
});

describe('explainAbsence — summarising a panel', () => {
	it('says nothing when every family the panel needs is present', () => {
		// The panel's emptiness is then about samples or selectors, and a
		// contract explanation would misattribute it.
		const snapshot = snapshotOf(`${EAGER_UNCONDITIONAL} 0\n${LAZY_UNCONDITIONAL} 5`);
		expect(explainAbsence([EAGER_UNCONDITIONAL, LAZY_UNCONDITIONAL], snapshot)).toBeUndefined();
	});

	it('⚠️ says nothing on a failed scrape', () => {
		// A transport failure is already reported by the view state. Dressing
		// it up as a configuration precondition would send an operator after
		// the wrong thing.
		const failed = snapshotOf('', {
			status: 'unavailable',
			code: 'metrics.scrape',
			localeKey: 'status.unavailable',
			retryable: true,
		});
		expect(explainAbsence([EAGER_UNCONDITIONAL], failed)).toBeUndefined();
		expect(explainAbsence([EAGER_UNCONDITIONAL], undefined)).toBeUndefined();
	});

	it('⭐ lets the alarming reading win over a benign one', () => {
		// A panel whose lazy family is merely unused AND whose eager family is
		// missing must report the eager gap: burying it under "appears once
		// used" is how a real export defect stays invisible.
		const explanation = explainAbsence([LAZY_UNCONDITIONAL, EAGER_UNCONDITIONAL], snapshotOf(''));
		expect(explanation?.reading.kind).toBe('unexpected');
		expect(explanation?.absentFamilies).toEqual([LAZY_UNCONDITIONAL, EAGER_UNCONDITIONAL]);
		expect(explanation?.presentCount).toBe(0);
	});

	it('⭐ prefers a precondition to a bare until-used when nothing is alarming', () => {
		// Between two benign readings, the one carrying operator-facing text
		// is the more useful caption.
		const explanation = explainAbsence([LAZY_UNCONDITIONAL, EAGER_WITH_PRECONDITION], snapshotOf(''));
		expect(explanation?.reading.kind).toBe('conditional');
	});

	it('counts what IS present alongside what is missing', () => {
		const snapshot = snapshotOf(`${EAGER_UNCONDITIONAL} 0`);
		const explanation = explainAbsence([EAGER_UNCONDITIONAL, LAZY_UNCONDITIONAL], snapshot);
		expect(explanation?.absentFamilies).toEqual([LAZY_UNCONDITIONAL]);
		expect(explanation?.presentCount).toBe(1);
		expect(explanation?.reading.kind).toBe('until-used');
	});

	it('⚠️ treats a present-but-empty family as present, not absent', () => {
		// A declared family with zero samples is a different situation from a
		// family missing from the scrape, and only the second has a contract
		// explanation. Conflating them is what the QoS page's presence
		// classifier already keeps apart.
		const declaredEmpty = snapshotOf(`# HELP ${LAZY_UNCONDITIONAL} x\n# TYPE ${LAZY_UNCONDITIONAL} counter`);
		expect(explainAbsence([LAZY_UNCONDITIONAL], declaredEmpty)).toBeUndefined();
	});
});
