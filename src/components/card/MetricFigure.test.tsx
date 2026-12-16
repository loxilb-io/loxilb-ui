//---------------------------------------------------------
// MetricFigure paints the colour its caller names
//---------------------------------------------------------
// Callers pass theme paths such as 'error.main' as well as palette keys such
// as 'primary'. Typography's own `color` prop paints only palette keys, so a
// path given to it is dropped without a type error and the figure falls back
// to the default text colour.
import 'locales/i18n';
import {afterEach, describe, expect, it} from 'vitest';
import {cleanup, render, screen} from '@testing-library/react';
import {createTheme, ThemeProvider} from '@mui/material';
import {theme_config} from 'theme';
import MetricFigure from './MetricFigure';

afterEach(cleanup);

const theme = createTheme(theme_config);

/** The colour the browser resolves for `css`, normalised the same way as the figure's. */
function resolved(css: string): string {
	const probe = document.createElement('span');
	probe.style.color = css;
	document.body.appendChild(probe);
	const value = getComputedStyle(probe).color;
	probe.remove();
	return value;
}

function renderFigure(color: string) {
	render(
		<ThemeProvider theme={theme}>
			<MetricFigure value={7} label="Unhealthy" color={color} />
		</ThemeProvider>,
	);
	return getComputedStyle(screen.getByText('7')).color;
}

describe('MetricFigure colour', () => {
	it('paints a theme path such as error.main', () => {
		expect(renderFigure('error.main')).toBe(resolved(theme.palette.error.main));
	});

	it('paints a palette key such as primary with its main shade', () => {
		expect(renderFigure('primary')).toBe(resolved(theme.palette.primary.main));
	});
});
