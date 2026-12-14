//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {Alert} from '@mui/material';
import {isValidIPAddress} from 'common';
import ParamBox from 'components/element/ParamBox';
import NewBox from 'components/layout/NewBox';
import {t} from 'i18next';
import {useState} from 'react';

//---------------------------------------------------------
// Functional Component
//---------------------------------------------------------

export default function VxlanPeerInputForm(props: {value: string; onChange: (peerIP: string) => void}) {
	const {value, onChange} = props;
	// The shared dialog does not send new props to the form it shows, so the
	// warning follows what is typed, not `value`.
	const [typed, setTyped] = useState(value);

	// The gateway parses the peer IP without rejecting a malformed one — a
	// garbage address would be programmed as a zero-IP FDB entry, so it must
	// not leave the form.
	const malformed = !!typed && !isValidIPAddress(typed.trim());

	return (
		<NewBox item_name={t('VxLAN Peer')}>
			<ParamBox
				label={t('Peer IP')}
				value={value}
				onChange={peerIP => {
					setTyped(peerIP);
					onChange(peerIP);
				}}
				param_desc={{type: 'ipaddress'}}
			/>
			{malformed && (
				<Alert severity="warning">{t('Peer IP must be a valid IP address.')}</Alert>
			)}
		</NewBox>
	);
}
