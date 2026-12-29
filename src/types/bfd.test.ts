//---------------------------------------------------------
// BFD session pre-flight.
//
// The gateway's spec (BfdEntry): a new session needs an interval of 100000 to
// 4294967295 microseconds, retryCount > 0 and a source IP; on an existing
// session 0 keeps the current value and any other interval has the same
// limits. Both addresses are IPv4, and an existing session needs no source IP.
// The gateway keys a session on its remote IP alone, so "existing" means the
// remote IP is in the session list.
//---------------------------------------------------------
import 'locales/i18n';
import {describe, expect, it} from 'vitest';
import {validateBfdInput} from './bfd';

const NEW_IP = '192.0.2.10';
const LISTED_IP = '192.0.2.20';
const SOURCE_IP = '192.0.2.1';
const IPV6 = '2001:db8::1';
const IPV4_MSG = 'Enter an IPv4 address.';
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
		const res = validateBfdInput({remoteIp: NEW_IP, sourceIp: SOURCE_IP, interval: 100000, retryCount: 1}, listed);
		expect(res).toEqual({valid: true, existing: false});
	});

	it('accepts 4294967295', () => {
		const res = validateBfdInput({remoteIp: NEW_IP, sourceIp: SOURCE_IP, interval: 4294967295, retryCount: 1}, listed);
		expect(res).toEqual({valid: true, existing: false});
	});

	it('names the interval field for 4294967296', () => {
		const res = validateBfdInput({remoteIp: NEW_IP, sourceIp: SOURCE_IP, interval: 4294967296, retryCount: 1}, listed);
		expect(res).toEqual({valid: false, existing: false, interval: 'At most 4294967295 μs.'});
	});

	it('names the source IP field when it is missing, and nothing else', () => {
		const res = validateBfdInput({remoteIp: NEW_IP, interval: 100000, retryCount: 1}, listed);
		expect(res).toEqual({valid: false, existing: false, sourceIp: 'Required for a new session.'});
	});

	it('names the source IP field for a malformed address', () => {
		const res = validateBfdInput({remoteIp: NEW_IP, sourceIp: '192.0.2', interval: 100000, retryCount: 1}, listed);
		expect(res).toEqual({valid: false, existing: false, sourceIp: IPV4_MSG});
	});

	it('names the source IP field for an IPv6 address', () => {
		const res = validateBfdInput({remoteIp: NEW_IP, sourceIp: IPV6, interval: 100000, retryCount: 1}, listed);
		expect(res).toEqual({valid: false, existing: false, sourceIp: IPV4_MSG});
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

	it('names the interval field for 99999', () => {
		const res = validateBfdInput({remoteIp: LISTED_IP, interval: 99999, retryCount: 0}, listed);
		expect(res).toEqual({valid: false, existing: true, interval: '0, or at least 100000 μs.'});
	});

	it('names the interval field for 4294967296', () => {
		const res = validateBfdInput({remoteIp: LISTED_IP, interval: 4294967296, retryCount: 0}, listed);
		expect(res).toEqual({valid: false, existing: true, interval: 'At most 4294967295 μs.'});
	});

	it('accepts 100000 and 4294967295 without a source IP', () => {
		for (const interval of [100000, 4294967295]) {
			expect(validateBfdInput({remoteIp: LISTED_IP, interval, retryCount: 0}, listed)).toEqual({valid: true, existing: true});
		}
	});

	it('accepts an IPv4 source IP', () => {
		const res = validateBfdInput({remoteIp: LISTED_IP, sourceIp: SOURCE_IP, interval: 0, retryCount: 0}, listed);
		expect(res).toEqual({valid: true, existing: true});
	});

	it.each([
		['malformed', '192.0.2'],
		['IPv6', IPV6],
	])('names the source IP field for a typed %s address', (_name, sourceIp) => {
		const res = validateBfdInput({remoteIp: LISTED_IP, sourceIp, interval: 0, retryCount: 0}, listed);
		expect(res).toEqual({valid: false, existing: true, sourceIp: IPV4_MSG});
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
	it('names only the remote IP field for a malformed address', () => {
		const res = validateBfdInput({remoteIp: '192.0.2', interval: 0, retryCount: 0}, listed);
		expect(res).toEqual({valid: false, existing: false, remoteIp: IPV4_MSG});
	});

	it('names only the remote IP field for an IPv6 address', () => {
		const res = validateBfdInput({remoteIp: IPV6, sourceIp: SOURCE_IP, interval: 100000, retryCount: 1}, listed);
		expect(res).toEqual({valid: false, existing: false, remoteIp: IPV4_MSG});
	});

	// The gateway's parser refuses an octet with a leading zero.
	it('names both address fields for an octet with a leading zero', () => {
		const res = validateBfdInput({remoteIp: '192.0.2.010', sourceIp: '192.0.2.01', interval: 100000, retryCount: 1}, listed);
		expect(res).toEqual({valid: false, existing: false, remoteIp: IPV4_MSG, sourceIp: IPV4_MSG});
	});

	it('names a wrong source IP while the remote IP is empty', () => {
		const res = validateBfdInput({sourceIp: IPV6, interval: 100000, retryCount: 1}, listed);
		expect(res).toEqual({valid: false, existing: false, sourceIp: IPV4_MSG});
	});
});
