//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {Alert, Stack} from '@mui/material';
import LBEndpointTable from 'components/table/traffic/LBEndpointTable';
import {t} from 'i18next';
import {useState} from 'react';
import {IEndpoint} from 'types/load_balancer';

//---------------------------------------------------------
// Functional Component
//---------------------------------------------------------
/** `noEndpointStatus`: what the rule answers with no endpoints, as the gateway reports it. */
export default function EndpointsPanel(props: {endpoints: IEndpoint[]; noEndpointStatus?: number}) {
	const {endpoints, noEndpointStatus} = props;

	const [selected_rows, set_selected_rows] = useState<number[]>([]);

	const empty = (endpoints ?? []).length === 0;
	return (
		<Stack spacing={1}>
			{empty && (
				<Alert severity="info">
					{noEndpointStatus !== undefined
						? t('This rule has no endpoints. It answers each request with {{status}} and passes none to another rule.', {status: noEndpointStatus})
						: t('This rule has no endpoints.')}
				</Alert>
			)}
			<LBEndpointTable data={endpoints} selected_rows={selected_rows} onChangeSelectedRows={set_selected_rows} />
		</Stack>
	);
}
