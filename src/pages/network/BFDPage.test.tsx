//---------------------------------------------------------
// BFD Add dialog: the gateway's limits for a new and for an existing session
// are checked in the form, per field, before anything is sent.
//
// The page is rendered with its table replaced by a probe; the dialog's
// contents (the form element the page hands to the popup) are rendered by the
// test, so the page's Add gate (enableYes) and the form's field messages are
// read from the same session.
//---------------------------------------------------------
import 'locales/i18n';
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import BFDPage from './BFDPage';

type Popup = {title: string; contents: any; yes?: string; onYes?: () => Promise<void> | void};

const state = vi.hoisted(() => ({
	popups: [] as Popup[],
	enableYes: [] as (boolean | undefined)[],
	onAdd: null as null | (() => void),
	bfd: {data: [] as {remoteIp: string}[] | undefined, isSuccess: true},
	createBfd: vi.fn(),
}));

const OK = {status: 'confirmed', code: 'ok', localeKey: 'ok', retryable: false};
const LISTED_IP = '192.0.2.20';
const NEW_IP = '192.0.2.10';
const SOURCE_IP = '192.0.2.1';
const IPV6 = '2001:db8::1';

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/popupHook', () => ({
	usePopUp: () => ({
		enableYes: (v?: boolean) => {
			state.enableYes.push(v);
		},
		openPopUp: (title: string, contents: unknown, yes?: string, _no?: string, onYes?: () => Promise<void> | void) => {
			state.popups.push({title, contents, yes, onYes});
		},
	}),
}));
// The form's field descriptors come from the gateway's metadata; BfdEntry has
// no `required` list, so every field is optional.
const FIELDS = {
	instance: {type: 'string', required: false},
	remoteIp: {type: 'string', required: false},
	sourceIp: {type: 'string', required: false},
	interval: {type: 'integer', format: 'uint64', required: false},
	retryCount: {type: 'integer', format: 'uint8', required: false},
};
vi.mock('hooks/query/queryHooks', () => ({
	useBFD: () => ({...state.bfd, refetch: () => undefined, dataUpdatedAt: 1}),
	useMetadata: () => ({full_metadata: {}, is_fetched: true, param_fields: FIELDS, get_param: () => FIELDS}),
}));
vi.mock('components/state/pageState', async importOriginal => ({
	...(await importOriginal<typeof import('components/state/pageState')>()),
	toPageState: () => ({kind: 'data'}),
}));
vi.mock('components/table/networks/BFDTable', () => ({
	default: (props: {onAdd: () => void}) => {
		state.onAdd = props.onAdd;
		return null;
	},
}));
vi.mock('connector/instance/bfd', () => ({request_create_bfd: state.createBfd, request_delete_bfd: vi.fn()}));

beforeEach(() => {
	state.popups = [];
	state.enableYes = [];
	state.onAdd = null;
	state.bfd = {data: [{remoteIp: LISTED_IP}], isSuccess: true};
	state.createBfd.mockReset().mockResolvedValue(OK);
});
afterEach(() => cleanup());

/** Open the Add dialog and render the form the page gave it. */
function openAdd() {
	render(<BFDPage />);
	act(() => state.onAdd!());
	render(state.popups[state.popups.length - 1].contents);
}

const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(input(label), {target: {value}});
const addEnabled = () => state.enableYes[state.enableYes.length - 1] === true;

const INTERVAL = 'Interval (μs)';
const RETRY = 'Retry Count';
const REMOTE = 'Remote IP';
const SOURCE = 'Source IP';
const INTERVAL_MSG = 'At least 100000 μs for a new session.';
const RETRY_MSG = 'At least 1 for a new session.';
const SOURCE_MSG = 'Required for a new session.';
const IPV4_MSG = 'Enter an IPv4 address.';
const MAX_MSG = 'At most 4294967295 μs.';
const EXISTING_MSG = '0, or at least 100000 μs.';
const KEEP_MSG = '0 keeps the current value.';

describe('BFD Add dialog: a new session', () => {
	it('marks only the interval field for 99999, keeps Add disabled, and clears both on 100000', () => {
		openAdd();
		type(INTERVAL, '100000');
		type(RETRY, '1');
		type('Remote IP', NEW_IP);
		type(SOURCE, SOURCE_IP);
		expect(addEnabled()).toBe(true);

		type(INTERVAL, '99999');
		expect(input(INTERVAL).getAttribute('aria-invalid')).toBe('true');
		expect(input(RETRY).getAttribute('aria-invalid')).toBe('false');
		expect(screen.getByText(INTERVAL_MSG)).toBeTruthy();
		expect(screen.queryByText(RETRY_MSG)).toBeNull();
		expect(addEnabled()).toBe(false);

		type(INTERVAL, '100000');
		expect(input(INTERVAL).getAttribute('aria-invalid')).toBe('false');
		expect(screen.queryByText(INTERVAL_MSG)).toBeNull();
		expect(addEnabled()).toBe(true);
	});

	it('marks only the retry count field for 0, keeps Add disabled, and clears both on 1', () => {
		openAdd();
		type(INTERVAL, '100000');
		type(RETRY, '0');
		type('Remote IP', NEW_IP);
		type(SOURCE, SOURCE_IP);

		expect(input(RETRY).getAttribute('aria-invalid')).toBe('true');
		expect(input(INTERVAL).getAttribute('aria-invalid')).toBe('false');
		expect(screen.getByText(RETRY_MSG)).toBeTruthy();
		expect(screen.queryByText(INTERVAL_MSG)).toBeNull();
		expect(addEnabled()).toBe(false);

		type(RETRY, '1');
		expect(input(RETRY).getAttribute('aria-invalid')).toBe('false');
		expect(screen.queryByText(RETRY_MSG)).toBeNull();
		expect(addEnabled()).toBe(true);
	});

	it('marks only the source IP field when it is empty, keeps Add disabled, and clears both on an address', () => {
		openAdd();
		type(INTERVAL, '100000');
		type(RETRY, '1');
		type('Remote IP', NEW_IP);

		expect(input(SOURCE).getAttribute('aria-invalid')).toBe('true');
		expect(input(INTERVAL).getAttribute('aria-invalid')).toBe('false');
		expect(input(RETRY).getAttribute('aria-invalid')).toBe('false');
		expect(screen.getByText(SOURCE_MSG)).toBeTruthy();
		expect(addEnabled()).toBe(false);

		type(SOURCE, SOURCE_IP);
		expect(input(SOURCE).getAttribute('aria-invalid')).toBe('false');
		expect(screen.queryByText(SOURCE_MSG)).toBeNull();
		expect(addEnabled()).toBe(true);
	});

	it('marks the interval field for 4294967296 and keeps Add disabled', () => {
		openAdd();
		type('Remote IP', NEW_IP);
		type(SOURCE, SOURCE_IP);
		type(RETRY, '1');
		type(INTERVAL, '4294967295');
		expect(input(INTERVAL).getAttribute('aria-invalid')).toBe('false');
		expect(addEnabled()).toBe(true);

		type(INTERVAL, '4294967296');
		expect(input(INTERVAL).getAttribute('aria-invalid')).toBe('true');
		expect(screen.getByText(MAX_MSG)).toBeTruthy();
		expect(addEnabled()).toBe(false);
	});

	it.each([
		[REMOTE, NEW_IP, SOURCE, SOURCE_IP],
		[SOURCE, SOURCE_IP, REMOTE, NEW_IP],
	])('marks only the %s field for an IPv6 address, keeps Add disabled, and clears both on an IPv4 address', (wrong, good, other, otherIp) => {
		openAdd();
		type(INTERVAL, '100000');
		type(RETRY, '1');
		type(other, otherIp);
		type(wrong, IPV6);

		expect(input(wrong).getAttribute('aria-invalid')).toBe('true');
		expect(input(other).getAttribute('aria-invalid')).toBe('false');
		expect(screen.getByText(IPV4_MSG)).toBeTruthy();
		expect(addEnabled()).toBe(false);

		type(wrong, good);
		expect(input(wrong).getAttribute('aria-invalid')).toBe('false');
		expect(screen.queryByText(IPV4_MSG)).toBeNull();
		expect(addEnabled()).toBe(true);
	});

	it('shows no interval message before the Remote IP is a valid address', () => {
		openAdd();
		type(INTERVAL, '0');
		type('Remote IP', '192.0.2');
		expect(input(INTERVAL).getAttribute('aria-invalid')).toBe('false');
		expect(screen.queryByText(INTERVAL_MSG)).toBeNull();
		expect(addEnabled()).toBe(false);
	});

	it('sends the same request body as before for a valid new session', async () => {
		openAdd();
		type('Remote IP', NEW_IP);
		type(SOURCE, SOURCE_IP);
		type(INTERVAL, '100000');
		type(RETRY, '1');

		await act(async () => {
			await state.popups[0].onYes?.();
		});
		expect(state.createBfd).toHaveBeenCalledTimes(1);
		const body = JSON.parse(JSON.stringify(state.createBfd.mock.calls[0][1]));
		expect(body).toEqual({remoteIp: NEW_IP, sourceIp: SOURCE_IP, interval: 100000, retryCount: 1});
	});
});

describe('BFD Add dialog: an existing session', () => {
	it('says 0 keeps the current value and enables Add with 0 in both fields', () => {
		openAdd();
		type('Remote IP', LISTED_IP);
		type(INTERVAL, '0');
		type(RETRY, '0');

		expect(screen.getAllByText(KEEP_MSG)).toHaveLength(2);
		expect(input(INTERVAL).getAttribute('aria-invalid')).toBe('false');
		expect(input(RETRY).getAttribute('aria-invalid')).toBe('false');
		expect(addEnabled()).toBe(true);
	});

	it('marks the interval field for 99999 and keeps Add disabled', () => {
		openAdd();
		type('Remote IP', LISTED_IP);
		type(RETRY, '0');
		type(INTERVAL, '99999');

		expect(input(INTERVAL).getAttribute('aria-invalid')).toBe('true');
		expect(screen.getByText(EXISTING_MSG)).toBeTruthy();
		// An existing session keeps its source IP, so none is asked for.
		expect(input(SOURCE).getAttribute('aria-invalid')).toBe('false');
		expect(addEnabled()).toBe(false);
	});

	it('marks only the source IP field for a typed IPv6 address, keeps Add disabled, and clears both when it is emptied', () => {
		openAdd();
		type(REMOTE, LISTED_IP);
		type(INTERVAL, '0');
		type(RETRY, '0');
		type(SOURCE, IPV6);

		expect(input(SOURCE).getAttribute('aria-invalid')).toBe('true');
		expect(input(REMOTE).getAttribute('aria-invalid')).toBe('false');
		expect(screen.getByText(IPV4_MSG)).toBeTruthy();
		expect(addEnabled()).toBe(false);

		type(SOURCE, '');
		expect(input(SOURCE).getAttribute('aria-invalid')).toBe('false');
		expect(screen.queryByText(IPV4_MSG)).toBeNull();
		expect(addEnabled()).toBe(true);
	});
});

describe('BFD Add dialog: no session list', () => {
	it.each([
		['not read yet', {data: undefined, isSuccess: false}],
		['read failed', {data: [{remoteIp: LISTED_IP}], isSuccess: false}],
	])('applies the new-session rules when the list is %s', (_name, bfd) => {
		state.bfd = bfd;
		openAdd();
		type('Remote IP', LISTED_IP);
		type(INTERVAL, '0');
		type(RETRY, '0');

		expect(screen.queryByText(KEEP_MSG)).toBeNull();
		expect(screen.getByText(INTERVAL_MSG)).toBeTruthy();
		expect(screen.getByText(RETRY_MSG)).toBeTruthy();
		expect(addEnabled()).toBe(false);
	});
});
