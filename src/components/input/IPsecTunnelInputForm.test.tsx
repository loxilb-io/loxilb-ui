//---------------------------------------------------------
// IPsec tunnel form: each address field names its own error, the set of
// inputs that makes the form valid is unchanged, and the pre-shared key is
// masked with a keyboard-operable show/hide toggle.
//---------------------------------------------------------
import 'locales/i18n';
import {cleanup, render, screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {IIPsecTunnelMod} from 'types/ipsec';
import IPsecTunnelInputForm from './IPsecTunnelInputForm';

afterEach(cleanup);

type Emitted = IIPsecTunnelMod & {isValid?: boolean};

function mount(value?: Partial<IIPsecTunnelMod>, isEdit = false) {
	const onChange = vi.fn<(data: Emitted) => void>();
	render(<IPsecTunnelInputForm value={value} isEdit={isEdit} certificates={[]} caCertificates={[]} onChange={onChange} />);
	return () => onChange.mock.calls.at(-1)?.[0].isValid;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const input = (label: string) => screen.getByLabelText(new RegExp(`^${escapeRe(label)}( \\*)?$`)) as HTMLInputElement;

/** The helper text tied to a field through aria-describedby, or '' when none. */
function messageOf(field: HTMLElement): string {
	const ids = (field.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
	return ids.map(id => document.getElementById(id)?.textContent ?? '').join(' ').trim();
}

const ADDRESS_FIELDS = [
	{label: 'Local IP', bad: '10.0.0.999', good: '10.0.0.1', message: 'Invalid IP address format.'},
	{label: 'Remote IP', bad: 'peer.example', good: '10.0.0.2', message: 'Invalid IP address format.'},
	{label: 'Local Subnet (CIDR)', bad: '10.0.0.0/99', good: '10.0.0.0/24', message: 'Invalid CIDR format (address/prefix length).'},
	{label: 'Remote Subnet (CIDR)', bad: '10.1.0.0', good: '10.1.0.0/24', message: 'Invalid CIDR format (address/prefix length).'},
];

const VALID: Partial<IIPsecTunnelMod> = {name: 'tun', localIp: '10.0.0.1', remoteIp: '10.0.0.2', psk: 'secret'};

describe('address field errors', () => {
	it.each(ADDRESS_FIELDS)('$label: only that field is invalid and named, and correcting it clears both', async ({label, bad, good, message}) => {
		const user = userEvent.setup();
		const isValid = mount(VALID);
		const others = [...ADDRESS_FIELDS.map(f => f.label).filter(l => l !== label), 'Name', 'Pre-Shared Key'];

		await user.clear(input(label));
		await user.type(input(label), bad);
		expect(input(label).getAttribute('aria-invalid')).toBe('true');
		expect(messageOf(input(label))).toBe(message);
		for (const other of others) expect(input(other).getAttribute('aria-invalid'), other).toBe('false');
		expect(isValid()).toBe(false);

		await user.clear(input(label));
		await user.type(input(label), good);
		expect(input(label).getAttribute('aria-invalid')).toBe('false');
		expect(messageOf(input(label))).toBe('');
		expect(isValid()).toBe(true);
	});

	it('keeps the Required text for an empty required address, not the format error', () => {
		mount({...VALID, localIp: ''});
		expect(input('Local IP').getAttribute('aria-invalid')).toBe('true');
		expect(messageOf(input('Local IP'))).toBe('Required');
	});
});

describe('the inputs for which the form is valid', () => {
	// One row per condition of the form's validity rule, create and edit.
	const rows: [string, Partial<IIPsecTunnelMod>, boolean, boolean][] = [
		['the valid base', {}, false, true],
		['an empty name', {name: '  '}, false, false],
		['an empty local IP', {localIp: ''}, false, false],
		['an invalid local IP', {localIp: '10.0.0.999'}, false, false],
		['a local IP with a leading space', {localIp: ' 10.0.0.1'}, false, false],
		['an invalid remote IP', {remoteIp: 'peer'}, false, false],
		['IPv6 addresses', {localIp: '2001:db8::1', remoteIp: '2001:db8::2'}, false, true],
		['an empty key on create', {psk: ''}, false, false],
		['an empty key on edit', {psk: ''}, true, true],
		['cert mode without certificates', {authMode: 'cert', psk: ''}, false, false],
		['cert mode with only the local certificate', {authMode: 'cert', certName: 'c'}, false, false],
		['cert mode with both certificates', {authMode: 'cert', certName: 'c', caCertName: 'ca', psk: ''}, false, true],
		['an empty local subnet', {selector: {srcCidr: '', dstCidr: '10.1.0.0/24'}}, false, true],
		['an invalid local subnet', {selector: {srcCidr: '10.0.0.0/99'}}, false, false],
		['an invalid remote subnet', {selector: {dstCidr: '10.1.0.0'}}, false, false],
		['IPv6 subnets', {selector: {srcCidr: '2001:db8::/64', dstCidr: '2001:db8:1::/64'}}, false, true],
		['a negative IKE lifetime', {ikeLifetime: -1}, false, false],
		['a negative ESP lifetime', {espLifetime: -1}, true, false],
	];

	it.each(rows)('%s (edit: %s) gives isValid %s', (_name, over, isEdit, expected) => {
		expect(mount({...VALID, ...over}, isEdit)()).toBe(expected);
	});
});

describe('pre-shared key field', () => {
	it('is masked, with a toggle reached by Tab and operated by Enter and Space', async () => {
		const user = userEvent.setup();
		mount();
		const key = input('Pre-Shared Key');
		expect(key.type).toBe('password');
		expect(key.getAttribute('autocomplete')).toBe('new-password');

		key.focus();
		await user.tab();
		const toggle = screen.getByRole('button', {name: 'Show pre-shared key'});
		expect(document.activeElement).toBe(toggle);

		await user.keyboard('{Enter}');
		expect(input('Pre-Shared Key').type).toBe('text');
		expect(screen.getByRole('button', {name: 'Hide pre-shared key'})).toBe(document.activeElement);

		await user.keyboard(' ');
		expect(input('Pre-Shared Key').type).toBe('password');
	});

	it('is masked again after Auth Mode leaves psk and comes back', async () => {
		const user = userEvent.setup();
		mount(VALID);
		await user.click(screen.getByRole('button', {name: 'Show pre-shared key'}));
		expect(input('Pre-Shared Key').type).toBe('text');

		for (const mode of ['cert', 'psk']) {
			await user.click(screen.getByRole('combobox', {name: /^Auth Mode/}));
			await user.click(await screen.findByRole('option', {name: mode}));
		}
		expect(input('Pre-Shared Key').type).toBe('password');
		expect(screen.getByRole('button', {name: 'Show pre-shared key'})).toBeTruthy();
	});

	it('starts empty on edit and does not require a key', () => {
		const isValid = mount({...VALID, psk: ''}, true);
		expect(input('Pre-Shared Key').value).toBe('');
		expect(input('Pre-Shared Key').getAttribute('aria-invalid')).toBe('false');
		expect(isValid()).toBe(true);
	});

	it('requires a key on create', () => {
		const isValid = mount({...VALID, psk: ''});
		expect(input('Pre-Shared Key').getAttribute('aria-invalid')).toBe('true');
		expect(messageOf(input('Pre-Shared Key'))).toBe('Required');
		expect(isValid()).toBe(false);
	});
});
