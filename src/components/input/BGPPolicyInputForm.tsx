//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {Add} from '@mui/icons-material';
import {Button, Stack, Typography} from '@mui/material';
import ParamBox from 'components/element/ParamBox';
import SimpleButton from 'components/element/SimpleButton';
import HorizontalStack from 'components/layout/HorizontalStack';
import NewBox from 'components/layout/NewBox';
import useFormWithParams from 'hooks/inputFormHook';
import {t} from 'i18next';
import {useCallback, useRef, useState} from 'react';
import {EMMPTY_STATEMENT, IBgpPolicy, IStatement, Update} from 'types/bgp_policy';
import {IPostParamFieldDesc} from 'types/global';
import BGPActionForm from './subforms/BGPActionForm';
import ConditionSetForm from './subforms/BGPConditionForm';

//---------------------------------------------------------
// Component
//---------------------------------------------------------
export default function BGPPolicyInputForm(props: {onChange: (data: IBgpPolicy) => void}) {
	const {onChange} = props;

	const {form, params, handleObjectChange} = useFormWithParams<IBgpPolicy>('IBgpPolicy', onChange);

	const [is_open, set_is_open] = useState(false);

	const handleNameChange = useCallback((value: string | number) => handleObjectChange({name: value.toString()} as Partial<IBgpPolicy>), [handleObjectChange]);

	// Latest copy of the statements. Every statement write builds on it and
	// updates it: the editors' fields write from effects when they open, so
	// several writes can land before a re-render, and building on the
	// render-time statements kept only the last of them. Only this form
	// writes the statements. The form gets no initial statements and is
	// mounted fresh for each dialog (the page gives it a new key on every
	// open), so the copy starts empty; an edit dialog that passes existing
	// statements would have to seed or reset this copy.
	const statementsRef = useRef<IStatement[] | undefined>(undefined);
	const updateStatements = useCallback(
		(update: Update<IStatement[]>) => {
			const next = update(statementsRef.current ?? form?.statements ?? []);
			statementsRef.current = next;
			handleObjectChange({statements: next} as Partial<IBgpPolicy>);
		},
		[form, handleObjectChange],
	);

	const handleStatementChange = useCallback(
		(index: number, update: Update<IStatement>) => updateStatements(list => list.map((stmt, i) => (i === index ? update(stmt) : stmt))),
		[updateStatements],
	);

	const handleAddStatement = useCallback(() => {
		updateStatements(list => [...list, {...EMMPTY_STATEMENT, name: `Statement_${list.length + 1}`}]);
	}, [updateStatements]);

	const handleDeleteStatement = useCallback((index: number) => updateStatements(list => list.filter((_, i) => i !== index)), [updateStatements]);

	const handleClickEdit = () => set_is_open(!is_open);

	if (!form) return null;
	return (
		<NewBox item_name={t('BGP Policy')}>
			<ParamBox label={t('Policy Name')} value={form.name} onChange={handleNameChange} param_desc={params?.name} />

			<Stack
				spacing={2}
				sx={{
					width: '100%',
					maxHeight: '400px'
				}}>
				<Stack
					spacing={3}
					sx={{
						width: '100%',
						height: '100%',
						padding: '15px 5px',
						overflowY: 'auto'
					}}>
					<Typography variant="subtitle2" color="textSecondary">
						{t('Statements')}
					</Typography>

					{form.statements?.map((stmt, idx) => (
						<Stack key={idx}>
							<HorizontalStack>
								<ParamBox
									label={t('Statement Name')}
									value={stmt.name}
									onChange={val => handleStatementChange(idx, prev => ({...prev, name: val.toString()}))}
									param_desc={params?.statements?.items && ((params.statements.items as any).name as IPostParamFieldDesc)}
								/>

								<SimpleButton type="edit" onClick={handleClickEdit} />
								<SimpleButton type="delete" onClick={() => handleDeleteStatement(idx)} />
							</HorizontalStack>

							{is_open && (
								<Stack spacing={2} sx={{
									marginTop: '10px'
								}}>
									<ConditionSetForm
										value={stmt.conditions}
										onChange={update => handleStatementChange(idx, prev => ({...prev, conditions: update(prev.conditions)}))}
										params={params?.statements?.items && ((params.statements.items as any).conditions as IPostParamFieldDesc)}
									/>

									<BGPActionForm
										value={stmt.actions}
										onChange={update => handleStatementChange(idx, prev => ({...prev, actions: update(prev.actions)}))}
										params={params?.statements?.items && ((params.statements.items as any).actions as IPostParamFieldDesc)}
									/>
								</Stack>
							)}
						</Stack>
					))}

					<Stack direction="row" spacing={2} sx={{
						alignItems: 'center'
					}}>
						<Button
							variant="outlined"
							startIcon={<Add />}
							size="small"
							sx={{width: 'fit-content'}}
							onClick={handleAddStatement}
							disabled={form.statements?.some(stmt => !stmt.name?.trim())}
						>
							{t('Add')}
						</Button>
					</Stack>
				</Stack>
			</Stack>
		</NewBox>
	);
}
