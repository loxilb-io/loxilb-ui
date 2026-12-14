//---------------------------------------------------------
// The hint of a form section follows the operator's language.
//
// A section header shows its hint as the header's tooltip; while closed, the
// MUI tooltip keeps it as the header's title. A hint written as a plain
// English prop stays English in Korean and Japanese.
//---------------------------------------------------------
import i18n from 'locales/i18n';
import jaJSON from 'locales/ja.json';
import koJSON from 'locales/ko.json';
import {cleanup, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it} from 'vitest';
import {IServiceArguments} from 'types/load_balancer';
import HealthCheckForm from './HealthCheckForm';

const CATALOGUES: Record<string, Record<string, string>> = {ko: koJSON, ja: jaJSON};

const HINT = "If monitor is enabled, you do not need to configure this. Configure health check settings manually for the load balancer to monitor the status of its endpoints.";

afterEach(async () => {
	cleanup();
	await i18n.changeLanguage('en');
});

/** The header button of the section titled `title`. */
function header(title: string): HTMLElement {
	const node = screen.getByText(title).closest('[aria-controls]');
	if (!(node instanceof HTMLElement)) throw new Error(`no section header for ${title}`);
	return node;
}

describe('health check section hint', () => {
	it.each(['ko', 'ja'])('is in %s', async lng => {
		await i18n.changeLanguage(lng);
		render(<HealthCheckForm value={{probetype: ''} as IServiceArguments} onChange={() => {}} params={{}} />);
		expect(CATALOGUES[lng]).toHaveProperty([HINT]);
		expect(header(CATALOGUES[lng]['Health Check']).getAttribute('title')).toBe(CATALOGUES[lng][HINT]);
	});

	it('stays the English text in English', () => {
		render(<HealthCheckForm value={{probetype: ''} as IServiceArguments} onChange={() => {}} params={{}} />);
		expect(header('Health Check').getAttribute('title')).toBe(HINT);
	});
});
