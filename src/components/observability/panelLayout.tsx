//---------------------------------------------------------
// Shared panel chrome for observability surfaces
//---------------------------------------------------------
// Moved out of pages/observability/common.tsx when the keyset panel put an observability
// panel on a configuration page: a component must not have to import from
// pages/ to draw a panel. common.tsx re-exports both, so page code is
// unchanged.

import {Box, Paper, Typography} from '@mui/material';
import {ReactNode} from 'react';

export function PanelPaper({title, children, fillHeight = true}: {title: string; children: ReactNode; fillHeight?: boolean}) {
	return (
		<Paper elevation={0} sx={{border: '1px solid', borderColor: 'divider', p: 2, height: fillHeight ? '100%' : 'auto'}}>
			{/* h2 for the same reason as SubTitleBar: MUI maps `subtitle1` onto
			    <h6>, which would skip four levels below the page's h1. */}
			<Typography variant="subtitle1" component="h2" sx={{mb: 1.5, fontWeight: 600}}>
				{title}
			</Typography>
			{/* Wide content (tables) scrolls inside the panel; the page body
			    itself must never scroll horizontally on narrow viewports.
			    tabIndex: once it scrolls it must stay keyboard-reachable
			    (read-only tables have no focusable content of their own). */}
			<Box tabIndex={0} sx={{overflowX: 'auto'}}>{children}</Box>
		</Paper>
	);
}

export function StatRow({label, value}: {label: ReactNode; value: ReactNode}) {
	return (
		<Box
			sx={{
				display: 'flex',
				justifyContent: 'space-between',
				alignItems: 'baseline',
				py: 0.5
			}}>
			<Typography variant="body2" sx={{
				color: 'text.secondary'
			}}>
				{label}
			</Typography>
			<Typography variant="body1" sx={{fontVariantNumeric: 'tabular-nums'}}>
				{value}
			</Typography>
		</Box>
	);
}
