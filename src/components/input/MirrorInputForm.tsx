//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import ParamBox from 'components/element/ParamBox';
import NewBox from 'components/layout/NewBox';
import useFormWithParams from 'hooks/inputFormHook';
import {useInstanceFromURL} from 'hooks/instanceHook';
import {usePortAttr} from 'hooks/query/queryHooks';
import {t} from 'i18next';
import {IMirrorAttribute} from 'types/mirror';
import MirrorInfoInputForm from './subforms/MirrorInfoInputForm';
import MirrorObjectInputForm from './subforms/MirrorObjInputForm';
import React from 'react';

//---------------------------------------------------------
// Functional Component
//---------------------------------------------------------
interface MirrorInputFormProps {
	onChange: (data: IMirrorAttribute & { isValid?: boolean; errors?: any }) => void;
	onValidation?: (isValid: boolean) => void;
}

export default function MirrorInputForm(props: MirrorInputFormProps) {
	const {onChange, onValidation} = props;
	const {form, params, handleChange, errors, isValid} = useFormWithParams<IMirrorAttribute>('IMirrorAttribute');

	// Only port attachment has an implemented consumer, so the target is Port
	// (1) with the first listed port whatever was seeded: the form hook seeds
	// the first value of the metadata enum, Rule (0). It is set here, after the
	// hook's own effects have synced its copy of the form. Set from inside a
	// subform, the next write of the other subform was built on the older copy
	// and the two undid each other without end. A port already chosen is kept.
	const inst = useInstanceFromURL();
	const {data: portData} = usePortAttr(inst);
	const firstPort = Array.isArray(portData) ? portData[0]?.portName : undefined;
	const target = form?.targetObject;
	React.useEffect(() => {
		if (!form) return;
		if (target?.attachment !== 1 || (!target?.mirrObjName && firstPort)) {
			handleChange('targetObject')({attachment: 1, mirrObjName: target?.mirrObjName || firstPort});
		}
	// eslint-disable-next-line react-hooks/exhaustive-deps -- fires on the target and the first port only
	}, [target?.attachment, target?.mirrObjName, firstPort]);

	// Notify parent of validation state and form data
	React.useEffect(() => {
		if (form) {
			// Custom validation: check if required fields have actual values
			// Note: port and mirrObjName will be set by subforms after type/attachment are set
			const hasBasicFields = 
				!!form.mirrorIdent && 
				form.mirrorIdent.trim() !== '' &&
				form.mirrorInfo?.type !== undefined &&
				form.targetObject?.attachment !== undefined;

			// Only validate port and mirrObjName if the basic fields are set
			// This allows subforms to initialize these values asynchronously
			const customIsValid = hasBasicFields && (
				// If type is set, port should eventually be set by MirrorInfoInputForm
				(form.mirrorInfo?.type !== undefined ? !!form.mirrorInfo?.port : true) &&
				// If attachment is set, mirrObjName should eventually be set by TargetObjectInputForm
				(form.targetObject?.attachment !== undefined ? !!form.targetObject?.mirrObjName : true)
			);

			onChange({ ...form, isValid: customIsValid, errors });
		}
		if (onValidation) {
			onValidation(isValid);
		}
	}, [form, isValid, errors, onChange, onValidation]);

   if (!form) return null;
   return (
	   <NewBox item_name={t('Mirror')}>
		   <ParamBox label={t('Mirror Identifier')} value={form?.mirrorIdent ?? ''} onChange={handleChange('mirrorIdent')} param_desc={params?.mirrorIdent} />
		   <MirrorInfoInputForm value={form?.mirrorInfo ?? {}} onChange={handleChange('mirrorInfo')} params={params?.mirrorInfo} />
		   <MirrorObjectInputForm value={form?.targetObject ?? {}} onChange={handleChange('targetObject')} params={params?.targetObject} />
	   </NewBox>
   );
}
