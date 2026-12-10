//---------------------------------------------------------
// BFD list: the interval column is in microseconds, the unit the gateway
// reads back (BfdGetEntry.interval) and the Add form uses. The value is shown
// as read, not converted.
//---------------------------------------------------------
import 'locales/i18n';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {cleanup, render, screen, within} from '@testing-library/react';
import {RecoilRoot} from 'recoil';
import {afterEach, describe, expect, it, vi} from 'vitest';
import BFDTable from './BFDTable';

vi.mock('hooks/query/oamHooks', async importOriginal => ({
	...(await importOriginal<typeof import('hooks/query/oamHooks')>()),
	useRole: () => ({role: 'admin', is_admin: true, is_operator: false, is_viewer: false, can_write_gateway: true, can_manage_users: true, can_manage_instances: true, can_manage_config: true}),
}));

afterEach(cleanup);

const ROW = {instance: 'default', remoteIp: '192.0.2.20', sourceIP: '192.0.2.1', port: 3784, interval: 300000, retryCount: 3, state: 'BFDUp'};

function renderTable() {
	return render(
		<QueryClientProvider client={new QueryClient()}>
			<RecoilRoot>
				<BFDTable data={{Attr: [ROW]}} selected_rows={[]} onChangeSelectedRows={() => {}} onAdd={() => {}} onDelete={() => {}} state={{kind: 'data'} as any} />
			</RecoilRoot>
		</QueryClientProvider>,
	);
}

describe('BFD list interval column', () => {
	it('names microseconds in the header', () => {
		renderTable();
		const header = screen.getByRole('columnheader', {name: /interval/i});
		expect(within(header).getByText('Interval (μs)')).toBeTruthy();
		expect(header.textContent).not.toMatch(/\(ms\)/);
	});

	it('describes the BFD transmit interval in the tooltip', () => {
		renderTable();
		const header = screen.getByRole('columnheader', {name: /interval/i});
		expect(within(header).getByLabelText('Transmit interval between BFD control packets, in microseconds.')).toBeTruthy();
	});

	it('shows the read-back value unconverted', () => {
		renderTable();
		expect(screen.getByRole('gridcell', {name: '300000'})).toBeTruthy();
	});
});
