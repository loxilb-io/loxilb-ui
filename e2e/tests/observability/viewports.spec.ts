//---------------------------------------------------------
// Observability responsive gate: 4 viewports × 6 pages.
//
// Two invariants per page/viewport pair:
//   1. the page heading renders (the route actually mounted, not a blank
//      content area or a crashed frame);
//   2. the document body never scrolls horizontally — wide content (tables)
//      must scroll INSIDE its panel, so a narrow phone viewport still gets a
//      stable page frame. A body-level horizontal scrollbar is the defect
//      this spec exists to catch.
//
// The heading assertion tolerates the terminal registry states (a page whose
// registry entry answers not-applicable still mounts its heading and frame).
//---------------------------------------------------------
import {expect, test} from '../../fixtures';
import {activeInstance} from '../../helpers/api';

const VIEWPORTS = [
	{name: 'desktop', width: 1920, height: 1080},
	{name: 'laptop', width: 1280, height: 800},
	{name: 'tablet', width: 768, height: 1024},
	{name: 'phone', width: 375, height: 812},
] as const;

const PAGES = [
	{route: 'observability/ai', heading: 'AI Traffic'},
	{route: 'observability/workers', heading: 'Workers'},
	{route: 'observability/pdkv', heading: 'P/D & KV Cache'},
	{route: 'observability/security', heading: 'Security'},
	{route: 'observability/qos', heading: 'QoS'},
	{route: 'observability/persistence', heading: 'Persistence'},
] as const;

for (const vp of VIEWPORTS) {
	test.describe(`viewport ${vp.name} (${vp.width}×${vp.height})`, () => {
		test.use({viewport: {width: vp.width, height: vp.height}});

		for (const p of PAGES) {
			test(`${p.route} renders without body horizontal scroll`, async ({page, consoleGuard}) => {
				// ⚠️ No 502 allowance. Dead registered instances 502 their health
				// probes, but only the instance list and the dashboard probe other
				// instances; these pages read the ACTIVE instance alone, so a 502
				// here means the instance under test is down — a real failure.
				//
				// A gateway that predates GET /diagnostics answers 404 there; the
				// page degrades in-page — which this test still asserts via
				// heading+layout — but the browser logs the 404 unavoidably.
				// Exactly that request, on the one route in this list that reads
				// it (the dashboard's persistence card also does, but the
				// dashboard is not tested here), so a wrong-URL 404 anywhere
				// else still fails.
				if (p.route === 'observability/persistence') consoleGuard.allowRequest({status: 404, path: /\/netlox\/v1\/diagnostics$/});
				const inst = await activeInstance();
				await page.goto(`instance/${p.route}?name=${encodeURIComponent(inst.name)}`);
				// The temporary phone drawer makes the content inert until dismissed.
				if (vp.name === 'phone') {
					await page.locator('.MuiDrawer-paper').last().waitFor({state: 'visible'});
					await page.keyboard.press('Escape');
				}

				// ⚠️ This waits for the PAGE'S OWN title, and it must keep doing
				// so: the assertion's job is to prove the page content mounted
				// before the overflow below is measured. The route's <h1> now lives in the
				// route's <h1> into the LAYOUT, so matching a level-1 heading
				// here would pass on a page that rendered nothing at all.
				//
				// The level is gone rather than renumbered: scoping to
				// #content-area replaces what it was really guarding against —
				// the same name appearing in the drawer menu — because that box
				// is a sibling of the menu and holds only page content. Not
				// pinning a level also stops this spec from failing the next
				// time the outline is adjusted, which is a thing it should not
				// have an opinion about.
				await expect(page.locator('#content-area').getByRole('heading', {name: p.heading, exact: true})).toBeVisible({timeout: 20_000});
				// Let the first metrics/REST answers land so tables have real rows
				// (an empty page trivially fits any viewport).
				await page.waitForLoadState('networkidle').catch(() => undefined);

				const overflow = await page.evaluate(() => ({
					scrollWidth: document.documentElement.scrollWidth,
					clientWidth: document.documentElement.clientWidth,
				}));
				expect(
					overflow.scrollWidth,
					`body scrolls horizontally (${overflow.scrollWidth}px content in ${overflow.clientWidth}px viewport)`,
				).toBeLessThanOrEqual(overflow.clientWidth);
			});
		}
	});
}
