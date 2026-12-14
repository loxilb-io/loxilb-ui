//---------------------------------------------------------
// A field's hover help and its "Required" note follow the operator's
// language. A description the form writes is a locale key; a description the
// instance serves (/meta) that is no key is shown as served.
//---------------------------------------------------------
import i18n from 'locales/i18n';
import jaJSON from 'locales/ja.json';
import koJSON from 'locales/ko.json';
import {cleanup, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import ParamBox from './ParamBox';

const CATALOGUES: Record<string, Record<string, string>> = {ko: koJSON, ja: jaJSON};
const DESCRIPTION = 'Unique tunnel name';
const SERVED = 'Served by the instance and not a locale key.';

afterEach(async () => {
	cleanup();
	await i18n.changeLanguage('en');
});

describe('ParamBox text', () => {
	it.each(['ko', 'ja'])('a description the form writes is in %s', async lng => {
		await i18n.changeLanguage(lng);
		render(<ParamBox label="Name" value="t1" onChange={vi.fn()} param_desc={{type: 'string', description: DESCRIPTION}} />);
		expect(CATALOGUES[lng]).toHaveProperty([DESCRIPTION]);
		expect(screen.getByTitle(CATALOGUES[lng][DESCRIPTION])).toBeTruthy();
	});

	it.each(['ko', 'ja'])('the "Required" note is in %s', async lng => {
		await i18n.changeLanguage(lng);
		render(<ParamBox label="Name" value="" onChange={vi.fn()} param_desc={{type: 'string', required: true}} />);
		expect(screen.getByText(CATALOGUES[lng]['Required'])).toBeTruthy();
	});

	it('pin: a served description that is no key is shown as served', async () => {
		await i18n.changeLanguage('ko');
		render(<ParamBox label="Name" value="t1" onChange={vi.fn()} param_desc={{type: 'string', description: SERVED}} />);
		expect(screen.getByTitle(SERVED)).toBeTruthy();
	});
});
