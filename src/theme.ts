import {ThemeOptions} from '@mui/material';
import type {} from '@mui/x-data-grid/themeAugmentation';

//---------------------------------------------------------
// Design tokens
//---------------------------------------------------------
// Font files are self-hosted npm packages, loaded once in index.tsx.
// Pretendard covers the `ko` locale glyphs Inter lacks; both are variable
// fonts so every weight ships in one file.
export const FONT_SANS = `'Inter Variable', 'Pretendard Variable', 'Roboto', 'Helvetica', 'Arial', sans-serif`;
// For IPs, MACs, CIDRs, IDs and counters — anywhere digit alignment matters.
export const FONT_MONO = `'JetBrains Mono', 'SFMono-Regular', 'Menlo', 'Consolas', monospace`;

// Micro-interaction tokens: one duration/easing pair app-wide so hover and
// focus feedback feels uniform. Interactive-state changes ease over ~180ms;
// prefers-reduced-motion (below) collapses everything to instant.
const EASE = 'cubic-bezier(0.4, 0, 0.2, 1)';
const HOVER_TRANSITION = `background-color 180ms ${EASE}, color 180ms ${EASE}, border-color 180ms ${EASE}, box-shadow 180ms ${EASE}`;
// Keyboard focus ring: primary.light with a 2px offset clears the 3:1
// non-text contrast requirement on both white and the gray app background.
// Exported for surfaces the theme can't reach (e.g. DataGrid cell overrides).
export const FOCUS_RING = {outline: '2px solid #164E77', outlineOffset: '2px'};

//---------------------------------------------------------
// Theme
//---------------------------------------------------------
export const theme_config: ThemeOptions = {
	shape: {
		borderRadius: 10,
	},

	palette: {
		mode: 'light',
		// The two brand hexes (navy/orange main) are fixed by product decision —
		// never tune them; the light/dark entries are hover/active derivatives.
		// Consequence: `secondary.main` only reaches 3.18:1 on white, so it is
		// usable for large text (>=24px, or >=19px bold), icons and fills, but
		// NEVER for normal-size text. Reach for `secondary.dark` (4.5:1) there.
		primary: {
			main: '#113351',
			light: '#164E77',
			dark: '#0B2032',
		},
		secondary: {
			main: '#D27B24',
			// Hover/active fill under `contrastText`. It goes UP, not down: the
			// label on an orange fill is dark (see below), so brightening raises
			// its contrast (6.54:1) where darkening would sink it.
			light: '#DD932C',
			// Brand orange at normal-text weight — AA on both surfaces. Nothing
			// outside this file reads it directly; the MuiButton variants below
			// are what route unfilled brand buttons to it.
			dark: '#B6551C',
			// MUI would derive white here (its threshold is 3:1, and white on the
			// brand orange is only 3.18:1) — which fails AA for button, chip and
			// badge labels. Brand navy instead: 5.21:1, and the two brand hexes
			// end up reinforcing each other rather than pulling in a third color.
			contrastText: '#0B2032',
		},
		// Semantic status colors. Each is dark enough to clear WCAG AA for
		// NORMAL-size text (4.5:1) against BOTH surfaces the app paints on —
		// `background.paper` and the grayer `background.default` — because
		// they are used as body2/caption text (log levels, outlined button
		// labels, inline warnings), not only as large figures. theme.test.ts
		// pins those ratios; re-check it before retuning any of them.
		success: {main: '#1C8339'},
		warning: {main: '#A56200'},
		error: {main: '#C62828'},
		info: {main: '#0E6BA8'},
		background: {
			default: '#F6F8FA',
			paper: '#FFFFFF',
		},
		// The data grid paints its column header from here; without it the
		// header takes the grid's white base and loses its band.
		DataGrid: {
			headerBg: '#F6F8FA',
		},
		divider: '#E4E9EF',
		text: {
			primary: '#1B2733',
			secondary: '#5A6B7D',
		},
	},

	typography: {
		fontFamily: FONT_SANS,
		h1: {
			fontWeight: 300,
		},
		h4: {
			fontWeight: 600,
			// Metric hero numbers must not jitter as digits change.
			fontVariantNumeric: 'tabular-nums',
		},
		h5: {
			fontWeight: 600,
		},
		h6: {
			fontWeight: 600,
		},
		subtitle1: {
			fontWeight: 600,
		},
		subtitle2: {
			fontWeight: 600,
		},
		body1: {
			lineHeight: '150%',
		},
		body2: {
			lineHeight: '150%',
		},
		button: {
			fontWeight: 600,
			textTransform: 'none',
		},
	},

	components: {
		// ⚠️⚠️ `subtitle1`/`subtitle2` ARE NOT HEADINGS, and MUI's default
		// variantMapping says they are: it renders both as <h6>. Every card
		// subtitle, stat label, menu entry and version string reached for them
		// as a SIZE and silently entered the document outline as a heading —
		// the footer's "v.0.9.8.9", an instance name, a "Sel" column label and
		// a "Requests dropped" stat were each reported by axe as an invalid
		// heading level, and they are only the ones that happened to be on
		// screen during the route pass.
		//
		// Remapping once here fixes the whole class, including pages the axe
		// pass does not visit and pages not yet written — the same reasoning
		// the color-contrast burn-down used. A site that genuinely wants a
		// heading now has to say so with `component="h2"`, which is the point:
		// the visual variant and the semantic level are separate decisions and
		// should not be made by one prop.
		//
		// `p` rather than `span`: both variants were block-level as <h6>, and
		// MUI's Typography root zeroes margins, so nothing moves on screen.
		MuiTypography: {
			defaultProps: {
				variantMapping: {subtitle1: 'p', subtitle2: 'p'},
			},
		},
		MuiCssBaseline: {
			styleOverrides: {
				a: {textDecorationLine: 'none'},
				'a:focus-visible': {...FOCUS_RING, borderRadius: '4px'},
				'code, kbd, pre, samp': {fontFamily: FONT_MONO},
				// Vestibular-safety kill switch: users who ask the OS for reduced
				// motion get instant state changes instead of eased ones.
				'@media (prefers-reduced-motion: reduce)': {
					'*, *::before, *::after': {
						animationDuration: '0.01ms !important',
						animationIterationCount: '1 !important',
						transitionDuration: '0.01ms !important',
					},
				},
			},
		},
		// One focus treatment for every ButtonBase descendant (buttons, icon
		// buttons, tabs, menu/list items, checkboxes) — keyboard users get the
		// same ring everywhere instead of MUI's per-component defaults.
		MuiButtonBase: {
			styleOverrides: {
				root: {
					'&.Mui-focusVisible': FOCUS_RING,
				},
			},
		},
		MuiButton: {
			styleOverrides: {
				root: {
					cursor: 'pointer',
					userSelect: 'none',
					minWidth: 0,
					borderRadius: 8,
					transition: HOVER_TRANSITION,
				},
			},
			defaultProps: {
				disableElevation: true,
			},
			variants: [
				{
					// Unfilled buttons paint their label in `main`. For the brand
					// orange that is 3.18:1 — fine for the border, too weak for the
					// label. `dark` is the same hue at 4.5:1, so the button still
					// reads as the brand accent while the text clears AA. The border
					// keeps `main`: it only owes 3:1 (SC 1.4.11).
					props: {color: 'secondary', variant: 'outlined'},
					style: ({theme}: any) => ({color: theme.palette.secondary.dark}),
				},
				{
					props: {color: 'secondary', variant: 'text'},
					style: ({theme}: any) => ({color: theme.palette.secondary.dark}),
				},
				{
					// MUI hovers a contained button toward `dark`. With a dark label
					// that inverts the intent — navy on `dark` is 3.68:1 — so the
					// brand button brightens instead.
					props: {color: 'secondary', variant: 'contained'},
					style: ({theme}: any) => ({'&:hover': {backgroundColor: theme.palette.secondary.light}}),
				},
			],
		},
		MuiIconButton: {
			styleOverrides: {
				root: {transition: HOVER_TRANSITION},
			},
		},
		MuiListItemButton: {
			styleOverrides: {
				root: {transition: HOVER_TRANSITION},
			},
		},
		MuiTab: {
			styleOverrides: {
				root: {
					textTransform: 'none',
					fontWeight: 500,
				},
			},
		},
		MuiPaper: {
			styleOverrides: {
				rounded: {borderRadius: 12},
			},
		},
		MuiChip: {
			styleOverrides: {
				root: {fontWeight: 500},
			},
		},
		MuiTooltip: {
			styleOverrides: {
				tooltip: {fontSize: '0.75rem'},
			},
		},
	},
};

// Categorical chart palette harmonized with the brand: steel navy leads
// (primary series), brand orange second, then muted green/violet/red that
// stay distinguishable next to each other on white cards.
export const chart_color = ['#1F5C8B', '#D27B24', '#2E8B6E', '#7A5FA5', '#B0455A'];
