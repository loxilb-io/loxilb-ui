//---------------------------------------------------------
// LB rule limits the gateway states and enforces before it changes rule
// state: inactivity timeout, the UTF-8 byte limits of host and path_prefix,
// the combined host/path_prefix/model_name routing key, embedded NUL and the
// wildcard host form. The form refuses these before the request; the gateway
// stays the authority.
//---------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {
	LB_HOST_MAX_BYTES,
	LB_INACTIVE_TIMEOUT_MAX,
	LB_PATH_PREFIX_MAX_BYTES,
	LB_ROUTING_KEY_MAX_BYTES,
	routingKeyBytes,
	utf8ByteLength,
	validateInactiveTimeout,
	validateRoutingFields,
	validateWildcardHost,
} from './lb_limits';

const ascii = (n: number) => 'a'.repeat(n);
const hangul = (n: number) => '가'.repeat(n); // 3 UTF-8 bytes each

describe('the limits are the ones every vendored gateway spec states', () => {
	// Both models that are built carry the same LB rule limits; a re-vendor
	// that moves one of them fails here instead of silently drifting.
	const specs = ['api-spec/gateway-swagger.yml', 'api-spec/models/kcmvp/gateway-swagger.yml'];
	// A member of LoadbalanceEntry.serviceArguments (other schemas also have a `host`).
	const field = (spec: string, name: string) => {
		const entry = spec.slice(spec.indexOf('\n  LoadbalanceEntry:\n'));
		const match = entry.match(new RegExp(`\\n {10}${name}:\\n((?: {12}.*\\n)+)`));
		if (!match) throw new Error(`serviceArguments.${name} not found`);
		return match[1];
	};

	it.each(specs)('%s', file => {
		const spec = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
		expect(field(spec, 'host')).toContain(`x-loxilb-max-utf8-bytes: ${LB_HOST_MAX_BYTES}\n`);
		expect(field(spec, 'path_prefix')).toContain(`x-loxilb-max-utf8-bytes: ${LB_PATH_PREFIX_MAX_BYTES}\n`);
		expect(field(spec, 'inactiveTimeOut')).toContain(`rejects values above ${LB_INACTIVE_TIMEOUT_MAX};`);
		const relation = spec.match(/- id: LB-ENDPOINT-HASH-KEY-BYTES\n((?: {6}.*\n)+)/);
		expect(relation?.[1]).toContain(`maximum: ${LB_ROUTING_KEY_MAX_BYTES}\n`);
		expect(relation?.[1]).toContain('unit: utf8-bytes');
	});
});

describe('utf8ByteLength counts encoded bytes, not characters', () => {
	it.each([
		['', 0],
		['abc', 3],
		['가', 3],
		['é', 2],
		['😀', 4],
	])('%j is %i bytes', (value, bytes) => {
		expect(utf8ByteLength(value)).toBe(bytes);
	});
});

describe('inactive timeout', () => {
	it.each([0, 1, 86400])('accepts %s', value => {
		expect(validateInactiveTimeout(value, true)).toBeNull();
	});

	it.each([86401, 2147483647])('refuses %s on the gateway', value => {
		expect(validateInactiveTimeout(value, true)).toBe('Enter an integer from 0 to 86400.');
	});

	// The number input passes a decimal through to the form state; only a
	// negative is rewritten to 0 there.
	it.each([1.5, -1, Number.NaN])('refuses %s on the gateway', value => {
		expect(validateInactiveTimeout(value, true)).toBe('Enter an integer from 0 to 86400.');
	});

	it('treats an empty field as unset', () => {
		expect(validateInactiveTimeout(undefined, true)).toBeNull();
		expect(validateInactiveTimeout(null, true)).toBeNull();
		expect(validateInactiveTimeout('', true)).toBeNull();
	});

	// The plain loxilb spec states an int32 integer and no maximum.
	it('holds plain loxilb to an integer, without the gateway maximum', () => {
		expect(validateInactiveTimeout(86401, false)).toBeNull();
		expect(validateInactiveTimeout(1.5, false)).toBe('Enter a whole number of seconds.');
	});
});

describe('wildcard host', () => {
	it.each(['', 'api.example.com', 'API.Example.com', 'a..b', '*.example.com', '*.com', '*.a.b.c'])('accepts %j', host => {
		expect(validateWildcardHost(host)).toBeNull();
	});

	it.each(['*', '*.', 'a*.example.com', '*.*.example.com', 'x.*.example.com', '**.example.com', '*example.com', '*.example..com', '*.example.com.', 'example.*'])('refuses %j', host => {
		expect(validateWildcardHost(host)).toBe('A wildcard host is "*." followed by one or more labels, such as *.example.com. "*" is allowed nowhere else.');
	});
});

describe('routing key bytes', () => {
	it('counts the key shapes with their separators', () => {
		expect(routingKeyBytes({host: 'h'})).toBe(1);
		expect(routingKeyBytes({host: 'h', path_prefix: '/p'})).toBe(4); // h|/p
		expect(routingKeyBytes({host: 'h', model_name: 'm'})).toBe(4); // h||m
		expect(routingKeyBytes({host: 'h', path_prefix: '/p', model_name: 'm'})).toBe(6); // h|/p|m
		expect(routingKeyBytes({path_prefix: '/p', model_name: 'm'})).toBe(5); // |/p|m
		expect(routingKeyBytes({})).toBe(0);
	});
});

describe('host and path prefix', () => {
	const key = 'Host, Path Prefix and Model Name together must fit in 511 UTF-8 bytes, separators included.';
	const fields = (issues: ReturnType<typeof validateRoutingFields>) => Object.fromEntries(issues.map(issue => [issue.field, issue.message]));

	it('accepts 255 ASCII bytes and refuses 256', () => {
		expect(validateRoutingFields({host: ascii(255)})).toEqual([]);
		expect(fields(validateRoutingFields({host: ascii(256)}))).toEqual({host: 'Host must fit in 255 UTF-8 bytes.'});
		expect(validateRoutingFields({path_prefix: ascii(255)})).toEqual([]);
		expect(fields(validateRoutingFields({path_prefix: ascii(256)}))).toEqual({path_prefix: 'Path Prefix must fit in 255 UTF-8 bytes.'});
	});

	it('counts bytes, not characters: 85 Hangul syllables fit, 86 do not', () => {
		expect(validateRoutingFields({host: hangul(85)})).toEqual([]);
		expect(fields(validateRoutingFields({host: hangul(86)}))).toEqual({host: 'Host must fit in 255 UTF-8 bytes.'});
		expect(validateRoutingFields({path_prefix: hangul(85)})).toEqual([]);
		expect(fields(validateRoutingFields({path_prefix: hangul(86)}))).toEqual({path_prefix: 'Path Prefix must fit in 255 UTF-8 bytes.'});
	});

	it('refuses an embedded NUL', () => {
		expect(fields(validateRoutingFields({host: 'api\0.example'}))).toEqual({host: 'Host must not contain a NUL character.'});
		expect(fields(validateRoutingFields({path_prefix: '/v1\0'}))).toEqual({path_prefix: 'Path Prefix must not contain a NUL character.'});
	});

	it('refuses a malformed wildcard on the host', () => {
		expect(fields(validateRoutingFields({host: 'a*.example.com'})).host).toMatch(/^A wildcard host is/);
	});

	// The byte limit applies to the host as written, "*." included.
	it('counts a wildcard host as written', () => {
		expect(validateRoutingFields({host: `*.${ascii(253)}`})).toEqual([]);
		expect(fields(validateRoutingFields({host: `*.${ascii(254)}`}))).toEqual({host: 'Host must fit in 255 UTF-8 bytes.'});
	});

	// Each shape at exactly 511 and at 512 bytes, every part within its own limit.
	it.each([
		['host|path', {host: ascii(255), path_prefix: ascii(255)}, {host: ascii(255), path_prefix: ascii(255) + 'x'}],
		['host||model', {host: ascii(255), model_name: ascii(254)}, {host: ascii(255), model_name: ascii(255)}],
		['host|path|model', {host: ascii(200), path_prefix: ascii(200), model_name: ascii(109)}, {host: ascii(200), path_prefix: ascii(200), model_name: ascii(110)}],
	])('%s: 511 bytes pass, 512 do not', (_shape, at511, at512) => {
		expect(routingKeyBytes(at511)).toBe(511);
		expect(validateRoutingFields(at511)).toEqual([]);
		expect(routingKeyBytes(at512)).toBe(512);
		expect(fields(validateRoutingFields(at512)).routingKey).toBe(key);
	});

	// The host-only shape cannot reach 511 bytes while the host fits its own
	// 255; at 511 and 512 both limits are passed and both are reported.
	it('host: at 511 and 512 bytes the host limit is passed as well', () => {
		expect(fields(validateRoutingFields({host: ascii(511)}))).toEqual({host: 'Host must fit in 255 UTF-8 bytes.'});
		expect(fields(validateRoutingFields({host: ascii(512)}))).toEqual({host: 'Host must fit in 255 UTF-8 bytes.', routingKey: key});
	});
});
