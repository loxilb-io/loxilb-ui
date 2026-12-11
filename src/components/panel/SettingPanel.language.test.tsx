//---------------------------------------------------------
// The hints of the rule detail follow the operator's language.
//
// Each value on the rule detail carries an info mark whose hint is the
// mark's accessible name (an MUI tooltip with a string title names its
// child). A hint written as a plain English prop stays English in Korean
// and Japanese.
//---------------------------------------------------------
import i18n from 'locales/i18n';
import enJSON from 'locales/en.json';
import jaJSON from 'locales/ja.json';
import koJSON from 'locales/ko.json';
import {cleanup, render} from '@testing-library/react';
import {afterEach, describe, expect, it} from 'vitest';
import {IServiceArguments} from 'types/load_balancer';
import SettingsPanel from './SettingPanel';

const CATALOGUES: Record<string, Record<string, string>> = {ko: koJSON, ja: jaJSON};

const ALGORITHM_HINT = 'Value for load balance algorithm(0-rr, 1-hash, 2-priority, 3-persist, 4-lc, 5-n2, 6-n3, 8-chwbl, 0-default)';

function args(): IServiceArguments {
	return {name: 'r', externalIP: '192.0.2.10', inactiveTimeOut: 0, port: 8000, protocol: 'tcp', mode: 0};
}

/** The hint of every info mark on the panel. */
function hints(container: HTMLElement): string[] {
	return [...container.querySelectorAll('svg[data-testid="InfoOutlinedIcon"]')].map(icon => icon.getAttribute('aria-label') ?? '');
}

afterEach(async () => {
	cleanup();
	await i18n.changeLanguage('en');
});

describe('rule detail hints', () => {
	it.each(['ko', 'ja'])('are all in %s', async lng => {
		await i18n.changeLanguage(lng);
		const {container} = render(<SettingsPanel serviceArguments={args()} />);
		const shown = hints(container);
		expect(shown.length).toBeGreaterThan(20);
		const values = new Set(Object.values(CATALOGUES[lng]));
		// A hint is untranslated when it is not a value of the catalogue, or
		// when it is an English key whose translation differs from it.
		const english = shown.filter(hint => !values.has(hint) || (Object.hasOwn(enJSON, hint) && CATALOGUES[lng][hint] !== hint));
		expect(english).toEqual([]);
		expect(shown).toContain(CATALOGUES[lng][ALGORITHM_HINT]);
	});

	it('spell the algorithm hint correctly in English', () => {
		const {container} = render(<SettingsPanel serviceArguments={args()} />);
		expect(hints(container)).toContain(ALGORITHM_HINT);
		expect(hints(container).join('\n')).not.toMatch(/algorithim/);
	});
});
