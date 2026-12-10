//---------------------------------------------------------
// Filesystem list: "used" as the gateway sent it
// (npx vitest run src/components/table/status/FSTable.test.tsx)
//
// The gateway sends df -hT strings ("1.2G"), not byte counts. The usage
// cell shows that string with the percent; the colour follows the percent.
//---------------------------------------------------------
import 'locales/i18n';
import {cleanup, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {UsageCell} from 'components/element/CustomGridCell';
import {IFilesystemAttribute} from 'types/filesystem';
import FSTable from './FSTable';

const tables = vi.hoisted(() => [] as {rows: any[]}[]);
vi.mock('components/table/DataTable', () => ({
	default: (props: {rows: any[]}) => {
		tables.push(props);
		return null;
	},
}));

const fs = (used: string, usePercent: string): IFilesystemAttribute => ({
	fileSystem: '/dev/vda1', type: 'ext4', size: '3.2G', used, avail: '2.0G', usePercent, mountedOn: '/',
});

function usageOf(item: IFilesystemAttribute) {
	render(<FSTable data={{filesystemAttr: [item]}} selected_rows={[]} onChangeSelectedRows={() => undefined} />);
	return tables[tables.length - 1].rows[0].usage;
}

function cellText(value: {amount: string; percent: string}) {
	render(<UsageCell value={value} />);
	return screen.getByText(/\(/);
}

afterEach(() => {
	cleanup();
	tables.length = 0;
});

describe('filesystem usage', () => {
	it('keeps the unit of "used"', () => {
		const usage = usageOf(fs('1.2G', '37%'));
		expect(usage).toEqual({amount: '1.2G', percent: '37.0%'});
		expect(cellText(usage).textContent).toBe('1.2G (37.0%)');
	});

	it('shows a value that is not a df string as it was sent', () => {
		expect(usageOf(fs('-', '37%')).amount).toBe('-');
	});

	it('takes the colour from the percent, with the thresholds unchanged', () => {
		const colour = (percent: string) => {
			const {container} = render(<UsageCell value={{amount: '1G', percent}} />);
			const cls = container.querySelector('svg')?.getAttribute('class') ?? '';
			cleanup();
			return /MuiSvgIcon-color(\w+)/.exec(cls)?.[1];
		};
		expect(colour('50.0%')).toBe('Success');
		expect(colour('51.0%')).toBe('Warning');
		expect(colour('80.0%')).toBe('Warning');
		expect(colour('81.0%')).toBe('Error');
	});
});
