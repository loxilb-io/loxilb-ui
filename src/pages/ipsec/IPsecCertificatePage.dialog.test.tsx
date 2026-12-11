//---------------------------------------------------------
// IPsec certificate and CA certificate upload dialogs: what the operator is
// left with when an upload does not go through.
//
// The gateway checks a certificate and its name before it writes a file, and
// removes the certificate file when the key file cannot be written, so a
// refused upload leaves nothing behind. It keeps the form as pasted, with the
// error over it. An upload with no answer keeps the form and reads the list
// again; sending it again answers "exists" if the first one landed.
//
// The page, the shared dialog and both upload forms are mounted for real. The
// tables, the reads and the connector are stubbed.
//---------------------------------------------------------
import 'locales/i18n';
import i18n from 'i18next';
import {cleanup, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {RecoilRoot} from 'recoil';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import PopUp from 'components/modal/PopUp';
import {OpResult} from 'connector/fetcher/opResult';
import * as ipsec from 'connector/instance/ipsec';
import IPsecCertificatePage from './IPsecCertificatePage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => ({
	refetchCerts: undefined as any,
	refetchCAs: undefined as any,
	none: [] as never[],
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/oamHooks', () => ({useRole: () => ({can_write_gateway: true})}));
vi.mock('hooks/query/queryHooks', () => ({
	useIPsecCertificates: () => ({data: env.none, refetch: env.refetchCerts, dataUpdatedAt: 0, error: null}),
	useIPsecCACertificates: () => ({data: env.none, refetch: env.refetchCAs, dataUpdatedAt: 0, error: null}),
}));
vi.mock('connector/instance/ipsec', async importOriginal => ({
	...(await importOriginal<object>()),
	request_upload_ipsec_certificate: vi.fn(),
	request_upload_ipsec_ca_certificate: vi.fn(),
}));
vi.mock('components/table/ipsec/IPsecCertTable', () => ({
	IPsecCertTable: (props: {onAdd?: () => void}) => (
		<button type="button" onClick={() => props.onAdd?.()}>
			cert-add
		</button>
	),
	IPsecCACertTable: (props: {onAdd?: () => void}) => (
		<button type="button" onClick={() => props.onAdd?.()}>
			ca-add
		</button>
	),
}));

const uploadCert = vi.mocked(ipsec.request_upload_ipsec_certificate);
const uploadCA = vi.mocked(ipsec.request_upload_ipsec_ca_certificate);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', rawDetail?: string): OpResult => ({status, code, localeKey, retryable: false, httpStatus, rawDetail});
const confirmed = result('confirmed', 'ipsec.ok', 200, 'Operation completed successfully.');
const UNKNOWN_TEXT = 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.';
const GATEWAY_SENTENCE = 'strongSwan is not installed on this gateway';

const REFUSALS: [string, OpResult][] = [
	['refused as invalid (400)', result('invalid', 'ipsec.rejected', 400, 'The request was rejected as invalid.')],
	['a conflict (409)', result('invalid', 'ipsec.conflict', 409, 'The request conflicts with an existing item.')],
	['a server error (500)', result('failed', 'ipsec.failed', 500)],
	['unavailable (503)', result('unavailable', 'ipsec.unavailable', 503, 'The service is temporarily unavailable. Please try again later.')],
	['a precondition refusal (412)', result('failed', 'ipsec.precondition_failed', 412, 'This gateway is not configured to accept this request. The request is valid; its deployment must change.', GATEWAY_SENTENCE)],
];
const expectedText = (answer: OpResult) => (answer.rawDetail ? answer.rawDetail : i18n.t(answer.localeKey));

// Text the form accepts as PEM; not certificate or key material.
const CERT_TEXT = 'BEGIN CERTIFICATE placeholder';
const KEY_TEXT = 'PRIVATE KEY placeholder';

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<IPsecCertificatePage />
					<PopUp />
				</MemoryRouter>
			</QueryClientProvider>
		</RecoilRoot>,
	);
}

/** The shared form dialog (not the error popup, which is a dialog too). */
const formDialog = () => (document.getElementById('app-dialog-body')?.closest('[role="dialog"]') as HTMLElement | undefined) ?? null;
const errorDialog = () => screen.queryAllByRole('dialog').find(dialog => dialog.getAttribute('aria-labelledby') === 'app-error-dialog-title') ?? null;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const field = (label: string) => within(formDialog()!).getByLabelText(new RegExp(`^${escapeRe(label)}( \\*)?$`)) as HTMLInputElement;
const uploadButton = () => within(formDialog()!).getByRole('button', {name: 'Upload'});

const DIALOGS = [
	{
		name: 'certificate upload',
		button: 'cert-add',
		typed: {Name: 'site-a', 'Certificate (PEM)': CERT_TEXT, 'Private Key (PEM)': KEY_TEXT} as Record<string, string>,
		send: () => uploadCert,
		failed: 'Failed to add IPsec certificate.',
		success: 'Certificate uploaded.',
		body: {name: 'site-a', certificate: CERT_TEXT, privateKey: KEY_TEXT},
		refetch: () => env.refetchCerts,
	},
	{
		name: 'CA certificate upload',
		button: 'ca-add',
		typed: {Name: 'root-a', 'CA Certificate (PEM)': CERT_TEXT} as Record<string, string>,
		send: () => uploadCA,
		failed: 'Failed to add CA certificate.',
		success: 'CA certificate uploaded.',
		body: {name: 'root-a', certificate: CERT_TEXT},
		refetch: () => env.refetchCAs,
	},
];

async function open(user: ReturnType<typeof userEvent.setup>, button: string, typed: Record<string, string>) {
	await user.click(screen.getByRole('button', {name: button}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	for (const [label, value] of Object.entries(typed)) await user.type(field(label), value);
	await waitFor(() => expect(uploadButton()).toHaveProperty('disabled', false));
}

/** The form is the one the operator pasted into, and it can be sent again. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>, typed: Record<string, string>) {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(formDialog()).not.toBeNull();
	for (const [label, value] of Object.entries(typed)) expect(field(label).value, label).toBe(value);

	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(formDialog()).not.toBeNull();
	await waitFor(() => expect(uploadButton()).toHaveProperty('disabled', false));
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	env.refetchCerts = vi.fn(async () => ({data: []}));
	env.refetchCAs = vi.fn(async () => ({data: []}));
	uploadCert.mockReset();
	uploadCA.mockReset();
});

afterEach(cleanup);

describe.each(DIALOGS)('$name', dialog => {
	it.each(REFUSALS)('keeps the form as pasted after %s, and Upload sends again', async (_name, answer) => {
		const user = userEvent.setup();
		const send = dialog.send() as ReturnType<typeof vi.fn>;
		mount();
		await open(user, dialog.button, dialog.typed);
		send.mockResolvedValueOnce(answer);

		await user.click(uploadButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(dialog.failed, {exact: false})).toBeTruthy();
		expect(within(errorDialog()!).getByText(expectedText(answer), {exact: false})).toBeTruthy();
		await expectFormKept(user, dialog.typed);

		send.mockResolvedValueOnce(confirmed);
		await user.click(uploadButton());
		await screen.findByText(dialog.success);
		expect(send).toHaveBeenCalledTimes(2);
		expect(send.mock.calls[1][1]).toMatchObject(dialog.body);
	});

	it('an upload with no answer keeps the form and reads the list again', async () => {
		const user = userEvent.setup();
		const send = dialog.send() as ReturnType<typeof vi.fn>;
		mount();
		await open(user, dialog.button, dialog.typed);
		send.mockResolvedValueOnce(result('unknown', 'ipsec.outcome_unknown', undefined, UNKNOWN_TEXT));

		await user.click(uploadButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(within(errorDialog()!).getByText(UNKNOWN_TEXT, {exact: false})).toBeTruthy();
		await expectFormKept(user, dialog.typed);
		expect(dialog.refetch()).toHaveBeenCalled();
	});

	it('pin: a confirmed upload closes the form and reports success', async () => {
		const user = userEvent.setup();
		const send = dialog.send() as ReturnType<typeof vi.fn>;
		mount();
		await open(user, dialog.button, dialog.typed);
		send.mockResolvedValueOnce(confirmed);

		await user.click(uploadButton());
		await screen.findByText(dialog.success);
		expect(send.mock.calls[0][1]).toMatchObject(dialog.body);
		expect(screen.queryByLabelText(/^Name( \*)?$/)).toBeNull();
		expect(errorDialog()).toBeNull();
	});
});
