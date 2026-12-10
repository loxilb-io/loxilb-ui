import {isValidIPAddress} from 'common';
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
// Spec (BfdEntry): a new session needs interval >= 100000 microseconds and
// retryCount > 0; on an existing session 0 keeps the current value. The
// gateway keys a session on its remote IP alone, so a remote IP in the list
// is an existing session. Without a list (not read yet, or its read failed)
// the new-session rules apply.
const BFD_MIN_NEW_INTERVAL_US = 100000;

export interface BfdInputCheck {
	valid: boolean;
	existing: boolean;
	interval?: string;
	retryCount?: string;
}

export function validateBfdInput(input: IBfdInput, existingRemoteIps: readonly string[] | undefined): BfdInputCheck {
	const remoteIp = (input.remoteIp ?? '').trim();
	if (!isValidIPAddress(remoteIp)) return {valid: false, existing: false};
	if (existingRemoteIps?.includes(remoteIp)) return {valid: true, existing: true};

	const res: BfdInputCheck = {valid: true, existing: false};
	if (!((input.interval ?? 0) >= BFD_MIN_NEW_INTERVAL_US)) res.interval = t('At least 100000 μs for a new session.');
	if (!((input.retryCount ?? 0) >= 1)) res.retryCount = t('At least 1 for a new session.');
	res.valid = !res.interval && !res.retryCount;
	return res;
}
