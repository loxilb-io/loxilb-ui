//---------------------------------------------------------
// Mirror list: the dataplane sync code
// (npx vitest run src/components/table/traffic/MirrorTable.test.tsx)
//
// The gateway reports a mirror's sync with the status type of an address,
// where 0 is no error. The state cell reads a number the other way round, so
// the column goes through the sync cell.
//---------------------------------------------------------
import 'locales/i18n';
import {cleanup, render} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {IDataTableColumnDef} from 'types/global';
import {IMirrorAttribute} from 'types/mirror';
import MirrorTable from './MirrorTable';

const tables = vi.hoisted(() => [] as {columns: IDataTableColumnDef[]; rows: any[]}[]);
vi.mock('components/table/DataTable', () => ({
	default: (props: {columns: IDataTableColumnDef[]; rows: any[]}) => {
		tables.push(props);
		return null;
	},
}));
vi.mock('hooks/query/instanceHook', () => ({useInstanceName: () => 'gw'}));

const mirror = (sync: number): IMirrorAttribute => ({
	mirrorIdent: 'm1', mirrorInfo: {type: 0, port: 'eth1'}, targetObject: {attachment: 1, mirrObjName: 'eth0'}, sync,
});

afterEach(() => {
	cleanup();
	tables.length = 0;
});

describe('Mirror list', () => {
	it('shows the sync code through the sync cell', () => {
		for (const sync of [0, 1]) {
			render(<MirrorTable data={{mirrAttr: [mirror(sync)]}} selected_rows={[]} onChangeSelectedRows={() => undefined} />);
			const {columns, rows} = tables[tables.length - 1];
			expect(rows[0].sync).toBe(sync);
			expect(columns.find(c => c.data_key === 'sync')?.type).toBe('sync');
			cleanup();
		}
	});
});
