//---------------------------------------------------------
// Log level change: what the operator reads when the change is refused.
//
// The change is a confirmation with no input to keep. A precondition refusal
// shows the gateway's own sentence, and a refusal that names a wait shows
// the wait; any other refusal shows the mapped text and never the server's
// prose.
//
// The page and the shared dialog are mounted; the connector and the log
// level read are stubbed.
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
import * as statusApi from 'connector/instance/status';
import InstanceSettingPage from './InstanceSettingPage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => ({
	// One object, the same on every render.
	logLevel: {data: {logLevel: 'warning'}},
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/statusHook', () => ({useLogLevel: () => env.logLevel}));
vi.mock('connector/instance/status', async importOriginal => ({
	...(await importOriginal<object>()),
	request_post_log_level: vi.fn(),
}));

const post = vi.mocked(statusApi.request_post_log_level);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', extra: Partial<OpResult> = {}): OpResult => ({status, code, localeKey, retryable: false, httpStatus, ...extra});
const PRECONDITION_TEXT = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const UNAVAILABLE_TEXT = 'The service is temporarily unavailable. Please try again later.';
const GATEWAY_SENTENCE = 'the gateway names what blocks this log level change';

const REFUSALS: [string, OpResult, string][] = [
	['a precondition refusal (412)', result('failed', 'status.post_log_level.precondition_failed', 412, PRECONDITION_TEXT, {rawDetail: GATEWAY_SENTENCE}), GATEWAY_SENTENCE],
	['unavailable, with a wait (503)', result('unavailable', 'status.post_log_level.unavailable', 503, UNAVAILABLE_TEXT, {retryable: true, retryAfterSeconds: 5}), 'Try again in 5 s.'],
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
					<InstanceSettingPage />
					<PopUp />
				</MemoryRouter>
			</QueryClientProvider>
		</RecoilRoot>,
	);
}

/** Pick a level and confirm the change in the shared dialog. */
async function changeLevel(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('radio', {name: 'Info'}));
	const confirm = await screen.findByRole('dialog');
	await user.click(within(confirm).getByRole('button', {name: 'Change'}));
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	post.mockReset();
});

afterEach(cleanup);

//---------------------------------------------------------
// Change
//---------------------------------------------------------
describe('log level change', () => {
	it.each(REFUSALS)('a change refused with %s shows the mapped text and what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		post.mockResolvedValueOnce(answer);

		await changeLevel(user);
		await waitFor(() => expect(document.body.textContent).toContain(added));
		expect(document.body.textContent).toContain(i18n.t(answer.localeKey));
		expect(post).toHaveBeenCalledWith(expect.anything(), 'info');
	});

	it('pin: a change refused as invalid shows the mapped text and not the server prose', async () => {
		const user = userEvent.setup();
		mount();
		post.mockResolvedValueOnce(result('invalid', 'status.post_log_level.rejected', 400, 'The request was rejected as invalid.', {rawDetail: 'internal server prose'}));

		await changeLevel(user);
		await waitFor(() => expect(document.body.textContent).toContain('The request was rejected as invalid.'));
		expect(document.body.textContent).not.toContain('internal server prose');
	});

	it('pin: a confirmed change reports success', async () => {
		const user = userEvent.setup();
		mount();
		post.mockResolvedValueOnce(result('confirmed', 'status.post_log_level.ok', 200, 'Operation completed successfully.'));

		await changeLevel(user);
		await screen.findByText('Log level changed successfully.');
	});
});
