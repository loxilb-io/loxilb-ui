//---------------------------------------------------------
// SNI Certificates: an upload or a rotation read back from an answer that
// holds no certificate to compare.
//
// The read-back answers 200, but with an empty body or without the stored
// certificate. That confirms nothing: it is not the submitted certificate and
// it is not another one. An accepted upload says what is stored could not be
// read back; a rotation that was not confirmed closes, says what is stored
// under the ID could not be confirmed, and reads the list again.
//
// The page, the shared dialog, the real forms and the real certificate
// connector are mounted; only the HTTP layer (fetch), the table, the lookup
// panel and the query hooks are stubbed.
//---------------------------------------------------------
import 'locales/i18n';
import i18n from 'i18next';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {RecoilRoot} from 'recoil';
import {afterEach, beforeEach, describe, expect, it, vi, type Mock} from 'vitest';
import PopUp from 'components/modal/PopUp';
import SNICertificatesPage from './SNICertificatesPage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => ({
	inst: {id: 5, name: 'gw'},
	role: {can_write_gateway: true},
	lb: {data: [] as unknown[], isError: false},
	metadata: {get_param: () => undefined},
	query: undefined as any,
	refetch: undefined as any,
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => env.inst}));
vi.mock('hooks/query/oamHooks', () => ({useRole: () => env.role}));
vi.mock('hooks/query/queryHooks', () => ({
	useSNICertificates: () => env.query,
	useMetadata: () => env.metadata,
	useLoadBalancerConfig: () => env.lb,
}));
vi.mock('components/panel/CertLookupPanel', () => ({default: () => null}));
vi.mock('components/layout/LowerSection', () => ({default: () => null}));
vi.mock('components/table/traffic/SNICertificatesTable', () => ({default: () => null}));

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const CERT_PEM = '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----';
// Armor only: the form checks the armor line, the gateway parses the rest.
const KEY_PEM = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ') + '\nAAAA';

const READ_BACKS: [string, unknown][] = [
	['an empty answer', {}],
	['an answer without the certificate', {certId: 'edge', usage: 'server', hostnames: ['edge.example.com']}],
];

type Answer = {status: number; body: unknown};
const http = {post: {status: 200, body: {certId: 'edge'}} as Answer, put: {status: 200, body: {}} as Answer, get: {status: 200, body: {}} as Answer};

/** The gateway as the connector reaches it: the method and the path pick the answer. */
function answer(url: string, init?: RequestInit): Response {
	const method = init?.method ?? 'GET';
	const path = new URL(url, 'http://ui.test').pathname;
	const picked = method === 'POST' && path.endsWith('/config/cert') ? http.post : path.endsWith('/config/cert/edge') ? (method === 'PUT' ? http.put : http.get) : {status: 404, body: {}};
	return new Response(JSON.stringify(picked.body), {status: picked.status, statusText: 'x', headers: {'Content-Type': 'application/json', 'X-Loxi-Error-Origin': 'gateway'}});
}
const calls = () => (global.fetch as Mock).mock.calls.map(([url, init]) => `${(init as RequestInit | undefined)?.method ?? 'GET'} ${new URL(String(url), 'http://ui.test').pathname.replace(/^.*\/netlox\/v1/, '')}`);

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<SNICertificatesPage />
					<PopUp />
				</MemoryRouter>
			</QueryClientProvider>
		</RecoilRoot>,
	);
}

/** The shared dialog (not the error popup, which is a dialog too). */
const formDialog = () => (document.getElementById('app-dialog-body')?.closest('[role="dialog"]') as HTMLElement | undefined) ?? null;
const errorDialog = () => screen.queryAllByRole('dialog').find(dialog => dialog.getAttribute('aria-labelledby') === 'app-error-dialog-title') ?? null;
// A label is matched by its start: a required one is followed by " *".
const field = (label: string) => within(formDialog()!).getByLabelText((text: string) => text.startsWith(label)) as HTMLInputElement | HTMLTextAreaElement;
const queryField = (label: string) => {
	const dialog = formDialog();
	return dialog ? within(dialog).queryByLabelText((text: string) => text.startsWith(label)) : null;
};
const yesButton = (name: string) => within(formDialog()!).getByRole('button', {name});
const type = (label: string, value: string) => fireEvent.change(field(label), {target: {value}});

async function openPem(user: ReturnType<typeof userEvent.setup>, button: 'Upload PEM' | 'Rotate (certId)') {
	await user.click(screen.getByRole('button', {name: button}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	type('Cert ID', 'edge');
	type('Certificate (PEM)', CERT_PEM);
	type('Private Key (PEM)', KEY_PEM);
	const yes = button === 'Upload PEM' ? 'Upload' : 'Rotate';
	await waitFor(() => expect(yesButton(yes)).toHaveProperty('disabled', false));
	return yes;
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => answer(url, init)));
	localStorage.clear();
	http.post = {status: 200, body: {certId: 'edge'}};
	http.put = {status: 200, body: {}};
	http.get = {status: 200, body: {}};
	env.refetch = vi.fn(async () => ({data: env.query.data, isError: false}));
	env.query = {data: {certificates: [{hostname: 'edge.example.com', certPath: '/opt/loxilb/cert/edge.example.com', refCount: 0}], totalCertificates: 1}, error: null, dataUpdatedAt: 1, refetch: env.refetch};
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

//---------------------------------------------------------
// Upload
//---------------------------------------------------------
describe('an accepted upload read back from an answer with no certificate to compare', () => {
	it.each(READ_BACKS)('says what is stored could not be read back after %s', async (_name, readBack) => {
		const user = userEvent.setup();
		mount();
		const yes = await openPem(user, 'Upload PEM');
		http.get = {status: 200, body: readBack};

		await user.click(yesButton(yes));
		await waitFor(() => expect(document.body.textContent).toContain('The request was accepted, but "edge" could not be read back, so what is stored is not confirmed.'));
		expect(document.body.textContent).not.toContain('is not the one submitted');
		expect(document.body.textContent).not.toContain('is the one submitted');
		expect(calls()).toEqual(['POST /config/cert', 'GET /config/cert/edge']);
	});
});

//---------------------------------------------------------
// Rotation
//---------------------------------------------------------
describe('a rotation that was not confirmed, read back from an answer with no certificate to compare', () => {
	it.each(READ_BACKS)('closes, says what is stored is not confirmed, and reads the list again after %s', async (_name, readBack) => {
		const user = userEvent.setup();
		mount();
		const yes = await openPem(user, 'Rotate (certId)');
		http.put = {status: 500, body: {code: 500, message: 'certificate store write failed'}};
		http.get = {status: 200, body: readBack};

		await user.click(yesButton(yes));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		const text = errorDialog()!.textContent ?? '';
		expect(text).toContain('The rotation was not confirmed, and what is stored under "edge" could not be confirmed. Check the entry before rotating again.');
		expect(text).not.toContain('BEGIN CERTIFICATE');
		await waitFor(() => expect(queryField('Certificate (PEM)')).toBeNull());
		await waitFor(() => expect(env.refetch).toHaveBeenCalled(), {timeout: 3000});
		expect(calls()).toEqual(['PUT /config/cert/edge', 'GET /config/cert/edge']);
	});
});
