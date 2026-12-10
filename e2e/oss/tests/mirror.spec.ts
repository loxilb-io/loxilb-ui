//---------------------------------------------------------
// Mirror page CRUD spec.
// POST /config/mirror, DELETE /config/mirror/ident/{ident}; payload
// IMirrorAttribute {mirrorIdent, mirrorInfo, targetObject}.
//
// Safety: SPAN is a passive packet copy. The round-trip C-span mirrors to
// the loopback (`lo` when present) so no production port is duplicated; the
// afterEach sweep removes anything that did persist. MirrorTable is a
// hideCheckbox table: single-select by row click, so no D-multi.
//
// The form offers only what the gateway implements (the spec: port-attached
// SPAN has an implementation path; rule attachment and ERSPAN are not
// implemented end to end; a nonzero VLAN is rejected for RSPAN). Rule and
// ERSPAN are listed disabled with their reasons, the attachment defaults to
// Port, and the VLAN field is locked for RSPAN.
//---------------------------------------------------------
import {Page} from '@playwright/test';
import {expect, test} from '../../fixtures';
import {gw, portNames, sweepMirrors} from '../../helpers/api';
import {requireLoxilbInstance} from '../_loxilb';
import {confirmDelete, dialog, dialogButton, expectSuccessAndDismiss, openToolbarDialog, selectOption} from '../../helpers/dialogs';
import {field, setField} from '../../helpers/form';
import {refreshUntilGone, refreshUntilRow, selectRowByClick, showAllRows, toolbarButton} from '../../helpers/table';

const MIRROR_PATH = '/config/mirror';

let instName: string;
let destPort: string; // mirror destination (loopback when available)
let srcPort: string; // mirrored source port (distinct from destination)

async function openAddDialog(page: Page): Promise<void> {
	await openToolbarDialog(page, 'Add', 'New Mirror');
	await expect(field(page, 'Mirror Identifier')).toBeVisible();
	// Port is free text until the port list loads, then a select. setField
	// picks its method from the role it reads, so reading it before the list
	// lands races the swap: the fill can hit the text box just as it is
	// replaced, the input is dropped, and the select keeps its auto-picked
	// first port. Wait for the select the operator actually works with.
	await expect(field(page, 'Port')).toHaveAttribute('role', 'combobox', {timeout: 20_000});
}

/** Attaches the mirror source to a Port (distinct from the SPAN destination). The attachment is Port by default. */
async function attachSourcePort(page: Page): Promise<void> {
	await selectOption(page, 'Attached Port', new RegExp(`^${srcPort} \\(`));
}

async function submit(page: Page): Promise<any> {
	await page.mouse.move(0, 0); // dismiss any sticky ParamBox tooltip
	const [req] = await Promise.all([
		page.waitForRequest(r => r.method() === 'POST' && r.url().includes(MIRROR_PATH)),
		dialogButton(page, 'Add').click(),
	]);
	return req;
}

async function captureDeletes(page: Page, action: () => Promise<void>): Promise<URL[]> {
	const urls: URL[] = [];
	const listener = (r: any) => {
		if (r.method() === 'DELETE' && r.url().includes(`${MIRROR_PATH}/ident`)) urls.push(new URL(r.url()));
	};
	page.on('request', listener);
	try {
		await action();
	} finally {
		page.off('request', listener);
	}
	return urls;
}

test.describe('@loxilb Mirror page CRUD', () => {
	test.beforeAll(async () => {
		instName = await requireLoxilbInstance();
		const ports = await portNames();
		expect(ports.length, 'testbed must expose at least one port').toBeGreaterThan(0);
		destPort = ports.includes('lo') ? 'lo' : ports[0];
		srcPort = ports.find(p => p !== destPort) ?? destPort;
		await sweepMirrors();
	});

	test.afterEach(async () => {
		await sweepMirrors();
	});

	test.beforeEach(async ({page}) => {
		await page.goto(`instance/traffic/mirror?name=${instName}`); // relative — see baseURL note
		await expect(toolbarButton(page, 'Add')).toBeVisible({timeout: 20_000});
		await showAllRows(page);
	});

	test('C-span: SPAN default type + port to loopback lands verbatim; D-single round-trip', async ({page}) => {
		await openAddDialog(page);
		await field(page, 'Mirror Identifier').fill('e2e-mir-span');
		// Type defaults to SPAN(0) and the attachment to Port(1), neither picked
		// here; force the destination port to loopback.
		await expect(dialog(page).getByRole('combobox', {name: /^Attachment Type/})).toHaveText('Port');
		await setField(page, 'Port', destPort);
		await attachSourcePort(page);

		const req = await submit(page);
		const body = req.postDataJSON();

		expect(body.mirrorIdent).toBe('e2e-mir-span');
		// type:0 (SPAN) is the displayed default — must be POSTed, not dropped
		// (stale-snapshot regression in the mirrorInfo subform).
		expect(body.mirrorInfo).toMatchObject({type: 0, port: destPort});
		expect(body.targetObject).toMatchObject({attachment: 1, mirrObjName: srcPort});
		expect(body.isValid).toBeUndefined();
		expect(body.errors).toBeUndefined();

		expect((await req.response())?.status(), 'gateway accepted SPAN create').toBeLessThan(300);
		await expectSuccessAndDismiss(page);

		await refreshUntilRow(page, 'e2e-mir-span');
		const deletes = await captureDeletes(page, async () => {
			await selectRowByClick(page, 'e2e-mir-span', 'mirrorIdent');
			await toolbarButton(page, 'Delete').click();
			await confirmDelete(page);
			await expect(dialog(page).getByText('Deleted 1 item(s) successfully.')).toBeVisible();
			await dialogButton(page, 'OK').click();
		});
		expect(deletes).toHaveLength(1);
		expect(deletes[0].pathname).toContain('/config/mirror/ident/e2e-mir-span');
		await refreshUntilGone(page, 'e2e-mir-span');
	});

	test('V-rspan-vlan: RSPAN locks the VLAN field with its reason and stays submittable', async ({page}) => {
		await openAddDialog(page);
		await field(page, 'Mirror Identifier').fill('e2e-mir-rspan');
		await selectOption(page, 'Type', 'RSPAN');
		await setField(page, 'Port', destPort);
		await attachSourcePort(page);

		const vlan = field(page, 'VLAN');
		await expect(vlan).toBeDisabled();
		await expect(vlan).toHaveValue('');
		await expect(dialog(page).getByText('Locked for RSPAN: the gateway rejects a nonzero VLAN for RSPAN.')).toBeVisible();
		await expect(dialogButton(page, 'Add'), 'RSPAN with no VLAN is submittable').toBeEnabled();
		await dialogButton(page, 'Cancel').click();
	});

	test('V-erspan-disabled: ERSPAN is listed disabled with its reason and cannot be chosen', async ({page}) => {
		await openAddDialog(page);
		await expect(dialog(page).getByText('ERSPAN: not supported by the gateway.')).toBeVisible();
		const type = dialog(page).getByRole('combobox', {name: /^Type/});
		await expect(type).toHaveText('SPAN');
		await type.click();
		await expect(page.getByRole('option', {name: 'ERSPAN', exact: true})).toHaveAttribute('aria-disabled', 'true');
		await expect(page.getByRole('option', {name: 'RSPAN', exact: true})).not.toHaveAttribute('aria-disabled', 'true');
		await page.keyboard.press('Escape');
		await expect(type).toHaveText('SPAN');
		await dialogButton(page, 'Cancel').click();
	});

	test('V-rule-disabled: Rule attachment is listed disabled with its reason and cannot be chosen', async ({page}) => {
		await openAddDialog(page);
		await expect(dialog(page).getByText('Rule: not supported by the gateway. Attach the mirror to a port.')).toBeVisible();
		const attachment = dialog(page).getByRole('combobox', {name: /^Attachment Type/});
		await expect(attachment).toHaveText('Port');
		await attachment.click();
		await expect(page.getByRole('option', {name: 'Rule', exact: true})).toHaveAttribute('aria-disabled', 'true');
		await page.keyboard.press('Escape');
		await expect(attachment).toHaveText('Port');
		await dialogButton(page, 'Cancel').click();
	});
});
