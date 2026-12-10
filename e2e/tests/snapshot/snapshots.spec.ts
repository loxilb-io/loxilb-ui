//---------------------------------------------------------
// Instance Snapshots page — codified regression spec
// (docs/SNAPSHOT_UI_DESIGN.md §9.3, baseline cases 1–8).
//
// Runs against the live testbed (local dev server → testbed OAM → live
// gateway) like every other suite. Mutating cases seed and sweep their own
// e2e- entities; the zz-cleanup leak detector must stay green afterwards.
//
// The honesty invariants under test:
//   • the page never reports success the server didn't return;
//   • a tampered document is caught at dry-run (gateway checksum) with
//     Commit disabled — OAM's upload deliberately checks only the envelope;
//   • typed-confirm gates both restore-commit and delete;
//   • viewer sees no mutating controls but the list still loads.
//---------------------------------------------------------
import {expect, test} from '../../fixtures';
import {
	activeInstance,
	deleteSnapshotById,
	disableSnapshotSchedule,
	downloadSnapshot,
	gwJson,
	gwPersisted,
	listSnapshots,
	sweepLbRules,
	sweepSnapshots,
	waitForAutoPersistIdle,
} from '../../helpers/api';
import {dialog, dialogButton, dialogTitle, openDialog} from '../../helpers/dialogs';
import {grid, refreshUntilGone, refreshUntilRow} from '../../helpers/table';

let instName: string;

test.beforeAll(async () => {
	instName = (await activeInstance()).name;
	// Leftovers from a FAILED prior run (e.g. an orphaned pinned pre-upgrade
	// row) would collide with this run's exact-name assertions — sweep first.
	await sweepSnapshots();
	// The previous spec file's last config write may still be waiting to be
	// auto-persisted; a capture landing in that write is refused with 409.
	await waitForAutoPersistIdle();
});

test.afterAll(async () => {
	await sweepSnapshots();
	await sweepLbRules();
	await disableSnapshotSchedule();
});

const PAGE = () => `instance/maintenance/snapshots?name=${instName}`;

async function openPage(page: any) {
	await page.goto(PAGE());
	await expect(page.getByRole('button', {name: 'Take Snapshot'})).toBeVisible();
}

/** Row matched by the EXACT name cell — substring matching (rowByText) is a
 * trap here: pre_restore rows carry the source snapshot's name in their
 * description, so `hasText` collides across rows. */
function snapRow(page: any, name: string) {
	return grid(page)
		.locator('.MuiDataGrid-row')
		.filter({has: page.locator(`[data-field="name"] :text-is("${name}")`)});
}

async function selectSnapRow(page: any, name: string) {
	const row = snapRow(page, name);
	await expect(row).toHaveCount(1);
	await row.getByRole('checkbox').check();
}

/** Fills the single-input typed-confirm popup and returns its action button. */
function popupInput(page: any) {
	return dialog(page).locator('input').first();
}

async function takeSnapshotViaUI(page: any, name: string) {
	await openDialog(page, dialog(page).getByLabel(/Name/), () => page.getByRole('button', {name: 'Take Snapshot'}).click());
	await dialog(page).getByLabel(/Name/).fill(name);
	await dialog(page).getByRole('button', {name: 'Take Snapshot'}).click();
	await expect(dialogTitle(page, 'Success')).toBeVisible({timeout: 20_000});
	await dialogButton(page, 'OK').click();
	await expect(dialog(page)).toBeHidden();
}

test.describe('@gw Snapshots page (admin)', () => {
	test('1. take → row with chips/metadata → download matches X-Snapshot-Checksum', async ({page, consoleGuard}) => {
		await openPage(page);
		await takeSnapshotViaUI(page, 'e2e-spec-take');

		const row = snapRow(page, 'e2e-spec-take');
		await expect(row).toBeVisible();
		await expect(row.getByText('Manual', {exact: true})).toBeVisible(); // trigger chip carries text, not just color
		await expect(row.getByText(/\d+(\.\d+)? KB/)).toBeVisible();

		// Download through the UI and compare with the server's checksum header.
		await selectSnapRow(page, 'e2e-spec-take');
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', {name: 'Download', exact: true}).click();
		const download = await downloadPromise;
		const path = await download.path();
		const doc = JSON.parse(require('fs').readFileSync(path!, 'utf-8'));

		const snap = (await listSnapshots()).find(s => s.name === 'e2e-spec-take');
		expect(snap).toBeTruthy();
		const apiResp = await downloadSnapshot(snap!.id);
		expect(apiResp.ok).toBeTruthy();
		expect(doc.checksum).toBe(apiResp.headers.get('X-Snapshot-Checksum'));
		// ⚠️ A VERSION PIN IS RE-VERIFICATION, NOT A DIGIT EDIT.
		// Re-verified 2026-09-22 against gateway `pkg/snapshot/doc.go`
		// (`SchemaVersion = "1.6"`), whose own history documents every step:
		//   1.2 included_domains (CHANGES RESTORE SEMANTICS: selection derives
		//       from it, so a partial document no longer wipes what it does not
		//       cover) + BGP neighbour transport fidelity
		//   1.3 l7policy / cors / tracing / cert domains
		//   1.4 recovery_dependencies manifest, with a REQUIRED flag
		//   1.5 generation — monotonic lineage, so "which state is newer" does
		//       not depend on file mtimes
		//   1.6 the last step the 2026-09-22 review covered
		// Re-verified 2026-10-06 against the same file at `SchemaVersion = "1.9"`:
		//   1.7 halfclose domain — the process-wide half-close hold settings
		//   1.8 auditsink domain — audit sinks and the compliance sink
		//   1.9 halfclose gained defaultMode; the 1.8→1.9 migration is restamp-only
		// 1.7–1.9 add domains and one field; a build that predates one refuses
		// the newer document. The restore plan lists domains by the name the
		// gateway gives, so the new ones need nothing here.
		// All additive behind the gateway's minor-version gate, which refuses a
		// newer-minor document rather than silently dropping fields — so the UI
		// stays correct by leaving that verdict to the gateway (it only
		// DISPLAYS the version, in RestoreWizard).
		//
		// Kept as an exact pin deliberately: it is what surfaced this drift at
		// all, and loosening it to a major-version match would have hidden the
		// gaps the re-verification found — the UI models neither
		// `included_domains` nor `recovery_dependencies`, and its restore
		// result type dropped `warnings` entirely (fixed separately).
		// The versions reviewed above; which one a gateway writes depends on its
		// build. One that is not listed has not been reviewed.
		// 2026-10-26: reviewed 1.10 reservation defaults; 1.11 network identity,
		// JWT priority and objective strictness; 1.12 BGP bindings and priority
		// bands. See docs/snapshot-schema-review.md for scope and owner tests.
		// 2026-12-10: reviewed 1.13 (gateway v0.9.9.2) BGP API adoption marker
		// and rules with no endpoints.
		expect(['1.6', '1.7', '1.8', '1.9', '1.10', '1.11', '1.12', '1.13'], 'snapshot schema version reviewed for this UI').toContain(doc.schema_version);
	});

	test('2. full restore wizard happy path → pre_restore row appears, config restored', async ({page}) => {
		test.slow();
		// Seed an LB, snapshot it, delete it — the restore must resurrect it.
		// Each raw write waits for the auto-persist it arms: the gateway holds
		// the snapshot gate while writing, so a capture or restore — or the
		// next test's capture — landing in that write is refused with 409.
		const lb = {
			serviceArguments: {externalIP: '198.51.100.21', port: 18021, protocol: 'tcp', name: 'e2e-snap-restore-lb',
				ai_default_reservation: 'on', ai_default_max_tokens: 2000, ai_objective_strict: true,
				fc_wake_policy: 'weighted', fc_band_weights: '8:3:1', fc_band_min_share_pct: '0:20:0',
				fc_critical_reserve_pct: 10, fc_band_wait_ms: '500:2000:1000', fc_band_queue_pct: '30:50:20',
				fc_max_queue_depth: 8, fc_max_queue_wait_ms: 2000, fc_shed_queue: 'on', fc_tenant_wake: 'rr', fc_llmd_headers: 'on'},
			endpoints: [{endpointIP: '198.51.100.13', targetPort: 18021, weight: 1}],
		};
		const created = await gwPersisted('POST', '/config/loadbalancer', lb);
		expect(created.ok, await created.text()).toBeTruthy();

		await openPage(page);
		await takeSnapshotViaUI(page, 'e2e-spec-restore');
		expect((await gwPersisted('DELETE', '/config/loadbalancer/name/e2e-snap-restore-lb')).ok).toBeTruthy();

		await selectSnapRow(page, 'e2e-spec-restore');
		await page.getByRole('button', {name: 'Restore…'}).click();

		// Step 1: dry-run auto-runs; the plan must include the LB to apply.
		const wizard = page.getByRole('dialog', {name: /Restore Snapshot/});
		await expect(wizard.getByText('Dry-run passed — the snapshot is applicable')).toBeVisible({timeout: 20_000});
		// exact: the row's tick box cell is named "Restore loadbalancer".
		await expect(wizard.getByRole('cell', {name: 'loadbalancer', exact: true})).toBeVisible();
		await wizard.getByRole('button', {name: 'Continue to Restore'}).click();

		// Step 2: typed confirm — wrong text keeps Restore Now disabled.
		const restoreNow = wizard.getByRole('button', {name: 'Restore Now'});
		await expect(restoreNow).toBeDisabled();
		await wizard.locator('input').fill('not-the-instance');
		await expect(restoreNow).toBeDisabled();
		await wizard.locator('input').fill(instName);
		await expect(restoreNow).toBeEnabled();
		await restoreNow.click();

		// Result rendered from the commit response, verbatim.
		await expect(wizard.getByText('Restore succeeded')).toBeVisible({timeout: 60_000});
		await wizard.getByRole('button', {name: 'Close'}).click();

		// A pre_restore safety row appeared, and the LB is really back.
		await refreshUntilRow(page, /pre-restore-/);
		const lbs = await gwJson<any>('/config/loadbalancer/all');
		const restored = (lbs.lbAttr ?? []).find((r: any) => r.serviceArguments?.name === 'e2e-snap-restore-lb');
		expect(restored).toBeTruthy();
		expect(restored.serviceArguments).toMatchObject(lb.serviceArguments);
		expect((await gwPersisted('DELETE', '/config/loadbalancer/name/e2e-snap-restore-lb')).ok).toBeTruthy();
	});

	test('3. break it: OAM unreachable mid-wizard → error surfaced, no fake success, state consistent after reload', async ({page, consoleGuard}) => {
		// The one failure this test causes: the commit it aborts below with
		// `connectionfailed`. Chrome logs that with no status and no URL, so it
		// can only be allowed by its exact text.
		consoleGuard.allow(/^Failed to load resource: net::ERR_CONNECTION_FAILED$/);

		await openPage(page);
		await takeSnapshotViaUI(page, 'e2e-spec-outage');
		await selectSnapRow(page, 'e2e-spec-outage');

		// Let the dry-run succeed, then cut OAM off for the commit leg only.
		await page.getByRole('button', {name: 'Restore…'}).click();
		const wizard = page.getByRole('dialog', {name: /Restore Snapshot/});
		await expect(wizard.getByText('Dry-run passed — the snapshot is applicable')).toBeVisible({timeout: 20_000});
		await page.route(/\/oam\/snapshots\/.*\/restore/, route => route.abort('connectionfailed'));
		await wizard.getByRole('button', {name: 'Continue to Restore'}).click();
		await wizard.locator('input').fill(instName);
		await wizard.getByRole('button', {name: 'Restore Now'}).click();

		// No answer came back, so the wizard does not know what happened: it
		// says neither "succeeded" nor "failed before reaching the gateway".
		await expect(wizard.getByText('Restore outcome unknown')).toBeVisible({timeout: 30_000});
		await expect(wizard.getByText('Restore succeeded')).toHaveCount(0);
		await expect(wizard.getByText(/Restore failed/)).toHaveCount(0);
		await wizard.getByRole('button', {name: 'Close'}).click();
		await page.unroute(/\/oam\/snapshots\/.*\/restore/);

		// Reload → list state consistent (row still there, no phantom pre_restore
		// from the aborted commit — it never reached OAM).
		await page.reload();
		// Force an observable server refetch. A bare reload can restore the SPA
		// from the browser page cache with the pre-create query snapshot and never
		// issue the list request, making a persisted row look lost.
		await expect(page.getByRole('button', {name: 'Refresh Snapshots'})).toBeVisible();
		await Promise.all([
			page.waitForResponse(resp => resp.request().method() === 'GET' && /\/oam\/instances\/\d+\/snapshots\?/.test(resp.url())),
			page.getByRole('button', {name: 'Refresh Snapshots'}).click(),
		]);
		await expect(snapRow(page, 'e2e-spec-outage')).toBeVisible();
	});

	test('4. tampered upload: accepted (envelope-only check) but dry-run blocks commit with the checksum error verbatim', async ({page}) => {
		await openPage(page);
		await takeSnapshotViaUI(page, 'e2e-spec-tamper-src');

		// Download a real document, flip one byte of content, re-upload.
		await selectSnapRow(page, 'e2e-spec-tamper-src');
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', {name: 'Download', exact: true}).click();
		const download = await downloadPromise;
		const fs = require('fs');
		const raw = fs.readFileSync(await download.path(), 'utf-8');
		const tampered = raw.includes('"trigger": "manual"')
			? raw.replace('"trigger": "manual"', '"trigger": "tamper"')
			: raw.replace('"trigger":"manual"', '"trigger":"tamper"');
		expect(tampered).not.toBe(raw);
		const tmp = require('path').join(require('os').tmpdir(), 'e2e-tampered-snapshot.json');
		fs.writeFileSync(tmp, tampered);

		await page.getByRole('button', {name: 'Upload', exact: true}).click();
		const chooserPromise = page.waitForEvent('filechooser');
		await dialog(page).getByRole('button', {name: 'Choose File'}).click();
		await (await chooserPromise).setFiles(tmp);
		await dialog(page).getByLabel(/Name/).first().fill('e2e-spec-tampered');
		await dialog(page).getByRole('button', {name: 'Upload', exact: true}).click();
		await expect(dialogTitle(page, 'Success')).toBeVisible({timeout: 20_000});
		await dialogButton(page, 'OK').click();

		// The protection lives at restore time: dry-run must refuse.
		await selectSnapRow(page, 'e2e-spec-tampered');
		await page.getByRole('button', {name: 'Restore…'}).click();
		const wizard = page.getByRole('dialog', {name: /Restore Snapshot/});
		await expect(wizard.getByText('This snapshot cannot be restored')).toBeVisible({timeout: 20_000});
		await expect(wizard.getByText(/checksum mismatch/)).toBeVisible();
		await expect(wizard.getByRole('button', {name: 'Continue to Restore'})).toBeDisabled();
		await wizard.getByRole('button', {name: 'Cancel'}).click();
	});

	test('5. delete: pinned blocked until unpin; typed-confirm mismatch keeps Delete disabled', async ({page}) => {
		await openPage(page);
		await takeSnapshotViaUI(page, 'e2e-spec-delete');

		// Pin, then attempt delete — blocked with the unpin instruction.
		await selectSnapRow(page, 'e2e-spec-delete');
		await page.getByRole('button', {name: 'Pin', exact: true}).click();
		await expect(dialogTitle(page, 'Success')).toBeVisible({timeout: 15_000});
		await dialogButton(page, 'OK').click();
		await selectSnapRow(page, 'e2e-spec-delete');
		await page.getByRole('button', {name: 'Delete', exact: true}).click();
		await expect(dialogTitle(page, 'Pinned snapshot')).toBeVisible();
		await dialogButton(page, 'OK').click();

		// Unpin, then the typed-confirm gate.
		await selectSnapRow(page, 'e2e-spec-delete');
		await page.getByRole('button', {name: 'Unpin'}).click();
		await expect(dialogTitle(page, 'Success')).toBeVisible({timeout: 15_000});
		await dialogButton(page, 'OK').click();
		await selectSnapRow(page, 'e2e-spec-delete');
		await page.getByRole('button', {name: 'Delete', exact: true}).click();
		await expect(dialogTitle(page, 'WARNING!! Delete Snapshot')).toBeVisible();
		const deleteBtn = dialogButton(page, 'Delete');
		await expect(deleteBtn).toBeDisabled();
		await popupInput(page).fill('wrong-name');
		await expect(deleteBtn).toBeDisabled();
		await popupInput(page).fill('e2e-spec-delete');
		await expect(deleteBtn).toBeEnabled();
		await deleteBtn.click();
		await expect(dialogTitle(page, 'Success')).toBeVisible({timeout: 15_000});
		await dialogButton(page, 'OK').click();
		await refreshUntilGone(page, 'e2e-spec-delete');
	});

	test('9. stale row (deleted by another session): action surfaces the verbatim 404 inline — never the global /404 page', async ({page, consoleGuard}) => {
		await openPage(page);
		await takeSnapshotViaUI(page, 'e2e-spec-stale');
		await selectSnapRow(page, 'e2e-spec-stale');

		// "Another session" deletes the row out from under the UI.
		const snap = (await listSnapshots()).find(s => s.name === 'e2e-spec-stale');
		expect(snap).toBeTruthy();
		expect(await deleteSnapshotById(snap!.id)).toBeTruthy();
		// The 404s this test provokes — the Pin and the dry-run on THIS deleted
		// snapshot — and nothing else: a 404 on any other snapshot, or any other
		// path, still fails.
		consoleGuard.allowRequest({status: 404, path: new RegExp(`/snapshots/${snap!.id}(/restore)?$`)});

		// Acting on the stale selection must surface the server's 404 verbatim
		// in the error popup, with the user still ON the snapshots page.
		await page.getByRole('button', {name: 'Pin', exact: true}).click();
		await expect(dialogTitle(page, 'Error')).toBeVisible({timeout: 15_000});
		await expect(dialog(page).getByText(/not found/i)).toBeVisible();
		await dialogButton(page, 'OK').click();
		expect(page.url()).toContain('/maintenance/snapshots');

		// Same for the wizard: dry-run on the stale row fails inline.
		await selectSnapRow(page, 'e2e-spec-stale'); // still rendered until refetch
		await page.getByRole('button', {name: 'Restore…'}).click();
		const wizard = page.getByRole('dialog', {name: /Restore Snapshot/});
		await expect(wizard.getByText('Dry-run failed')).toBeVisible({timeout: 15_000});
		await expect(wizard.getByRole('button', {name: 'Continue to Restore'})).toBeDisabled();
		await wizard.getByRole('button', {name: 'Cancel'}).click();
		expect(page.url()).toContain('/maintenance/snapshots');
	});

	test('10. Restore Now double-click fires exactly ONE commit request', async ({page}) => {
		test.slow();
		await openPage(page);
		await takeSnapshotViaUI(page, 'e2e-spec-dblclick');
		await selectSnapRow(page, 'e2e-spec-dblclick');
		await page.getByRole('button', {name: 'Restore…'}).click();
		const wizard = page.getByRole('dialog', {name: /Restore Snapshot/});
		await expect(wizard.getByText('Dry-run passed — the snapshot is applicable')).toBeVisible({timeout: 20_000});
		await wizard.getByRole('button', {name: 'Continue to Restore'}).click();
		await wizard.locator('input').fill(instName);

		const commits: string[] = [];
		page.on('request', r => {
			if (r.method() === 'POST' && /\/oam\/snapshots\/.*\/restore/.test(r.url())) commits.push(r.url());
		});
		await wizard.getByRole('button', {name: 'Restore Now'}).dblclick();
		await expect(wizard.getByText(/Restore succeeded|Restore applied|Restore failed|did not complete|outcome unconfirmed/)).toBeVisible({timeout: 60_000});
		expect(commits, 'double-click must not double-commit').toHaveLength(1);
		await wizard.getByRole('button', {name: 'Close'}).click();
	});

	test('11. a selection of domains gets its own dry-run from the live gateway, for those domains only', async ({page}) => {
		// Dry-runs only: nothing is restored. What is sent is read off the wire,
		// and the answer has to be for the one domain that stayed ticked.
		await openPage(page);
		await takeSnapshotViaUI(page, 'e2e-spec-selected');
		await selectSnapRow(page, 'e2e-spec-selected');
		await page.getByRole('button', {name: 'Restore…'}).click();

		const wizard = page.getByRole('dialog', {name: /Restore Snapshot/});
		await expect(wizard.getByText('Dry-run passed — the snapshot is applicable')).toBeVisible({timeout: 20_000});
		const boxes = wizard.getByRole('checkbox', {name: /^Restore /});
		const count = await boxes.count();
		expect(count).toBeGreaterThan(1);
		for (let i = 0; i < count; i++) {
			const name = await boxes.nth(i).getAttribute('aria-label');
			if (name !== 'Restore loadbalancer') await boxes.nth(i).uncheck();
		}
		await expect(wizard.getByLabel('Restore loadbalancer')).toBeChecked();

		const sent = page.waitForRequest(r => r.method() === 'POST' && /\/oam\/snapshots\/.*\/restore/.test(r.url()));
		await wizard.getByRole('button', {name: 'Dry-run Selected Domains'}).click();
		expect((await sent).postDataJSON()).toEqual({mode: 'dry-run', components: ['loadbalancer']});

		await expect(wizard.getByText('Dry-run of the selected domains: loadbalancer')).toBeVisible();
		// Two plans are on screen now: the whole document's and the selection's.
		await expect(wizard.getByText('Dry-run passed — the snapshot is applicable')).toHaveCount(2, {timeout: 20_000});
		await expect(wizard.getByRole('table', {name: 'Restore plan'}).nth(1).getByRole('row')).toHaveCount(2);
		await expect(wizard.getByRole('button', {name: 'Continue to Restore'})).toBeEnabled();
		await wizard.getByRole('button', {name: 'Cancel'}).click();
	});

	test('7. legacy config-management page stays dead', async ({page}) => {
		// No allowance: an unknown route is the SPA's own 404 page, and no
		// request fails to render it.
		await page.goto('config-management');
		await expect(page.getByText(/404|not found/i).first()).toBeVisible();
	});

	test('8. Pre-Upgrade button: one click yields a pinned pre_upgrade row with the version-stamped name', async ({page}) => {
		await openPage(page);
		await openDialog(page, dialogButton(page, 'Take & Pin'), () => page.getByRole('button', {name: 'Pre-Upgrade Snapshot'}).click());
		await dialogButton(page, 'Take & Pin').click();
		await expect(dialogTitle(page, 'Success')).toBeVisible({timeout: 20_000});
		await dialogButton(page, 'OK').click();

		// Name is stamped with the REAL gateway version from the take response.
		const version = (await gwJson<any>('/version')).version;
		const row = snapRow(page, `pre-upgrade-${version}`);
		await expect(row).toBeVisible();
		await expect(row.getByText('Pre-Upgrade', {exact: true})).toBeVisible();
		await expect(row.getByText('Pinned', {exact: true})).toBeVisible();

		// Cleanup needs force (it's pinned) — handled by the afterAll sweep;
		// mark it e2e so the sweep finds it.
		const snap = (await listSnapshots()).find(s => s.name === `pre-upgrade-${version}`);
		if (snap) await deleteSnapshotById(snap.id, true);
	});
});

test.describe('@gw Snapshots page (viewer)', () => {
	test.use({storageState: '.auth/viewer.json'});

	test('6. viewer: list loads, zero mutating controls, no mutation requests', async ({page}) => {
		// No allowance: every read on this page is one a viewer may make, so a
		// failed read here (a 403 included) is a defect, not noise.
		const mutations: string[] = [];
		page.on('request', r => {
			if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(r.method()) && !/\/(login|logout)\b/.test(r.url())) {
				mutations.push(`${r.method()} ${r.url()}`);
			}
		});
		await page.goto(PAGE());
		await page.waitForLoadState('domcontentloaded');
		await page.waitForTimeout(2000);

		// The read surface renders…
		await expect(page.getByRole('grid')).toBeVisible();
		// …but no mutating control exists for a viewer.
		for (const name of ['Take Snapshot', 'Pre-Upgrade Snapshot', 'Upload', 'Schedule', 'Restore…', 'Download', 'Pin', 'Delete']) {
			await expect(page.getByRole('button', {name, exact: true})).toHaveCount(0);
		}
		expect(mutations, 'viewer triggered mutation requests').toEqual([]);
	});
});
