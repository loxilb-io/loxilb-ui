//---------------------------------------------------------
// The SA lifetime fields of the tunnel detail name a lifetime in the
// operator's language, and a completed tunnel action is reported in one
// whole sentence of that language.
//
// The IKE and ESP sections each show the SA lifetime in seconds. Under the
// generic "Lifetime" key they read 누적 / 累積 ("cumulative") in Korean and
// Japanese, a different meaning.
//
// The page, the detail panel and the shared dialog are mounted for real; the
// table, the queries and the connector are stubbed.
//---------------------------------------------------------
import i18n from 'locales/i18n';
import jaJSON from 'locales/ja.json';
import koJSON from 'locales/ko.json';
import {cleanup, render, screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {RecoilRoot} from 'recoil';
import type {ReactNode} from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {getStableHash} from 'common';
import PopUp from 'components/modal/PopUp';
import IPsecTunnelPage from './IPsecTunnelPage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const TUNNEL = {name: 'site-b', state: 'up', localIp: '10.0.0.1', remoteIp: '10.0.0.2', ikeLifetime: 28800, espLifetime: 3600};

vi.mock('connector/instance/ipsec', async importOriginal => ({
	...(await importOriginal<object>()),
	request_ipsec_tunnel_action: vi.fn(async () => ({status: 'confirmed', code: 'ipsec.ok', localeKey: 'Operation completed successfully.', retryable: false, httpStatus: 204})),
}));
vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/oamHooks', () => ({useRole: () => ({can_write_gateway: true})}));
vi.mock('hooks/query/queryHooks', () => ({
	useIPsecTunnels: () => ({data: [TUNNEL], refetch: vi.fn(), dataUpdatedAt: 0, error: null}),
	useIPsecSAs: () => ({data: [], refetch: vi.fn()}),
	useIPsecStats: () => ({data: undefined, refetch: vi.fn()}),
	useIPsecConfig: () => ({data: undefined, refetch: vi.fn()}),
	useIPsecCertificates: () => ({data: []}),
	useIPsecCACertificates: () => ({data: []}),
}));
vi.mock('components/table/ipsec/IPsecTunnelTable', async importOriginal => ({
	...(await importOriginal<object>()),
	default: (props: {onChangeSelectedRows: (ids: number[]) => void; data: {name?: string}[]}) => (
		<button type="button" onClick={() => props.onChangeSelectedRows(props.data.map(row => getStableHash(row.name ?? '')))}>
			table-select
		</button>
	),
}));
vi.mock('components/layout/LowerSection', () => ({default: (props: {children?: ReactNode}) => <div>{props.children}</div>}));

const CATALOGUES: Record<string, Record<string, string>> = {ko: koJSON, ja: jaJSON};

afterEach(async () => {
	cleanup();
	TUNNEL.state = 'up';
	await i18n.changeLanguage('en');
});

async function openDetail() {
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient()}>
				<MemoryRouter>
					<IPsecTunnelPage />
					<PopUp />
				</MemoryRouter>
			</QueryClientProvider>
		</RecoilRoot>,
	);
	await userEvent.click(screen.getByRole('button', {name: 'table-select'}));
}

/** The label of the read-only field that shows `value`. */
function labelOf(value: string): string {
	const field = screen.getByDisplayValue(value).closest('.MuiFormControl-root');
	return field?.querySelector('label')?.textContent ?? '';
}

describe('SA lifetime fields of the tunnel detail', () => {
	it.each(['ko', 'ja'])('are labelled as a lifetime in %s, not as a cumulative total', async lng => {
		await i18n.changeLanguage(lng);
		await openDetail();
		const catalogue = CATALOGUES[lng];
		expect(catalogue).toHaveProperty(['SA Lifetime']);
		for (const value of ['28800s', '3600s']) {
			expect(labelOf(value)).toBe(catalogue['SA Lifetime']);
			expect(labelOf(value)).not.toBe(catalogue['Lifetime']);
		}
	});

	it('read "SA Lifetime" in English', async () => {
		await openDetail();
		expect(labelOf('28800s')).toBe('SA Lifetime');
		expect(labelOf('3600s')).toBe('SA Lifetime');
	});
});

describe('a completed tunnel action', () => {
	// Every action button is enabled in a state that is neither up nor down.
	const DONE: [string, string][] = [
		['Initiate', 'The initiate command for this tunnel completed. This does not show that the peer is connected.'],
		['Terminate', 'The terminate command for this tunnel completed.'],
		['Restart', 'The restart command for this tunnel completed. This does not show that the peer is connected.'],
	];

	it.each(['ko', 'ja'].flatMap(lng => DONE.map(([button, sentence]) => [lng, button, sentence])))('is one sentence in %s after %s', async (lng, button, sentence) => {
		await i18n.changeLanguage(lng);
		TUNNEL.state = 'connecting';
		const catalogue = CATALOGUES[lng];
		expect(catalogue).toHaveProperty([sentence]);
		expect(catalogue[sentence]).not.toBe(sentence);
		await openDetail();
		await userEvent.click(screen.getByRole('button', {name: catalogue[button]}));
		expect(await screen.findByText(catalogue[sentence])).toBeTruthy();
	});

	it.each(DONE)('reads in English after %s', async (button, sentence) => {
		TUNNEL.state = 'connecting';
		await openDetail();
		await userEvent.click(screen.getByRole('button', {name: button}));
		expect(await screen.findByText(sentence)).toBeTruthy();
	});
});
