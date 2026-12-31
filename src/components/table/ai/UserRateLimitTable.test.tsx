//---------------------------------------------------------
// User rate-limit list: the per-model column says where the values are
// (npx vitest run src/components/table/ai/UserRateLimitTable.test.tsx)
//
// The list read of an older gateway carries no per-model limits; a bare dash
// was read as "none". The cell tells the operator to open the entry, and shows
// the values when the read does carry them.
//---------------------------------------------------------
import 'locales/i18n';
import {cleanup, render} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {IDataTableColumnDef} from 'types/global';
import {IUserRateLimitEntry} from 'types/ai';
import UserRateLimitTable from './UserRateLimitTable';

const tables = vi.hoisted(() => [] as {columns: IDataTableColumnDef[]; rows: any[]}[]);
vi.mock('components/table/DataTable', () => ({
	default: (props: {columns: IDataTableColumnDef[]; rows: any[]}) => {
		tables.push(props);
		return null;
	},
}));

function render_(entries: Partial<IUserRateLimitEntry>[]) {
	render(<UserRateLimitTable data={entries as IUserRateLimitEntry[]} selected_rows={[]} onChangeSelectedRows={() => undefined} />);
	return tables[tables.length - 1];
}

afterEach(() => {
	cleanup();
	tables.length = 0;
});

describe('per-model limits in the user list', () => {
	it('tells the operator to open the entry when the read carries no limits, never a bare dash', () => {
		const {rows} = render_([{tenant_id: 't', user_id: 'a'}, {tenant_id: 't', user_id: 'b', model_limits: []}]);
		for (const row of rows) {
			expect(row.model_limits).toBe('Open the entry to view');
			expect(row.model_limits).not.toBe('—');
		}
	});

	it('shows the limits as before when the read carries them', () => {
		const {rows} = render_([{tenant_id: 't', user_id: 'a', model_limits: [{model: 'm1', tokens_per_min: 500}, {model: 'm2', tokens_per_min: 0}]}]);
		expect(rows[0].model_limits).toBe('m1: 500\nm2: 0');
	});

	it('says in the header tooltip that an older gateway leaves them out', () => {
		const col = render_([]).columns.find(c => c.data_key === 'model_limits')!;
		expect(col.tooltip).toBe('Model-specific token quotas. An older gateway leaves them out of this list; open the entry to view and edit them.');
	});
});
