//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {Stack, Grid, Box, Chip} from '@mui/material';
import {getStableHash} from 'common';
import SingleTextBox from 'components/element/SingleTextBox';
import ValueBunch from 'components/element/ValueBunch';
import IPFilterInputForm from 'components/input/IPFilterInputForm';
import HorizontalStack from 'components/layout/HorizontalStack';
import LowerSection from 'components/layout/LowerSection';
import SubTitlePannel from 'components/layout/SubTitlePannel';
import ErrorPopUp from 'components/modal/ErrorPopUp';
import IPFilterTable from 'components/table/traffic/IPFilterTable';
import {opErrorText} from 'connector/fetcher/opResultText';
import {request_create_ipfilter_rule, request_delete_ipfilter_rule} from 'connector/instance/ipfilter';
import {useInstanceFromURL} from 'hooks/instanceHook';
import {usePopUp} from 'hooks/popupHook';
import {useIPFilterRules} from 'hooks/query/queryHooks';
import {useErrorPopup} from 'hooks/useErrorPopup';
import {t} from 'i18next';
import {Fragment, useRef, useState, useMemo} from 'react';
import React from 'react';
import {IIPFilterEntry} from 'types/security';
import {toPageState} from 'components/state/pageState';
import {useReconcileReporter} from 'hooks/query/reconcileReport';
import {fromQueryRefetch} from 'hooks/query/reconcile';
import {ipFilterApplied, ipFiltersAbsent} from 'types/ipfilter_policy';

//---------------------------------------------------------
// Detail Panel Component
//---------------------------------------------------------
function DetailPanel(props: {entry: IIPFilterEntry}) {
	const {entry} = props;

	return (
		<SubTitlePannel title={t('IP Filter Rule Details')}>
			<Box
				sx={{
					display: 'flex',
					gap: 1,
					alignItems: 'center',
					mb: 2
				}}>
				<Chip
					label={entry.filterType.toUpperCase()}
					size="small"
					color={entry.filterType === 'whitelist' ? 'success' : 'error'}
					sx={{fontWeight: 'bold'}}
				/>
				<Chip
					label={entry.action.toUpperCase()}
					size="small"
					color={entry.action === 'allow' ? 'info' : 'warning'}
				/>
			</Box>
			<HorizontalStack align="flex-start">
				<Stack spacing={2} sx={{
					flex: 1
				}}>
					<ValueBunch name={t('Rule Configuration')}>
						<Grid container spacing={2}>
							<SingleTextBox label={t('CIDR')} value={entry.cidr} tooltip={t('IP address in CIDR notation')} />
							<SingleTextBox label={t('Priority')} value={entry.priority?.toString() ?? '100'} tooltip={t('Higher value = more important')} />
							<SingleTextBox label={t('Security Zone')} value={entry.zone?.toString() ?? '0'} tooltip={t('XDP IP filtering is zone-less; 0 is the only supported value.')} />
						</Grid>
					</ValueBunch>
				</Stack>
			</HorizontalStack>
		</SubTitlePannel>
	);
}

//---------------------------------------------------------
// Main Page Component
//---------------------------------------------------------
export default function IPFilterPage() {
	const inst = useInstanceFromURL();
	const {report, reconcile} = useReconcileReporter();
	const ipfilter_query = useIPFilterRules(inst);
	const {data, refetch} = ipfilter_query;
	// eslint-disable-next-line react-hooks/exhaustive-deps -- deps intentionally frozen: widening this list changes refetch/render behavior; verify at runtime before changing
	const entries: IIPFilterEntry[] = data ?? [];

	const [selected_rows, set_selected_rows] = useState<number[]>([]); // holds hash ids
	const {openPopUp, enableYes} = usePopUp();
	const {errorPopup, showErrorPopup, closeErrorPopup} = useErrorPopup();
	const formRef = useRef<IIPFilterEntry | null>(null);

	// Hash function for IP filter rule
	const getHashKey = (item: IIPFilterEntry) => {
		const str = `${item.filterType}_${item.cidr}_${item.zone ?? 0}_${item.priority ?? 100}`;
		return getStableHash(str);
	};

	// Resolve selected entries by matching stable hash ids
	const selectedItems = useMemo(
		() =>
			selected_rows
				.map(h => entries.find(a => getHashKey(a) === h))
				.filter((x): x is IIPFilterEntry => x != null),
		[selected_rows, entries],
	);
	const selectedItem: IIPFilterEntry | null = selectedItems.length === 1 ? selectedItems[0] : null;

	const handleSelectionChange = (hashes: number[]) => set_selected_rows(hashes);

	const handleDelete = async () => {
		if (!inst || selectedItems.length === 0) return;

		// Delete multiple selected IP filter rules
		const deletePromises = selectedItems.map(async (item) => {
			return request_delete_ipfilter_rule(inst, {
				filterType: item.filterType,
				cidr: item.cidr,
				zone: item.zone,
			});
		});

		const results = await Promise.all(deletePromises);
		const failures = results.filter(res => res.status !== 'confirmed');

		if (failures.length === 0) {
			await report({refetch: fromQueryRefetch(refetch), confirm: ipFiltersAbsent(selectedItems)}, t('Deleted {{count}} rule(s) successfully.', {count: selectedItems.length}));
			set_selected_rows([]);
		} else if (failures.length < results.length) {
			// Partial success
			openPopUp(t('Warning'), `${t('Accepted {{success}} deletion request(s); {{failed}} failed. Refresh to confirm removal.', {success: results.length - failures.length, failed: failures.length})} ${opErrorText(failures[0])}`, t('OK'));
			set_selected_rows([]);
			await reconcile({refetch: fromQueryRefetch(refetch), confirm: ipFiltersAbsent(selectedItems.filter((_item, i) => results[i].status === 'confirmed'))});
		} else {
			// All failed
			showErrorPopup(t('Failed to delete. {{error}}', {error: opErrorText(failures[0])}), '');
			await reconcile({refetch: fromQueryRefetch(refetch)});
		}
	};

	const handleAdd = () => {
		if (!inst) return;
		formRef.current = null;

		const input_form = (
			<IPFilterInputForm
				key={Date.now()}
				onChange={data => {
					formRef.current = data;
					enableYes(data.isValid || false);
				}}
			/>
		);

		// A refusal keeps the form as typed, with the error over it. An add
		// with no answer keeps the form too, and the list is read again before
		// it is sent once more.
		openPopUp(
			'',
			input_form,
			t('Add'),
			t('Cancel'),
			async () => {
				if (!formRef.current) return;

				const res = await request_create_ipfilter_rule(inst, formRef.current);
				if (res.status === 'confirmed') {
					set_selected_rows([]);
					await report({refetch: fromQueryRefetch(refetch), confirm: ipFilterApplied(formRef.current)}, t('IP filter rule added successfully.'));
					return;
				}
				showErrorPopup(t('Failed to add. {{error}}', {error: opErrorText(res)}), '');
				if (res.status === 'unknown') void refetch();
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
			<IPFilterTable
				data={entries}
				selected_rows={selected_rows}
				onChangeSelectedRows={handleSelectionChange}
				onAdd={handleAdd}
				onDelete={selected_rows.length > 0 ? handleDelete : undefined}
				onRefresh={handleRefresh}
				state={toPageState(ipfilter_query, {op: 'ip_filter.list'})}
			/>
			{selectedItem && (
				<LowerSection>
					<DetailPanel entry={selectedItem} />
				</LowerSection>
			)}
			<ErrorPopUp isOpen={errorPopup.isOpen} onClose={closeErrorPopup} title={errorPopup.title} mainMessage={errorPopup.mainMessage} errorData={errorPopup.errorData} buttonText={t('OK')} />
		</Fragment>
	);
}
