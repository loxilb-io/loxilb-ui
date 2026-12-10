//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import {Accordion, AccordionDetails, AccordionSummary, Tooltip, Typography} from '@mui/material';
import {ReactNode, useId} from 'react';

//---------------------------------------------------------
// Section header
//---------------------------------------------------------
// The Accordion copies `id` and `aria-controls` from its FIRST child onto the
// region it draws, so this header is that child and takes both as props. The
// tooltip stays on the summary button, which takes focus, so the hint also
// shows when the header is reached by keyboard. `describeChild` makes the hint
// the button's description; its name stays the visible title.
function SectionHeader(props: {id: string; 'aria-controls': string; title: string; tooltip?: string}) {
	const {id, 'aria-controls': ariaControls, title, tooltip} = props;

	return (
		// disableInteractive + leaveDelay=0: MUI v5 tooltips are interactive by
		// default, so without these the header's hover tooltip keeps pointer-events
		// and lingers, intercepting the click on the next section's summary. Mirrors
		// the ParamBox tooltip so section headers stay clickable.
		<Tooltip title={tooltip || ''} describeChild arrow placement="top" leaveDelay={0} disableInteractive>
			<AccordionSummary expandIcon={<ExpandMoreIcon />} aria-controls={ariaControls} id={id}>
				<Typography variant="subtitle2" color="textSecondary">
					{title}
				</Typography>
			</AccordionSummary>
		</Tooltip>
	);
}

//---------------------------------------------------------
// Component
//---------------------------------------------------------
export default function AccordionBox(props: {title: string; tooltip?: string; disabled?: boolean; children: ReactNode}) {
	const {title, tooltip, disabled, children} = props;
	const id = useId();

	return (
		<Accordion disabled={disabled} variant="outlined">
			<SectionHeader id={`${id}-header`} aria-controls={`${id}-content`} title={title} tooltip={tooltip} />

			<AccordionDetails>{children}</AccordionDetails>
		</Accordion>
	);
}
