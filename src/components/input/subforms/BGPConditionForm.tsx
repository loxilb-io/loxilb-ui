//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {Divider, Stack, Typography} from '@mui/material';
import AccordionBox from 'components/element/AccordionBox';
import ParamBox from 'components/element/ParamBox';
import HorizontalStack from 'components/layout/HorizontalStack';
import {t} from 'i18next';
import {useCallback} from 'react';
import {Update} from 'types/bgp_policy';
import {IAsPathLength, IAsPathSet, IBgpConditions, IConditionSet, IMatchSet} from 'types/bgp_policy_condition';

//---------------------------------------------------------
// Internal Component
//---------------------------------------------------------
function AsPathLengthForm(props: {value: IAsPathLength; onChange: (update: Update<IAsPathLength>) => void; params?: any}) {
	const {value, onChange, params} = props;

	const handleChange = useCallback((field: keyof IAsPathLength) => (data: any) => onChange(prev => ({...prev, [field]: data})), [onChange]);

	return (
		<Stack spacing={2}>
			<HorizontalStack>
				<ParamBox label={t('AS Path Len Operator')} value={value.operator} onChange={handleChange('operator')} param_desc={params?.operator} />
				<ParamBox label={t('Value')} value={value.value} onChange={handleChange('value')} param_desc={params?.value} />
			</HorizontalStack>
		</Stack>
	);
}

function AsPathSetForm(props: {value: IAsPathSet; onChange: (update: Update<IAsPathSet>) => void; params?: any}) {
	const {value, onChange, params} = props;

	const handleChange = useCallback((field: keyof IAsPathSet) => (data: any) => onChange(prev => ({...prev, [field]: data})), [onChange]);

	return (
		<HorizontalStack>
			<ParamBox label={t('AS Path Set Name')} value={value.asPathSet} onChange={handleChange('asPathSet')} param_desc={params?.asPathSet} />
			<ParamBox label={t('Match Option')} value={value.matchSetOptions} onChange={handleChange('matchSetOptions')} param_desc={params?.matchSetOptions} />
		</HorizontalStack>
	);
}

function MatchSetForm(props: {title: string; value: IMatchSet; onChange: (update: Update<IMatchSet>) => void; params?: any}) {
	const {title, value, onChange, params} = props;

	const handleChange = useCallback((field: keyof IMatchSet) => (data: any) => onChange(prev => ({...prev, [field]: data})), [onChange]);

	return (
		<HorizontalStack>
			<ParamBox label={t(title)} value={value.communitySet} onChange={handleChange('communitySet')} param_desc={params?.communitySet} />
			<ParamBox label={t('Option')} value={value.matchSetOptions} onChange={handleChange('matchSetOptions')} param_desc={params?.matchSetOptions} />
		</HorizontalStack>
	);
}

function BgpConditionsForm(props: {value: IBgpConditions; onChange: (update: Update<IBgpConditions>) => void; params?: any}) {
	const {value, onChange, params} = props;

	const handleChange = useCallback((field: keyof IBgpConditions) => (data: any) => onChange(prev => ({...prev, [field]: data})), [onChange]);
	const nested = useCallback(
		<K extends 'asPathLength' | 'matchAsPathSet' | 'matchCommunitySet' | 'matchExtCommunitySet' | 'matchLargeCommunitySet'>(field: K) =>
			(update: Update<IBgpConditions[K]>) =>
				onChange(prev => ({...prev, [field]: update(prev[field])})),
		[onChange],
	);

	return (
		<Stack spacing={2}>
			<Typography variant="subtitle2" color="textSecondary">
				{t('BGP Match Conditions')}
			</Typography>

			<ParamBox label={t('AFI/SAFI In')} value={value.afiSafiIn} onChange={handleChange('afiSafiIn')} param_desc={params?.afiSafiIn} />
			<Divider />

			<AsPathLengthForm value={value.asPathLength} onChange={nested('asPathLength')} params={params?.asPathLength} />
			<Divider />

			<AsPathSetForm value={value.matchAsPathSet} onChange={nested('matchAsPathSet')} params={params?.matchAsPathSet} />
			<Divider />

			<MatchSetForm title="Match Community Set" value={value.matchCommunitySet} onChange={nested('matchCommunitySet')} params={params?.matchCommunitySet} />
			<MatchSetForm
				title="Match Extended Community Set"
				value={value.matchExtCommunitySet}
				onChange={nested('matchExtCommunitySet')}
				params={params?.matchExtCommunitySet}
			/>
			<MatchSetForm
				title="Match Large Community Set"
				value={value.matchLargeCommunitySet}
				onChange={nested('matchLargeCommunitySet')}
				params={params?.matchLargeCommunitySet}
			/>
			<Divider />

			<ParamBox label={t('Next Hop In List')} value={value.nextHopInList} onChange={handleChange('nextHopInList')} param_desc={params?.nextHopInList} />
			<Divider />

			<HorizontalStack>
				<ParamBox label={t('RPKI')} value={value.rpki} onChange={handleChange('rpki')} param_desc={params?.rpki} />
				<ParamBox label={t('Route Type')} value={value.routeType} onChange={handleChange('routeType')} param_desc={params?.routeType} />
			</HorizontalStack>
		</Stack>
	);
}

//---------------------------------------------------------
// Component
//---------------------------------------------------------
export default function ConditionSetForm(props: {value: IConditionSet; onChange: (update: Update<IConditionSet>) => void; params?: any}) {
	const {value, onChange, params} = props;

	const handleBgpConditionsChange = useCallback((update: Update<IBgpConditions>) => onChange(prev => ({...prev, bgpConditions: update(prev.bgpConditions)})), [onChange]);
	const handleSetChange = useCallback(
		(field: 'matchNeighborSet' | 'matchPrefixSet', key: string) => (data: any) => onChange(prev => ({...prev, [field]: {...prev[field], [key]: data}})),
		[onChange],
	);

	return (
		<AccordionBox title={t('BGP Conditions')}>
			<Stack spacing={2} sx={{
				width: '100%'
			}}>
				<BgpConditionsForm value={value.bgpConditions} onChange={handleBgpConditionsChange} params={params?.bgpConditions} />

				<HorizontalStack>
					<ParamBox
						label={t('Match Neighbor Set')}
						value={value.matchNeighborSet?.neighborSet}
						onChange={handleSetChange('matchNeighborSet', 'neighborSet')}
						param_desc={params?.matchNeighborSet?.neighborSet}
					/>
					<ParamBox
						label={t('Option')}
						value={value.matchNeighborSet?.matchSetOption}
						onChange={handleSetChange('matchNeighborSet', 'matchSetOption')}
						param_desc={params?.matchNeighborSet?.matchSetOption}
					/>
				</HorizontalStack>

				<HorizontalStack>
					<ParamBox
						label={t('Match Prefix Set')}
						value={value.matchPrefixSet?.prefixSet}
						onChange={handleSetChange('matchPrefixSet', 'prefixSet')}
						param_desc={params?.matchPrefixSet?.prefixSet}
					/>
					<ParamBox
						label={t('Option')}
						value={value.matchPrefixSet?.matchSetOption}
						onChange={handleSetChange('matchPrefixSet', 'matchSetOption')}
						param_desc={params?.matchPrefixSet?.matchSetOption}
					/>
				</HorizontalStack>
			</Stack>
		</AccordionBox>
	);
}
