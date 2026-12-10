//---------------------------------------------------------
// QoS list: a field the gateway omits is read as 0
// (npx vitest run src/components/table/traffic/QoSTable.test.tsx)
//
// The gateway omits every zero numeric field of policyInfo, so an absent
// type is trTCM and an absent rate or block size is 0 — not a blank cell
// or "undefined".
//---------------------------------------------------------
import 'locales/i18n';
import {cleanup, render} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {IDataTableColumnDef} from 'types/global';
import {IPolicyAttribute, IPolicyInfo} from 'types/qos';
import QoSTable from './QoSTable';

const tables = vi.hoisted(() => [] as {columns: IDataTableColumnDef[]; rows: any[]}[]);
vi.mock('components/table/DataTable', () => ({
	default: (props: {columns: IDataTableColumnDef[]; rows: any[]}) => {
		tables.push(props);
		return null;
	},
}));
vi.mock('hooks/query/instanceHook', () => ({useInstanceName: () => 'gw'}));

const FULL: IPolicyInfo = {type: 1, colorAware: false, committedInfoRate: 100, peakInfoRate: 200, committedBlkSize: 1000, excessBlkSize: 2000};

function rowFor(info: Partial<IPolicyInfo>) {
	const policy = {policyIdent: 'p1', policyInfo: info, targetObject: {attachment: 1, polObjName: 'eth0'}} as IPolicyAttribute;
	render(<QoSTable data={{polAttr: [policy]}} selected_rows={[]} onChangeSelectedRows={() => undefined} />);
	const row = tables[tables.length - 1].rows[0];
	cleanup();
	return row;
}

const without = (field: keyof IPolicyInfo) => {
	const info: Partial<IPolicyInfo> = {...FULL};
	delete info[field];
	return info;
};

afterEach(() => {
	cleanup();
	tables.length = 0;
});

describe('QoS type', () => {
	it('reads an absent type as trTCM, 0 as trTCM, 1 as srTCM', () => {
		expect(rowFor(without('type')).type).toBe('trTCM');
		expect(rowFor({...FULL, type: 0}).type).toBe('trTCM');
		expect(rowFor({...FULL, type: 1}).type).toBe('srTCM');
	});

	it('shows another value as unknown with its number', () => {
		expect(rowFor({...FULL, type: 7}).type).toBe('Unknown (7)');
	});

	it("states in the tooltip what the spec says about the stored type", () => {
		render(<QoSTable data={{polAttr: []}} selected_rows={[]} onChangeSelectedRows={() => undefined} />);
		const col = tables[0].columns.find(c => c.data_key === 'type')!;
		expect(col.tooltip).toBe('Stored policy type. The datapath does not propagate this selection, so srTCM does not establish single-rate behaviour.');
	});
});

describe('QoS rates and block sizes', () => {
	it('reads an absent committed rate as 0', () => {
		expect(rowFor(without('committedInfoRate')).rate).toBe('0 Mbps / 200 Mbps');
	});

	it('reads an absent peak rate as 0', () => {
		expect(rowFor(without('peakInfoRate')).rate).toBe('100 Mbps / 0 Mbps');
	});

	it('reads an absent committed block size as 0', () => {
		expect(rowFor(without('committedBlkSize')).blocksize).toBe('0 B / 2.00 KB');
	});

	it('reads an absent excess block size as 0', () => {
		expect(rowFor(without('excessBlkSize')).blocksize).toBe('1.00 KB / 0 B');
	});
});
