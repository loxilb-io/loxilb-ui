import {useReconcileReporter} from 'hooks/query/reconcileReport';
import {fromQueryRefetch} from 'hooks/query/reconcile';
import {firewallIdentity, firewallRowId, firewallApplied, firewallsAbsent} from 'types/firewall_policy';
//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {Stack, RadioGroup, FormControlLabel, Radio, Grid2} from '@mui/material';
import protocols from 'assets/json/protocols.json';
// import SingleTextBox from 'components/element/SingleTextBox';
import SingleTextBox from 'components/element/SingleTextBox';
import ValueBunch from 'components/element/ValueBunch';
import FirewallInputForm from 'components/input/FirewallInputForm';
import LowerSection from 'components/layout/LowerSection';
import SubTitlePannel from 'components/layout/SubTitlePannel';
import ErrorPopUp from 'components/modal/ErrorPopUp';
import FirewallTable from 'components/table/traffic/FirewallTable';
import {opErrorText} from 'connector/fetcher/opResultText';
import {request_create_firewall_rule, request_delete_all_firewall_rules} from 'connector/instance/firewall';
import {useInstanceFromURL} from 'hooks/instanceHook';
import {usePopUp} from 'hooks/popupHook';
import {useFirewallRules} from 'hooks/query/queryHooks';
import {useErrorPopup} from 'hooks/useErrorPopup';
import {t} from 'i18next';
import {Fragment, useRef, useState} from 'react';
import React from 'react';
import {IFirewallRule, IFirewallRules} from 'types/firewall';
import {IEnumItem} from 'types/global';
import {toPageState} from 'components/state/pageState';

const protocol_list: IEnumItem[] = protocols;

//---------------------------------------------------------
// Functional Component
//---------------------------------------------------------
function OptionPannel(props: {rule: IFirewallRule}) {
	const {rule} = props;
	const {ruleArguments, opts} = rule;

	const protocol_id: number = ruleArguments.protocol;
	const protocol_name = protocol_list.find(p => p.id === protocol_id)?.name || 'Unknown';

	return (
		<SubTitlePannel title={t('Details')} sub_title={''}>
			<Stack spacing={2}>
				<ValueBunch name={t('Rule Arguments')}>
					<Grid2 container spacing={2}>
						<SingleTextBox label={t('Port Name')} value={ruleArguments.portName || ''} />
						<SingleTextBox label={t('Source IP')} value={ruleArguments.sourceIP || ''} />
						<SingleTextBox label={t('Destination IP')} value={ruleArguments.destinationIP || ''} />
					<SingleTextBox label={t('Min Source Port')} value={ruleArguments.minSourcePort != null ? ruleArguments.minSourcePort.toString() : ''} />
					<SingleTextBox label={t('Max Source Port')} value={ruleArguments.maxSourcePort != null ? ruleArguments.maxSourcePort.toString() : ''} />
					<SingleTextBox label={t('Min Destination Port')} value={ruleArguments.minDestinationPort != null ? ruleArguments.minDestinationPort.toString() : ''} />
					<SingleTextBox label={t('Max Destination Port')} value={ruleArguments.maxDestinationPort != null ? ruleArguments.maxDestinationPort.toString() : ''} />
					<SingleTextBox label={t('Protocol')} value={protocol_name} />
					<SingleTextBox label={t('Preference')} value={ruleArguments.preference != null ? ruleArguments.preference.toString() : ''} tooltip={t('Rule ordering preference. Verify effective precedence for the target dataplane.')} />
					</Grid2>
				</ValueBunch>

				<ValueBunch name={t('Traffic Action')}>
					<RadioGroup row name="traffic-action" value={(() => {
					  if (opts.allow) return 'allow';
					  if (opts.drop) return 'drop';
					  if (opts.trap) return 'trap';
					  if (opts.redirect) return 'redirect';
					  return '';
					})()}>
						<FormControlLabel value="allow" control={<Radio disabled sx={{color: 'black', '&.Mui-checked': {color: 'black'}}} />} label={t('Allow')} sx={{color: 'black', '& .MuiFormControlLabel-label': {color: 'black'}}} />
						<FormControlLabel value="drop" control={<Radio disabled sx={{color: 'black', '&.Mui-checked': {color: 'black'}}} />} label={t('Drop')} sx={{color: 'black', '& .MuiFormControlLabel-label': {color: 'black'}}} />
						<FormControlLabel value="trap" control={<Radio disabled sx={{color: 'black', '&.Mui-checked': {color: 'black'}}} />} label={t('Trap')} sx={{color: 'black', '& .MuiFormControlLabel-label': {color: 'black'}}} />
						<FormControlLabel value="redirect" control={<Radio disabled sx={{color: 'black', '&.Mui-checked': {color: 'black'}}} />} label={t('Redirect')} sx={{color: 'black', '& .MuiFormControlLabel-label': {color: 'black'}}} />
					</RadioGroup>
				</ValueBunch>

				<ValueBunch name={t('Options')}>
					<Grid2 container spacing={2}>
						<SingleTextBox label={t('FW Mark')} value={opts.fwMark != null ? opts.fwMark.toString() : ''} tooltip={t('Set a fw mark for any matching LB rule')}/>
						<SingleTextBox label={t('On Default')} value={opts.onDefault != null ? opts.onDefault.toString() : 'false'} />
						<SingleTextBox label={t('Record')} value={opts.record != null ? opts.record.toString() : 'false'} tooltip={t('Record or dump for matching rule')}/>
						<SingleTextBox label={t('Counter')} value={opts.counter || ''} tooltip={t('Packet:Byte counter for the rule')}/>
					</Grid2>
				</ValueBunch>

				<ValueBunch name={t('SNAT Options')}>
					<Grid2 container spacing={2}>
						<SingleTextBox label={t('Do SNAT')} value={opts.doSnat != null ? opts.doSnat.toString() : 'false'} />
						<SingleTextBox label={t('To IP')} value={opts.toIP || ''} />
						<SingleTextBox label={t('To Port')} value={opts.toPort != null ? opts.toPort.toString() : ''} />
					</Grid2>
				</ValueBunch>

				<ValueBunch name={t('Redirect Options')}>
					<Grid2 container spacing={2}>
						<SingleTextBox label={t('Redirect Port Name')} value={opts.redirectPortName || ''} />
					</Grid2>
				</ValueBunch>
			</Stack>
		</SubTitlePannel>
	);
}

export default function FirewallPage() {
	const inst = useInstanceFromURL();
	const {report, reconcile} = useReconcileReporter();

	const firewall_query = useFirewallRules(inst);
	const {data, refetch} = firewall_query;
	const fw_info: IFirewallRules = {fwAttr: data ?? []};

   // Selection is keyed by a stable content hash (the row id assigned by
   // FirewallTable), not by array position — a background refetch or re-sort
   // can no longer shift the selection onto a different rule or drop it.
   const [selected_rows, set_selected_rows] = useState<number[]>([]);
   const {openPopUp, enableYes} = usePopUp();
   const {errorPopup, showAddError, showDeleteError, closeErrorPopup} = useErrorPopup();

   // The list as this page holds it now: what a create is checked against
   // when it is sent, not the list of the moment the dialog opened.
   const listedRef = useRef<IFirewallRule[]>(fw_info.fwAttr);
   listedRef.current = fw_info.fwAttr;

   // Hash function for firewall rule — must match FirewallTable's row id.
   const getHashKey = firewallRowId;

   const instanceRef = useRef<IFirewallRule | null>(null);

   // Resolve the selected hashes back to their firewall rules.
   const selectedItems = React.useMemo(
	   () => selected_rows.map(hash => fw_info.fwAttr.find(attr => getHashKey(attr) === hash)).filter((item): item is IFirewallRule => item != null),
	   [selected_rows, fw_info.fwAttr, getHashKey],
   );
   const selectedItem: IFirewallRule | null = selectedItems.length === 1 ? selectedItems[0] : null;

   const handleSelectionChange = (hashes: number[]) => set_selected_rows(hashes);

	const handleDelete = async () => {
		if (!inst || selectedItems.length === 0) return;

		const results = await Promise.all(
			selectedItems.map(item => {
				return request_delete_all_firewall_rules(inst, {...item.ruleArguments});
			}),
		);
		const failures = results.filter(res => res.status !== 'confirmed');

		if (failures.length === 0) {
			await report({refetch: fromQueryRefetch(refetch), confirm: firewallsAbsent(selectedItems)}, t('Deleted {{count}} item(s) successfully.', {count: results.length}));
		} else if (failures.length < results.length) {
			showDeleteError('firewall rule', `${t('Accepted {{success}} deletion request(s); {{failed}} failed. Refresh to confirm removal.', {success: results.length - failures.length, failed: failures.length})} ${opErrorText(failures[0])}`);
		} else {
			showDeleteError('firewall rule', opErrorText(failures[0]));
			await reconcile({refetch: fromQueryRefetch(refetch)});
			return;
		}
		set_selected_rows([]);
		if (failures.length > 0) await reconcile({refetch: fromQueryRefetch(refetch), confirm: firewallsAbsent(selectedItems.filter((_item, i) => results[i].status === 'confirmed'))});
	};

	const handleAdd = () => {
		if (!inst) return;
		instanceRef.current = null;

		const input_form = (
			<FirewallInputForm
				key={Date.now()}
				onChange={data => {
					// Keep client-side validation state (isValid/errors) out of the
					// POST payload — the gateway only knows {ruleArguments, opts}.
					instanceRef.current = {ruleArguments: data.ruleArguments, opts: data.opts};
					enableYes(data.isValid);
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
				const submitted = instanceRef.current;

				// A create with the match fields of a listed rule is not sent:
				// the gateway answers it with a conflict after it has rewritten
				// that rule's mark.
				const identity = firewallIdentity(submitted.ruleArguments);
				const listed = listedRef.current.find(rule => firewallIdentity(rule.ruleArguments) === identity);
				if (listed) {
					showAddError('firewall rule', t('A rule with the same match fields is already listed, with mark {{mark}}. Delete it first, then add this rule.', {mark: listed.opts?.fwMark ?? 0}));
					return 'keep-open';
				}

				const res = await request_create_firewall_rule(inst, submitted);
				if (res.status === 'confirmed') {
					set_selected_rows([]);
					await report({refetch: fromQueryRefetch(refetch), confirm: firewallApplied(submitted)}, t('Added successfully.'));
					return;
				}
				// A create that does not go through keeps the form as typed, with
				// the error over it. A conflict means the gateway holds a rule
				// with these match fields that this page did not list, and it may
				// have rewritten that rule's mark: the list is read back, and the
				// form stays only while it still holds no such rule.
				if (res.httpStatus === 409) {
					const rows = await fromQueryRefetch(refetch)().catch(() => undefined);
					const found = rows?.find(rule => firewallIdentity(rule.ruleArguments) === identity);
					if (rows === undefined || found) {
						const what =
							rows === undefined
								? t('The rule could not be read back, so its current state is unknown.')
								: t('A rule with the same match fields is listed, with mark {{mark}}. It was not in the list this page held, so this request may have changed its mark.', {mark: found?.opts?.fwMark ?? 0});
						showAddError('firewall rule', `${opErrorText(res).replace(/[.\s]+$/, '')}. ${what}`);
						return;
					}
				} else if (res.status === 'unknown') {
					void refetch();
				}
				showAddError('firewall rule', opErrorText(res));
				return 'keep-open';
			},
			true,
		);
	};

	const handleRefresh = () => {
		set_selected_rows([]);
		refetch();
	};

   return (
	   <Fragment>
		   <FirewallTable
			   data={fw_info}
			   selected_rows={selected_rows}
			   onChangeSelectedRows={handleSelectionChange}
			   onAdd={handleAdd}
			   onDelete={handleDelete}
			   onRefresh={handleRefresh}
			   state={toPageState(firewall_query, {op: 'firewall.list'})}
		   />
	   {selectedItem && (
		   <LowerSection>
			   <OptionPannel rule={selectedItem} />
		   </LowerSection>
	   )}
	   <ErrorPopUp
		   isOpen={errorPopup.isOpen}
		   onClose={closeErrorPopup}
		   title={errorPopup.title}
		   mainMessage={errorPopup.mainMessage}
		   errorData={errorPopup.errorData}
		   buttonText={t('OK')}
	   />
	   </Fragment>
   );
}