//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {getStableHash} from 'common';
import DataTable from 'components/table/DataTable';
import {t} from 'i18next';
import {IDataTableColumnDef} from 'types/global';
import {IApiKeySummary, apiKeyExpiry} from 'types/ai';
import {PageDataState} from 'components/state/pageState';

// The state the list shows, worked out here from the stored flag and the
// expiry by the browser's clock; the gateway sends no such field. A key is
// past its expiry once the clock is strictly after it. A disabled key reads
// "Disabled" whatever its expiry. `enabled` is required by the spec, so a
// row without a boolean flag claims no state.
function apiKeyStatus(item: IApiKeySummary, now: number): {label: string; color: 'success' | 'error' | 'default'} {
	if (typeof item.enabled !== 'boolean') return {label: 'Not reported', color: 'default'};
	if (!item.enabled) return {label: 'Disabled', color: 'default'};
	const expiry = apiKeyExpiry(item.expires_at);
	if (expiry !== undefined && now > Date.parse(expiry)) return {label: 'Expired', color: 'error'};
	return {label: 'Active', color: 'success'};
}

//---------------------------------------------------------
// Functional Component
//---------------------------------------------------------
export default function ApiKeyTable(props: {
	data: IApiKeySummary[];
	selected_rows: number[];
	onChangeSelectedRows: any;
	onAdd?: () => void;
	onEdit?: () => void;
	onDelete?: () => void;
	onRefresh?: () => void;
	state?: PageDataState<unknown>;
	error?: boolean;
}) {
	const {data, selected_rows, onChangeSelectedRows, onAdd, onEdit, onDelete, onRefresh, state, error} = props;

	const cols: IDataTableColumnDef[] = [
		{data_key: 'key_id', header: 'Key ID', width: 'wide', type: 'mono'},
		{data_key: 'tenant_id', header: 'Tenant', width: 'medium'},
		{data_key: 'name', header: 'Name', width: 'medium'},
		{data_key: 'allowed_models', header: 'Allowed Models', width: 'wide', type: 'mono', tooltip: 'Model identifiers this key may access (empty = all)'},
		{data_key: 'rate_limit_rps', header: 'RPS', align: 'right', type: 'mono', tooltip: 'Maximum requests per second (0 = unlimited)'},
		{data_key: 'tokens_per_min', header: 'Tokens/min', align: 'right', type: 'mono', tooltip: 'Maximum LLM tokens per minute (0 = unlimited)'},
		{data_key: 'expires_at', header: 'Expires', width: 'medium', type: 'mono', tooltip: 'Expiry timestamp (empty = never)'},
		{data_key: 'enabled', header: 'Enabled', type: 'on-off'},
		{data_key: 'status', header: t('Status'), type: 'chip', tooltip: t("Worked out in this browser from Enabled and Expires, by this browser's clock.")},
	];

	const now = Date.now();
	const rows = data.map(item => ({
		id: getStableHash(item.key_id ?? ''),
		key_id: item.key_id ?? '',
		tenant_id: item.tenant_id ?? '',
		name: item.name ?? '',
		allowed_models: (item.allowed_models ?? []).join(', '),
		rate_limit_rps: item.rate_limit_rps ?? 0,
		tokens_per_min: item.tokens_per_min ?? 0,
		expires_at: apiKeyExpiry(item.expires_at) ?? '',
		enabled: item.enabled,
		status: apiKeyStatus(item, now),
	}));

	return (
		<DataTable
			name={'AI API Keys'}
			columns={cols}
			rows={rows}
			selected_rows={selected_rows}
			onChangeSelectedRows={onChangeSelectedRows}
			onAdd={onAdd}
				onEdit={onEdit}
				onDelete={onDelete}
				onRefresh={onRefresh}
				state={state}
				error={error}
			/>
		);
}
