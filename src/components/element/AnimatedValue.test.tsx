//---------------------------------------------------------
// AnimatedValue paints the colour its caller names
//---------------------------------------------------------
// Critical and warning metric values arrive with a theme path such as
// 'error.main'. Typography's own `color` prop paints only palette keys and drops
// a path without a type error, so the value would show in the default text
// colour. The caller's own sx must still apply.
import {afterEach, describe, expect, it} from 'vitest';
import {cleanup, render, screen} from '@testing-library/react';
import {createTheme, ThemeProvider} from '@mui/material';
import {theme_config} from 'theme';
import AnimatedValue from './AnimatedValue';

afterEach(cleanup);

const theme = createTheme(theme_config);

/** The colour the browser resolves for `css`, normalised the same way as the value's. */
function resolved(css: string): string {
	const probe = document.createElement('span');
	probe.style.color = css;
	document.body.appendChild(probe);
	const value = getComputedStyle(probe).color;
	probe.remove();
	return value;
}

function paintedValue(color: string) {
	render(
		<ThemeProvider theme={theme}>
			<AnimatedValue component="p" variant="h4" color={color} sx={{cursor: 'help'}} value="42" />
		</ThemeProvider>,
	);
	return getComputedStyle(screen.getByText('42').closest('p')!);
}

describe('AnimatedValue colour', () => {
	it('paints a theme path such as error.main and keeps the caller sx', () => {
		const style = paintedValue('error.main');
		expect(style.color).toBe(resolved(theme.palette.error.main));
		expect(style.cursor).toBe('help');
	});

	it('paints warning.main', () => {
		expect(paintedValue('warning.main').color).toBe(resolved(theme.palette.warning.main));
	});
});
