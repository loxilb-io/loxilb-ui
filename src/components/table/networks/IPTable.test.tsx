//---------------------------------------------------------
// IP Address list: the row action adds an address to the selected row's
// device, and the toolbar names it so; there is no edit of an address.
//---------------------------------------------------------
import 'locales/i18n';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {cleanup, render, screen} from '@testing-library/react';
import {RecoilRoot} from 'recoil';
import {afterEach, describe, expect, it, vi} from 'vitest';
import IPTable from './IPTable';

vi.mock('hooks/query/oamHooks', async importOriginal => ({
	...(await importOriginal<typeof import('hooks/query/oamHooks')>()),
	useRole: () => ({role: 'admin', is_admin: true, is_operator: false, is_viewer: false, can_write_gateway: true, can_manage_users: true, can_manage_instances: true, can_manage_config: true}),
}));

afterEach(cleanup);

describe('IP Address list toolbar', () => {
	it('names the row action "Add address" with the Add icon, and offers no Edit', () => {
		render(
			<QueryClientProvider client={new QueryClient()}>
				<RecoilRoot>
					<IPTable data={{ipAttr: [{dev: 'enp0s4', ipAddress: ['192.168.0.10/24'], sync: 0}]}} selected_rows={[]} onChangeSelectedRows={() => {}} onDelete={() => {}} onUpdate={() => {}} state={{kind: 'data'} as any} />
				</RecoilRoot>
			</QueryClientProvider>,
		);
		const action = screen.getByRole('button', {name: "Add an address to the selected row's device"});
		expect(action.textContent).toBe('Add address');
		expect(action.querySelector('[data-testid="AddIcon"]')).not.toBeNull();
		expect(screen.queryByRole('button', {name: /^edit/i})).toBeNull();
	});
});
