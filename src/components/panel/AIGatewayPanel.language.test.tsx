//---------------------------------------------------------
// The KV exact mode of an LB rule reads in the operator's language.
//
// The panel picks the mode's name from a lookup map and translates it; the
// names of modes 1 and 3 had no key, so Korean and Japanese screens showed
// English. A mode the map does not know is shown as sent, in words.
//---------------------------------------------------------
import i18n from 'locales/i18n';
import jaJSON from 'locales/ja.json';
import koJSON from 'locales/ko.json';
import {cleanup, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {IServiceArguments} from 'types/load_balancer';
import AIGatewayPanel from './AIGatewayPanel';

vi.mock('components/panel/KvExactStatusPanel', () => ({default: () => null}));

const CATALOGUES: Record<string, Record<string, string>> = {ko: koJSON, ja: jaJSON};
const MODES: [number, string][] = [
	[1, 'P/D exact'],
	[3, 'Single-role exact'],
];

afterEach(async () => {
	cleanup();
	await i18n.changeLanguage('en');
});

function exactMode(kvExactMode: number): string | null | undefined {
	render(<AIGatewayPanel serviceArguments={{name: 'r', externalIP: '192.0.2.1', inactiveTimeOut: 30, port: 8000, protocol: 'tcp', mode: 4, kvExactMode} as IServiceArguments} />);
	return screen.getByText(i18n.t('KV Exact Mode'), {exact: true}).closest('.MuiStack-root')?.querySelector('.MuiTypography-body2')?.textContent;
}

describe('KV exact mode names', () => {
	it.each(['ko', 'ja'])('are in %s', async lng => {
		await i18n.changeLanguage(lng);
		const catalogue = CATALOGUES[lng];
		for (const [mode, name] of MODES) {
			// "exact" is the gateway's word and stays as written, so "P/D exact"
			// may read the same in every language: the key is what is checked.
			expect(catalogue).toHaveProperty([name]);
			expect(exactMode(mode)).toBe(catalogue[name]);
			cleanup();
		}
	});

	it('are the English names in English', () => {
		for (const [mode, name] of MODES) {
			expect(exactMode(mode)).toBe(name);
			cleanup();
		}
	});

	it.each(['en', 'ko', 'ja'])('show a mode the panel does not know as sent, in %s', async lng => {
		await i18n.changeLanguage(lng);
		expect(exactMode(2)).toBe(i18n.t('Unknown ({{value}})', {value: 2}));
	});
});
