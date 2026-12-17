//---------------------------------------------------------
// Axe component checks over shared UI building blocks
// (npm run a11y:test). Each case renders a component and
// fails on any axe violation, so a regression in a shared
// component fails CI before it multiplies across pages.
//
// The route-level pass lives in e2e/tests/a11y.axe.spec.ts
// (needs the running app + testbed).
//---------------------------------------------------------
import axe from 'axe-core';
import {cleanup, render, screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LanguageIcon from 'components/layout/LanguageIcon';
import {MemoryRouter} from 'react-router-dom';
import {afterEach, describe, expect, it, vi} from 'vitest';

vi.mock('react-router-dom', async importOriginal => {
	const mod = await importOriginal<typeof import('react-router-dom')>();
	return {...mod, useNavigate: () => vi.fn()};
});

afterEach(cleanup);

// jsdom has no layout engine: color-contrast (needs computed styles over real
// rendering) is meaningless here. 'region' asserts page-level landmark
// structure, which a bare test body cannot have. Both are covered at the
// route level by the Playwright axe pass instead.
const RULES = {rules: {'color-contrast': {enabled: false}, region: {enabled: false}}} as const;

async function expectNoViolations(node: Element) {
	const results = await axe.run(node, RULES);
	const report = results.violations.map(v => `${v.id}: ${v.help} → ${v.nodes.map(n => n.target.join(' ')).join('; ')}`).join('\n');
	expect(results.violations, report).toHaveLength(0);
}

describe('axe: language selector', () => {
	it('trigger button has no violations', async () => {
		const {container} = render(
			<MemoryRouter>
				<LanguageIcon />
			</MemoryRouter>,
		);
		await expectNoViolations(container);
	});

	it('open menu has no violations', async () => {
		const user = userEvent.setup();
		render(
			<MemoryRouter>
				<LanguageIcon />
			</MemoryRouter>,
		);
		await user.click(screen.getByRole('button', {name: /select a language/i}));
		await screen.findByRole('menu');
		// The menu renders into a portal — check the whole document body.
		await expectNoViolations(document.body);
	});
});

describe('axe: observability building blocks', () => {
	// The shared blocks every observability page renders
	// through. A violation here would multiply across all six pages.
	it('state frame terminal states have no violations', async () => {
		const ObservabilityStateFrame = (await import('components/observability/ObservabilityStateFrame')).default;
		const states = [
			{kind: 'loading'} as const,
			{kind: 'not-applicable'} as const,
			{kind: 'no-data'} as const,
			{kind: 'disabled', reasonKey: 'This feature is disabled on the instance.'} as const,
			{
				kind: 'denied',
				failure: {status: 'denied' as const, code: 'observability.metrics.denied', localeKey: 'You are not authorized to read {{name}}.', retryable: false},
			} as const,
		];
		for (const state of states) {
			cleanup();
			const {container} = render(
				<ObservabilityStateFrame state={state} name="Test panel" onRetry={() => undefined}>
					<div />
				</ObservabilityStateFrame>,
			);
			await expectNoViolations(container);
		}
	});

	it('freshness badge and panel scaffolding have no violations', async () => {
		const FreshnessBadge = (await import('components/observability/FreshnessBadge')).default;
		const {PanelPaper, StatRow} = await import('pages/observability/common');
		const {container} = render(
			<>
				<FreshnessBadge receivedAtMs={Date.now() - 1000} cadenceMs={10_000} />
				<PanelPaper title="Connection protection">
					<StatRow label="SYN blocked" value="1.5/s" />
				</PanelPaper>
			</>,
		);
		await expectNoViolations(container);
	});

	// The bearer and keyset panels draw two tables of their own rather than going through DataTable, so
	// neither inherits that component's header/scope structure. Both carry a
	// status chip whose meaning must not rest on colour alone.
	it('bearer admission panel has no violations', async () => {
		const BearerAdmissionPanel = (await import('components/observability/BearerAdmissionPanel')).default;
		const {container} = render(
			<BearerAdmissionPanel
				admission={{
					kind: 'ok',
					admitted: {kind: 'ok', perSecond: 10, intervalMs: 10_000},
					denied: {kind: 'ok', perSecond: 1, intervalMs: 10_000},
					gatewayFault: {kind: 'ok', perSecond: 0, intervalMs: 10_000},
					byReason: [
						{reason: 'allowed', reasonClass: 'admitted', rate: {kind: 'ok', perSecond: 10, intervalMs: 10_000}, tenants: ['-']},
						{reason: 'policy_store_unavailable', reasonClass: 'gateway-fault', rate: {kind: 'gap'}, tenants: ['acme']},
					],
				}}
			/>,
		);
		await expectNoViolations(container);
	});

	it('JWKS health panel has no violations', async () => {
		const JWKSHealthPanel = (await import('components/observability/JWKSHealthPanel')).default;
		const {container} = render(
			<JWKSHealthPanel
				hasProfiles
				report={{
					kind: 'ok',
					byProfile: [
						{profile: 'realm-a', label: 'realm-a', kind: 'healthy', admitting: true, keys: 2, lastSuccess: {kind: 'ok', ageSec: 30}, refreshSuccess: {kind: 'ok', perSecond: 0.01, intervalMs: 10_000}, refreshFailure: {kind: 'ok', perSecond: 0, intervalMs: 10_000}},
						{profile: 'realm-b', label: 'realm-b', kind: 'never-fetched', admitting: false, keys: 0, lastSuccess: {kind: 'never'}, refreshSuccess: {kind: 'insufficient-samples'}, refreshFailure: {kind: 'ok', perSecond: 0.2, intervalMs: 10_000}},
					],
				}}
			/>,
		);
		await expectNoViolations(container);
	});

	it('P/D tier mix panel has no violations', async () => {
		const PDTierMixPanel = (await import('components/observability/PDTierMixPanel')).default;
		const {container} = render(
			<PDTierMixPanel
				gates={{pdDisagg: true, cacheAware: true, kvExact: false}}
				report={{
					kind: 'ok',
					affinityShare: {kind: 'ok', ratio: 0.5},
					verdict: 'reuse-working',
					reconciliation: {kind: 'disagrees', tierSelections: 9, sessionHits: 7},
				}}
			/>,
		);
		await expectNoViolations(container);
	});
});

describe('axe: gateway contract sync read-backs', () => {
	// Two tables of their own (bands, reserved buckets) with row and column
	// headers, plus the class-source alerts.
	it('band, reservation and class-source read-back has no violations', async () => {
		const AdmissionBandsReadBack = (await import('components/panel/AdmissionBandsReadBack')).default;
		const {container} = render(
			<AdmissionBandsReadBack
				effective={{
					mode: 'enforce',
					wake_policy: 'weighted',
					wake_policy_effective: 'strict',
					band_fallback_reason: 'zero_weight',
					bands: {critical_reserve_pct: 10, critical_reserve_units: 1, critical: {inflight: 1, weight: 0}, standard: {inflight: 2}, sheddable: {}},
					default_reservation: 'on',
					default_max_tokens: 512,
					reservation_held: [{kind: 'tenant', bucket: 'tenant:acme', tokens: 10}],
					reservation_held_truncated: true,
					config_source: 'lkg',
					store_reachable: false,
				}}
			/>,
		);
		await expectNoViolations(container);
	});
});

describe('axe: QoS signal panels', () => {
	it('band outcome and log loss tables have no violations', async () => {
		const {BandOutcomesPanel, LogLossPanel} = await import('components/observability/QosSignalPanels');
		const ok = {kind: 'ok', perSecond: 1, intervalMs: 10_000} as const;
		const {container} = render(
			<div>
				<BandOutcomesPanel report={{kind: 'ok', intervalMs: 10_000, services: [{service: '10.0.0.1:443', bands: [{band: 'critical', outcomes: {admitted: ok, shed: ok, expired: ok, cancelled: ok}, parks: {kind: 'insufficient-samples'}}]}]}} />
				<LogLossPanel report={{kind: 'ok', dropping: true, everDropped: true, intervalMs: 10_000, levels: [{level: 'info', total: 3, rate: ok}]}} />
			</div>,
		);
		await expectNoViolations(container);
	});
});

describe('axe: form sections', () => {
	// Two sections side by side, one of them open with a switch in each: ids
	// and the header-to-region links must hold per instance.
	it('two sections, one expanded, have no violations', async () => {
		const AccordionBox = (await import('components/element/AccordionBox')).default;
		const SwitchBox = (await import('components/element/SwitchBox')).default;
		const {ThemeProvider, createTheme} = await import('@mui/material');
		const {theme_config} = await import('theme');
		const user = userEvent.setup();
		// The app theme renders the section title as a paragraph, as the app does.
		const {container} = render(
			<ThemeProvider theme={createTheme(theme_config)}>
				<AccordionBox title="First section" tooltip="Hint of the first section">
					<SwitchBox label="One" value onChange={() => undefined} />
				</AccordionBox>
				<AccordionBox title="Second section">
					<SwitchBox label="Two" value={false} onChange={() => undefined} />
				</AccordionBox>
			</ThemeProvider>,
		);
		await user.click(screen.getByText('First section'));
		await expectNoViolations(container);
	});
});

describe('axe: select with an option that cannot be chosen', () => {
	// A disabled option stays listed: assistive tools must read its state,
	// and the reason under the control must be reachable from the control.
	it('open menu with a disabled option and its reason has no violations', async () => {
		const DropDownSelectBox = (await import('components/element/DropDownSelectBox')).default;
		const user = userEvent.setup();
		render(
			<DropDownSelectBox
				label="Attachment Type"
				item_list={[
					{id: 0, name: 'Port', send_value: 1},
					{id: 1, name: 'Rule', send_value: 0, disabled: true},
				]}
				value={1}
				onChange={() => undefined}
				helperText="Rule: not supported by the gateway. Attach the mirror to a port."
			/>,
		);
		const control = screen.getByRole('combobox');
		expect(document.getElementById(control.getAttribute('aria-describedby') ?? '')?.textContent).toBe('Rule: not supported by the gateway. Attach the mirror to a port.');
		await user.click(control);
		expect((await screen.findByRole('option', {name: 'Rule'})).getAttribute('aria-disabled')).toBe('true');
		await expectNoViolations(document.body);
	});
});

describe('axe gate self-test', () => {
	it('detects an injected violation (gate is red-capable)', async () => {
		// An image without alt text is a bread-and-butter axe finding; if this
		// stops failing, the gate is broken, not the page.
		const div = document.createElement('div');
		div.innerHTML = '<img src="x.png">';
		document.body.appendChild(div);
		const results = await axe.run(div, RULES);
		div.remove();
		expect(results.violations.map(v => v.id)).toContain('image-alt');
	});
});
