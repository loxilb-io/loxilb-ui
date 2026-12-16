//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {Box} from '@mui/material';
import SubTabs from 'components/element/SubTabs';
import BGPPolicyInputForm from 'components/input/BGPPolicyInputForm';
import DropDownMenu from 'components/menu/DropDownMenu';
import ErrorPopUp from 'components/modal/ErrorPopUp';
import BGPActionTable from 'components/table/networks/BGPActionTable';
import BGPConditionTable from 'components/table/networks/BGPConditionTable';
import {opErrorText} from 'connector/fetcher/opResultText';
import {request_create_bgp_policy_definition, request_delete_bgp_policy_definition} from 'connector/instance/bgp';
import {useInstanceFromURL} from 'hooks/instanceHook';
import {usePopUp} from 'hooks/popupHook';
import {useErrorPopup} from 'hooks/useErrorPopup';
import {useBGPPolicyDefs} from 'hooks/query/bgpHooks';
import {t} from 'i18next';
import {Fragment, useEffect, useMemo, useRef, useState} from 'react';
import {IBgpPolicy, IBgpPolicyInfo} from 'types/bgp_policy';
import {IActionSet} from 'types/bgp_policy_action';
import {IConditionSet} from 'types/bgp_policy_condition';
import {toPageState} from 'components/state/pageState';

//---------------------------------------------------------
// Functional Component
//---------------------------------------------------------
export default function BGPDefinitionPage() {
	const inst = useInstanceFromURL();

	const bgp_policy_query = useBGPPolicyDefs(inst);
	const {data, refetch} = bgp_policy_query; // IBgpPolicy[]
	// wire fields are optional in swagger; the policy views require them — narrow once here
	const def_info: IBgpPolicyInfo = {bgpPolicyAttr: (data ?? []) as IBgpPolicy[]};

	const [cur_tab_idx, set_cur_tab_idx] = useState(0);
	const [selected_rows, set_selected_rows] = useState<number[]>([]);
	const {openPopUp, enableYes} = usePopUp();
	const {errorPopup, showErrorPopup, closeErrorPopup} = useErrorPopup();

	const has_policies = def_info.bgpPolicyAttr.length > 0;
	const [cur_policy, set_cur_policy] = useState<IBgpPolicy | undefined>(has_policies ? def_info.bgpPolicyAttr[0] : undefined);

	const tabs = [t('Conditions'), t('Actions')];
	const policy_list: string[] = def_info.bgpPolicyAttr.map(policy => policy.name);

	useEffect(() => {
		set_selected_rows([]);
	}, [cur_tab_idx, cur_policy]);

	const condition_list: IConditionSet[] = useMemo(() => {
		return cur_policy?.statements.map(item => item.conditions) ?? [];
	}, [cur_policy]);

	const action_list: IActionSet[] = useMemo(() => {
		return cur_policy?.statements.map(item => item.actions) ?? [];
	}, [cur_policy]);

	const handleDelete = async () => {
		// The Conditions/Actions tables list the statements of the CURRENTLY
		// selected policy (cur_policy), so a selected row means "delete this
		// policy definition". The only delete API is per-policy-by-name, so we
		// remove cur_policy. (The old code indexed bgpPolicyAttr by the
		// statement-row index — deleting an unrelated policy.)
		if (!inst || !cur_policy || selected_rows.length === 0) return;

		const res = await request_delete_bgp_policy_definition(inst, cur_policy.name);
		if (res.status === 'confirmed') {
			openPopUp(t('Success'), t('Deleted "{{name}}" successfully.', {name: cur_policy.name}), t('OK'));
		} else {
			showErrorPopup(t('Failed to delete. {{error}}', {error: opErrorText(res)}), '');
			return;
		}
		set_selected_rows([]);
		set_cur_policy(undefined);
		refetch();
	};

	const instanceRef = useRef<IBgpPolicy | null>(null);
	const handleAdd = () => {
		if (!inst) return;

		const input_form = (
			<BGPPolicyInputForm
				key={Date.now()}
				onChange={data => {
					instanceRef.current = data;
					enableYes(!!data.name && data.name !== '');
				}}
			/>
		);

		openPopUp(
			'',
			input_form,
			t('Add'),
			t('Cancel'),
			async () => {
				if (!instanceRef.current) return;

				const res = await request_create_bgp_policy_definition(inst, instanceRef.current);
				if (res.status === 'confirmed') {
					openPopUp(t('Success'), t('Added successfully.'), t('OK'));
					set_selected_rows([]);
					refetch();
					return;
				}
				// A save that does not go through keeps the form as typed; one
				// with no answer also reads the list again.
				showErrorPopup(t('Failed to add. {{error}}', {error: opErrorText(res)}), '');
				if (res.status === 'unknown') void refetch();
				return 'keep-open';
			},
			true,
		);
	};

	return (
		<Fragment>
			<Box
				id="head-nav"
				sx={{
					display: 'flex',
					gap: '20px',
					marginBottom: '10px',
					alignItems: 'flex-end'
				}}>
				<DropDownMenu label={t('Policy Name')} item_list={policy_list} onMenuChange={(index: number) => set_cur_policy(def_info.bgpPolicyAttr[index])} />

				<SubTabs
					tabs={tabs}
					onChange={(index: number) => {
						set_cur_tab_idx(index);
						set_selected_rows([]);
					}}
				/>
			</Box>

			{cur_tab_idx === 0 && (
				<BGPConditionTable
					condition_list={condition_list}
					selected_rows={selected_rows}
					onChangeSelectedRows={set_selected_rows}
					onAdd={handleAdd}
					onDelete={handleDelete}
					state={toPageState(bgp_policy_query, {op: 'bgp_policy.list'})}
				/>
			)}
			{cur_tab_idx === 1 && (
				<BGPActionTable action_list={action_list} selected_rows={selected_rows} onChangeSelectedRows={set_selected_rows} onAdd={handleAdd} onDelete={handleDelete} state={toPageState(bgp_policy_query, {op: 'bgp_policy.list'})} />
			)}

			<ErrorPopUp isOpen={errorPopup.isOpen} onClose={closeErrorPopup} title={errorPopup.title} mainMessage={errorPopup.mainMessage} errorData={errorPopup.errorData} buttonText={t('OK')} />
		</Fragment>
	);
}
