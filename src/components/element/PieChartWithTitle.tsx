//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {Box, Typography} from '@mui/material';
import {pieClasses, PieChart, PieValueType} from '@mui/x-charts';
import {t} from 'i18next';

//---------------------------------------------------------
// Functional Component
//---------------------------------------------------------
export default function PieChartWithTitle(props: {title?: string; data: PieValueType[]}) {
	const {title, data} = props;

	// No fixed width: the chart fills its container. It used to be a hard 230px,
	// so a row of three inside a card narrower than ~700px overflowed and the
	// card's overflow:hidden silently swallowed the third chart — a metric
	// vanishing rather than shrinking.
	const pie_param = {
		height: 200,
		margin: {right: 5},
		hideLegend: true,
	};

	const totalValue = data.reduce((sum, item) => sum + item.value, 0);

	const processedData = [...data];
	if (totalValue < 100) {
		const remainingValue = 100 - totalValue;
		processedData.push({
			id: data.length,
			label: t(`Available`),
			value: remainingValue,
		});
	}

	// const colors = [...chart_color.slice(0, processedData.length - 1), '#E0E0E0'];

	return (
		<Box
			sx={{
				flexGrow: 1,
				minWidth: 0,
				width: '100%',
				gap: 2,
				display: 'flex',
				flexDirection: 'column',
				alignItems: 'center'
			}}>
			{title && (
				<Typography variant="subtitle2" sx={{
					color: 'text.secondary'
				}}>
					{title}
				</Typography>
			)}

			<PieChart
				{...pie_param}
				series={[
					{
						data: processedData,
						arcLabel: item => item.label?.split(' - ')[0] ?? '',
						arcLabelMinAngle: 35,
						highlightScope: {fade: 'global', highlight: 'item'},
						faded: {innerRadius: 30, additionalRadius: -30, color: 'gray'},
						valueFormatter: value => `${value.value.toFixed(1)}%`,
					},
				]}
				sx={{
					[`& .${pieClasses.arcLabel}`]: {
						fontSize: '0.8rem',
					},
				}}
			/>
		</Box>
	);
}
