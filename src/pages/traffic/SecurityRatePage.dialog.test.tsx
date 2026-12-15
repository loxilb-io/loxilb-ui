//---------------------------------------------------------
// Security rate configure dialog and disable errors: what the operator is left
// with when a change does not go through.
//
// A refusal the gateway answers with a 4xx keeps the form as edited, with the
// error over it. A server error, a failure reported in a 2xx body, an
// unreadable 2xx body or no answer keeps the form too, because sending it
// again is the remedy; the configuration is read again, and the operator is
// told that the datapath may hold part of what was sent, so the configuration
// listed may not be the one enforced. A refused disable shows the gateway's
// sentence for a precondition failure and the wait the server named.
//
// The page, the shared dialog and the real configuration form are mounted.
// The table, the connector, the query hooks and the read-back reporter are
// stubbed.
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
import * as securityrate from 'connector/instance/securityrate';
import SecurityRatePage from './SecurityRatePage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => ({
	rows: [] as any[],
	refetch: undefined as any,
	// One object each, the same on every render.
	caps: {resolved: true, flavor: 'inference-gateway'},
	meta: {is_fetched: true, param_fields: {}, get_param: () => undefined},
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/flavorHook', () => ({useInstanceCapabilities: () => env.caps}));
vi.mock('hooks/query/queryHooks', () => ({
	useSecurityRate: () => ({data: env.rows, refetch: env.refetch, dataUpdatedAt: 0, error: null}),
	useMetadata: () => env.meta,
}));
vi.mock('hooks/query/reconcileReport', async () => {
	const {usePopUp} = await import('hooks/popupHook');
	return {
		useReconcileReporter: () => {
			const {openPopUp} = usePopUp();
			return {
				report: async (spec: {refetch: () => Promise<unknown>}, message: string) => {
					await spec.refetch();
					openPopUp('Success', message, 'OK');
					return 'confirmed';
				},
				reconcile: async (spec: {refetch: () => Promise<unknown>}) => {
					await spec.refetch();
					return 'confirmed';
				},
			};
		},
	};
});
vi.mock('connector/instance/securityrate', async importOriginal => ({
	...(await importOriginal<object>()),
	request_configure_securityrate: vi.fn(),
	request_disable_securityrate: vi.fn(),
}));
vi.mock('components/table/traffic/SecurityRateTable', () => ({
	default: (props: {onEdit?: () => void; onDisable?: () => void}) => (
		<div>
			<button type="button" onClick={() => props.onEdit?.()}>
				table-edit
			</button>
			<button type="button" onClick={() => props.onDisable?.()}>
				table-disable
			</button>
		</div>
	),
}));
vi.mock('components/layout/LowerSection', () => ({default: () => null}));

const configure = vi.mocked(securityrate.request_configure_securityrate);
const disable = vi.mocked(securityrate.request_disable_securityrate);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', extra: Partial<OpResult> = {}): OpResult => ({status, code, localeKey, retryable: false, httpStatus, ...extra});
const confirmed = result('confirmed', 'securityrate.configure.ok', 200, 'Operation completed successfully.');
const UNKNOWN_TEXT = 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.';
const PRECONDITION_TEXT = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const UNAVAILABLE_TEXT = 'The service is temporarily unavailable. Please try again later.';
const GATEWAY_SENTENCE = 'the gateway names what blocks this rate change';
const DATAPATH_SENTENCE = 'The datapath may hold part of this configuration, so the configuration shown may not be the one enforced.';

// The stored configuration the page lists, before and after a failed configure.
const stored = {synEnabled: true, synThreshold: 100, cookieThreshold: 50, connRateEnabled: true, ratePerSec: 50, udpEnabled: false, udpPktThreshold: 1000, udpBandwidthMB: 100, whitelistIps: []};

// Answers after which the datapath may hold part of what was sent.
const UNSETTLED: [string, OpResult][] = [
	['a server error (500)', result('failed', 'securityrate.configure.failed', 500)],
	['a failure reported in the answer body', result('failed', 'securityrate.configure.reported_failure', 200)],
	['an answer body that cannot be read', result('failed', 'securityrate.configure.parse_error', 200)],
	['no answer', result('unknown', 'securityrate.configure.outcome_unknown', undefined, UNKNOWN_TEXT)],
];

const DISABLE_REFUSALS: [string, OpResult, string][] = [
	['a precondition refusal (412)', result('failed', 'securityrate.disable.precondition_failed', 412, PRECONDITION_TEXT, {rawDetail: GATEWAY_SENTENCE}), GATEWAY_SENTENCE],
	['unavailable, with a wait (503)', result('unavailable', 'securityrate.disable.unavailable', 503, UNAVAILABLE_TEXT, {retryable: true, retryAfterSeconds: 5}), 'Try again in 5 s.'],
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
					<SecurityRatePage />
					<PopUp />
				</MemoryRouter>
			</QueryClientProvider>
		</RecoilRoot>,
	);
}

/** The shared form dialog (not the error popup, which is a dialog too). */
const formDialog = () => (document.getElementById('app-dialog-body')?.closest('[role="dialog"]') as HTMLElement | undefined) ?? null;
const errorDialog = () => screen.queryAllByRole('dialog').find(dialog => dialog.getAttribute('aria-labelledby') === 'app-error-dialog-title') ?? null;
const synField = () => (formDialog() ? (within(formDialog()!).queryByLabelText(/^SYN Threshold( \*)?$/) as HTMLInputElement | null) : null);
const configureButton = () => within(formDialog()!).getByRole('button', {name: 'Configure'});

const EDITED_SYN = '200';

async function openEdit(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-edit'}));
	await waitFor(() => expect(synField()).not.toBeNull());
	await user.clear(synField()!);
	await user.type(synField()!, EDITED_SYN);
	await waitFor(() => expect(configureButton()).toHaveProperty('disabled', false));
}

/** The form is the one the operator edited, with the error over it; OK returns to it. */
async function expectFormKept(user: ReturnType<typeof userEvent.setup>) {
	await waitFor(() => expect(errorDialog()).not.toBeNull());
	expect(synField()?.value).toBe(EDITED_SYN);

	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
	expect(synField()?.value).toBe(EDITED_SYN);
	await waitFor(() => expect(configureButton()).toHaveProperty('disabled', false));
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	env.rows = [stored];
	// The read after a failed configure still lists the old configuration.
	env.refetch = vi.fn(async () => ({data: env.rows, isError: false}));
	configure.mockReset();
	disable.mockReset();
});

afterEach(cleanup);

//---------------------------------------------------------
// Configure
//---------------------------------------------------------
describe('security rate configure', () => {
	it('a refusal (400) keeps the form as edited, with the error over it, and does not doubt the datapath', async () => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		configure.mockResolvedValueOnce(result('invalid', 'securityrate.configure.rejected', 400, 'The request was rejected as invalid.'));

		await user.click(configureButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain('The request was rejected as invalid.');
		expect(errorDialog()!.textContent).not.toContain(DATAPATH_SENTENCE);
		await expectFormKept(user);

		configure.mockResolvedValueOnce(confirmed);
		await user.click(configureButton());
		await screen.findByText('Configured successfully.');
		expect(configure).toHaveBeenCalledTimes(2);
		expect(configure.mock.calls[1][1]).toMatchObject({synThreshold: 200});
	});

	it('a precondition refusal (412) keeps the form and shows the gateway sentence', async () => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		configure.mockResolvedValueOnce(result('failed', 'securityrate.configure.precondition_failed', 412, PRECONDITION_TEXT, {rawDetail: GATEWAY_SENTENCE}));

		await user.click(configureButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain(GATEWAY_SENTENCE);
		expect(errorDialog()!.textContent).not.toContain(DATAPATH_SENTENCE);
		await expectFormKept(user);
	});

	it.each(UNSETTLED)('after %s keeps the form, reads the configuration again and says the datapath may hold part of it', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		configure.mockResolvedValueOnce(answer);

		await user.click(configureButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain(i18n.t(answer.localeKey));
		await waitFor(() => expect(errorDialog()!.textContent).toContain(DATAPATH_SENTENCE));
		expect(env.refetch).toHaveBeenCalled();
		await expectFormKept(user);

		configure.mockResolvedValueOnce(confirmed);
		await user.click(configureButton());
		await screen.findByText('Configured successfully.');
		expect(configure).toHaveBeenCalledTimes(2);
		expect(configure.mock.calls[1][1]).toMatchObject({synThreshold: 200});
	});

	it('a refusal that names a wait (503) keeps the form and shows the wait', async () => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		configure.mockResolvedValueOnce(result('unavailable', 'securityrate.configure.unavailable', 503, UNAVAILABLE_TEXT, {retryable: true, retryAfterSeconds: 5}));

		await user.click(configureButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain('Try again in 5 s.');
		await expectFormKept(user);
	});

	// Every 503 the gateway answers here comes before the handler writes
	// anything; maintenance names no wait.
	it('a refusal for maintenance (503, no wait) keeps the form as edited and does not doubt the datapath', async () => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		configure.mockResolvedValueOnce(result('unavailable', 'securityrate.configure.maintenance', 503, 'The gateway is in maintenance mode and is not accepting changes. Nothing was changed.', {retryable: true}));

		await user.click(configureButton());
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain('The gateway is in maintenance mode and is not accepting changes. Nothing was changed.');
		expect(errorDialog()!.textContent).not.toContain(DATAPATH_SENTENCE);
		expect(errorDialog()!.textContent).not.toContain('Try again in');
		await expectFormKept(user);
	});

	it('pin: a confirmed configure closes the form and reports success', async () => {
		const user = userEvent.setup();
		mount();
		await openEdit(user);
		configure.mockResolvedValueOnce(confirmed);

		await user.click(configureButton());
		await screen.findByText('Configured successfully.');
		expect(synField()).toBeNull();
		expect(errorDialog()).toBeNull();
	});
});

//---------------------------------------------------------
// Disable
//---------------------------------------------------------
describe('security rate disable', () => {
	it.each(DISABLE_REFUSALS)('a disable refused with %s shows the mapped text and what the server added, in the error popup', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		disable.mockResolvedValueOnce(answer);

		await user.click(screen.getByRole('button', {name: 'table-disable'}));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain(i18n.t(answer.localeKey));
		expect(errorDialog()!.textContent).toContain(added);
	});

	it('pin: a disable refused as invalid shows the mapped text and not the server prose', async () => {
		const user = userEvent.setup();
		mount();
		disable.mockResolvedValueOnce(result('invalid', 'securityrate.disable.rejected', 400, 'The request was rejected as invalid.', {rawDetail: 'internal server prose'}));

		await user.click(screen.getByRole('button', {name: 'table-disable'}));
		await waitFor(() => expect(document.body.textContent).toContain('The request was rejected as invalid.'));
		expect(document.body.textContent).not.toContain('internal server prose');
	});
});
