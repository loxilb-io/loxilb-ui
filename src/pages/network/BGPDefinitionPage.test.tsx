//---------------------------------------------------------
// BGP policy Add dialog: the request carries what the operator entered
// (npx vitest run src/pages/network/BGPDefinitionPage.test.tsx)
//
// The page is rendered with its tables replaced by a probe; the dialog's
// contents (the form the page hands to the popup) are rendered by the test,
// the dialog's Add is pressed, and the body is read from fetch. The field
// metadata is a stub in the shape the gateway's /meta gives.
//---------------------------------------------------------
import 'locales/i18n';
import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi, type Mock} from 'vitest';
import {bgpPolicyFields} from 'components/input/bgpPolicyMetaStub';
import BGPDefinitionPage from './BGPDefinitionPage';

type Popup = {contents: any; onYes?: () => Promise<void> | void};

const state = vi.hoisted(() => ({
	popups: [] as Popup[],
	onAdd: null as null | (() => void),
	fields: {} as any,
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/popupHook', () => ({
	usePopUp: () => ({
		enableYes: () => undefined,
		openPopUp: (_title: string, contents: unknown, _yes?: string, _no?: string, onYes?: () => Promise<void> | void) => {
			state.popups.push({contents, onYes});
		},
	}),
}));
vi.mock('hooks/query/queryHooks', () => ({useMetadata: () => ({full_metadata: {}, is_fetched: true, param_fields: state.fields, get_param: () => state.fields})}));
vi.mock('hooks/query/bgpHooks', () => ({useBGPPolicyDefs: () => ({data: [], refetch: () => undefined, isSuccess: true})}));
vi.mock('components/state/pageState', async importOriginal => ({
	...(await importOriginal<typeof import('components/state/pageState')>()),
	toPageState: () => ({kind: 'data'}),
}));
vi.mock('components/table/networks/BGPConditionTable', () => ({
	default: (props: {onAdd: () => void}) => {
		state.onAdd = props.onAdd;
		return null;
	},
}));
vi.mock('components/table/networks/BGPActionTable', () => ({default: () => null}));

beforeEach(() => {
	state.popups = [];
	state.onAdd = null;
	state.fields = bgpPolicyFields();
	vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({code: 200, message: 'ok'}), {status: 200, headers: {'Content-Type': 'application/json'}})));
	localStorage.clear();
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const type = (label: RegExp, value: string, i = 0) => fireEvent.change(screen.getAllByLabelText(label)[i], {target: {value}});
function addToList(caption: string, i: number, value: string) {
	const box = screen.getAllByText(caption)[i].parentElement as HTMLElement;
	fireEvent.click(within(box).getByRole('button', {name: 'Add'}));
	const rows = within(box).getAllByRole('textbox');
	fireEvent.change(rows[rows.length - 1], {target: {value}});
}

describe('BGP policy Add dialog', () => {
	it('sends every action and condition field of a statement', async () => {
		render(<BGPDefinitionPage />);
		act(() => state.onAdd!());
		const dialog = state.popups.at(-1)!;
		render(dialog.contents);

		type(/^Policy Name/, 'pol-1');
		fireEvent.click(screen.getByRole('button', {name: 'Add'}));
		type(/^Statement Name/, 'stmt-1');
		fireEvent.click(screen.getByRole('button', {name: /edit/i}));
		for (const section of ['BGP Conditions', 'BGP Actions', 'Set Community', 'Set Extended Community', 'Set Large Community']) fireEvent.click(screen.getByRole('button', {name: section}));

		addToList('AFI/SAFI In', 0, 'ipv4-unicast');
		type(/^AS Path Len Operator/, 'ge');
		type(/^Value/, '3');
		type(/^AS Path Set Name/, 'aspath-1');
		type(/^Match Option/, 'all');
		type(/^Match Community Set/, 'cs-1');
		type(/^Match Extended Community Set/, 'ecs-1');
		type(/^Match Large Community Set/, 'lcs-1');
		type(/^Option$/, 'any', 0);
		type(/^Option$/, 'invert', 1);
		type(/^Option$/, 'all', 2);
		addToList('Next Hop In List', 0, '192.0.2.9');
		type(/^RPKI/, 'valid');
		type(/^Route Type/, 'internal');
		type(/^Match Neighbor Set/, 'ns-1');
		type(/^Option$/, 'any', 3);
		type(/^Match Prefix Set/, 'ps-1');
		type(/^Option$/, 'invert', 4);

		type(/^Route Disposition/, 'accept-route');
		type(/^MED/, '100');
		type(/^Next Hop$/, '192.0.2.1');
		type(/^Local Preference/, '200');
		type(/^Options/, 'add', 0);
		addToList('Method', 0, '65000:1');
		type(/^Options/, 'remove', 1);
		addToList('Method', 1, 'rt:65000:2');
		type(/^Options/, 'replace', 2);
		addToList('Method', 2, '65000:3:4');
		type(/^AS Path Prepend/, '65001');
		type(/^Repeat N/, '2');

		await act(async () => {
			await dialog.onYes!();
		});

		const [url, init] = (global.fetch as Mock).mock.calls[0];
		expect(String(url)).toMatch(/\/config\/bgp\/policy\/definitions$/);
		expect(init.method).toBe('POST');
		expect(JSON.parse(init.body)).toEqual({
			name: 'pol-1',
			statements: [
				{
					name: 'stmt-1',
					conditions: {
						bgpConditions: {
							afiSafiIn: ['ipv4-unicast'],
							asPathLength: {operator: 'ge', value: 3},
							matchAsPathSet: {asPathSet: 'aspath-1', matchSetOptions: 'all'},
							matchCommunitySet: {communitySet: 'cs-1', matchSetOptions: 'any'},
							matchExtCommunitySet: {communitySet: 'ecs-1', matchSetOptions: 'invert'},
							matchLargeCommunitySet: {communitySet: 'lcs-1', matchSetOptions: 'all'},
							nextHopInList: ['192.0.2.9'],
							rpki: 'valid',
							routeType: 'internal',
						},
						matchNeighborSet: {neighborSet: 'ns-1', matchSetOption: 'any'},
						matchPrefixSet: {prefixSet: 'ps-1', matchSetOption: 'invert'},
					},
					actions: {
						routeDisposition: 'accept-route',
						bgpActions: {
							setMed: '100',
							setNextHop: '192.0.2.1',
							setLocalPerf: 200,
							setCommunity: {options: 'add', setCommunityMethod: ['65000:1']},
							setExtCommunity: {options: 'remove', setCommunityMethod: ['rt:65000:2']},
							setLargeCommunity: {options: 'replace', setCommunityMethod: ['65000:3:4']},
							setAsPathPrepend: {as: '65001', repeatN: 2},
						},
					},
				},
			],
		});
		// It types a full statement, about thirty fields one event at a time: about 18 s alone, and more
		// than 30 s under parallel load.
	}, 60_000);
});
