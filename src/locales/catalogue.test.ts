//---------------------------------------------------------
// The catalogues resolve as written (npm test src/locales/catalogue.test.ts)
//
// The catalogues are flat: every key is the English text itself. Two things
// must hold for that to work, and neither `locale:check` (key sets) nor
// `locale:literals` (keys exist) can see them:
//
//   - a key comes back as its own value. With i18next's default separators a
//     single word followed by ':' ("Details:") is read as a namespace and
//     renders as an empty string, although the key is in every catalogue;
//   - a translated value is never itself a key that translates to something
//     else. Tables translate their column text, and some callers hand them
//     text that is already translated; that second pass must change nothing.
//---------------------------------------------------------
import i18n from 'locales/i18n';
import enJSON from 'locales/en.json';
import jaJSON from 'locales/ja.json';
import koJSON from 'locales/ko.json';
import {afterEach, describe, expect, it} from 'vitest';

const CATALOGUES: Record<string, Record<string, string>> = {en: enJSON, ko: koJSON, ja: jaJSON};

// Interpolate every placeholder with itself, so a template resolves to its
// own text and can be compared with the catalogue value.
function selfValues(key: string): Record<string, string> {
	const vars = [...key.matchAll(/\{\{([^}]*)\}\}/g)].map(m => m[1]);
	return Object.fromEntries(vars.map(v => [v, `{{${v}}}`]));
}

afterEach(async () => {
	await i18n.changeLanguage('en');
});

describe('a key is looked up as the whole text', () => {
	it('a single word followed by a colon is not read as a namespace', () => {
		// Not in the catalogue: the missing key comes back as written.
		expect(i18n.t('Details:')).toBe('Details:');
	});

	it.each(['en', 'ko', 'ja'])('every %s key resolves to its own value', lng => {
		const catalogue = CATALOGUES[lng];
		const wrong = Object.keys(catalogue).filter(key => i18n.t(key, {lng, ...selfValues(key)}) !== catalogue[key]);
		expect(wrong).toEqual([]);
	});
});

describe('a translation keeps the placeholders of its key', () => {
	const placeholders = (text: string) => [...text.matchAll(/\{\{([^}]*)\}\}/g)].map(m => m[1]).sort();

	it.each(['ko', 'ja'])('every %s value has the same {{…}} as its key', lng => {
		const catalogue = CATALOGUES[lng];
		const lost = Object.entries(catalogue).filter(([key, value]) => placeholders(key).join('\n') !== placeholders(value).join('\n'));
		expect(lost).toEqual([]);
	});
});

describe('translating a translated text again changes nothing', () => {
	it.each(['ko', 'ja'])('no %s value is a key with another value', lng => {
		const catalogue = CATALOGUES[lng];
		const clashes = Object.entries(catalogue).filter(([, value]) => Object.hasOwn(catalogue, value) && catalogue[value] !== value);
		expect(clashes).toEqual([]);
	});

	it.each(['ko', 'ja'])('t(t(key)) equals t(key) for every %s key', lng => {
		const catalogue = CATALOGUES[lng];
		const changed = Object.keys(catalogue)
			.filter(key => !key.includes('{{'))
			.filter(key => {
				const once = i18n.t(key, {lng});
				return i18n.t(once, {lng}) !== once;
			});
		expect(changed).toEqual([]);
	});
});
