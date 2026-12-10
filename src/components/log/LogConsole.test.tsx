//---------------------------------------------------------
// Which tag columns the log console offers
// (npx vitest run src/components/log/LogConsole.test.tsx)
//
// The Tenant and Model columns appear only when a loaded line carries a
// non-empty value. A line that names the tag with an empty value
// (`tenant=""`, `tenant= `) earns no column.
//---------------------------------------------------------
import 'locales/i18n';
import {cleanup, render} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {IDataTableColumnDef} from 'types/global';
import {ILog} from 'types/log';
import LogConsole, {LogConsoleProps} from './LogConsole';

const tables = vi.hoisted(() => [] as {columns: IDataTableColumnDef[]}[]);
vi.mock('components/table/DataTable', () => ({
	default: (props: {columns: IDataTableColumnDef[]}) => {
		tables.push(props);
		return null;
	},
}));
vi.mock('components/element/DateTimeRangeSelector', () => ({default: () => null}));

const line = (message: string, id = 0): ILog => ({
	id, created_at: '', host: '', level: 'INFO', message, programname: '', timestamp: '2026/12/10 09:00:00',
});

function headersFor(messages: string[]): string[] {
	const props: LogConsoleProps = {
		logs: messages.map(line), loadedCount: messages.length, levelCounts: {}, keyword: '', applyKeyword: () => undefined,
		selectedLevel: '', setSelectedLevel: () => undefined, preset: 'all', setPreset: () => undefined,
		customRange: {start: '', end: ''}, setCustomRange: () => undefined, liveTail: false, toggleLiveTail: () => undefined,
		selectedFile: '', selectFile: () => undefined, archives: [], keywordSearchedWholeFile: false, totalSize: 0,
		scannedBytes: 0, hasMore: false, isLoadingMore: false, handleLoadMore: () => undefined,
		handleRefresh: () => undefined, resetFilters: () => undefined,
	};
	render(<LogConsole {...props} />);
	return tables[tables.length - 1].columns.map(c => c.data_key);
}

afterEach(() => {
	cleanup();
	tables.length = 0;
});

describe('log console tag columns', () => {
	it('offers no Tenant column when every loaded tenant is empty', () => {
		const keys = headersFor(['[AIKey] Listed 3 API keys (tenant="")', '[AIGateway] llb_ai_ratelimit_check: denied key=k1 tenant= error=x']);
		expect(keys).not.toContain('tenant');
	});

	it('offers the Tenant column when one loaded line has a tenant', () => {
		const keys = headersFor(['[AIKey] Listed 3 API keys (tenant="")', '[AIKey] Listed 1 API keys (tenant="acme")']);
		expect(keys).toContain('tenant');
	});

	it('offers no Model column for an empty quoted model, and offers it for a named one', () => {
		expect(headersFor(['x (model="")'])).not.toContain('model');
		cleanup();
		expect(headersFor(['x (model="")', '[AIGateway] llb_ai_stream_start: tenant= model=m1'])).toContain('model');
	});

	it('offers neither column on lines without the tags', () => {
		const keys = headersFor(['[Metrics] Processing 4 conntrack entries']);
		expect(keys).not.toContain('tenant');
		expect(keys).not.toContain('model');
	});
});
