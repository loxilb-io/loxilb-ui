//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {Box, Button, Stack} from '@mui/material';
import ChipField from 'components/element/ChipField';
import SubTitleBar from 'components/element/SubTitleBar';
import VxlanInputForm from 'components/input/VXLanInputForm';
import VxlanPeerInputForm from 'components/input/VXLanPeerInputForm';
import LowerSection from 'components/layout/LowerSection';
import ErrorPopUp from 'components/modal/ErrorPopUp';
import VXLANTable from 'components/table/networks/VXLANTable';
import {opErrorText} from 'connector/fetcher/opResultText';
import {request_add_vxlan_peer, request_create_vxlan, request_delete_vxlan, request_delete_vxlan_peer} from 'connector/instance/vxlan';
import {useInstanceFromURL} from 'hooks/instanceHook';
import {usePopUp} from 'hooks/popupHook';
import {useErrorPopup} from 'hooks/useErrorPopup';
import {useVxlanAttr} from 'hooks/query/queryHooks';
import {t} from 'i18next';
import {Fragment, useRef, useState} from 'react';
import {getStableHash, isValidIPAddress} from 'common';
import {IVxlanAttribute, IVxlanData, IVxlanInput} from 'types/vxlan';
import {toPageState} from 'components/state/pageState';

//---------------------------------------------------------
// Functional Component
//---------------------------------------------------------
// A refused peer add is reported by the page: a list read again can drop
// the selected VXLAN, and this panel with it, while the form stays open.
function PeerPanel(props: {name: string; vxlanID: number; data: string[]; refetch: () => void; showAddError: (resourceType: string, errorData: string) => void}) {
	const {name, vxlanID, data, refetch, showAddError} = props;
	const inst = useInstanceFromURL();
	const {openPopUp, enableYes} = usePopUp();
	const {errorPopup, showDeleteError, closeErrorPopup} = useErrorPopup();

	const handleDelete = async (peerIP: string) => {
		if (!inst) return;

		const res = await request_delete_vxlan_peer(inst, vxlanID, peerIP);

		if (res.status === 'confirmed') {
			openPopUp(t('Success'), t('Deleted successfully.'), t('OK'));
			refetch();
		} else showDeleteError('VXLAN peer', opErrorText(res));
	};

	const peerRef = useRef<string>('');
	const handleAdd = () => {
		if (!inst) return;

		// Each open starts empty: a peer typed into a cancelled form is not
		// offered again.
		peerRef.current = '';
		const input_form = (
			<VxlanPeerInputForm
				key={Date.now()}
				value={peerRef.current}
				onChange={data => {
					peerRef.current = data;
					// The gateway does not reject a malformed peer IP (it would be
					// programmed as a zero-IP FDB entry), so gate it client-side.
					enableYes(!!data && isValidIPAddress(data.trim()));
				}}
			/>
		);

		openPopUp(
			'',
			input_form,
			t('Add'),
			t('Cancel'),
			async () => {
				if (!peerRef.current) return;

				const res = await request_add_vxlan_peer(inst, vxlanID, peerRef.current);
				if (res.status === 'confirmed') {
					openPopUp(t('Success'), t('Created successfully.'), t('OK'));
					refetch();
					return;
				}
				// A save that does not go through keeps the form as typed.
				showAddError('VXLAN peer', opErrorText(res));
				if (res.status === 'unknown') refetch();
				return 'keep-open';
			},
			true,
		);
	};

	return (
		<>
			<Stack spacing={2}>
				<SubTitleBar title={name} sub_title={t('Peer IPs')} />

				<Box
					sx={{
						display: 'flex',
						justifyContent: 'flex-end'
					}}>
					<Button size="small" variant="outlined" onClick={handleAdd}>
						{t('Add')}
					</Button>
				</Box>

				<ChipField label={t('Values')} item_list={data} onDelete={handleDelete} />
			</Stack>
			
			{/* Error Popup */}
			<ErrorPopUp
				isOpen={errorPopup.isOpen}
				onClose={closeErrorPopup}
				title={errorPopup.title}
				mainMessage={errorPopup.mainMessage}
				errorData={errorPopup.errorData}
				buttonText={t('OK')}
			/>
		</>
	);
}

export default function VxLANPage() {
	const inst = useInstanceFromURL();

	const vxlan_query = useVxlanAttr(inst);
	const {data, refetch} = vxlan_query; // IVxlanAttribute[]
	const vxlan_info: IVxlanData = {vxlanAttr: data ?? []};

	// selected_rows holds a stable hash of vxlanID (the row id the table
	// assigns), so selection tracks the VXLAN across refetches, not array order.
	const [selected_rows, set_selected_rows] = useState<number[]>([]);
	const {openPopUp, enableYes} = usePopUp();
	const {errorPopup, showAddError, showDeleteError, closeErrorPopup} = useErrorPopup();

	const selectedVxlan = selected_rows.length === 1 ? vxlan_info.vxlanAttr.find(v => getStableHash(String(v.vxlanID ?? '')) === selected_rows[0]) ?? null : null;

	const handleSelectionChange = (selection: number[]) => set_selected_rows(selection);
	const handleDelete = async () => {
		if (!inst || selected_rows.length === 0) return;

		const targets = selected_rows.map(hash => vxlan_info.vxlanAttr.find(v => getStableHash(String(v.vxlanID ?? '')) === hash)).filter((v): v is IVxlanAttribute => v != null);
		const results = await Promise.all(targets.map(v => request_delete_vxlan(inst, v.vxlanID)));
		const failures = results.filter(res => res.status !== 'confirmed');

		if (failures.length === 0) {
			openPopUp(t('Success'), t('Deleted {{count}} item(s) successfully.', {count: results.length}), t('OK'));
		} else if (failures.length < results.length) {
			showDeleteError('VXLAN', t('{{succeeded}} succeeded, {{failed}} failed. {{error}}', {succeeded: results.length - failures.length, failed: failures.length, error: opErrorText(failures[0])}));
		} else {
			showDeleteError('VXLAN', opErrorText(failures[0]));
			return;
		}
		set_selected_rows([]);
		refetch();
	};

	const instanceRef = useRef<IVxlanInput | null>(null);
	// The list as it stands when Add is pressed, not when the dialog opened.
	const listedRef = useRef<IVxlanAttribute[]>([]);
	listedRef.current = vxlan_info.vxlanAttr;
	const handleAdd = () => {
		if (!inst) return;

		const input_form = (
			<VxlanInputForm
				key={Date.now()}
				onChange={data => {
					instanceRef.current = data;
					// The gateway needs a real endpoint interface (an empty one just
					// fails the create) and a VNI within its 24-bit range.
					enableYes(!!data.epIntf?.trim() && data.vxlanID >= 1 && data.vxlanID <= 16777215);
				}}
			/>
		);
		openPopUp(
			'',
			input_form,
			t('Add'),
			t('Cancel'),
			async () => {
				// The form can be edited while the request runs; the error names
				// what was sent.
				const sent = instanceRef.current;
				if (!sent) return;

				// Gateway v0.9.9.2 answers a VXLAN ID it already has with a
				// failure that names no reason, gateway 901db0b6 with a 409.
				// Such a create is not sent.
				const vxlanID = Number(sent.vxlanID);
				const listed = listedRef.current.find(item => item.vxlanID === vxlanID);
				if (listed) {
					showAddError('VXLAN', t('{{name}} is already listed. Delete it first, then add it again.', {name: listed.vxlanName || String(vxlanID)}));
					return 'keep-open';
				}

				const res = await request_create_vxlan(inst, sent);
				if (res.status === 'confirmed') {
					openPopUp(t('Success'), t('Added successfully.'), t('OK'));
					set_selected_rows([]);
					refetch();
					return;
				}
				// The gateway's 404 means that the endpoint interface does not
				// exist; a 404 of the management backend is about the instance, and
				// one that names no origin may be either.
				const noInterface = res.httpStatus === 404 && res.origin === 'gateway';
				// A save that does not go through keeps the form as typed.
				showAddError('VXLAN', noInterface ? t('The endpoint interface {{name}} does not exist on this gateway.', {name: sent.epIntf}) : opErrorText(res));
				if (res.status === 'unknown') void refetch();
				return 'keep-open';
			},
			true,
		);
	};

	return (
		<Fragment>
			<VXLANTable data={vxlan_info} selected_rows={selected_rows} onChangeSelectedRows={handleSelectionChange} onAdd={handleAdd} onDelete={handleDelete} state={toPageState(vxlan_query, {op: 'vxlan.list'})} />

			{selectedVxlan && (
				<LowerSection>
					<PeerPanel
						name={selectedVxlan.vxlanName}
						data={selectedVxlan.peerIP}
						vxlanID={selectedVxlan.vxlanID}
						refetch={refetch}
						showAddError={showAddError}
					/>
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
