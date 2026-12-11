//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {Divider, Stack} from '@mui/material';
import AccordionBox from 'components/element/AccordionBox';
import ParamBox from 'components/element/ParamBox';
import HorizontalStack from 'components/layout/HorizontalStack';
import {t} from 'i18next';
import {useCallback} from 'react';
import {Update} from 'types/bgp_policy';
import {IActionSet, IAsPathPrepend, IBgpActions, IBgpSetCommunity} from 'types/bgp_policy_action';

//---------------------------------------------------------
// Internal Component
//---------------------------------------------------------
// Each part writes an updater (Update) that its parent applies to that part
// of the latest copy; every input shows the form value.
function BgpSetCommunityForm(props: {title: string; value: IBgpSetCommunity; onChange: (update: Update<IBgpSetCommunity>) => void; params?: any}) {
	const {title, value, onChange, params} = props;

	const handleChange = useCallback((field: keyof IBgpSetCommunity) => (data: any) => onChange(prev => ({...prev, [field]: data})), [onChange]);

	return (
		<AccordionBox title={title}>
			<Stack spacing={2}>
				<ParamBox label={t('Options')} value={value?.options} onChange={handleChange('options')} param_desc={params?.options} />
				<ParamBox label={t('Method')} value={value?.setCommunityMethod} onChange={handleChange('setCommunityMethod')} param_desc={params?.setCommunityMethod} />
			</Stack>
		</AccordionBox>
	);
}

function AsPathPrependForm(props: {value: IAsPathPrepend; onChange: (update: Update<IAsPathPrepend>) => void; params?: any}) {
	const {value, onChange, params} = props;

	const handleChange = useCallback((field: keyof IAsPathPrepend) => (data: any) => onChange(prev => ({...prev, [field]: data})), [onChange]);

	return (
		<HorizontalStack>
			<ParamBox label={t('AS Path Prepend')} value={value?.as} onChange={handleChange('as')} param_desc={params?.as} />
			<ParamBox label={t('Repeat N')} value={value?.repeatN} onChange={handleChange('repeatN')} param_desc={params?.repeatN} />
		</HorizontalStack>
	);
}

function BgpActionsForm(props: {value: IBgpActions; onChange: (update: Update<IBgpActions>) => void; params: any}) {
	const {value, onChange, params} = props;

	const handleChange = useCallback((field: keyof IBgpActions) => (data: any) => onChange(prev => ({...prev, [field]: data})), [onChange]);
	const nested = useCallback(
		<K extends 'setCommunity' | 'setExtCommunity' | 'setLargeCommunity' | 'setAsPathPrepend'>(field: K) =>
			(update: Update<IBgpActions[K]>) =>
				onChange(prev => ({...prev, [field]: update(prev[field])})),
		[onChange],
	);

	return (
		<Stack spacing={2}>
			<HorizontalStack>
				<ParamBox label={t('MED')} value={value?.setMed} onChange={handleChange('setMed')} param_desc={params?.setMed} />
				<ParamBox label={t('Next Hop')} value={value?.setNextHop} onChange={handleChange('setNextHop')} param_desc={params?.setNextHop} />
				<ParamBox label={t('Local Preference')} value={value?.setLocalPerf} onChange={handleChange('setLocalPerf')} param_desc={params?.setLocalPerf} />
			</HorizontalStack>

			<Divider />
			<BgpSetCommunityForm title={t('Set Community')} value={value?.setCommunity} onChange={nested('setCommunity')} params={params?.setCommunity} />
			<BgpSetCommunityForm title={t('Set Extended Community')} value={value?.setExtCommunity} onChange={nested('setExtCommunity')} params={params?.setExtCommunity} />
			<BgpSetCommunityForm title={t('Set Large Community')} value={value?.setLargeCommunity} onChange={nested('setLargeCommunity')} params={params?.setLargeCommunity} />

			<Divider />
			<AsPathPrependForm value={value?.setAsPathPrepend} onChange={nested('setAsPathPrepend')} params={params?.setAsPathPrepend} />
		</Stack>
	);
}

//---------------------------------------------------------
// Component
//---------------------------------------------------------
export default function BGPActionForm(props: {value: IActionSet; onChange: (update: Update<IActionSet>) => void; params?: any}) {
	const {value, onChange, params} = props;

	const handleChange = useCallback((field: keyof IActionSet) => (data: any) => onChange(prev => ({...prev, [field]: data})), [onChange]);
	const handleActionsChange = useCallback((update: Update<IBgpActions>) => onChange(prev => ({...prev, bgpActions: update(prev.bgpActions)})), [onChange]);

	return (
		<AccordionBox title={t('BGP Actions')}>
			<Stack spacing={2}>
				<ParamBox label={t('Route Disposition')} value={value.routeDisposition} onChange={handleChange('routeDisposition')} param_desc={params?.routeDisposition} />
				<BgpActionsForm value={value.bgpActions} onChange={handleActionsChange} params={params?.bgpActions} />
			</Stack>
		</AccordionBox>
	);
}
