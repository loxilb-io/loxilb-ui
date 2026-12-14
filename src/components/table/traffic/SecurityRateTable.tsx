//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {getStableHash} from 'common';
import DataTable from 'components/table/DataTable';
import {t} from 'i18next';
import {ISecurityRateEntry} from 'types/security';
import {IDataTableColumnDef} from 'types/global';
import {PageDataState} from 'components/state/pageState';

//---------------------------------------------------------
// Functional Component
//---------------------------------------------------------
interface SecurityRateTableProps {
	data: ISecurityRateEntry[];
	selected_rows: number[];
	onChangeSelectedRows: (indices: number[]) => void;
	onEdit?: () => void;
	onDisable?: () => void;
	onRefresh?: () => void;
	state?: PageDataState<unknown>;
	error?: boolean;
}

export default function SecurityRateTable(props: SecurityRateTableProps) {
	const {data, selected_rows, onChangeSelectedRows, onEdit, onDisable, onRefresh, state, error} = props;

	const cols: IDataTableColumnDef[] = [
		// The three flags are the per-source protections. The gateway-wide
		// budgets are separate fields of the same entry (shown in its detail).
		{data_key: 'synEnabled', header: t('SYN (per source)'), width: 'medium', tooltip: t('Per-source SYN flood protection: each source IP is limited to SYN Threshold. Gateway-wide budgets apply independently of this flag; select the entry to see them under Aggregate Budgets and Protection Errors.')},
		{data_key: 'synThreshold', header: 'SYN Threshold', width: 'medium', align: 'right', type: 'mono'},
		{data_key: 'connRateEnabled', header: t('Conn Rate (per source)'), width: 'medium', tooltip: t('Per-source connection rate limiting: each source IP is limited to Rate/Sec. Gateway-wide budgets apply independently of this flag; select the entry to see them under Aggregate Budgets and Protection Errors.')},
		{data_key: 'ratePerSec', header: 'Rate/Sec', width: 'medium', align: 'right', type: 'mono'},
		{data_key: 'udpEnabled', header: t('UDP (per source)'), width: 'medium', tooltip: t('Per-source UDP flood protection: each source IP is limited to UDP Pkt Threshold. Gateway-wide budgets apply independently of this flag; select the entry to see them under Aggregate Budgets and Protection Errors.')},
		{data_key: 'udpPktThreshold', header: 'UDP Pkt Threshold', width: 'medium', align: 'right', type: 'mono'},
		{data_key: 'synBlocked', header: 'SYN Blocked', width: 'medium', align: 'right', type: 'mono'},
		{data_key: 'connBlocked', header: 'Conn Blocked', width: 'medium', align: 'right', type: 'mono'},
		{data_key: 'udpBlocked', header: 'UDP Blocked', width: 'medium', align: 'right', type: 'mono'},
		{data_key: 'uniqueIps', header: 'Unique IPs', width: 'medium', align: 'right', type: 'mono'},
	];

	const getHashKey = (item: ISecurityRateEntry) => {
		const str = `${item.synEnabled}_${item.connRateEnabled}_${item.udpEnabled}`;
		return getStableHash(str);
	};

	const rows = data.map(item => ({
		id: getHashKey(item),
		synEnabled: t(item.synEnabled ? 'Yes' : 'No'),
		synThreshold: (item.synThreshold ?? 0).toString(),
		connRateEnabled: t(item.connRateEnabled ? 'Yes' : 'No'),
		ratePerSec: (item.ratePerSec ?? 0).toString(),
		udpEnabled: t(item.udpEnabled ? 'Yes' : 'No'),
		udpPktThreshold: (item.udpPktThreshold ?? 0).toString(),
		synBlocked: (item.synBlocked ?? 0).toString(),
		connBlocked: (item.connBlocked ?? 0).toString(),
		udpBlocked: (item.udpBlocked ?? 0).toString(),
		uniqueIps: (item.uniqueIps ?? 0).toString(),
	}));

	return (
		<DataTable
			name={'Security Rate Limiting'}
			columns={cols}
			rows={rows}
			selected_rows={selected_rows}
			onChangeSelectedRows={onChangeSelectedRows}
			onEdit={onEdit}
			onDelete={onDisable}
			deleteConfirm={
				onDisable
					? {
							title: t('Disable Security Rate Limiting'),
							message:
								t('This disables per-source protection and aggregate budgets and clears the whitelist. Existing statistics remain available. You can re-enable protection via Edit.'),
							confirmLabel: t('Disable'),
							tooltip: t('Disable Security Rate Limiting'),
							icon: 'block',
					  }
					: undefined
			}
			onRefresh={onRefresh}
			state={state}
			error={error}
		/>
	);
}
