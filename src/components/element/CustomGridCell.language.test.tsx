//---------------------------------------------------------
// The process state column names every state in the operator's language.
//
// StatusCell picks the state's name from a lookup map and translates it; a
// name with no key in the catalogue rendered English on a Korean or Japanese
// screen. A state the map does not know is shown as sent, in words.
//---------------------------------------------------------
import i18n from 'locales/i18n';
import jaJSON from 'locales/ja.json';
import koJSON from 'locales/ko.json';
import {cleanup, render} from '@testing-library/react';
import {afterEach, describe, expect, it} from 'vitest';
import {StatusCell} from './CustomGridCell';

const CATALOGUES: Record<string, Record<string, string>> = {ko: koJSON, ja: jaJSON};
const STATES: [string, string][] = [
	['D', 'Uninterruptible Sleep'],
	['S', 'Sleeping'],
	['R', 'Running'],
	['T', 'Stopped'],
	['Z', 'Zombie'],
];

afterEach(async () => {
	cleanup();
	await i18n.changeLanguage('en');
});

const shown = (value: unknown) => render(<StatusCell value={value} />).container.textContent;

describe('process state names', () => {
	it.each(['ko', 'ja'])('are in %s', async lng => {
		await i18n.changeLanguage(lng);
		const catalogue = CATALOGUES[lng];
		for (const [state, name] of STATES) {
			expect(catalogue).toHaveProperty([name]);
			expect(catalogue[name]).not.toBe(name);
			expect(shown(state)).toBe(catalogue[name]);
			cleanup();
		}
	});

	it('are the English names in English', () => {
		for (const [state, name] of STATES) {
			expect(shown(state)).toBe(name);
			cleanup();
		}
	});

	it.each(['en', 'ko', 'ja'])('show a state the map does not know as sent, in %s', async lng => {
		await i18n.changeLanguage(lng);
		expect(shown('I')).toBe(i18n.t('Unknown ({{value}})', {value: 'I'}));
		expect(shown('I')).toContain('I');
	});

	it('show nothing for an absent state', () => {
		expect(shown(undefined)).toBe('');
		cleanup();
		expect(shown('')).toBe('');
	});
});
