//---------------------------------------------------------
// The user form says why it refuses a username or a password in the
// operator's language.
//---------------------------------------------------------
import i18n from 'locales/i18n';
import jaJSON from 'locales/ja.json';
import koJSON from 'locales/ko.json';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {IUser} from 'types/oam';
import UserEditForm from './UserEditForm';

const CATALOGUES: Record<string, Record<string, string>> = {ko: koJSON, ja: jaJSON};
const SHORT_NAME = 'Username must be at least 3 characters long';
const SHORT_PASSWORD = 'Password must be at least 9 characters long';

afterEach(async () => {
	cleanup();
	await i18n.changeLanguage('en');
});

describe('user form refusals', () => {
	it.each(['ko', 'ja'])('a username refusal is in %s', async lng => {
		await i18n.changeLanguage(lng);
		render(<UserEditForm user={{id: 1, username: 'ab', email: 'ab@example.com', password: '', role: 'viewer'} as IUser} onChange={vi.fn()} />);
		expect(CATALOGUES[lng]).toHaveProperty([SHORT_NAME]);
		expect(screen.getByText(CATALOGUES[lng][SHORT_NAME])).toBeTruthy();
	});

	it.each(['ko', 'ja'])('a password refusal is in %s', async lng => {
		await i18n.changeLanguage(lng);
		const {container} = render(<UserEditForm mode="create" onChange={vi.fn()} />);
		const password = container.querySelector('input[type="password"]');
		if (!(password instanceof HTMLInputElement)) throw new Error('no password field');
		fireEvent.change(password, {target: {value: 'Ab1!'}});
		expect(CATALOGUES[lng]).toHaveProperty([SHORT_PASSWORD]);
		expect(screen.getByText(CATALOGUES[lng][SHORT_PASSWORD])).toBeTruthy();
	});
});
