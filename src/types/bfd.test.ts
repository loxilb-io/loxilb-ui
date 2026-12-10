//---------------------------------------------------------
// BFD session pre-flight.
//
// The gateway's spec (BfdEntry): a new session needs interval >= 100000
// microseconds and retryCount > 0; on an existing session 0 keeps the current
// value. The gateway keys a session on its remote IP alone, so "existing"
// means the remote IP is in the session list.
//---------------------------------------------------------
import 'locales/i18n';
import {describe, expect, it} from 'vitest';
import {validateBfdInput} from './bfd';

const NEW_IP = '192.0.2.10';
const LISTED_IP = '192.0.2.20';
const listed = [LISTED_IP];

describe('validateBfdInput: a new session', () => {
	it('names the interval field for 99999 and nothing else', () => {
		const res = validateBfdInput({remoteIp: NEW_IP, interval: 99999, retryCount: 1}, listed);
		expect(res.interval).toBe('At least 100000 μs for a new session.');
		expect(res.retryCount).toBeUndefined();
		expect(res.valid).toBe(false);
	});

	it('names the retry count field for 0 and nothing else', () => {
		const res = validateBfdInput({remoteIp: NEW_IP, interval: 100000, retryCount: 0}, listed);
		expect(res.retryCount).toBe('At least 1 for a new session.');
		expect(res.interval).toBeUndefined();
		expect(res.valid).toBe(false);
	});

	it('accepts 100000 and 1', () => {
		const res = validateBfdInput({remoteIp: NEW_IP, interval: 100000, retryCount: 1}, listed);
		expect(res).toEqual({valid: true, existing: false});
	});

	it('treats an empty field as below the limit', () => {
		const res = validateBfdInput({remoteIp: NEW_IP}, listed);
		expect(res.interval).toBeDefined();
		expect(res.retryCount).toBeDefined();
		expect(res.valid).toBe(false);
	});
});

describe('validateBfdInput: an existing session', () => {
	it('accepts 0 in both fields', () => {
		const res = validateBfdInput({remoteIp: LISTED_IP, interval: 0, retryCount: 0}, listed);
		expect(res).toEqual({valid: true, existing: true});
	});

	it('matches the remote IP after trimming', () => {
		expect(validateBfdInput({remoteIp: ` ${LISTED_IP} `, interval: 0, retryCount: 0}, listed).existing).toBe(true);
	});
});

describe('validateBfdInput: no session list', () => {
	it('applies the new-session rules when the list is not loaded or its read failed', () => {
		const res = validateBfdInput({remoteIp: LISTED_IP, interval: 0, retryCount: 0}, undefined);
		expect(res.existing).toBe(false);
		expect(res.interval).toBeDefined();
		expect(res.retryCount).toBeDefined();
		expect(res.valid).toBe(false);
	});
});

describe('validateBfdInput: remote IP not yet valid', () => {
	it('shows no field message and is not valid', () => {
		const res = validateBfdInput({remoteIp: '192.0.2', interval: 0, retryCount: 0}, listed);
		expect(res).toEqual({valid: false, existing: false});
	});
});
