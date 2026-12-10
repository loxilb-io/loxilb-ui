//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {get_size_str, getStableHash} from 'common';
import DataTable from 'components/table/DataTable';
import {useInstanceName} from 'hooks/query/instanceHook';
import {t} from 'i18next';
import {IDataTableColumnDef} from 'types/global';
import {IPolicyConfiguration, qosAttachmentLabel, qosTargetUrl} from 'types/qos';
import {PageDataState} from 'components/state/pageState';

// The gateway omits every zero numeric field of policyInfo (its JSON tags are
// omitempty), so an absent field is read as 0: an absent type is trTCM, an
// absent rate or block size is 0. Reading absence as 0 is an owner decision
// of 2026-12-10, recorded in the project's internal decision record; the
// spec does not state it.
function qosTypeLabel(type: number | undefined): string {
	const value = type ?? 0;
	if (value === 0) return 'trTCM';
	if (value === 1) return 'srTCM';
	return t('Unknown ({{type}})', {type: value});
}

//---------------------------------------------------------
// Functional Component
//---------------------------------------------------------
export default function QoSTable(props: {data: IPolicyConfiguration; selected_rows: number[]; onChangeSelectedRows: any; onAdd?: any; onDelete?: any; onRefresh?: any; state?: PageDataState<unknown>; error?: boolean}) {
	const {data, selected_rows, onChangeSelectedRows, onAdd, onDelete, onRefresh, state, error} = props;

	const inst_name = useInstanceName();

	const cols: IDataTableColumnDef[] = [
		{data_key: 'policyIdent', header: 'Name'},
		{data_key: 'type', header: 'Type', width: 'medium', type: 'tag', tooltip: t('Stored policy type. The datapath does not propagate this selection, so srTCM does not establish single-rate behaviour.')},
		{data_key: 'attachment', header: 'Attachment', width: 'wide', type: 'link', tooltip: 'Load-balancer rule, port ingress, or host-originated port egress'},
		{data_key: 'rate', header: `${t('Info Rate (Mbps)')}\n${t('(Committed / Peak)')}`, type: 'multi-line', align: 'right', width: 'super_wide'},
		{data_key: 'blocksize', header: `${t('Block Size (bytes)')}\n${t('(Committed / Excess)')}`, type: 'multi-line', align: 'right', width: 'super_wide'},
		{data_key: 'colorAware', header: 'Color Aware', type: 'boolean'},
	];

   // Hash function for QoS policy
   const getHashKey = (item: any) => {
	   const str = `${item.policyIdent || ''}_${item.policyInfo.type || ''}_${item.targetObject.attachment || ''}_${item.targetObject.polObjName || ''}`;
	   return getStableHash(str);
   };

   const rows = data.polAttr
	   ? (() => {
		   const sorted = [...data.polAttr].sort((a, b) => getHashKey(a) - getHashKey(b));
		   return sorted.map(item => {
			   return {
				   id: getHashKey(item),
				   policyIdent: item.policyIdent,
				   type: qosTypeLabel(item.policyInfo.type),
					   rate: `${item.policyInfo.committedInfoRate ?? 0} Mbps / ${item.policyInfo.peakInfoRate ?? 0} Mbps`,
				   blocksize: `${get_size_str(item.policyInfo.committedBlkSize ?? 0)} / ${get_size_str(item.policyInfo.excessBlkSize ?? 0)}`,
				   attachment: {
						   data: `${qosAttachmentLabel(item.targetObject.attachment)} (${item.targetObject.polObjName})`,
						   url: qosTargetUrl(inst_name, item.targetObject),
				   },
				   colorAware: item.policyInfo.colorAware ? 'True' : 'False',
				   _uniqueKey: getHashKey(item),
			   };
		   });
	   })()
	   : undefined;

	return <DataTable name={'QoS'} columns={cols} rows={rows || []} selected_rows={selected_rows} onChangeSelectedRows={onChangeSelectedRows} onAdd={onAdd} onDelete={onDelete} onRefresh={onRefresh} state={state} error={error} hideCheckbox={true} />;
}
