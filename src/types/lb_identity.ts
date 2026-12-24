import {IServiceArguments, IServiceConfiguration} from './load_balancer';

/**
 * Canonical identity shared by LB tables, selection, edit and delete.
 *
 * The Gateway can legitimately return rules that share VIP/port/protocol and
 * differ only by host, path, range, model or block. Keeping the readable canonical
 * value separate from presentation makes the identity contract explicit.
 */
export function canonicalLBRuleIdentity(configuration: IServiceConfiguration): string {
	const args = configuration.serviceArguments;
	return JSON.stringify([
		args.externalIP ?? '',
		args.port ?? '',
		args.portMax ?? '',
		(args.protocol ?? '').toLowerCase(),
		args.host ?? '',
		args.path_prefix ?? '',
		args.path_match_mode ?? '',
		args.model_name ?? '',
		args.name ?? '',
		// An absent block is block 0.
		args.block || 0,
	]);
}

/**
 * A host as the gateway compares it (canonicalLBHost, gateway v0.9.9.2):
 * ASCII A-Z folded to lower case, every other character kept, because the
 * data plane folds a request host the same way. Never `toLowerCase()`, which
 * also folds non-ASCII letters and can change the byte length.
 */
export function foldHostCase(host: string): string {
	return host.replace(/[A-Z]/g, letter => String.fromCharCode(letter.charCodeAt(0) + 32));
}

/**
 * Two rules on one key of the gateway (rules.go ruleKey): address, port and
 * range, protocol, host with its ASCII capitals folded, path prefix, match
 * mode, model and block. Name and id are not part of it, so a create on the key of
 * a listed rule replaces that rule. Plain loxilb keys the host as it was
 * sent (rules.go ruleTuples): compare there with `foldHost: false`.
 */
export function sameLBRuleKey(a: IServiceConfiguration, b: IServiceConfiguration, {foldHost = true}: {foldHost?: boolean} = {}): boolean {
	const key = (args: IServiceArguments) => JSON.stringify([
		args.externalIP ?? '',
		args.port ?? '',
		// A range is one only when it reaches past the port.
		args.portMax !== undefined && args.portMax > args.port ? args.portMax : '',
		(args.protocol ?? '').toLowerCase(),
		foldHost ? foldHostCase(args.host ?? '') : args.host ?? '',
		args.path_prefix ?? '',
		// "disabled" is stored as nothing.
		args.path_match_mode === 'disabled' ? '' : args.path_match_mode ?? '',
		args.model_name ?? '',
		// An absent block is block 0.
		args.block || 0,
	]);
	return key(a.serviceArguments) === key(b.serviceArguments);
}

export function lbRuleRowId(configuration: IServiceConfiguration): string {
	const opaqueID = configuration.serviceArguments.id?.trim();
	return opaqueID ? `id:${opaqueID}` : `key:${canonicalLBRuleIdentity(configuration)}`;
}

export interface LBDeleteKey {
	externalIP: string;
	port: number;
	portMax?: number;
	protocol: string;
	host?: string;
	pathPrefix?: string;
	pathMatchMode?: IServiceArguments['path_match_mode'];
	modelName?: string;
	block?: number;
}

export function buildLBDeleteKey(configuration: IServiceConfiguration): LBDeleteKey {
	const args = configuration.serviceArguments;
	return {
		externalIP: args.externalIP,
		port: args.port,
		...(args.portMax !== undefined && args.portMax > args.port ? {portMax: args.portMax} : {}),
		protocol: args.protocol,
		...(args.host ? {host: args.host} : {}),
		...(args.path_prefix ? {pathPrefix: args.path_prefix} : {}),
		...(args.path_match_mode ? {pathMatchMode: args.path_match_mode} : {}),
		...(args.model_name ? {modelName: args.model_name} : {}),
		...(args.block ? {block: args.block} : {}),
	};
}

const segment = (value: string | number): string => encodeURIComponent(String(value));

export function buildLBDeletePath(key: LBDeleteKey): string {
	// Path qualifiers are read only by the hosturl routes; the routes without
	// a host take the match mode as "disabled". A rule with no host that has a
	// path prefix or a match mode is reached as hosturl/any ("any" = no host).
	const pathMember = Boolean(key.pathPrefix) || (key.pathMatchMode !== undefined && key.pathMatchMode !== 'disabled');
	const hostSegment = key.host ? segment(key.host) : pathMember ? 'any' : '';
	const hostPrefix = hostSegment ? `/hosturl/${hostSegment}` : '';
	const range = key.portMax === undefined ? '' : `/portmax/${segment(key.portMax)}`;
	const path = `/config/loadbalancer${hostPrefix}/externalipaddress/${segment(key.externalIP)}`
		+ `/port/${segment(key.port)}${range}/protocol/${segment(key.protocol)}`;

	const query = new URLSearchParams();
	if (hostPrefix) {
		if (key.pathPrefix) query.set('path_prefix', key.pathPrefix);
		if (key.pathMatchMode) query.set('path_match_mode', key.pathMatchMode);
	}
	// Model name and block number are key components on all four tuple-delete
	// routes.
	if (key.modelName) query.set('model_name', key.modelName);
	if (key.block) query.set('block', String(key.block));
	const suffix = query.toString();
	return suffix ? `${path}?${suffix}` : path;
}
