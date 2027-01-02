//---------------------------------------------------------
// The error dialog labels its code and details in the operator language
// (npm test src/components/modal/ErrorPopUp.test.tsx)
//---------------------------------------------------------
import i18n from 'locales/i18n';
import {cleanup, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it} from 'vitest';
import ErrorPopUp from './ErrorPopUp';

const ERROR = {message: 'rule exists', code: 409, details: 'name: a:b'};

function renderPopUp() {
	render(<ErrorPopUp isOpen onClose={() => {}} title="t" mainMessage="m" errorData={ERROR} />);
}

afterEach(async () => {
	cleanup();
	await i18n.changeLanguage('en');
});

describe('error code and details labels', () => {
	it('are English in English', () => {
		renderPopUp();
		expect(screen.getByText('Error Code: 409')).toBeTruthy();
		expect(screen.getByText('Details: name: a:b')).toBeTruthy();
	});

	it('are Korean in Korean, and the server text is shown as sent', async () => {
		await i18n.changeLanguage('ko');
		renderPopUp();
		expect(screen.getByText('오류 코드: 409')).toBeTruthy();
		expect(screen.getByText('세부 정보: name: a:b')).toBeTruthy();
	});
});

describe('details line', () => {
	it('breaks a word that has no break opportunity', () => {
		const details = 'a'.repeat(255);
		render(<ErrorPopUp isOpen onClose={() => {}} title="t" mainMessage="m" errorData={{...ERROR, details}} />);
		expect(screen.getByText(`Details: ${details}`).style.overflowWrap).toBe('anywhere');
	});
});
