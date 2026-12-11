//---------------------------------------------------------
// The breadcrumb names the page in the operator language
// (npm test src/components/menu/TopNavMenu.test.tsx)
//---------------------------------------------------------
import i18n from 'locales/i18n';
import {act, cleanup, render, screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import TopNavMenu from './TopNavMenu';

vi.mock('hooks/query/instanceHook', () => ({useInstanceName: () => 'gw-1'}));
vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => null}));
vi.mock('components/element/FlavorBadge', () => ({default: () => null}));

function renderMenu() {
	return render(
		<MemoryRouter>
			<TopNavMenu />
		</MemoryRouter>,
	);
}

function crumbs(): string[] {
	return [...document.querySelectorAll('#navigation a')].map(a => a.textContent ?? '');
}

beforeEach(() => {
	window.history.pushState({}, '', '/instance/traffic/fw?name=gw-1');
});

afterEach(async () => {
	cleanup();
	await i18n.changeLanguage('en');
});

describe('breadcrumb language', () => {
	it('names the page in Korean and in Japanese', async () => {
		await i18n.changeLanguage('ko');
		renderMenu();
		expect(crumbs()).toContain('방화벽');
		cleanup();
		await i18n.changeLanguage('ja');
		renderMenu();
		expect(crumbs()).toContain('ファイアウォール');
	});

	it('keeps the link target of the menu entry, which is looked up by its English name', async () => {
		await i18n.changeLanguage('ko');
		renderMenu();
		const firewall = [...document.querySelectorAll('#navigation a')].find(a => a.textContent === '방화벽');
		expect(firewall?.getAttribute('href')).toMatch(/\/fw\?name=gw-1$/);
	});

	it('follows a language change without being mounted again', async () => {
		renderMenu();
		expect(crumbs()).toContain('Firewall');
		await act(async () => {
			await i18n.changeLanguage('ko');
		});
		expect(crumbs()).toContain('방화벽');
	});

	it('shows the instance name as it is', async () => {
		await i18n.changeLanguage('ko');
		renderMenu();
		expect(screen.getByText('gw-1')).toBeTruthy();
	});
});
