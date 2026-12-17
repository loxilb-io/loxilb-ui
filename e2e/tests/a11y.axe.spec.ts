//---------------------------------------------------------
// Route-level axe accessibility pass.
//
// Complements the component-level checks in src/a11y.test.tsx (which
// jsdom cannot take further: no layout → no color-contrast, no page
// landmark structure). Runs axe over representative routes and fails
// on any violation of a rule that is not in the frozen baseline below.
//
// BASELINE (counted 2026-08-31): the rules listed are known, existing
// debt — icon-only buttons without accessible names, theme color
// contrast, MUI Tooltip aria on non-interactive hosts, and layout
// list/landmark structure. They are frozen so a NEW class of violation
// fails immediately; the baseline itself is burned down separately and
// every entry removed here must stay removed.
//---------------------------------------------------------
import {AxeBuilder} from '@axe-core/playwright';
import {expect, test} from '../fixtures';
import {activeInstance, BGP_DISABLED, DEAD_INSTANCE_PROBE} from '../helpers/api';
import {openToolbarDialog} from '../helpers/dialogs';

// Burned down 2026-09-08: aria-prohibited-attr, button-name, image-alt,
// link-name, list, landmark-one-main, region, heading-order — fixed at the
// source (Tooltip aria placement, icon-button labels, img alts, nav/list
// structure, header/main/footer landmarks, figure headings demoted to <p>).
// Burned down 2026-09-09: color-contrast — fixed in the design tokens
// (success/warning darkened to AA, brand orange given a dark label and an
// AA text step) rather than per node, so pages built later inherit it.
// src/theme.test.ts pins those ratios arithmetically, which is the check
// this route pass cannot be: axe only sees the combinations that happen to
// be on screen. Every rule listed above must stay removed.
// Burned down 2026-09-18: page-has-heading-one — every route now carries one
// visually-hidden <h1> named from the route (components/layout/RouteTitle
// `PageHeading`), the menu's entries stopped entering the outline as headings,
// and section/panel titles became h2 so the outline descends h1 -> h2 without
// the four-level skip `heading-order` forbids. Every rule listed above must
// stay removed.
//
// ⭐ THE BASELINE IS NOW EMPTY, which is the point: any violation of any rule,
// on any route below, fails this test.
const BASELINE_RULES = new Set<string>([]);

async function expectNoNewViolations(page: import('@playwright/test').Page) {
	// The app shell (SetupHandler) briefly renders outside Layout's landmarks;
	// analyzing that transient state false-fails landmark-one-main/region.
	await expect(page.getByRole('main')).toBeVisible();
	const results = await new AxeBuilder({page}).analyze();
	const fresh = results.violations.filter(v => !BASELINE_RULES.has(v.id));
	const report = fresh.map(v => `[${v.impact}] ${v.id}: ${v.help} → ${v.nodes.map(n => n.target.join(' ')).join('; ')}`).join('\n');
	expect(fresh, report).toHaveLength(0);
}

test.describe('axe route pass (unauthenticated)', () => {
	// Match the instrumentation-only bypass documented in the authenticated block.
	// The suite's storageState is authenticated, which makes /login bounce to
	// /instance mid-analysis — this block runs logged out instead.
	test.use({storageState: {cookies: [], origins: []}, bypassCSP: true});

	test('login page', async ({page}) => {
		await page.goto('login');
		await expect(page.getByRole('button', {name: /sign in|login/i})).toBeVisible();
		await expectNoNewViolations(page);
	});
});

test.describe('axe route pass', () => {
	// axe fetches cross-origin stylesheets for analysis. The product's
	// connect-src intentionally blocks that instrumentation-only request.
	// Bypass CSP only for these axe contexts; keep the empty violation
	// baseline and console guard. csp-headers.spec.ts exercises the real policy.
	test.use({bypassCSP: true});
	test('instance list', async ({page, consoleGuard}) => {
		// The instance list health-probes every registered instance; which are
		// dead is testbed state, not an app defect.
		for (const a of DEAD_INSTANCE_PROBE) consoleGuard.allowRequest(a);
		await page.goto('instance');
		await page.waitForLoadState('networkidle');
		await expectNoNewViolations(page);
	});

	test('LB rule page (heaviest DataGrid)', async ({page}) => {
		const inst = await activeInstance();
		await page.goto(`instance/traffic/lb?name=${encodeURIComponent(inst.name)}`);
		await page.waitForLoadState('load');
		await page.waitForTimeout(2000);
		await expectNoNewViolations(page);
	});

	test('log console', async ({page}) => {
		const inst = await activeInstance();
		await page.goto(`instance/status/logs?name=${encodeURIComponent(inst.name)}`);
		await page.waitForLoadState('load');
		await page.waitForTimeout(2000);
		await expectNoNewViolations(page);
	});

	// Observability surface: each page renders live panels fed
	// by the shared snapshot; the axe pass must see them with data mounted.
	for (const route of ['ai', 'workers', 'pdkv', 'security', 'qos', 'persistence']) {
		test(`observability ${route}`, async ({page}) => {
			const inst = await activeInstance();
			await page.goto(`instance/observability/${route}?name=${encodeURIComponent(inst.name)}`);
			await page.waitForLoadState('load');
			await page.waitForTimeout(2000);
			await expectNoNewViolations(page);
		});
	}
});

//---------------------------------------------------------
// Heading outline, across far more routes than the full pass visits
//---------------------------------------------------------
// The full axe pass above is expensive (live panels, settled data) so it
// visits a dozen representative routes. The heading outline, though, is what
// heading-level change of the theme changed app-wide, and a skipped level is invisible until someone
// cycles headings with a screen reader.
//
// ⭐ This block therefore trades depth for breadth: three rules only, but over
// every page family in the app, including the ones with no live data and the
// ones reached only by a wrong URL. It is the check that would have caught the
// sites the route pass above cannot see — a "Health Status" left at h6 under
// the page's h2, a dialog title that stopped being a heading at all.
const HEADING_RULES = ['page-has-heading-one', 'heading-order', 'empty-heading'];

// This sweep visits pages the rest of the suite never loads, so it meets the
// ways the testbed is narrower than the contract: the instance list probes
// every registered instance (some are dead), and a gateway with BGP disabled
// answers every BGP read 403. Those are environment, not app defects — and a
// page that degraded on a failed read still owes the visitor a sane heading
// outline, which is the only thing asserted here. Any OTHER failed read is a
// finding.

// ⚠️ `ready` is a parameter because the modal case has no `main` to wait for:
// MUI marks the rest of the document aria-hidden while a dialog is open, so the
// landmark every other case uses as its readiness signal is deliberately absent
// there and the dialog itself is what proves the page settled.
async function expectSaneOutline(page: import('@playwright/test').Page, ready?: import('@playwright/test').Locator) {
	await expect(ready ?? page.getByRole('main')).toBeVisible();
	const results = await new AxeBuilder({page}).withRules(HEADING_RULES).analyze();
	const report = results.violations
		.map(v => `${v.id}: ${v.help} → ${v.nodes.map(n => n.target.join(' ')).join('; ')}`)
		.join('\n');
	expect(results.violations, report).toHaveLength(0);
}

test.describe('heading outline', () => {
	// Routes outside an instance take no ?name=.
	for (const route of ['instance', 'system', 'user']) {
		test(`/${route}`, async ({page, consoleGuard}) => {
			if (route === 'instance') for (const a of DEAD_INSTANCE_PROBE) consoleGuard.allowRequest(a);
			await page.goto(route);
			await page.waitForLoadState('networkidle');
			await expectSaneOutline(page);
		});
	}

	// One page per family, plus the two BGP pages — routed but absent from the
	// drawer, so nothing else in the suite would ever load them.
	const INSTANCE_ROUTES = [
		'dashboard',
		'settings',
		'traffic/lb',
		'traffic/qos',
		'ai/apikey',
		'network/port',
		'network/bgp/global',
		'network/bgp/apply',
		'security/ipfilter',
		'status/device',
		'status/fs',
		'status/ha',
		'status/process',
		// A wrong sub-route renders Page404 inside the instance shell. The URL
		// stays under /instance, so the fixture's "never bounced to an error
		// route" guard is not tripped — which is the point: this is the 404 a
		// visitor actually meets.
		'no-such-page',
	];
	for (const route of INSTANCE_ROUTES) {
		test(`/instance/${route}`, async ({page, consoleGuard}) => {
			if (route.startsWith('network/bgp/')) consoleGuard.allowRequest(BGP_DISABLED);
			const inst = await activeInstance();
			await page.goto(`instance/${route}?name=${encodeURIComponent(inst.name)}`);
			await page.waitForLoadState('load');
			await page.waitForTimeout(1500);
			await expectSaneOutline(page);
		});
	}

	test('with a dialog open', async ({page}) => {
		// Dialogs were never in the outline check, and their titles are the one
		// heading ten specs locate them by (components/layout/NewBox).
		const inst = await activeInstance();
		await page.goto(`instance/traffic/lb?name=${encodeURIComponent(inst.name)}`);
		await openToolbarDialog(page, 'Add', 'Add Load Balancer Rule');
		await expectSaneOutline(page, page.getByRole('heading', {name: 'Add Load Balancer Rule'}));
	});
});
