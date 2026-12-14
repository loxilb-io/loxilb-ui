//---------------------------------------------------------
// BGP policy apply and remove: what a refusal says.
//
// Both ask for a confirmation only; the form stays on the page. A refusal
// shows the gateway's own sentence for a precondition failure and the wait
// the server named, next to the mapped text.
//
// The page and the shared dialog are mounted for real; the page form's
// schema metadata is shaped as the gateway's /meta serves it. The reads and
// the connector are stubbed.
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
import * as bgp from 'connector/instance/bgp';
import BGPApplyPage from './BGPApplyPage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => {
	const params = {
		ipAddress: {type: 'string', required: true, enum: ['192.0.2.7']},
		policyType: {type: 'string', required: false},
		policies: {type: 'array', required: false, items: {type: 'string', required: false}},
		routeAction: {type: 'string', required: false},
	};
	return {
		meta: {is_fetched: true, param_fields: params, get_param: () => params},
		neighbors: {data: [{ipAddress: '192.0.2.7', remoteAs: 65001}], refetch: () => undefined, isSuccess: true, error: null},
		policies: {data: [{name: 'pol-1', statements: []}], refetch: () => undefined, isSuccess: true, error: null},
	};
});

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/queryHooks', () => ({useMetadata: () => env.meta}));
vi.mock('hooks/query/bgpHooks', () => ({useBGPNeighbors: () => env.neighbors, useBGPPolicyDefs: () => env.policies}));
vi.mock('connector/instance/bgp', async importOriginal => ({
	...(await importOriginal<object>()),
	request_apply_bgp_policy: vi.fn(),
	request_unapply_bgp_policy: vi.fn(),
}));

const apply = vi.mocked(bgp.request_apply_bgp_policy);
const unapply = vi.mocked(bgp.request_unapply_bgp_policy);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', extra: Partial<OpResult> = {}): OpResult => ({status, code, localeKey, retryable: false, httpStatus, ...extra});
const PRECONDITION_TEXT = 'This gateway is not configured to accept this request. The request is valid; its deployment must change.';
const UNAVAILABLE_TEXT = 'The service is temporarily unavailable. Please try again later.';
const GATEWAY_SENTENCE = 'the gateway names what blocks this change';

// [action, its button, the connector call, the operation name]
const ACTIONS = [
	['applying a policy', 'Apply', apply, 'bgp.apply_bgp_policy'],
	['removing a policy', 'Remove', unapply, 'bgp.unapply_bgp_policy'],
] as const;

const refusals = (op: string): [string, OpResult, string][] => [
	['a precondition refusal (412)', result('failed', `${op}.precondition_failed`, 412, PRECONDITION_TEXT, {rawDetail: GATEWAY_SENTENCE}), GATEWAY_SENTENCE],
	['unavailable, with a wait (503)', result('unavailable', `${op}.unavailable`, 503, UNAVAILABLE_TEXT, {retryable: true, retryAfterSeconds: 5}), 'Try again in 5 s.'],
];

const CASES = ACTIONS.flatMap(([action, button, call, op]) => refusals(op).map(([name, answer, added]) => [action, name, button, call, answer, added] as const));

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<RecoilRoot>
			<QueryClientProvider client={new QueryClient({defaultOptions: {queries: {retry: false}}})}>
				<MemoryRouter>
					<BGPApplyPage />
					<PopUp />
				</MemoryRouter>
			</QueryClientProvider>
		</RecoilRoot>,
	);
}

/** Every dialog's text: the error may come in the shared dialog or in the error popup. */
const dialogsText = () =>
	screen
		.queryAllByRole('dialog')
		.map(dialog => dialog.textContent ?? '')
		.join(' ');

/** Press the page's button, then the confirmation's. */
async function confirm(user: ReturnType<typeof userEvent.setup>, button: string) {
	await waitFor(() => expect(screen.getByRole('button', {name: button})).toHaveProperty('disabled', false));
	await user.click(screen.getByRole('button', {name: button}));
	const dialog = await screen.findByRole('dialog');
	await user.click(within(dialog).getByRole('button', {name: button}));
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	apply.mockReset();
	unapply.mockReset();
});

afterEach(cleanup);

//---------------------------------------------------------
// Apply and remove
//---------------------------------------------------------
describe('BGP policy apply and remove', () => {
	it.each(CASES)('%s, refused with %s, shows the mapped text and what the server added', async (_action, _name, button, call, answer, added) => {
		const user = userEvent.setup();
		mount();
		call.mockResolvedValueOnce(answer);

		await confirm(user, button);
		await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
		await waitFor(() => expect(dialogsText()).toContain(added));
		expect(dialogsText()).toContain(i18n.t(answer.localeKey));
		expect(call.mock.calls[0][1]).toMatchObject({ipAddress: '192.0.2.7'});
	});

	it.each(ACTIONS)('pin: %s, refused as invalid, shows the mapped text and not the server prose', async (_action, button, call, op) => {
		const user = userEvent.setup();
		mount();
		call.mockResolvedValueOnce(result('invalid', `${op}.rejected`, 400, 'The request was rejected as invalid.', {rawDetail: 'internal server prose'}));

		await confirm(user, button);
		await waitFor(() => expect(dialogsText()).toContain('The request was rejected as invalid.'));
		expect(document.body.textContent).not.toContain('internal server prose');
	});
});
