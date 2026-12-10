//---------------------------------------------------------
// API key list: a status that tells a disabled, an expired and an active
// key apart (npx vitest run src/components/table/ai/ApiKeyTable.test.tsx)
//
// The status is worked out in the browser from the stored flag and the
// expiry, by the browser's clock. A key is past its expiry only once the
// clock is strictly after it. A disabled key reads "Disabled" whatever its
// expiry; a row without a boolean flag claims nothing.
//---------------------------------------------------------
import 'locales/i18n';
import {cleanup, render} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {IDataTableColumnDef} from 'types/global';
import {IApiKeySummary} from 'types/ai';
import ApiKeyTable from './ApiKeyTable';

const tables = vi.hoisted(() => [] as {columns: IDataTableColumnDef[]; rows: any[]}[]);
vi.mock('components/table/DataTable', () => ({
	default: (props: {columns: IDataTableColumnDef[]; rows: any[]}) => {
		tables.push(props);
		return null;
	},
}));

const NOW = Date.parse('2026-12-10T12:00:00.000Z');

function statusOf(key: Partial<IApiKeySummary>): string {
	render(<ApiKeyTable data={[{key_id: 'k1', tenant_id: 't', ...key} as IApiKeySummary]} selected_rows={[]} onChangeSelectedRows={() => undefined} />);
	const status = tables[tables.length - 1].rows[0].status;
	cleanup();
	return status.label;
}

beforeEach(() => {
	vi.useFakeTimers({toFake: ['Date']});
	vi.setSystemTime(NOW);
});

afterEach(() => {
	vi.useRealTimers();
	cleanup();
	tables.length = 0;
});

describe('API key status', () => {
	it('is a chip column next to Enabled that says how it is worked out', () => {
		render(<ApiKeyTable data={[]} selected_rows={[]} onChangeSelectedRows={() => undefined} />);
		const keys = tables[0].columns.map(c => c.data_key);
		expect(keys.indexOf('status')).toBe(keys.indexOf('enabled') + 1);
		const col = tables[0].columns.find(c => c.data_key === 'status')!;
		expect(col.header).toBe('Status');
		expect(col.type).toBe('chip');
		expect(col.tooltip).toBe("Worked out in this browser from Enabled and Expires, by this browser's clock.");
	});

	it('reads a disabled key as Disabled', () => {
		expect(statusOf({enabled: false})).toBe('Disabled');
	});

	it('reads a key one second past its expiry as Expired', () => {
		expect(statusOf({enabled: true, expires_at: '2026-12-10T11:59:59.000Z'})).toBe('Expired');
	});

	it('reads a key at its expiry instant as Active, and one expiring later as Active', () => {
		expect(statusOf({enabled: true, expires_at: '2026-12-10T12:00:00.000Z'})).toBe('Active');
		expect(statusOf({enabled: true, expires_at: '2026-12-10T12:00:01.000Z'})).toBe('Active');
	});

	it('reads a key with no expiry as Active (absent, zero time, Unix epoch)', () => {
		expect(statusOf({enabled: true})).toBe('Active');
		expect(statusOf({enabled: true, expires_at: '0001-01-01T00:00:00.000Z'})).toBe('Active');
		expect(statusOf({enabled: true, expires_at: '1970-01-01T00:00:00.000Z'})).toBe('Active');
	});

	it('reads a key both disabled and expired as Disabled', () => {
		expect(statusOf({enabled: false, expires_at: '2026-12-10T11:59:59.000Z'})).toBe('Disabled');
	});

	it('claims nothing for a row whose enabled flag is absent or not a boolean', () => {
		expect(statusOf({expires_at: '2026-12-10T11:59:59.000Z'})).toBe('Not reported');
		expect(statusOf({enabled: 'true' as never})).toBe('Not reported');
	});

	it('reads an expiry with nine fractional digits', () => {
		expect(statusOf({enabled: true, expires_at: '2026-12-10T11:59:59.123456789Z'})).toBe('Expired');
		expect(statusOf({enabled: true, expires_at: '2026-12-10T12:00:01.123456789Z'})).toBe('Active');
	});

	it('reads an expiry written with a +09:00 offset', () => {
		expect(statusOf({enabled: true, expires_at: '2026-12-10T20:59:59+09:00'})).toBe('Expired');
		expect(statusOf({enabled: true, expires_at: '2026-12-10T21:00:01+09:00'})).toBe('Active');
	});
});
