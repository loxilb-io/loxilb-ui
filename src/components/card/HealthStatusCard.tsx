//---------------------------------------------------------
// Health Status Card for Endpoint Monitoring
//---------------------------------------------------------
import {Box, Typography, LinearProgress, Chip} from '@mui/material';
import {useLiveMetrics} from 'hooks/query/metricsHook';
import {useInstanceFlavor} from 'hooks/query/flavorHook';
import {t} from 'i18next';
import {useMemo} from 'react';
import {IInstance} from 'types/oam';
import CardBase from './CardBase';
import {derive_endpoint_health} from './cardMetricsLogic';
import MetricFigure from './MetricFigure';
import MetricScrapeState from './MetricScrapeState';

//---------------------------------------------------------
// Component Props
//---------------------------------------------------------
interface HealthStatusCardProps {
	title: string;
	instance: IInstance | null;
}

//---------------------------------------------------------
// Functional Component
//---------------------------------------------------------
export default function HealthStatusCard(props: HealthStatusCardProps) {
	const {title, instance} = props;

	// Get live metrics with polling
	const {metrics: liveMetrics, isLoading, failure: scrapeFailure, refetch: refetchMetrics} = useLiveMetrics(instance);

	// Derivation lives in cardMetricsLogic so the "absent ≠ zero" rule is
	// unit-testable without a renderer.
	const healthData = useMemo(() => derive_endpoint_health(liveMetrics), [liveMetrics]);
	const reported = healthData.status !== 'unknown';
	// ⚠️ On the gateway a host whose health probe is not active reports ok
	// unless forced down (gauge HELP), so this percentage is not measured
	// health for every host it counts. loxilb documents no such rule, so the
	// caveat is the gateway's alone.
	const {flavor} = useInstanceFlavor(instance);
	const unprobedCountAsHealthy = flavor === 'inference-gateway' && (healthData.total ?? 0) > 0;

	// Status configuration
	const statusConfig = {
		excellent: { color: 'success', label: 'Excellent', bgColor: 'success.light' },
		good: { color: 'info', label: 'Good', bgColor: 'info.light' },
		warning: { color: 'warning', label: 'Warning', bgColor: 'warning.light' },
		critical: { color: 'error', label: 'Critical', bgColor: 'error.light' },
		'no-endpoints': { color: 'grey', label: 'No Endpoints', bgColor: 'grey.300' },
		unknown: { color: 'grey', label: 'Unknown', bgColor: 'grey.300' }
	};

	const statusKey = healthData.status as keyof typeof statusConfig;
	const currentStatus = statusConfig[statusKey];

	// A refused or disabled scrape is not this instance declining to publish a
	// metric — say which it was, instead of falling through to "not reported".
	if (scrapeFailure) return <MetricScrapeState title={title} failure={scrapeFailure} onRetry={refetchMetrics} />;

	if (isLoading) {
		return (
			<CardBase title={title}>
				<Box
					sx={{
						display: 'flex',
						justifyContent: 'center',
						p: 3
					}}>
					<Typography variant="body2" color="textSecondary">Loading...</Typography>
				</Box>
			</CardBase>
		);
	}

	return (
		<CardBase title={title}>
			<Box
				sx={{
					display: 'flex',
					flexDirection: 'column',
					gap: 2
				}}>
				{/* Health Percentage */}
				<Box sx={{
					textAlign: 'center'
				}}>
					<Typography component="p" variant="h2" sx={{
						color: reported ? `${currentStatus.color}.main` : 'text.disabled',
						fontWeight: 'bold'
					}}>
						{reported ? `${healthData.healthPercentage}%` : t('N/A')}
					</Typography>
					<Chip
						label={t(statusConfig[statusKey].label)}
						color={currentStatus.color as any}
						size="small"
					/>
				</Box>

				{/* Progress Bar. Unknown health gets an indeterminate-looking empty
				    track, never a full or a zero bar — both of those are claims. */}
				<Box>
					<LinearProgress
						variant="determinate"
						value={healthData.healthPercentage ?? 0}
						color={currentStatus.color as any}
						sx={{
							height: 8,
							borderRadius: 4,
							backgroundColor: 'grey.200',
							...(reported ? {} : {opacity: 0.4})
						}}
					/>
				</Box>

				{/* Detailed Counts */}
				<Box
					sx={{
						display: 'flex',
						justifyContent: 'space-between'
					}}>
					<MetricFigure color="success.main" value={healthData.healthy} label={t('Healthy')} />
					<MetricFigure color="error.main" value={healthData.unhealthy} label={t('Unhealthy')} />
					<MetricFigure color="primary.main" value={healthData.total} label={t('Total')} />
				</Box>

				{/* Status Message */}
				{healthData.status === 'no-endpoints' && (
					<Typography variant="body2" color="textSecondary" sx={{
						textAlign: 'center'
					}}>
						{t('No endpoints configured')}
					</Typography>
				)}
				{unprobedCountAsHealthy && (
					<Typography
						variant="caption"
						sx={{
							color: 'text.secondary',
							textAlign: 'center'
						}}>
						{t('Hosts without an active health probe count as healthy.')}
					</Typography>
				)}
				{!reported && (
					<Typography variant="body2" color="textSecondary" sx={{
						textAlign: 'center'
					}}>
						{t('Metrics collection is not enabled on this instance')}
					</Typography>
				)}
			</Box>
		</CardBase>
	);
}