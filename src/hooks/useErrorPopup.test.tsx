//---------------------------------------------------------
// The error headline names the resource in the operator's language.
//
// Pages pass the resource as an English noun ('load balancer rule'); the
// hook puts it into a translated sentence. Without its own translation the
// noun stays English inside a Korean or Japanese sentence.
//---------------------------------------------------------
import i18n from 'locales/i18n';
import enJSON from 'locales/en.json';
import jaJSON from 'locales/ja.json';
import koJSON from 'locales/ko.json';
import {act, renderHook} from '@testing-library/react';
import {afterEach, describe, expect, it} from 'vitest';
import {useErrorPopup} from './useErrorPopup';

const CATALOGUES: Record<string, Record<string, string>> = {en: enJSON, ko: koJSON, ja: jaJSON};

const HELPERS = [
	['showAddError', 'Failed to add {{resourceType}}.'],
	['showCreateError', 'Failed to create {{resourceType}}.'],
	['showUpdateError', 'Failed to update {{resourceType}}.'],
	['showDeleteError', 'Failed to delete {{resourceType}}.'],
] as const;

/** The headline as the catalogue of `lng` writes it, with the resource name translated too. */
function expected(lng: string, template: string, resource: string): string {
	const catalogue = CATALOGUES[lng];
	expect(catalogue, `${lng} has the sentence`).toHaveProperty([template]);
	expect(catalogue, `${lng} has the resource name`).toHaveProperty([resource]);
	return catalogue[template].replace('{{resourceType}}', catalogue[resource]);
}

afterEach(async () => {
	await i18n.changeLanguage('en');
});

describe('error headline of a failed write', () => {
	it.each(['ko', 'ja'])('names the resource in %s with every helper', async lng => {
		await i18n.changeLanguage(lng);
		const {result} = renderHook(() => useErrorPopup());
		for (const [helper, template] of HELPERS) {
			act(() => result.current[helper]('load balancer rule', null));
			expect(result.current.errorPopup.mainMessage).toBe(expected(lng, template, 'load balancer rule'));
			expect(result.current.errorPopup.mainMessage).not.toMatch(/load balancer rule/);
		}
	});

	it('keeps the English sentence and noun in English', () => {
		const {result} = renderHook(() => useErrorPopup());
		act(() => result.current.showAddError('JWT auth profile', null));
		expect(result.current.errorPopup.mainMessage).toBe('Failed to add JWT auth profile.');
	});
});
