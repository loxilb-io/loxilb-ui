//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {Stack} from '@mui/material';
import IPsecCACertUploadForm from 'components/input/IPsecCACertUploadForm';
import IPsecCertUploadForm from 'components/input/IPsecCertUploadForm';
import ErrorPopUp from 'components/modal/ErrorPopUp';
import {IPsecCACertTable, IPsecCertTable} from 'components/table/ipsec/IPsecCertTable';
import {
	request_delete_ipsec_ca_certificate,
	request_delete_ipsec_certificate,
	request_upload_ipsec_ca_certificate,
	request_upload_ipsec_certificate,
} from 'connector/instance/ipsec';
import {opErrorText} from 'connector/fetcher/opResultText';
import {useInstanceFromURL} from 'hooks/instanceHook';
import {usePopUp} from 'hooks/popupHook';
import {useIPsecCACertificates, useIPsecCertificates} from 'hooks/query/queryHooks';
import {useErrorPopup} from 'hooks/useErrorPopup';
import {t} from 'i18next';
import {Fragment, useRef, useState} from 'react';
import {IIPsecCACertificateMod, IIPsecCertificateMod} from 'types/ipsec';
import {toPageState} from 'components/state/pageState';

//---------------------------------------------------------
// Functional Component
//---------------------------------------------------------
export default function IPsecCertificatePage() {
	const inst = useInstanceFromURL();

	const cert_query = useIPsecCertificates(inst);
	const ca_cert_query = useIPsecCACertificates(inst);
	const {data: certs, refetch: refetchCerts} = cert_query;
	const {data: caCerts, refetch: refetchCACerts} = ca_cert_query;

	const [selectedCertRows, setSelectedCertRows] = useState<number[]>([]);
	const [selectedCARows, setSelectedCARows] = useState<number[]>([]);
	const {openPopUp, enableYes} = usePopUp();
	const {errorPopup, showAddError, showDeleteError, closeErrorPopup} = useErrorPopup();

	//--- endpoint certificates -------------------------------------------
	const certFormRef = useRef<IIPsecCertificateMod | null>(null);
	const handleCertAdd = () => {
		if (!inst) return;

		openPopUp(
			'',
			<IPsecCertUploadForm
				key={Date.now()}
				instance={inst}
				onChange={data => {
					const {isValid, ...cleanData} = data;
					certFormRef.current = cleanData;
					enableYes(isValid);
				}}
			/>,
			t('Upload'),
			t('Cancel'),
			async () => {
				if (!inst || !certFormRef.current) return;

				const res = await request_upload_ipsec_certificate(inst, certFormRef.current);
				if (res.status === 'confirmed') {
					openPopUp(t('Success'), t('Certificate uploaded.'), t('OK'));
					setSelectedCertRows([]);
					setTimeout(() => refetchCerts(), 1000);
					return;
				}
				// The gateway checks the upload before it writes a file and removes
				// what it wrote when a later write fails: a refusal left nothing.
				showAddError('IPsec certificate', opErrorText(res));
				if (res.status === 'unknown') void refetchCerts();
				return 'keep-open';
			},
			true,
		);
	};

	const handleCertDelete = async () => {
		if (!inst || selectedCertRows.length !== 1) return;

		const item = (certs ?? [])[selectedCertRows[0]];
		if (!item?.name) return;

		const res = await request_delete_ipsec_certificate(inst, item.name);
		if (res.status === 'confirmed') {
			openPopUp(t('Success'), t('Deleted successfully.'), t('OK'));
			setSelectedCertRows([]);
			setTimeout(() => refetchCerts(), 1000);
		} else showDeleteError('IPsec certificate', t(res.localeKey));
	};

	//--- CA certificates -------------------------------------------------
	const caFormRef = useRef<IIPsecCACertificateMod | null>(null);
	const handleCAAdd = () => {
		if (!inst) return;

		openPopUp(
			'',
			<IPsecCACertUploadForm
				key={Date.now()}
				onChange={data => {
					const {isValid, ...cleanData} = data;
					caFormRef.current = cleanData;
					enableYes(isValid);
				}}
			/>,
			t('Upload'),
			t('Cancel'),
			async () => {
				if (!inst || !caFormRef.current) return;

				const res = await request_upload_ipsec_ca_certificate(inst, caFormRef.current);
				if (res.status === 'confirmed') {
					openPopUp(t('Success'), t('CA certificate uploaded.'), t('OK'));
					setSelectedCARows([]);
					setTimeout(() => refetchCACerts(), 1000);
					return;
				}
				showAddError('CA certificate', opErrorText(res));
				if (res.status === 'unknown') void refetchCACerts();
				return 'keep-open';
			},
			true,
		);
	};

	const handleCADelete = async () => {
		if (!inst || selectedCARows.length !== 1) return;

		const item = (caCerts ?? [])[selectedCARows[0]];
		if (!item?.name) return;

		const res = await request_delete_ipsec_ca_certificate(inst, item.name);
		if (res.status === 'confirmed') {
			openPopUp(t('Success'), t('Deleted successfully.'), t('OK'));
			setSelectedCARows([]);
			setTimeout(() => refetchCACerts(), 1000);
		} else showDeleteError('CA certificate', t(res.localeKey));
	};

	return (
		<Fragment>
			<Stack spacing={3}>
				<IPsecCertTable
					data={certs ?? []}
					selected_rows={selectedCertRows}
					onChangeSelectedRows={setSelectedCertRows}
					onAdd={handleCertAdd}
					onDelete={handleCertDelete}
					onRefresh={() => {
						setSelectedCertRows([]);
						refetchCerts();
					}}
					state={toPageState(cert_query, {op: 'ipsec_certificate.list'})}
				/>
				<IPsecCACertTable
					data={caCerts ?? []}
					selected_rows={selectedCARows}
					onChangeSelectedRows={setSelectedCARows}
					onAdd={handleCAAdd}
					onDelete={handleCADelete}
					onRefresh={() => {
						setSelectedCARows([]);
						refetchCACerts();
					}}
					state={toPageState(ca_cert_query, {op: 'ipsec_ca_certificate.list'})}
				/>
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
		</Fragment>
	);
}
