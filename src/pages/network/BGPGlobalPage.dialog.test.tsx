//---------------------------------------------------------
// BGP global configuration apply: what a refusal says.
//
// The apply asks for a confirmation only; the form stays on the page. A
// refusal shows the gateway's own sentence for a precondition failure and the
// wait the server named, next to the mapped text.
//
// The page and the shared dialog are mounted for real; the page form's
// schema metadata is shaped as the gateway's /meta serves it. The connector
// is stubbed.
//---------------------------------------------------------
import 'locales/i18n';
import i18n from 'i18next';
import {cleanup, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {RecoilRoot} from 'recoil';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import PopUp from 'components/modal/PopUp';
import {OpResult} from 'connector/fetcher/opResult';
import * as bgp from 'connector/instance/bgp';
import BGPGlobalPage from './BGPGlobalPage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => {
	const params = {
		routerId: {type: 'string', required: true},
		localAs: {type: 'integer', required: true},
		SetNextHopSelf: {type: 'boolean'},
		listenPort: {type: 'integer'},
	};
	return {meta: {is_fetched: true, param_fields: params, get_param: () => params}};
});

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/queryHooks', () => ({useMetadata: () => env.meta}));
vi.mock('connector/instance/bgp', async importOriginal => ({
	...(await importOriginal<object>()),
	request_configure_bgp_global: vi.fn(),
}));

const configure = vi.mocked(bgp.request_configure_bgp_global);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus?: number, localeKey = 'The operation could not be completed.', extra: Partial<OpResult> = {}): OpResult => ({status, code, localeKey, retryable: false, httpStatus, ...extra});
const GATEWAY_SENTENCE = 'the gateway names what blocks this change';

const REFUSALS: [string, OpResult, string][] = [
	['a precondition refusal (412)', result('failed', 'bgp.configure_bgp_global.precondition_failed', 412, 'This gateway is not configured to accept this request. The request is valid; its deployment must change.', {rawDetail: GATEWAY_SENTENCE}), GATEWAY_SENTENCE],
	['unavailable, with a wait (503)', result('unavailable', 'bgp.configure_bgp_global.unavailable', 503, 'The service is temporarily unavailable. Please try again later.', {retryable: true, retryAfterSeconds: 5}), 'Try again in 5 s.'],
];

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	render(
		<RecoilRoot>
			<BGPGlobalPage />
			<PopUp />
		</RecoilRoot>,
	);
}

/** Every dialog's text: the error may come in the shared dialog or in the error popup. */
const dialogsText = () =>
	screen
		.queryAllByRole('dialog')
		.map(dialog => dialog.textContent ?? '')
		.join(' ');

/** Fill the required fields, press Apply, then the confirmation's Apply. */
async function applyTyped(user: ReturnType<typeof userEvent.setup>) {
	await user.type(screen.getByLabelText('Router ID *', {selector: 'input'}), '192.0.2.1');
	const asField = screen.getByLabelText('Local AS *', {selector: 'input'});
	await user.clear(asField);
	await user.type(asField, '65001');
	await user.click(screen.getByRole('button', {name: 'Apply'}));
	const dialog = await screen.findByRole('dialog');
	await user.click(within(dialog).getByRole('button', {name: 'Apply'}));
	await waitFor(() => expect(configure).toHaveBeenCalledTimes(1));
	expect(configure.mock.calls[0][1]).toMatchObject({routerId: '192.0.2.1', localAs: 65001});
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	configure.mockReset();
});

afterEach(cleanup);

//---------------------------------------------------------
// Apply
//---------------------------------------------------------
describe('BGP global configuration apply', () => {
	it.each(REFUSALS)('an apply refused with %s shows the mapped text and what the server added', async (_name, answer, added) => {
		const user = userEvent.setup();
		mount();
		configure.mockResolvedValueOnce(answer);

		await applyTyped(user);
		await waitFor(() => expect(dialogsText()).toContain(added));
		expect(dialogsText()).toContain(i18n.t(answer.localeKey));
	});

	it('pin: an apply refused as invalid shows the mapped text and not the server prose', async () => {
		const user = userEvent.setup();
		mount();
		configure.mockResolvedValueOnce(result('invalid', 'bgp.configure_bgp_global.rejected', 400, 'The request was rejected as invalid.', {rawDetail: 'internal server prose'}));

		await applyTyped(user);
		await waitFor(() => expect(dialogsText()).toContain('The request was rejected as invalid.'));
		expect(document.body.textContent).not.toContain('internal server prose');
	});
});
