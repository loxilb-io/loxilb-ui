//---------------------------------------------------------
// IP Address page: the row action adds an address to the selected row's
// device. It is a create (POST /config/ipv4address or /config/ipv6address);
// the row's own address stays. So it is named and reported as an add, and a
// submit that leaves the address as it was sends nothing.
//
// The table is replaced by a probe that hands back the props the page gives
// it, as in selectionAfterMutation.test.tsx.
//---------------------------------------------------------
import 'locales/i18n';
import {getStableHash} from 'common';
import {act, cleanup, render} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import IPPage from './IPPage';

type TableProps = {selected_rows: (string | number)[]; onChangeSelectedRows: (ids: (string | number)[]) => void; onUpdate?: () => void};
type Popup = {title: string; contents: any; yes?: string; onYes?: () => Promise<void> | void};

const state = vi.hoisted(() => ({
	popups: [] as Popup[],
	table: null as null | TableProps,
	ipData: [] as {dev: string; ipAddress: string[]}[],
	createIpv4: vi.fn(),
	createIpv6: vi.fn(),
}));

const OK = {status: 'confirmed', code: 'ok', localeKey: 'ok', retryable: false};

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/popupHook', () => ({
	usePopUp: () => ({
		enableYes: () => undefined,
		openPopUp: (title: string, contents: unknown, yes?: string, _no?: string, onYes?: () => Promise<void> | void) => {
			state.popups.push({title, contents, yes, onYes});
		},
	}),
}));
vi.mock('hooks/query/queryHooks', () => ({
	useIPAttr: () => ({data: state.ipData, refetch: () => undefined, isSuccess: true, dataUpdatedAt: 1}),
}));
vi.mock('components/state/pageState', async importOriginal => ({
	...(await importOriginal<typeof import('components/state/pageState')>()),
	toPageState: () => ({kind: 'data'}),
}));
vi.mock('components/table/networks/IPTable', () => ({
	default: (props: TableProps) => {
		state.table = props;
		return null;
	},
}));
vi.mock('components/view/IPAddressView', () => ({default: () => null}));
vi.mock('connector/instance/ip', () => ({
	request_create_ipv4: state.createIpv4,
	request_create_ipv6: state.createIpv6,
	request_delete_ipv4: vi.fn(),
	request_delete_ipv6: vi.fn(),
}));

const table = (): TableProps => {
	if (!state.table) throw new Error('the page rendered no table');
	return state.table;
};
const last = () => state.popups[state.popups.length - 1];

beforeEach(() => {
	vi.useFakeTimers({toFake: ['setTimeout']});
	state.popups = [];
	state.table = null;
	state.createIpv4.mockReset().mockResolvedValue(OK);
	state.createIpv6.mockReset().mockResolvedValue(OK);
});
afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

const FAMILIES = [
	{family: 'ipv4' as const, create: () => state.createIpv4, other: () => state.createIpv6, row: '192.168.0.10/24', retyped: ' 192.168.0.10/24 ', added: '203.0.113.30/32'},
	{family: 'ipv6' as const, create: () => state.createIpv6, other: () => state.createIpv4, row: 'fd00::10/64', retyped: ' FD00::10/64 ', added: '2001:db8::30/128'},
];

describe.each(FAMILIES)('IP Address page ($family): add an address to the selected row\'s device', ({family, create, other, row, retyped, added}) => {
	const DEV = 'enp0s4';
	const rowId = getStableHash(`${DEV}_${row}`);

	/** Tick the row, open the row action, and submit the dialog with `ipAddress`. */
	async function submit(ipAddress: string) {
		state.ipData = [{dev: DEV, ipAddress: [row]}];
		render(<IPPage family={family} />);
		act(() => table().onChangeSelectedRows([rowId]));
		act(() => table().onUpdate?.());
		const dialog = last();
		act(() => dialog.contents.props.onChange({dev: DEV, ipAddress}));
		await act(async () => {
			await dialog.onYes?.();
		});
		return dialog;
	}

	it('confirms the dialog with Add', async () => {
		const dialog = await submit(added);
		expect(dialog.yes).toBe('Add');
	});

	it('the unchanged address sends nothing, says so and keeps the selection', async () => {
		await submit(row);
		expect(create()).not.toHaveBeenCalled();
		expect(last().contents).toBe('No changes to apply.');
		expect(table().selected_rows).toEqual([rowId]);
	});

	it('the same address with other spacing or letter case is unchanged too', async () => {
		await submit(retyped);
		expect(create()).not.toHaveBeenCalled();
		expect(last().contents).toBe('No changes to apply.');
	});

	it('a new address is one create on the row\'s device, reported as added', async () => {
		await submit(added);
		expect(create()).toHaveBeenCalledTimes(1);
		expect(create()).toHaveBeenCalledWith(expect.anything(), {dev: DEV, ipAddress: added});
		expect(other()).not.toHaveBeenCalled();
		expect(last().contents).toBe('IP address added successfully.');
		expect(table().selected_rows).toEqual([]);
	});

	it('no popup of the action says "update"', async () => {
		await submit(added);
		for (const p of state.popups) {
			expect(String(p.yes ?? '')).not.toMatch(/updat/i);
			if (typeof p.contents === 'string') expect(p.contents).not.toMatch(/updat/i);
		}
	});
});
