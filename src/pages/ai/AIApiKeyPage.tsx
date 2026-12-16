//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {getStableHash} from 'common';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import {Alert, IconButton, Stack, Tooltip, Typography} from '@mui/material';
import SingleTextField from 'components/element/SingleTextField';
import ValueBunch from 'components/element/ValueBunch';
import ApiKeyInputForm from 'components/input/ApiKeyInputForm';
import ApiKeyPatchForm from 'components/input/ApiKeyPatchForm';
import LowerSection from 'components/layout/LowerSection';
import SubTitlePannel from 'components/layout/SubTitlePannel';
import ErrorPopUp from 'components/modal/ErrorPopUp';
import ApiKeyTable from 'components/table/ai/ApiKeyTable';
import {opErrorText} from 'connector/fetcher/opResultText';
import {request_create_apikey, request_delete_apikey, request_patch_apikey} from 'connector/instance/ai';
import {useInstanceFromURL} from 'hooks/instanceHook';
import {usePopUp} from 'hooks/popupHook';
import {useAIObjectives, useApiKeys} from 'hooks/query/queryHooks';
import {fromQueryRefetch} from 'hooks/query/reconcile';
import {useReconcileReporter} from 'hooks/query/reconcileReport';
import {apiKeyAppeared, apiKeyPatchApplied, apiKeysGone} from 'hooks/query/confirmPredicates';
import {useErrorPopup} from 'hooks/useErrorPopup';
import {t} from 'i18next';
import React, {Fragment, useRef, useState} from 'react';
import {IApiKeyCreateRequest, IApiKeyCreateResponse, IApiKeyPatch, IApiKeySummary, apiKeyExpiry, apiKeyPatchIsEmpty} from 'types/ai';
import {toPageState} from 'components/state/pageState';
import {ApiKeyCreateReadback, ApiKeyCreateReadbackNote, readBackCreatedApiKey} from './apiKeyCreateReadback';

//---------------------------------------------------------
// Functional Components
//---------------------------------------------------------

// The plaintext key exists ONLY in this popup — it cannot be fetched again.
function RawKeyPanel(props: {created: IApiKeyCreateResponse; readback: ApiKeyCreateReadback}) {
	const {created} = props;
	const [copied, setCopied] = useState(false);

	const handleCopy = () => {
		if (!created.raw_key) return;
		navigator.clipboard?.writeText(created.raw_key).then(() => setCopied(true));
	};

	return (
		<Stack spacing={2}>
			<Alert severity="warning">{t('Copy this key now — it is shown only once and cannot be retrieved later.')}</Alert>
			{created.key_id && <SingleTextField label={t('Key ID')} value={created.key_id} />}
			<Stack direction="row" spacing={1} sx={{
				alignItems: 'center'
			}}>
				<Typography sx={{fontFamily: 'monospace', wordBreak: 'break-all', flex: 1}}>{created.raw_key}</Typography>
				<Tooltip title={copied ? t('Copied!') : t('Copy to clipboard')}>
					<IconButton onClick={handleCopy} size="small">
						<ContentCopyIcon fontSize="small" />
					</IconButton>
				</Tooltip>
			</Stack>
			<ApiKeyCreateReadbackNote readback={props.readback} />
		</Stack>
	);
}

function ImportedKeyPanel(props: {created: IApiKeyCreateResponse; readback: ApiKeyCreateReadback}) {
	return (
		<Stack spacing={2}>
			<Alert severity="success">{t('The existing API key was registered. Its secret is not returned or stored by this UI.')}</Alert>
			{props.created.key_id && <SingleTextField label={t('Key ID')} value={props.created.key_id} />}
			<ApiKeyCreateReadbackNote readback={props.readback} />
		</Stack>
	);
}

function DetailPanel(props: {data: IApiKeySummary}) {
	const {data} = props;

	return (
		<SubTitlePannel title={data.name || data.key_id || ''} sub_title={t('Details')}>
			<Stack spacing={2}>
				<ValueBunch name={t('Identity')}>
					<SingleTextField label={t('Key ID')} value={data.key_id} />
					<SingleTextField label={t('Tenant')} value={data.tenant_id} />
					<SingleTextField label={t('Name')} value={data.name} />
					<SingleTextField label={t('Enabled')} value={data.enabled === false ? 'No' : 'Yes'} />
				</ValueBunch>
				<ValueBunch name={t('Limits')}>
					<SingleTextField label={t('Allowed Models')} value={(data.allowed_models ?? []).join(', ') || t('All models')} />
					<SingleTextField label={t('Rate Limit (req/s)')} value={(data.rate_limit_rps ?? 0).toString()} />
					<SingleTextField label={t('Burst Size')} value={(data.burst_size ?? 0).toString()} />
					<SingleTextField label={t('Tokens / Minute')} value={(data.tokens_per_min ?? 0).toString()} />
				</ValueBunch>
				<ValueBunch name={t('Lifecycle')}>
					<SingleTextField label={t('Created At')} value={data.created_at} />
					<SingleTextField label={t('Expires At')} value={apiKeyExpiry(data.expires_at) ?? t('Never')} />
				</ValueBunch>
			</Stack>
		</SubTitlePannel>
	);
}

/**
 * A version 4 UUID for the create's idempotency handle. Built on
 * crypto.getRandomValues: crypto.randomUUID needs a secure context, and the
 * UI may be served over plain HTTP.
 */
function newClientOpId(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	bytes[6] = (bytes[6] & 0x0f) | 0x40;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export default function AIApiKeyPage() {
	const inst = useInstanceFromURL();

	const apikey_query = useApiKeys(inst);
	const {data, refetch} = apikey_query;
	// Hints for the priority group only. A failed read (no key store, an older
	// gateway) leaves the forms working without them.
	const {data: objectiveList} = useAIObjectives(inst);
	const objectives = objectiveList?.objectives;
	// Defense in depth: even though the connector normalizes to an array, never
	// spread an unchecked hook result (a gateway 402 body is a non-iterable object).
	const keys = React.useMemo(() => {
		const rows = Array.isArray(data) ? data : [];
		return [...rows].sort((a, b) => (a.key_id ?? '').localeCompare(b.key_id ?? ''));
	}, [data]);

	const [selected_rows, set_selected_rows] = useState<number[]>([]);
	const {openPopUp, enableYes} = usePopUp();
	const {errorPopup, showAddError, showUpdateError, showDeleteError, closeErrorPopup} = useErrorPopup();
	const {report, reconcile} = useReconcileReporter();

	// selected_rows holds a stable hash of key_id (the row id the table assigns),
	// so selection tracks the key across refetches/re-sorts, not array position.
	const selectedKey = selected_rows.length === 1 ? keys.find(k => getStableHash(k.key_id ?? '') === selected_rows[0]) ?? null : null;

	const formRef = useRef<IApiKeyCreateRequest | null>(null);
	const handleAdd = () => {
		if (!inst) return;
		formRef.current = null;

		const input_form = (
			<ApiKeyInputForm
				key={Date.now()}
				objectives={objectives}
				onDispose={() => {
					formRef.current = null;
				}}
				onChange={data => {
					const {isValid, ...cleanData} = data;
					formRef.current = cleanData;
					enableYes(isValid);
				}}
			/>
		);

		// A create with no answer may have stored a key whose secret nobody
		// holds. A generated key is sent with a handle so that sending it again
		// converges on that key (reused=true) instead of making a second one.
		// The gateway keeps the first request's fields on such a retry, so the
		// handle is kept only across a create with no answer, and only while
		// the fields are the ones that were sent.
		let pending: {opId: string; fields: string} | null = null;

		openPopUp(
			'',
			input_form,
			t('Add'),
			t('Cancel'),
			async () => {
				if (!formRef.current) return;

				const asked = formRef.current;
				const imported = asked.api_key !== undefined;
				let request = asked;
				if (imported) pending = null;
				else {
					const fields = JSON.stringify(asked);
					if (pending?.fields !== fields) pending = {opId: newClientOpId(), fields};
					request = {...asked, client_op_id: pending.opId};
				}
				const res = await request_create_apikey(inst, request);
				if (res.status === 'confirmed' && res.data) {
					// What was stored is read from the key itself, before the
					// dialog opens: the answer to the create does not carry it.
					const readback = res.data.raw_key || imported ? await readBackCreatedApiKey(inst, res.data.key_id, request) : 'unreadable';
					if (imported) {
						// persistent: the key material is shown exactly once — a stray
						// Escape/backdrop click must not dismiss it before it is copied.
						openPopUp(t('API Key Imported'), <ImportedKeyPanel created={res.data} readback={readback} />, t('OK'), undefined, undefined, undefined, {persistent: true});
					} else if (res.data.raw_key) {
						openPopUp(t('API Key Created'), <RawKeyPanel created={res.data} readback={readback} />, t('OK'), undefined, undefined, undefined, {persistent: true});
					} else {
						showAddError('AI API key', t('The Gateway did not return the one-time generated key. The key cannot be recovered; delete the metadata and create a new key.'));
						return;
					}
					// The one-time key reveal IS the result dialog here (persistent,
					// ) — stacking a second popup on top of it would hide
					// the key material, so reconcile quietly behind it.
					set_selected_rows([]);
					await reconcile({refetch: fromQueryRefetch(refetch), confirm: res.data.key_id ? apiKeyAppeared(res.data.key_id) : undefined});
					return;
				}
				// One transaction: a refusal stored nothing, so the form stays.
				if (res.status !== 'unknown') {
					pending = null;
					showAddError('AI API key', opErrorText(res));
					return 'keep-open';
				}
				showAddError('AI API key', imported ? opErrorText(res) : `${opErrorText(res)} ${t('The earlier attempt may have stored a key. Sending the same values again reuses that key; changing a field first may store a second key.')}`);
				void refetch();
				return 'keep-open';
			},
			true,
		);
	};

	// ⭐⭐ Editing exists so that changing a limit no longer means DESTROYING a
	// credential clients are still holding, which is what the create/delete-only
	// surface forced. See `request_patch_apikey` for what a 400 means and why
	// the empty-patch guard lives in the connector.
	const patchRef = useRef<IApiKeyPatch | null>(null);
	const handleEdit = () => {
		if (!inst || !selectedKey?.key_id) return;
		const target = selectedKey;
		patchRef.current = null;

		const edit_form = (
			<ApiKeyPatchForm
				key={target.key_id}
				current={target}
				objectives={objectives}
				onChange={data => {
					const {isValid, ...patch} = data;
					patchRef.current = patch;
					enableYes(!!isValid);
				}}
			/>
		);

		openPopUp(
			'',
			edit_form,
			t('Apply'),
			t('Cancel'),
			async () => {
				const patch = patchRef.current;
				if (!patch || apiKeyPatchIsEmpty(patch)) return;

				const res = await request_patch_apikey(inst, target.key_id!, patch);
				set_selected_rows([]);
				if (res.status === 'confirmed') {
					await report({refetch: fromQueryRefetch(refetch), confirm: apiKeyPatchApplied(target.key_id!, patch)}, t('Applied successfully.'));
					return;
				}
				// Read the list again on failure too, so the table shows what is
				// stored. The values are absolute, so the kept form can be sent
				// again; a key that is gone (404) cannot be, and its form closes.
				showUpdateError('AI API key', opErrorText(res));
				await reconcile({refetch: fromQueryRefetch(refetch)});
				if (res.httpStatus === 404) return;
				return 'keep-open';
			},
			true,
		);
	};

	const handleDelete = async () => {
		if (!inst || selected_rows.length === 0) return;

		const targets = selected_rows.map(hash => keys.find(k => getStableHash(k.key_id ?? '') === hash)).filter((item): item is IApiKeySummary => !!item?.key_id);
		if (targets.length === 0) return;

		const results = await Promise.all(targets.map(item => request_delete_apikey(inst, item.key_id!)));
		// A gateway 200 carrying {result:"fail"} now maps to `failed` — a
		// dataplane-rejected delete can no longer be counted as succeeded.
		const failures = results.filter(res => res.status !== 'confirmed');

		// Promise.all preserves order, so results[i] belongs to targets[i].
		const deletedIds = targets.filter((_, i) => results[i].status === 'confirmed').map(item => item.key_id!);
		if (failures.length === 0) {
			set_selected_rows([]);
			await report({refetch: fromQueryRefetch(refetch), confirm: apiKeysGone(deletedIds)}, t('Deleted {{count}} item(s) successfully.', {count: results.length}));
			return;
		}
		if (failures.length < results.length) {
			// The error popup already states the partial outcome; reconcile quietly.
			showDeleteError('AI API key', t('{{succeeded}} succeeded, {{failed}} failed. {{error}}', {succeeded: results.length - failures.length, failed: failures.length, error: opErrorText(failures[0])}));
			set_selected_rows([]);
			await reconcile({refetch: fromQueryRefetch(refetch), confirm: apiKeysGone(deletedIds)});
			return;
		}
		showDeleteError('AI API key', opErrorText(failures[0]));
	};

	const handleRefresh = () => {
		set_selected_rows([]);
		refetch();
	};

	return (
		<Fragment>
			<ApiKeyTable
				data={keys}
				selected_rows={selected_rows}
				onChangeSelectedRows={set_selected_rows}
				onAdd={handleAdd}
				onEdit={handleEdit}
				onDelete={handleDelete}
				onRefresh={handleRefresh}
				state={toPageState(apikey_query, {op: 'ai_apikey.list'})}
			/>
			{selectedKey && (
				<LowerSection>
					<DetailPanel data={selectedKey} />
				</LowerSection>
			)}

			{/* Error Popup */}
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
