//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {getStableHash, isValidIPAddress} from 'common';
import BGPNeighborInputForm from 'components/input/BGPNeighborInputForm';
import BGPNeighborTable from 'components/table/networks/BGPNeighborTable';
import ErrorPopUp from 'components/modal/ErrorPopUp';
import {opErrorText} from 'connector/fetcher/opResultText';
import {request_create_bgp_neighbor, request_delete_bgp_neighbor} from 'connector/instance/bgp';
import {useInstanceFromURL} from 'hooks/instanceHook';
import {usePopUp} from 'hooks/popupHook';
import {useErrorPopup} from 'hooks/useErrorPopup';
import {useBGPNeighbors} from 'hooks/query/bgpHooks';
import {t} from 'i18next';
import {Fragment, useRef, useState} from 'react';
import {IBgpNeighborAttribute, IBgpNeighborInput, IBgpNeighborState} from 'types/bgp_neighbor';
import {toPageState} from 'components/state/pageState';

//---------------------------------------------------------
// Functional Component
//---------------------------------------------------------
export default function BGPNeighborPage() {
	const inst = useInstanceFromURL();

	const bgp_neighbor_query = useBGPNeighbors(inst);
	const {data, refetch} = bgp_neighbor_query; // IBgpNeighborAttribute[]
	// wire fields are optional in swagger; the table/delete flow requires them — narrow once here
	const bgp_neighbor_info: IBgpNeighborState = {bgpNeiAttr: (data ?? []) as IBgpNeighborAttribute[]};

	const [selected_rows, set_selected_rows] = useState<number[]>([]);
	const {openPopUp, enableYes} = usePopUp();
	const {errorPopup, showErrorPopup, closeErrorPopup} = useErrorPopup();

	const handleDelete = async () => {
		if (!inst || selected_rows.length === 0) return;

		const targets = selected_rows.map(hash => bgp_neighbor_info.bgpNeiAttr.find(n => getStableHash(String(n.ipAddress ?? '')) === hash)).filter((n): n is IBgpNeighborAttribute => n != null);
		// The gateway's handler reads the remote AS of a delete; a row that
		// lists none is not sent, and nothing else is either.
		const unsendable = targets.find(n => typeof n.remoteAs !== 'number');
		if (unsendable) {
			showErrorPopup(t('Failed to delete. {{error}}', {error: t('{{ip}} is listed without a remote AS, so no delete was sent for it. Refresh the list and try again.', {ip: unsendable.ipAddress})}), '');
			return;
		}
		const results = await Promise.all(targets.map(n => request_delete_bgp_neighbor(inst, n.ipAddress, n.remoteAs)));
		const failures = results.filter(res => res.status !== 'confirmed');

		if (failures.length === 0) {
			openPopUp(t('Success'), t('Deleted {{count}} item(s) successfully.', {count: results.length}), t('OK'));
		} else if (failures.length < results.length) {
			showErrorPopup(t('Failed to delete. {{error}}', {error: t('{{succeeded}} succeeded, {{failed}} failed. {{error}}', {succeeded: results.length - failures.length, failed: failures.length, error: opErrorText(failures[0])})}), '');
		} else {
			showErrorPopup(t('Failed to delete. {{error}}', {error: opErrorText(failures[0])}), '');
			return;
		}
		set_selected_rows([]);
		refetch();
	};

	const instanceRef = useRef<IBgpNeighborInput | null>(null);
	const handleAdd = () => {
		if (!inst) return;

		const input_form = (
			<BGPNeighborInputForm
				key={Date.now()}
				onChange={data => {
					instanceRef.current = data;
					// Gate on address VALIDITY, not just presence — a malformed
					// peer IP ("999.1.1.1") must not reach the gateway.
					enableYes(isValidIPAddress(data.ipAddress ?? ''));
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

				const res = await request_create_bgp_neighbor(inst, instanceRef.current);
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
			<BGPNeighborTable data={bgp_neighbor_info} selected_rows={selected_rows} onChangeSelectedRows={set_selected_rows} onAdd={handleAdd} onDelete={handleDelete} state={toPageState(bgp_neighbor_query, {op: 'bgp_neighbor.list'})} />
			<ErrorPopUp isOpen={errorPopup.isOpen} onClose={closeErrorPopup} title={errorPopup.title} mainMessage={errorPopup.mainMessage} errorData={errorPopup.errorData} buttonText={t('OK')} />
		</Fragment>
	);
}
