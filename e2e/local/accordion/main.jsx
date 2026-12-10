// Two real form sections, stacked as in the LB rule form; no hooks, no server.
import React from 'react';
import {createRoot} from 'react-dom/client';
import AccordionBox from '../../../src/components/element/AccordionBox';
createRoot(document.getElementById('root')).render(
	<main style={{padding: '120px 24px 24px', width: 640}}>
		<AccordionBox title="First section" tooltip="Hint of the first section, long enough to span the header it sits on">
			<p>First body</p>
		</AccordionBox>
		<AccordionBox title="Second section" tooltip="Hint of the second section, long enough to span the header above it">
			<p>Second body</p>
		</AccordionBox>
	</main>,
);
