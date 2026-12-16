//---------------------------------------------------------
// Footer links (npx vitest run src/components/layout/Footer.test.tsx)
//
// There are no privacy or terms documents to link to, so the footer offers
// no such links; the copyright link stays.
//---------------------------------------------------------
import 'locales/i18n';
import {cleanup, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it} from 'vitest';
import {createTheme, ThemeProvider} from '@mui/material';
import {theme_config} from 'theme';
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

// The bar's background and border are style values. Given to Box as props they
// would reach the DOM as attributes and paint nothing.
const theme = createTheme(theme_config);

/** The value the browser resolves for one colour property, normalised the same way as the footer's. */
function resolved(property: 'backgroundColor' | 'borderTopColor', css: string): string {
	const probe = document.createElement('span');
	probe.style[property] = css;
	document.body.appendChild(probe);
	const value = getComputedStyle(probe)[property];
	probe.remove();
	return value;
}

function paintedFooter(variant: 'light' | 'dark') {
	render(
		<ThemeProvider theme={theme}>
			<Footer variant={variant} />
		</ThemeProvider>,
	);
	return getComputedStyle(document.getElementById('footer')!);
}

describe('footer bar paint', () => {
	it('paints the light bar on the paper colour with a divider line on top', () => {
		const style = paintedFooter('light');
		expect(style.backgroundColor).toBe(resolved('backgroundColor', theme.palette.background.paper));
		expect(style.borderTopStyle).toBe('solid');
		expect(style.borderTopColor).toBe(resolved('borderTopColor', theme.palette.divider));
	});

	it('paints the dark bar black', () => {
		expect(paintedFooter('dark').backgroundColor).toBe(resolved('backgroundColor', 'black'));
	});
});
