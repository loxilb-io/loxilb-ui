//---------------------------------------------------------
// Endpoint Picker read-back on the LB rule's AI Gateway tab.
//
// Pins: a rule whose only AI setting is a picker is not reported as having no
// AI features, omitted values read as what the gateway resolves them to, and a
// rule without a picker shows no block even if the inert fields are present.
//
// The connection state (eppState, eppStateSince, eppLastError) is read-only
// and reported on GET for rules with an eppEndpoint. The four documented
// states read in words; any other value is shown as sent; an absent field
// claims nothing; a down connection names what this rule's failure mode does.
//---------------------------------------------------------
import 'locales/i18n';
import {afterAll, afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import {cleanup, render, screen} from '@testing-library/react';
import {IFcEffective, IServiceArguments} from 'types/load_balancer';
import AIGatewayPanel from './AIGatewayPanel';

vi.mock('components/panel/KvExactStatusPanel', () => ({default: () => null}));

function args(over: Partial<IServiceArguments> = {}): IServiceArguments {
	return {name: 'r', externalIP: '192.0.2.1', inactiveTimeOut: 30, port: 8000, protocol: 'tcp', mode: 4, ...over} as IServiceArguments;
}

function valueOf(label: string): string | null | undefined {
	return screen.getByText(label, {exact: true}).closest('.MuiStack-root')?.querySelector('.MuiTypography-body2')?.textContent;
}

const PICKER = {eppEndpoint: 'picker.example:9002'} as const;

// The time zone is fixed for this file, so "today" and the clock time do not
// depend on the machine. In Asia/Seoul (UTC+9) READ_AT is 2026-12-11 10:00
// and SINCE_SAME_DAY is 2026-12-11 01:30: the same local day, so the time
// alone. In UTC they would be different days.
const READ_AT = Date.parse('2026-12-11T01:00:00Z');
const SINCE_SAME_DAY = '2026-12-10T16:30:00Z';
const SINCE_EARLIER_DAY = '2026-12-09T03:04:05Z';
let savedTZ: string | undefined;

beforeAll(() => {
	savedTZ = process.env.TZ;
	process.env.TZ = 'Asia/Seoul';
});

afterAll(() => {
	if (savedTZ === undefined) delete process.env.TZ;
	else process.env.TZ = savedTZ;
});

afterEach(cleanup);

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('AIGatewayPanel Endpoint Picker read-back', () => {
	it('shows a picker on a rule with no other AI setting', () => {
		render(<AIGatewayPanel serviceArguments={args({eppEndpoint: 'picker.example:9002', eppFailureMode: 'FailOpen', eppTimeoutMs: 1500, eppPlaintext: true})} />);

		expect(screen.queryByText('No AI Gateway features are configured for this rule.')).toBeNull();
		expect(valueOf('EPP Endpoint')).toBe('picker.example:9002');
		expect(valueOf('EPP Failure Mode')).toBe('FailOpen');
		expect(valueOf('EPP Decision Timeout (ms)')).toBe('1500');
		expect(valueOf('EPP Connection')).toBe('Plaintext');
	});

	it('reads omitted values as what the gateway resolves them to', () => {
		render(<AIGatewayPanel serviceArguments={args({eppEndpoint: 'picker.example:9002'})} />);

		expect(valueOf('EPP Failure Mode')).toBe('FailClose');
		expect(valueOf('EPP Decision Timeout (ms)')).toBe('3000');
		expect(valueOf('EPP Connection')).toBe('TLS (certificate not verified)');
	});

	it('shows no block when no picker is declared, even with the inert fields set', () => {
		render(<AIGatewayPanel serviceArguments={args({sse_mode: true, eppFailureMode: 'FailOpen', eppTimeoutMs: 1500})} />);

		expect(screen.queryByText('Endpoint Picker (EPP)')).toBeNull();
		expect(screen.queryByText('EPP Failure Mode')).toBeNull();
	});
});

describe('AIGatewayPanel Endpoint Picker connection state', () => {
	it.each([
		['up', 'Connection up', "Connected, and the picker answered the gateway's last check."],
		['connecting', 'Connecting', 'The gateway is dialing the picker, or the connection is idle and not yet proven.'],
		['down', 'Connection down', 'The gateway cannot connect to the picker, or the picker stopped answering its checks. The gateway keeps trying.'],
		['unknown', 'Unknown', 'The gateway has not tried to connect to the picker yet.'],
	])('reads the documented state %s in words, with its meaning', (sent, word, meaning) => {
		render(<AIGatewayPanel serviceArguments={args({...PICKER, eppState: sent, eppStateSince: SINCE_SAME_DAY})} readAtMs={READ_AT} />);

		expect(valueOf('EPP Connection State')).toBe(word);
		expect(screen.getByLabelText(meaning)).toBeTruthy();
	});

	// 'toString' and 'constructor' are names every object inherits: a lookup
	// that reads the prototype would take them for documented states.
	it.each(['degraded', 'toString', 'constructor'])('shows the undocumented state %s as sent, and says it is not documented', sent => {
		render(<AIGatewayPanel serviceArguments={args({...PICKER, eppState: sent})} readAtMs={READ_AT} />);

		expect(valueOf('EPP Connection State')).toBe(sent);
		expect(screen.getByLabelText('The gateway sent a state its API does not document. It is shown as sent.')).toBeTruthy();
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('reads a picker rule with no state as not reported, and claims no time or error', () => {
		// A gateway older than the connection state sends none of the three.
		render(<AIGatewayPanel serviceArguments={args(PICKER)} readAtMs={READ_AT} />);

		expect(valueOf('EPP Connection State')).toBe('Not reported by this gateway.');
		expect(screen.queryByText('EPP State Since')).toBeNull();
		expect(screen.queryByText('Last EPP Error')).toBeNull();
		expect(screen.queryByText(/The connection state is as read at/)).toBeNull();
	});

	it('shows no since row, rather than "None", when the state comes without a time', () => {
		// The gateway's own dial-setup failure: down with an error and no time.
		render(<AIGatewayPanel serviceArguments={args({...PICKER, eppState: 'down', eppLastError: 'epp: dial picker.example:9002: bad target'})} readAtMs={READ_AT} />);

		expect(valueOf('EPP Connection State')).toBe('Connection down');
		expect(screen.queryByText('EPP State Since')).toBeNull();
		const block = screen.getByRole('heading', {name: 'Endpoint Picker (EPP)'}).parentElement;
		expect(block?.textContent).not.toContain('None');
	});

	it('shows the since time in local time, the time alone on the day it was read, with the sent value in the tooltip', () => {
		render(<AIGatewayPanel serviceArguments={args({...PICKER, eppState: 'up', eppStateSince: SINCE_SAME_DAY})} readAtMs={READ_AT} />);

		expect(valueOf('EPP State Since')).toBe(new Date(SINCE_SAME_DAY).toLocaleTimeString());
		expect(new Date(SINCE_SAME_DAY).getHours()).toBe(1); // the fixed zone is in force
		expect(screen.getByLabelText(`When the connection state last changed, in your local time. The gateway sent ${SINCE_SAME_DAY} (UTC).`)).toBeTruthy();
	});

	it('shows the date with the since time when it is not the day the list was read', () => {
		render(<AIGatewayPanel serviceArguments={args({...PICKER, eppState: 'up', eppStateSince: SINCE_EARLIER_DAY})} readAtMs={READ_AT} />);

		expect(valueOf('EPP State Since')).toBe(new Date(SINCE_EARLIER_DAY).toLocaleString());
	});

	it('shows a since value that does not parse as sent', () => {
		render(<AIGatewayPanel serviceArguments={args({...PICKER, eppState: 'up', eppStateSince: 'yesterday-ish'})} readAtMs={READ_AT} />);

		expect(valueOf('EPP State Since')).toBe('yesterday-ish');
	});

	it('shows the last error, and no error row once the gateway clears it', () => {
		const view = render(<AIGatewayPanel serviceArguments={args({...PICKER, eppState: 'down', eppStateSince: SINCE_SAME_DAY, eppLastError: 'connection refused'})} readAtMs={READ_AT} />);
		expect(valueOf('Last EPP Error')).toBe('connection refused');

		// Back up: the gateway leaves an empty last error out of the body.
		view.rerender(<AIGatewayPanel serviceArguments={args({...PICKER, eppState: 'up', eppStateSince: SINCE_SAME_DAY})} readAtMs={READ_AT} />);
		expect(screen.queryByText('Last EPP Error')).toBeNull();
		expect(screen.queryByText('connection refused')).toBeNull();
	});

	it('shows a last error beside an up state without an alert, since the error can be older than the state', () => {
		render(<AIGatewayPanel serviceArguments={args({...PICKER, eppState: 'up', eppStateSince: SINCE_SAME_DAY, eppLastError: 'rpc error: code = DeadlineExceeded'})} readAtMs={READ_AT} />);

		expect(valueOf('EPP Connection State')).toBe('Connection up');
		expect(valueOf('Last EPP Error')).toBe('rpc error: code = DeadlineExceeded');
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it.each([
		[undefined, 'As read, the connection to the picker is down. This rule uses FailClose: requests the picker cannot answer are answered with 503.'],
		['FailClose', 'As read, the connection to the picker is down. This rule uses FailClose: requests the picker cannot answer are answered with 503.'],
		['FailOpen', "As read, the connection to the picker is down. This rule uses FailOpen: requests the picker cannot answer use this rule's own selection."],
	] as const)('warns on a down connection with what failure mode %s does', (mode, notice) => {
		render(<AIGatewayPanel serviceArguments={args({...PICKER, eppFailureMode: mode, eppState: 'down', eppStateSince: SINCE_SAME_DAY, eppLastError: 'connection refused'})} readAtMs={READ_AT} />);

		const alert = screen.getByRole('alert');
		expect(alert.textContent).toBe(notice);
		expect(alert.className).toContain('MuiAlert-standardWarning');
		expect(screen.getAllByRole('alert')).toHaveLength(1);
	});

	it.each(['up', 'connecting', 'unknown'])('pin: adds no alert for the %s state', state => {
		render(<AIGatewayPanel serviceArguments={args({...PICKER, eppState: state, eppStateSince: SINCE_SAME_DAY})} readAtMs={READ_AT} />);

		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('says when the state was read on a rule whose only AI setting is a picker', () => {
		render(<AIGatewayPanel serviceArguments={args({...PICKER, eppState: 'up', eppStateSince: SINCE_SAME_DAY})} readAtMs={READ_AT} />);

		expect(screen.getByText(`The connection state is as read at ${new Date(READ_AT).toLocaleTimeString()}. The gateway samples it every 5 seconds; refresh the list to read it again.`)).toBeTruthy();
	});

	it('keeps both read-time lines on a rule with a picker and an admission pool', () => {
		const effective = {mode: 'observe', max_outstanding: 8, inflight: 1, queued: 0, adaptive: 'off', adapt_state: 'off'} as IFcEffective;
		render(<AIGatewayPanel serviceArguments={args({...PICKER, sse_mode: true, fc_effective: effective, eppState: 'up', eppStateSince: SINCE_SAME_DAY})} readAtMs={READ_AT} />);

		const time = escapeRegExp(new Date(READ_AT).toLocaleTimeString());
		expect(screen.getAllByText(new RegExp(`The connection state is as read at ${time}\\.`))).toHaveLength(1);
		expect(screen.getAllByText(new RegExp(`as read at ${time} and move with traffic`))).toHaveLength(1);
	});

	it('pin: shows no state on a rule without a picker, even when the state fields are present', () => {
		// The gateway does not send them there; if a body did, they say nothing.
		render(<AIGatewayPanel serviceArguments={args({sse_mode: true, eppState: 'down', eppStateSince: SINCE_SAME_DAY, eppLastError: 'connection refused'})} readAtMs={READ_AT} />);

		expect(screen.queryByText('EPP Connection State')).toBeNull();
		expect(screen.queryByText('connection refused')).toBeNull();
		expect(screen.queryByText(/The connection state is as read at/)).toBeNull();
	});

	it('pin: the state fields alone do not make a rule count as having AI features', () => {
		render(<AIGatewayPanel serviceArguments={args({eppState: 'up', eppStateSince: SINCE_SAME_DAY, eppLastError: 'x'})} />);

		expect(screen.getByText('No AI Gateway features are configured for this rule.')).toBeTruthy();
	});
});
