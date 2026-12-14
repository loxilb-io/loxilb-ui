//---------------------------------------------------------
// SNI Certificates dialogs: what the operator is left with when a save or a
// delete does not go through.
//
// Errors open the page's error popup over the form, never a second dialog in
// its place. A refused register, upload or delete by ID keeps the form as
// typed. The store's own sentence is shown as before, and the wait the server
// named is shown with it.
//
// A rotation writes the new material before it can still be refused, so a
// rotation that is not confirmed is read back: when the certificate now
// returned for the ID is the one submitted the dialog closes and says only
// what that read shows; when it differs the form stays; when the read says
// nothing the dialog closes and says the outcome is not known.
//
// The page, the shared dialog and the real forms are mounted; the table, the
// lookup panel, the query hooks and the connectors are stubbed.
//---------------------------------------------------------
import 'locales/i18n';
import i18n from 'i18next';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {RecoilRoot} from 'recoil';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {getStableHash} from 'common';
import PopUp from 'components/modal/PopUp';
import {OpResult} from 'connector/fetcher/opResult';
import * as cert from 'connector/instance/cert';
import * as sni from 'connector/instance/sni_certificates';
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
vi.mock('components/table/traffic/SNICertificatesTable', () => ({
	// Row ids as the page derives them.
	default: (props: {onAdd?: () => void; onDelete?: () => void; onChangeSelectedRows: (ids: number[]) => void; data: {hostname: string; certPath: string}[]}) => (
		<div>
			<button type="button" onClick={() => props.onAdd?.()}>
				table-add
			</button>
			<button type="button" onClick={() => props.onChangeSelectedRows(props.data.map(row => getStableHash(`${row.hostname}_${row.certPath}`)))}>
				table-select-all
			</button>
			<button type="button" onClick={() => props.onDelete?.()}>
				table-delete
			</button>
		</div>
	),
}));
vi.mock('connector/instance/cert', async importOriginal => ({
	...(await importOriginal<object>()),
	request_upload_cert_pem: vi.fn(),
	request_rotate_cert_pem: vi.fn(),
	request_delete_cert_pem: vi.fn(),
	lookup_cert: vi.fn(),
	confirm_cert_material: vi.fn(),
}));
vi.mock('connector/instance/sni_certificates', async importOriginal => ({
	...(await importOriginal<object>()),
	request_register_sni_certificate: vi.fn(),
	request_unregister_sni_certificate: vi.fn(),
}));

const upload = vi.mocked(cert.request_upload_cert_pem);
const rotate = vi.mocked(cert.request_rotate_cert_pem);
const removeById = vi.mocked(cert.request_delete_cert_pem);
const lookup = vi.mocked(cert.lookup_cert);
const confirm = vi.mocked(cert.confirm_cert_material);
const register = vi.mocked(sni.request_register_sni_certificate);
const unregister = vi.mocked(sni.request_unregister_sni_certificate);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const CERT_PEM = '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----';
// Armor only: the form checks the armor line, the gateway parses the rest.
const KEY_PEM = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ') + '\nAAAA';
const SUMMARY = {certId: 'edge', usage: 'server', hostnames: ['edge.example.com'], certificates: 1, chainCertificates: 0};

const INVALID = 'The request was rejected as invalid.';
const FAILED = 'The operation could not be completed.';
const UNAVAILABLE = 'The service is temporarily unavailable. Please try again later.';
const UNKNOWN = 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.';
const PRECONDITION = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const GATEWAY_SENTENCE = 'the certificate store names what blocks this change';
const STORE_DETAIL = 'Failed to load certificate for edge.example.com';
const WAIT = 'Try again in 5 s.';
const MATCH_SENTENCE = 'The certificate now returned for this ID matches the one submitted, but the rotation was reported as failed. The complete stored material and its use by traffic are not confirmed.';

const result = (status: OpResult['status'], code: string, localeKey: string, extra: Partial<OpResult> = {}): OpResult<any> => ({status, code, localeKey, retryable: false, ...extra});

/** A refusal with a mapped text, and what the page adds after it. */
const refusals = (op: string): [string, OpResult<any>, string][] => [
	['a precondition refusal (412)', result('failed', `${op}.precondition_failed`, PRECONDITION, {httpStatus: 412, rawDetail: GATEWAY_SENTENCE}), GATEWAY_SENTENCE],
	['an unavailable answer with a wait (503)', result('unavailable', `${op}.unavailable`, UNAVAILABLE, {retryable: true, httpStatus: 503, retryAfterSeconds: 5}), WAIT],
];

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

/** The error over the form, as text. */
async function errorText() {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	return errorDialog()!.textContent ?? '';
}

/** The form is the one the operator filled, with the error over it; OK returns to it. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>, values: Record<string, string>, yes: string) {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(formDialog()).not.toBeNull();
	for (const [label, value] of Object.entries(values)) expect(field(label).value, label).toBe(value);

	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(formDialog()).not.toBeNull();
	await waitFor(() => expect(yesButton(yes)).toHaveProperty('disabled', false));
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	env.refetch = vi.fn(async () => ({data: env.query.data, isError: false}));
	env.query = {data: {certificates: [{hostname: 'edge.example.com', certPath: '/opt/loxilb/cert/edge.example.com', refCount: 0}], totalCertificates: 1}, error: null, dataUpdatedAt: 1, refetch: env.refetch};
	for (const fn of [upload, rotate, removeById, lookup, confirm, register, unregister]) fn.mockReset();
});

afterEach(cleanup);

//---------------------------------------------------------
// Register
//---------------------------------------------------------
const REGISTERED = {Hostname: 'api.example.com'};

async function openRegister(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-add'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	type('Hostname', REGISTERED.Hostname);
	await waitFor(() => expect(yesButton('Register')).toHaveProperty('disabled', false));
}

describe('SNI certificate register', () => {
	it('pin: sends the typed hostname and closes with the success message', async () => {
		const user = userEvent.setup();
		mount();
		await openRegister(user);
		register.mockResolvedValueOnce(result('confirmed', 'sni_certificate.register.ok', 'Operation completed successfully.', {httpStatus: 200}));

		await user.click(yesButton('Register'));
		await screen.findByText('Certificate registered successfully.');
		expect(register).toHaveBeenCalledTimes(1);
		expect(register.mock.calls[0][1]).toMatchObject({hostname: 'api.example.com'});
	});

	it.each([
		['a refusal as invalid (400) with the store detail', result('invalid', 'sni_certificate.register.rejected', INVALID, {httpStatus: 400, rawDetail: STORE_DETAIL}), STORE_DETAIL],
		...refusals('sni_certificate.register'),
	])('keeps the form as typed when a register gets %s, with the error over it', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		await openRegister(user);
		register.mockResolvedValueOnce(answer);

		await user.click(yesButton('Register'));
		const text = await errorText();
		expect(text).toContain(answer.localeKey);
		expect(text).toContain(added);
		await expectFormKept(user, REGISTERED, 'Register');
	});

	it('keeps the form after a register with no answer, and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		await openRegister(user);
		register.mockResolvedValueOnce(result('unknown', 'sni_certificate.register.outcome_unknown', UNKNOWN));

		await user.click(yesButton('Register'));
		expect(await errorText()).toContain(UNKNOWN);
		await expectFormKept(user, REGISTERED, 'Register');
		await waitFor(() => expect(env.refetch).toHaveBeenCalled(), {timeout: 3000});
	});
});

//---------------------------------------------------------
// Upload and rotation
//---------------------------------------------------------
async function openPem(user: ReturnType<typeof userEvent.setup>, button: 'Upload PEM' | 'Rotate (certId)', certId: string) {
	await user.click(screen.getByRole('button', {name: button}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	type('Cert ID', certId);
	type('Certificate (PEM)', CERT_PEM);
	type('Private Key (PEM)', KEY_PEM);
	const yes = button === 'Upload PEM' ? 'Upload' : 'Rotate';
	await waitFor(() => expect(yesButton(yes)).toHaveProperty('disabled', false));
	return yes;
}

const PEM_TYPED = (certId: string) => ({'Cert ID': certId, 'Certificate (PEM)': CERT_PEM, 'Private Key (PEM)': KEY_PEM});

describe('certificate upload', () => {
	it('pin: an upload read back as the certificate submitted closes with the success message', async () => {
		const user = userEvent.setup();
		mount();
		const yes = await openPem(user, 'Upload PEM', 'edge');
		upload.mockResolvedValueOnce(result('confirmed', 'cert.upload_cert_pem.ok', 'Operation completed successfully.', {httpStatus: 200}));
		confirm.mockResolvedValueOnce({kind: 'found', cert: SUMMARY, material: 'match'});

		await user.click(yesButton(yes));
		await screen.findByText('Certificate "edge" was uploaded: the certificate stored under the ID is the one submitted.');
		expect(confirm).toHaveBeenCalledWith(env.inst, 'edge', CERT_PEM);
	});

	it.each([['a refusal as invalid (400)', result('invalid', 'cert.upload_cert_pem.rejected', INVALID, {httpStatus: 400}), INVALID], ...refusals('cert.upload_cert_pem')])(
		'keeps the pasted certificate when an upload gets %s, with the error over it',
		async (_name, answer, added) => {
			const user = userEvent.setup();
			mount();
			const yes = await openPem(user, 'Upload PEM', 'edge');
			upload.mockResolvedValueOnce(answer);

			await user.click(yesButton(yes));
			const text = await errorText();
			expect(text).toContain(answer.localeKey);
			expect(text).toContain(added);
			expect(text).not.toContain('BEGIN CERTIFICATE');
			expect(confirm).not.toHaveBeenCalled();
			await expectFormKept(user, PEM_TYPED('edge'), yes);
		},
	);

	it('keeps the pasted certificate after an upload with no answer, and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		const yes = await openPem(user, 'Upload PEM', 'edge');
		upload.mockResolvedValueOnce(result('unknown', 'cert.upload_cert_pem.outcome_unknown', UNKNOWN));

		await user.click(yesButton(yes));
		expect(await errorText()).toContain(UNKNOWN);
		await expectFormKept(user, PEM_TYPED('edge'), yes);
		await waitFor(() => expect(env.refetch).toHaveBeenCalled(), {timeout: 3000});
	});
});

describe('certificate rotation that is not confirmed', () => {
	const refused = result('failed', 'cert.rotate_cert_pem.failed', FAILED, {httpStatus: 500});

	it('reads the entry back and, when it returns the certificate submitted, closes and says only what that read shows', async () => {
		const user = userEvent.setup();
		mount();
		const yes = await openPem(user, 'Rotate (certId)', 'edge');
		rotate.mockResolvedValueOnce(refused);
		confirm.mockResolvedValueOnce({kind: 'found', cert: SUMMARY, material: 'match'});

		await user.click(yesButton(yes));
		await waitFor(() => expect(document.body.textContent).toContain(MATCH_SENTENCE));
		expect(confirm).toHaveBeenCalledWith(env.inst, 'edge', CERT_PEM);
		expect(queryField('Certificate (PEM)')).toBeNull();
		expect(document.body.textContent).not.toContain('was rotated');
	});

	it('keeps the form when the certificate read back is not the one submitted', async () => {
		const user = userEvent.setup();
		mount();
		const yes = await openPem(user, 'Rotate (certId)', 'edge');
		rotate.mockResolvedValueOnce(result('invalid', 'cert.rotate_cert_pem.rejected', INVALID, {httpStatus: 400}));
		confirm.mockResolvedValueOnce({kind: 'found', cert: SUMMARY, material: 'differs'});

		await user.click(yesButton(yes));
		const text = await errorText();
		expect(confirm).toHaveBeenCalledWith(env.inst, 'edge', CERT_PEM);
		expect(text).toContain(INVALID);
		expect(text).not.toContain(MATCH_SENTENCE);
		expect(text).not.toContain('BEGIN CERTIFICATE');
		await expectFormKept(user, PEM_TYPED('edge'), yes);
	});

	it.each([
		['nothing is stored under the ID', {kind: 'absent'} as const],
		['the read-back fails', {kind: 'error', result: result('unavailable', 'cert.confirm.unavailable', UNAVAILABLE, {retryable: true, httpStatus: 503})} as const],
	])('closes the form and does not call the outcome known when %s', async (_name, stored) => {
		const user = userEvent.setup();
		mount();
		const yes = await openPem(user, 'Rotate (certId)', 'edge');
		rotate.mockResolvedValueOnce(refused);
		confirm.mockResolvedValueOnce(stored);

		await user.click(yesButton(yes));
		const text = await errorText();
		expect(confirm).toHaveBeenCalledWith(env.inst, 'edge', CERT_PEM);
		expect(text).toContain(FAILED);
		expect(text).toContain(i18n.t('The rotation was not confirmed, and what is stored under "{{id}}" could not be confirmed. Check the entry before rotating again.', {id: 'edge'}));
		expect(text).not.toContain(MATCH_SENTENCE);
		await waitFor(() => expect(queryField('Certificate (PEM)')).toBeNull());
	});
});

//---------------------------------------------------------
// Delete by ID
//---------------------------------------------------------
async function openDeleteById(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'Delete (certId)'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	type('Cert ID', 'backend-ca');
	await waitFor(() => expect(yesButton('Delete')).toHaveProperty('disabled', false));
}

describe('certificate delete by ID', () => {
	it('pin: a delete read back as gone closes with the success message', async () => {
		const user = userEvent.setup();
		mount();
		await openDeleteById(user);
		removeById.mockResolvedValueOnce(result('confirmed', 'cert.delete_cert_pem.ok', 'Operation completed successfully.', {httpStatus: 200}));
		lookup.mockResolvedValueOnce({kind: 'absent'});

		await user.click(yesButton('Delete'));
		await screen.findByText('Certificate "backend-ca" was deleted: the gateway no longer stores it.');
	});

	it("keeps the typed ID after the gateway's refusal for a certificate a rule uses, with its sentence over it", async () => {
		const refusal = 'certId "backend-ca" is used by load-balancer rule 192.0.2.1:443 for its backend leg; remove it from the rule first';
		const user = userEvent.setup();
		mount();
		await openDeleteById(user);
		removeById.mockResolvedValueOnce(result('invalid', 'cert.delete_cert_pem.rejected', INVALID, {httpStatus: 400, rawDetail: refusal}));

		await user.click(yesButton('Delete'));
		expect(await errorText()).toContain(refusal);
		expect(lookup).not.toHaveBeenCalled();
		await expectFormKept(user, {'Cert ID': 'backend-ca'}, 'Delete');
	});

	it.each(refusals('cert.delete_cert_pem'))('keeps the typed ID when a delete gets %s, and shows what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		await openDeleteById(user);
		removeById.mockResolvedValueOnce(answer);

		await user.click(yesButton('Delete'));
		const text = await errorText();
		expect(text).toContain(answer.localeKey);
		expect(text).toContain(added);
		expect(lookup).not.toHaveBeenCalled();
		await expectFormKept(user, {'Cert ID': 'backend-ca'}, 'Delete');
	});

	it('keeps the typed ID when the management backend itself answers 404', async () => {
		const user = userEvent.setup();
		mount();
		await openDeleteById(user);
		removeById.mockResolvedValueOnce(result('failed', 'cert.delete_cert_pem.failed', FAILED, {httpStatus: 404, origin: 'oam'}));

		await user.click(yesButton('Delete'));
		expect(await errorText()).toContain(FAILED);
		await expectFormKept(user, {'Cert ID': 'backend-ca'}, 'Delete');
	});

	it('closes the form and reads the list again when the gateway answers 404', async () => {
		const user = userEvent.setup();
		mount();
		await openDeleteById(user);
		removeById.mockResolvedValueOnce(result('failed', 'cert.delete_cert_pem.failed', FAILED, {httpStatus: 404, origin: 'gateway'}));

		await user.click(yesButton('Delete'));
		await waitFor(() => expect(env.refetch).toHaveBeenCalled(), {timeout: 3000});
		await waitFor(() => expect(queryField('Cert ID')).toBeNull());
	});

	it('closes the form, reads the list again and says the outcome is not known after a delete with no answer', async () => {
		const user = userEvent.setup();
		mount();
		await openDeleteById(user);
		removeById.mockResolvedValueOnce(result('unknown', 'cert.delete_cert_pem.outcome_unknown', UNKNOWN));

		await user.click(yesButton('Delete'));
		await waitFor(() => expect(document.body.textContent).toContain(UNKNOWN));
		await waitFor(() => expect(env.refetch).toHaveBeenCalled(), {timeout: 3000});
		await waitFor(() => expect(queryField('Cert ID')).toBeNull());
	});
});

//---------------------------------------------------------
// Table delete (unregister)
//---------------------------------------------------------
async function deleteSelected(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select-all'}));
	await user.click(screen.getByRole('button', {name: 'table-delete'}));
}

describe('SNI certificate table delete', () => {
	it('pin: a delete refused as invalid shows the mapped text and the store detail', async () => {
		const user = userEvent.setup();
		mount();
		unregister.mockResolvedValueOnce(result('invalid', 'sni_certificate.unregister.rejected', INVALID, {httpStatus: 400, rawDetail: STORE_DETAIL}));

		await deleteSelected(user);
		await waitFor(() => expect(document.body.textContent).toContain(STORE_DETAIL));
		expect(document.body.textContent).toContain(INVALID);
	});

	it.each(refusals('sni_certificate.unregister'))('a delete that gets %s shows the error over the page with what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		unregister.mockResolvedValueOnce(answer);

		await deleteSelected(user);
		const text = await errorText();
		expect(text).toContain(answer.localeKey);
		expect(text).toContain(added);
	});

	it.each(refusals('sni_certificate.unregister'))(
		'a delete of two certificates where one gets %s keeps the counts and adds what the server said',
		async (_name, answer, added) => {
			env.query = {...env.query, data: {certificates: [...env.query.data.certificates, {hostname: 'chat.example.com', certPath: '/opt/loxilb/cert/chat.example.com', refCount: 0}], totalCertificates: 2}};
			const user = userEvent.setup();
			mount();
			unregister.mockResolvedValueOnce(result('confirmed', 'sni_certificate.unregister.ok', 'Operation completed successfully.', {httpStatus: 200})).mockResolvedValueOnce(answer);

			await deleteSelected(user);
			await waitFor(() => expect(document.body.textContent).toContain('1 succeeded, 1 failed.'));
			expect(unregister).toHaveBeenCalledTimes(2);
			expect(document.body.textContent).toContain(answer.localeKey);
			expect(document.body.textContent).toContain(added);
			await waitFor(() => expect(env.refetch).toHaveBeenCalled(), {timeout: 3000});
		},
	);
});
