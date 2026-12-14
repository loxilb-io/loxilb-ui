//---------------------------------------------------------
// Security rate list: the three protection flags are per-source, and the
// gateway-wide budgets are named
// (npx vitest run src/components/table/traffic/SecurityRateTable.test.tsx)
//---------------------------------------------------------
import i18n from 'locales/i18n';
import {cleanup, render} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {IDataTableColumnDef} from 'types/global';
import {ISecurityRateEntry} from 'types/security';
import SecurityRateTable from './SecurityRateTable';

const tables = vi.hoisted(() => [] as {columns: IDataTableColumnDef[]; rows: any[]}[]);
vi.mock('components/table/DataTable', () => ({
	default: (props: {columns: IDataTableColumnDef[]; rows: any[]}) => {
		tables.push(props);
		return null;
	},
}));

const BUDGETS = 'Gateway-wide budgets apply independently of this flag; select the entry to see them under Aggregate Budgets and Protection Errors.';
const entry = {synEnabled: true, connRateEnabled: false, udpEnabled: true} as ISecurityRateEntry;

function table() {
	render(<SecurityRateTable data={[entry]} selected_rows={[]} onChangeSelectedRows={() => undefined} />);
	return tables[tables.length - 1];
}

afterEach(async () => {
	cleanup();
	tables.length = 0;
	await i18n.changeLanguage('en');
});

describe('the disable dialog', () => {
	const TEXTS = {
		title: 'Disable Security Rate Limiting',
		message: 'This disables per-source protection and aggregate budgets and clears the whitelist. Existing statistics remain available. You can re-enable protection via Edit.',
		confirmLabel: 'Disable',
		tooltip: 'Disable Security Rate Limiting',
	};
	const dialog = () => {
		render(<SecurityRateTable data={[entry]} selected_rows={[]} onChangeSelectedRows={() => undefined} onDisable={() => undefined} />);
		return (tables[tables.length - 1] as unknown as {deleteConfirm: Record<string, string>}).deleteConfirm;
	};

	it.each(['ko', 'ja'])('is in %s', async lng => {
		await i18n.changeLanguage(lng);
		const shown = dialog();
		for (const [field, text] of Object.entries(TEXTS)) {
			expect(shown[field]).toBe(i18n.t(text, {lng}));
			expect(shown[field]).not.toBe(text);
		}
	});

	it('is in English in English', () => {
		const shown = dialog();
		for (const [field, text] of Object.entries(TEXTS)) expect(shown[field]).toBe(text);
	});
});

describe('security rate flags', () => {
	it('names the three flags as per-source and the budgets as separate', () => {
		const cols = Object.fromEntries(table().columns.map(c => [c.data_key, c]));
		expect(cols.synEnabled.header).toBe('SYN (per source)');
		expect(cols.synEnabled.tooltip).toBe(`Per-source SYN flood protection: each source IP is limited to SYN Threshold. ${BUDGETS}`);
		expect(cols.connRateEnabled.header).toBe('Conn Rate (per source)');
		expect(cols.connRateEnabled.tooltip).toBe(`Per-source connection rate limiting: each source IP is limited to Rate/Sec. ${BUDGETS}`);
		expect(cols.udpEnabled.header).toBe('UDP (per source)');
		expect(cols.udpEnabled.tooltip).toBe(`Per-source UDP flood protection: each source IP is limited to UDP Pkt Threshold. ${BUDGETS}`);
	});

	it('shows the flags as Yes and No in the current language', async () => {
		expect(table().rows[0]).toMatchObject({synEnabled: 'Yes', connRateEnabled: 'No', udpEnabled: 'Yes'});
		cleanup();
		await i18n.changeLanguage('ko');
		const yes = i18n.t('Yes');
		const no = i18n.t('No');
		expect(yes).not.toBe('Yes');
		expect(table().rows[0]).toMatchObject({synEnabled: yes, connRateEnabled: no, udpEnabled: yes});
	});

	it('translates the headers and tooltips it names', async () => {
		await i18n.changeLanguage('ko');
		const syn = table().columns.find(c => c.data_key === 'synEnabled')!;
		expect(syn.header).toBe('SYN (출발지별)');
		expect(syn.tooltip).toMatch(/^출발지별 SYN 플러드 보호: /);
	});
});
