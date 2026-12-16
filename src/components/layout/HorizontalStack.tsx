//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {Stack} from '@mui/material';
import {ReactNode} from 'react';

//---------------------------------------------------------
// Functional Component
//---------------------------------------------------------
export default function HorizontalStack(props: {align?: 'flex-start' | 'center' | 'space-between'; children?: ReactNode}) {
	const {align, children} = props;

	return (
		<Stack
			direction="row"
			spacing={2}
			sx={{
				width: '100%',
				justifyContent: align ?? 'space-between'
			}}>
			{children}
		</Stack>
	);
}
