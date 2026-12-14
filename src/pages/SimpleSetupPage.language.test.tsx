//---------------------------------------------------------
// The first-login setup page refuses in the operator's language: its own
// checks and the fallback the credentials request returns.
//---------------------------------------------------------
import i18n from 'locales/i18n';
import koJSON from 'locales/ko.json';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import SimpleSetupPage from './SimpleSetupPage';

const KO: Record<string, string> = koJSON;

// A 200 answer without a body: the request returns its own fallback text.
vi.mock('connector/fetcher/fetcher_oam', async importOriginal => ({
	...(await importOriginal<typeof import('connector/fetcher/fetcher_oam')>()),
	POST_OAM: async () => ({code: 200, data: undefined}),
}));

vi.mock('hooks/popupHook', () => ({usePopUp: () => ({openPopUp: () => undefined})}));

afterEach(async () => {
	cleanup();
	await i18n.changeLanguage('en');
});

function submit(container: HTMLElement, newPassword: string) {
	const [current, next, confirm] = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="password"]'));
	const username = container.querySelector<HTMLInputElement>('input[type="text"]:not([disabled])')!;
	const email = container.querySelector<HTMLInputElement>('input[type="email"]')!;
	fireEvent.change(current, {target: {value: 'Old-admin9'}});
	fireEvent.change(username, {target: {value: 'operator'}});
	fireEvent.change(next, {target: {value: newPassword}});
	fireEvent.change(confirm, {target: {value: newPassword}});
	fireEvent.change(email, {target: {value: 'operator@example.com'}});
	fireEvent.submit(container.querySelector('form')!);
}

describe('SimpleSetupPage — refusals in ko', () => {
	it('shows a password rule of its own check in ko', async () => {
		const KEY = 'Password must be at least 9 characters long';
		await i18n.changeLanguage('ko');
		const {container} = render(<SimpleSetupPage />);
		submit(container, 'Ab1!');
		expect(KO).toHaveProperty([KEY]);
		expect(await screen.findByText(KO[KEY])).toBeTruthy();
	});

	it('shows the fallback of the credentials request in ko', async () => {
		const KEY = 'Empty response from server';
		await i18n.changeLanguage('ko');
		const {container} = render(<SimpleSetupPage />);
		submit(container, 'Gx7!kq2Pw');
		expect(KO).toHaveProperty([KEY]);
		expect(await screen.findByText(KO[KEY])).toBeTruthy();
	});
});
