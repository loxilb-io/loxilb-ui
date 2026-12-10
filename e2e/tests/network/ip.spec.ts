//---------------------------------------------------------
// IPv4 address page spec.
// The page has no plain Add button — the row action "Add address" (Add icon)
// IS the create path: it POSTs /config/ipv4address with the selected row's
// (locked) device + a new IP, which adds a secondary address. Delete: /config/ipv4address/{ip}/{mask}/dev/{dev}.
//
// Safety: a /32 documentation-range secondary on the target device is non-disruptive
// and inert; the afterEach sweep removes only doc-range addresses.
//---------------------------------------------------------
import {Page} from '@playwright/test';
import {expect, test} from '../../fixtures';
import {activeInstance, gwJson, isDocAddr, primaryNetworkDevice, sweepIpAddresses} from '../../helpers/api';
import {confirmDelete, dialog, dialogButton, expectSuccessAndDismiss, openToolbarDialog} from '../../helpers/dialogs';
import {field, isEventuallyDisabled} from '../../helpers/form';
import {IpAttr, uniqueAddressOf} from '../../helpers/networkDevice';
import {refreshUntilGone, refreshUntilRow, rowByText, selectRowByText, showAllRows, toolbarButton} from '../../helpers/table';

const V4_PATH = '/config/ipv4address';
// The edit-target row (a stable primary address) is DERIVED from the live
// testbed in beforeAll — hardcoding docker0/172.17.0.1 broke the suite the
// moment it ran against a testbed without a docker bridge (single-NIC, eth0 only).
let BASE_DEV = '';
let BASE_IP = '';
const NEW_IP = '203.0.113.30/32';

async function openAddFor(page: Page, rowText: string): Promise<void> {
	await selectRowByText(page, rowText);
	await openToolbarDialog(page, 'Add', 'New IP Address');
	await expect(field(page, 'IP Address')).toBeVisible();
}

async function captureDeletes(page: Page, action: () => Promise<void>): Promise<URL[]> {
	const urls: URL[] = [];
	const listener = (r: any) => {
		if (r.method() === 'DELETE' && r.url().includes(V4_PATH)) urls.push(new URL(r.url()));
	};
	page.on('request', listener);
	try {
		await action();
	} finally {
		page.off('request', listener);
	}
	return urls;
}

let instName: string;

test.describe('IPv4 address page (add-to-row-device)', () => {
	test.beforeAll(async () => {
		instName = (await activeInstance()).name;
		await sweepIpAddresses('ipv4');
		// The device is the shared primaryNetworkDevice, never a pick of this
		// spec's own. On a host-network gateway the secondary address and its
		// delete land on the host, and a picker that skipped only lo once chose
		// another workload's Docker bridge and removed its gateway address.
		//
		// The edit-target row is that device's real (non-doc-range) address
		// that is UNIQUE across the address table.
		//
		// Uniqueness is not a nicety. The grid is addressed by row text, so an
		// address carried by several devices resolves to several rows and
		// selectRowByText's toHaveCount(1) fails. The testbed host runs Docker,
		// and every `docker compose up` adds another bridge holding the same
		// default gateway address — 7 devices carried 172.22.0.1/16 when this
		// bit us. Whether the old "first non-lo device" pick landed on an
		// ambiguous address then depended on the order the gateway happened to
		// list interfaces in, so the spec passed or failed by luck; it failed in
		// the AFTER-run and passed in isolation minutes later, with the
		// same 7 bridges present both times.
		BASE_DEV = await primaryNetworkDevice();
		const data = await gwJson<{ipAttr?: IpAttr[]}>(`${V4_PATH}/all`);
		BASE_IP = uniqueAddressOf(data.ipAttr ?? [], BASE_DEV, isDocAddr) ?? '';
		expect(BASE_IP, `primary network device ${BASE_DEV} must hold an IPv4 address unique across the address table`).toBeTruthy();
	});

	test.afterEach(async () => {
		await sweepIpAddresses('ipv4');
	});

	test.beforeEach(async ({page}) => {
		await page.goto(`instance/network/ip?name=${instName}`); // relative — see baseURL note
		await expect(toolbarButton(page, 'Refresh')).toBeVisible({timeout: 20_000});
		await showAllRows(page);
		await refreshUntilRow(page, BASE_IP);
	});

	test('E-add: adding to a row\'s device POSTs {dev, new ip} with dev locked, then D', async ({page}) => {
		await openAddFor(page, BASE_IP);
		// The device is the selected row's → disabled.
		await expect(field(page, 'Device Name')).toBeDisabled();
		await field(page, 'IP Address').fill(NEW_IP);

		const [req] = await Promise.all([
			page.waitForRequest(r => r.method() === 'POST' && r.url().endsWith(V4_PATH)),
			dialogButton(page, 'Add').click(),
		]);
		const body = req.postDataJSON();
		expect(body).toMatchObject({dev: BASE_DEV, ipAddress: NEW_IP});
		expect(body.isValid).toBeUndefined();

		const resp = await req.response();
		expect(resp?.status(), 'gateway accepted ip create').toBeLessThan(300);
		await expect(dialog(page).getByText('IP address added successfully.')).toBeVisible();
		await dialogButton(page, 'OK').click();

		await refreshUntilRow(page, NEW_IP);

		// Only the ticked row may be deleted. Any other address DELETE is
		// refused here before it reaches the gateway: on a host-network gateway
		// a stray delete removes a host address, and on 2026-11-02 one removed
		// the bed's management address because the edited row stayed selected.
		const stray: string[] = [];
		await page.route(`**${V4_PATH}/**`, route => {
			const req = route.request();
			if (req.method() === 'DELETE' && !new URL(req.url()).pathname.includes(`/ipv4address/203.0.113.30/32/dev/${BASE_DEV}`)) {
				stray.push(new URL(req.url()).pathname);
				return route.fulfill({status: 500, contentType: 'application/json', body: '{"result":"refused by the E2E guard"}'});
			}
			return route.continue();
		});

		// The add must have dropped the selection: the row it started from is not ticked.
		await expect(rowByText(page, BASE_IP).getByRole('checkbox')).not.toBeChecked();

		const deletes = await captureDeletes(page, async () => {
			await selectRowByText(page, NEW_IP);
			await toolbarButton(page, 'Delete').click();
			// The confirmation names exactly the row that will go.
			await expect(dialog(page)).toContainText(NEW_IP.split('/')[0]);
			await expect(dialog(page)).not.toContainText(BASE_IP);
			await confirmDelete(page);
			await expect(dialog(page).getByText('Deleted 1 item(s) successfully.')).toBeVisible();
			await dialogButton(page, 'OK').click();
		});
		expect(stray, 'a DELETE for a row that was not ticked').toEqual([]);
		expect(deletes).toHaveLength(1);
		expect(deletes[0].pathname).toContain(`/ipv4address/203.0.113.30/32/dev/${BASE_DEV}`);
		await page.unroute(`**${V4_PATH}/**`);
		await refreshUntilGone(page, NEW_IP);
	});

	test('V-cidr: a bare IP (no mask) and garbage both block Add', async ({page}) => {
		await openAddFor(page, BASE_IP);
		const addBtn = dialogButton(page, 'Add');

		await field(page, 'IP Address').fill(NEW_IP);
		await expect(addBtn).toBeEnabled();

		// Missing mask → not a valid CIDR → blocked.
		await field(page, 'IP Address').fill('203.0.113.30');
		expect(await isEventuallyDisabled(addBtn), 'IP without mask must block').toBe(true);

		// Garbage → blocked.
		await field(page, 'IP Address').fill('nonsense');
		expect(await isEventuallyDisabled(addBtn), 'garbage IP must block').toBe(true);

		await dialogButton(page, 'Cancel').click();
	});
});
