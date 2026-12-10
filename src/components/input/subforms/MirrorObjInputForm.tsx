//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {Stack} from '@mui/material';
import ParamBox from 'components/element/ParamBox';
import {useInstanceFromURL} from 'hooks/instanceHook';
import {usePortAttr} from 'hooks/query/queryHooks';
import {t} from 'i18next';
import {useMemo, useState} from 'react';
import {IEnumItem} from 'types/global';
import {ITargetObject} from 'types/mirror';

//---------------------------------------------------------
// Functional Component
//---------------------------------------------------------
export default function TargetObjectInputForm(props: {value: ITargetObject; onChange: (data: ITargetObject) => void; params?: any}) {
	const {value, onChange, params} = props;

	// The spec: only port attachment has an implemented consumer; rule
	// attachment is not implemented end to end. Rule stays listed, disabled,
	// with that reason.
	const attachments: IEnumItem[] = [
		{id: 0, name: t('Port'), send_value: 1},
		{id: 1, name: t('Rule'), send_value: 0, disabled: true},
	];

	const inst = useInstanceFromURL();

	const {data: portData} = usePortAttr(inst);
	const ports = useMemo(
		() => portData?.map((port, index) => ({id: index, name: `${port.portName} (Port ${port.portNo})`, send_value: index, param: port.portName})) || [],
		[portData],
	);

	const rule_params = {...params?.mirrObjName};

	const [cur_port_index, set_cur_port_index] = useState(0);

	// Rule is disabled: only Port can be chosen.
	const handleChangeType = (newValue: number) => {
		if (newValue !== 1) return;
		if (ports.length > 0) onChange({attachment: 1, mirrObjName: ports[0].param});
		else onChange({...value, attachment: 1});
	};

	const handleChangePort = (newValue: number) => {
		set_cur_port_index(newValue);

		const cur_value: string = ports[newValue].param;
		onChange({attachment: 1, mirrObjName: cur_value});
	};

	return (
		<Stack spacing={2}>
		   <ParamBox
			   label={t('Attachment Type')}
			   value={value?.attachment ?? ''}
			   param_desc={{...params?.attachment, enum: attachments}}
			   onChange={handleChangeType}
			   helperText={t('Rule: not supported by the gateway. Attach the mirror to a port.')}
		   />
			   {Number(value.attachment) === 1 && <ParamBox label={t('Attached Port')} value={cur_port_index ?? 0} param_desc={{...rule_params, type: 'enum', enum: ports}} onChange={handleChangePort} />}
		</Stack>
	);
}
