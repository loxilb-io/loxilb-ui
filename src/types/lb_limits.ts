//---------------------------------------------------------
// LB rule limits the gateway states in its spec and enforces before it
// changes rule state (pkg/loxinet/rules.go validateLBFixedCStringFields,
// rules_host.go validateLBHostWildcard, the inactive-timeout maximum). The
// form checks them before the request; the gateway stays the authority.
// lb_limits.test.ts fails if a vendored spec moves one of the numbers.
//---------------------------------------------------------
import type {IServiceArguments} from './load_balancer';

export const LB_HOST_MAX_BYTES = 255;
export const LB_PATH_PREFIX_MAX_BYTES = 255;
export const LB_ROUTING_KEY_MAX_BYTES = 511;
export const LB_INACTIVE_TIMEOUT_MAX = 86400;

export function utf8ByteLength(value: string): number {
	return new TextEncoder().encode(value).length;
}

/**
 * Inactive timeout in seconds. Both vendored specs state an int32 integer;
 * only the gateway's states the 86400 maximum, so `gateway` selects it.
 * Empty is unset.
 */
export function validateInactiveTimeout(value: unknown, gateway: boolean): string | null {
	if (value === undefined || value === null || value === '') return null;
	const n = Number(value);
	if (gateway) return Number.isInteger(n) && n >= 0 && n <= LB_INACTIVE_TIMEOUT_MAX ? null : 'Enter an integer from 0 to 86400.';
	return Number.isInteger(n) && n >= 0 ? null : 'Enter a whole number of seconds.';
}

/**
 * The one wildcard form a host may take: "*." and then one or more labels,
 * none of them empty. A host without "*" is not judged here.
 */
export function validateWildcardHost(host: string): string | null {
	if (!host.includes('*')) return null;
	const labels = host.startsWith('*.') ? host.slice(2).split('.') : [];
	const valid = labels.length > 0 && labels.every(label => label !== '' && !label.includes('*'));
	return valid ? null : 'A wildcard host is "*." followed by one or more labels, such as *.example.com. "*" is allowed nowhere else.';
}

type RoutingArgs = Pick<IServiceArguments, 'host' | 'path_prefix' | 'model_name'>;

/** Bytes of the key the gateway builds: host, host|path, host||model or host|path|model. */
export function routingKeyBytes({host = '', path_prefix = '', model_name = ''}: RoutingArgs): number {
	let bytes = utf8ByteLength(host);
	if (path_prefix !== '') {
		bytes += 1 + utf8ByteLength(path_prefix);
		if (model_name !== '') bytes += 1 + utf8ByteLength(model_name);
	} else if (model_name !== '') {
		bytes += 2 + utf8ByteLength(model_name);
	}
	return bytes;
}

export interface LBRoutingIssue {
	field: 'host' | 'path_prefix' | 'routingKey';
	message: string;
}

function hostIssue(host: string): string | null {
	if (host.includes('\0')) return 'Host must not contain a NUL character.';
	if (utf8ByteLength(host) > LB_HOST_MAX_BYTES) return 'Host must fit in 255 UTF-8 bytes.';
	return validateWildcardHost(host);
}

function pathPrefixIssue(pathPrefix: string): string | null {
	if (pathPrefix.includes('\0')) return 'Path Prefix must not contain a NUL character.';
	if (utf8ByteLength(pathPrefix) > LB_PATH_PREFIX_MAX_BYTES) return 'Path Prefix must fit in 255 UTF-8 bytes.';
	return null;
}

/**
 * Host and path prefix, each on its own, and the routing key they make with
 * the model name.
 */
export function validateRoutingFields(args: RoutingArgs): LBRoutingIssue[] {
	const issues: LBRoutingIssue[] = [];
	const host = hostIssue(args.host ?? '');
	if (host) issues.push({field: 'host', message: host});
	const pathPrefix = pathPrefixIssue(args.path_prefix ?? '');
	if (pathPrefix) issues.push({field: 'path_prefix', message: pathPrefix});
	if (routingKeyBytes(args) > LB_ROUTING_KEY_MAX_BYTES) {
		issues.push({field: 'routingKey', message: 'Host, Path Prefix and Model Name together must fit in 511 UTF-8 bytes, separators included.'});
	}
	return issues;
}
