//---------------------------------------------------------
// Footer links (npx vitest run src/components/layout/Footer.test.tsx)
//
// There are no privacy or terms documents to link to, so the footer offers
// no such links; the copyright link stays.
//---------------------------------------------------------
import 'locales/i18n';
import {cleanup, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it} from 'vitest';
import Footer from './Footer';

afterEach(cleanup);

describe.each(['light', 'dark'] as const)('footer, %s variant', variant => {
	it('offers no Privacy or Terms link', () => {
		render(<Footer variant={variant} />);
		expect(screen.queryByRole('link', {name: /privacy/i})).toBeNull();
		expect(screen.queryByRole('link', {name: /terms/i})).toBeNull();
	});

	it('keeps the copyright link', () => {
		render(<Footer variant={variant} />);
		expect(screen.getByRole('link', {name: '© NETLOX'}).getAttribute('href')).toBe('https://netlox.io');
	});
});
