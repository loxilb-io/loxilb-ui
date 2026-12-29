import {is_valid_ipv4} from 'components/input/instanceFormLogic';
import {t} from 'i18next';

//---------------------------------------------------------
// Interfaces for BFD
//---------------------------------------------------------
export interface IBFDAttribute {
	instance: string;
	remoteIp: string;
	sourceIP: string;
	port: number;
	interval: number;
	retryCount: number;
	state: string;
}

export interface IBFDAttribureInfo {
	Attr: IBFDAttribute[];
}

export interface IBfdInput {
	instance?: string;
	interval?: number; // microseconds, uint64 범위
	remoteIp?: string;
	retryCount?: number; // uint8 범위
	sourceIp?: string;
}

//---------------------------------------------------------
// Pre-flight for the BFD Add dialog
//---------------------------------------------------------
// Spec (BfdEntry): BFD runs over IPv4 only, so both addresses are IPv4. A new
// session needs an interval of 100000 to 4294967295 microseconds,
// retryCount > 0 and a source IP; on an existing session 0 keeps the current
// value, any other interval has the same limits, and an omitted source IP
// keeps the stored one. Gateway v0.9.9.2 takes a larger interval and applies
// it cut to 32 bits. The gateway keys a session on its remote IP alone, so a
// remote IP in the list is an existing session. Without a list (not read yet,
// or its read failed) the new-session rules apply.
const BFD_MIN_INTERVAL_US = 100000;
const BFD_MAX_INTERVAL_US = 4294967295;

export interface BfdInputCheck {
	valid: boolean;
	existing: boolean;
	remoteIp?: string;
	interval?: string;
	retryCount?: string;
	sourceIp?: string;
}

/** Nothing for an empty box: what is missing is worded by the caller. */
const addressError = (ip: string) => (ip && !is_valid_ipv4(ip) ? t('Enter an IPv4 address.') : undefined);

export function validateBfdInput(input: IBfdInput, existingRemoteIps: readonly string[] | undefined): BfdInputCheck {
	const remoteIp = (input.remoteIp ?? '').trim();
	const sourceIp = (input.sourceIp ?? '').trim();
	const addresses = {remoteIp: addressError(remoteIp), sourceIp: addressError(sourceIp)};
	if (!remoteIp || addresses.remoteIp) return {valid: false, existing: false, ...addresses};

	const interval = input.interval ?? 0;
	if (existingRemoteIps?.includes(remoteIp)) {
		const res: BfdInputCheck = {valid: true, existing: true, ...addresses};
		if (interval > BFD_MAX_INTERVAL_US) res.interval = t('At most 4294967295 μs.');
		else if (interval !== 0 && !(interval >= BFD_MIN_INTERVAL_US)) res.interval = t('0, or at least 100000 μs.');
		res.valid = !res.interval && !res.sourceIp;
		return res;
	}

	const res: BfdInputCheck = {valid: true, existing: false, ...addresses};
	if (interval > BFD_MAX_INTERVAL_US) res.interval = t('At most 4294967295 μs.');
	else if (!(interval >= BFD_MIN_INTERVAL_US)) res.interval = t('At least 100000 μs for a new session.');
	if (!((input.retryCount ?? 0) >= 1)) res.retryCount = t('At least 1 for a new session.');
	if (!sourceIp) res.sourceIp = t('Required for a new session.');
	res.valid = !res.interval && !res.retryCount && !res.sourceIp;
	return res;
}
