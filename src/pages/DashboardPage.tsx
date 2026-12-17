//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {Box, Button, Paper, Typography} from '@mui/material';
import {get_local_storage, save_local_storage} from 'common';
import type {InstanceFlavor} from 'api/capabilities';
import {useInstanceCapabilities} from 'hooks/query/flavorHook';
import {dashboardLayoutKey, PREFERENCE_KEYS} from 'preferences';
import {applicableGwSummaryCards, BASE_DASHBOARD_LAYOUT, defaultLayoutFor, reconcileDashboardLayout} from './dashboardLayout';
import {
	GwActiveStreamsCard,
	GwAiEventsCard,
	GwKvExactCard,
	GwPersistenceCard,
	GwWorkerFreshnessCard,
} from 'components/card/GatewaySummaryCards';
import GatewayReadinessBanner from 'components/observability/GatewayReadinessBanner';
import RealTimeRateCard from 'components/card/RealTimeRateCard';
import CriticalMetricCard from 'components/card/CriticalMetricCard';
import HealthStatusCard from 'components/card/HealthStatusCard';
import ConnectionFlowCard from 'components/card/ConnectionFlowCard';
import HACard from 'components/card/HACard';
import SystemLogCard from 'components/card/SystemLogCard';
import SystemUsageCard from 'components/card/SystemUsageCard';
import {useInstanceFromURL} from 'hooks/instanceHook';
import {useInstanceHealth} from 'hooks/query/healthHook';
import {t} from 'i18next';
import {ReactNode, useEffect, useRef, useState} from 'react';
import GridLayout, {LayoutItem, noCompactor, useContainerWidth} from 'react-grid-layout';
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';
import {Alert, AlertTitle, CircularProgress} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';

const GRID_CONFIG = {cols: 12, rowHeight: 300};
// A drag starts on the press, not after the grid's default 3 px.
const DRAG_CONFIG = {cancel: '.no-drag', threshold: 0};
const RESIZE_CONFIG = {enabled: false};
// compaction OFF + collision prevention: cards stay exactly where the
// layout places them. Without this, RGL vertical-compacts on every
// re-render (e.g. the 1s metrics poll, or a log-filter change) and
// persists the reflow, floating the full-width log card upward.
const COMPACTOR = {...noCompactor, preventCollision: true};

interface IDashboardGrid {
	layout: LayoutItem[];
	onLayoutChange: (layout: readonly LayoutItem[]) => void;
	onDragging: (dragging: boolean) => void;
	children: ReactNode;
}

// Measured grid: fills the viewport instead of the old hard-coded 1200px
// column that left dead space on wide NOC displays. A component of its own,
// because the width hook looks for its element on mount only, and the page
// mounts before the grid does.
function DashboardGrid({layout, onLayoutChange, onDragging, children}: IDashboardGrid) {
	const {width, containerRef} = useContainerWidth();
	return (
		<GridLayout
			className="layout"
			innerRef={containerRef}
			width={width}
			layout={layout}
			gridConfig={GRID_CONFIG}
			dragConfig={DRAG_CONFIG}
			resizeConfig={RESIZE_CONFIG}
			compactor={COMPACTOR}
			onLayoutChange={onLayoutChange}
			onDragStart={() => onDragging(true)}
			onDragStop={() => onDragging(false)}
		>
			{children}
		</GridLayout>
	);
}

// Layout persistence is per-flavor (`dashboard_layout_v3:<flavor>`) with the
// old global v2 key kept as a READ-ONLY migration source: a saved v2 layout
// seeds the first v3 open of each flavor, and the old length-equality check
// is replaced by key-set reconciliation so adding a card amends a saved
// layout instead of silently resetting it (see `reconcileDashboardLayout`).
const LEGACY_LAYOUT_KEY = PREFERENCE_KEYS.dashboardLayoutLegacy;

function readStoredLayout(key: string): unknown {
	const raw = get_local_storage(key);
	if (!raw) return undefined;
	try {
		return JSON.parse(raw);
	} catch {
		return undefined;
	}
}

interface ILoadedLayout {
	key: string | null;
	items: LayoutItem[];
	// True when the read amended the stored layout or migrated a v2 one.
	persist: boolean;
}

// While the /version probe is unresolved (no key) the in-memory base defaults
// are shown and nothing is persisted. Otherwise v3 for this flavor, else the
// global v2 as a read-only migration source, reconciled against the current
// card key set either way (the key-set reconciliation is also what folds the
// gateway summary cards into a layout saved before they existed — amended,
// never reset). It is persisted only when reconciliation amended something or
// a v2 layout was migrated: an untouched default needs no stored copy, and the
// v2 value itself is never rewritten or deleted.
function loadDashboardLayout(key: string | null, flavor: InstanceFlavor | undefined): ILoadedLayout {
	const defaults = defaultLayoutFor(BASE_DASHBOARD_LAYOUT as LayoutItem[], flavor);
	if (!key) return {key, items: defaults, persist: false};
	const stored = readStoredLayout(key) ?? readStoredLayout(LEGACY_LAYOUT_KEY);
	const {layout, changed} = reconcileDashboardLayout(stored, defaults);
	return {key, items: layout, persist: stored !== undefined && (changed || readStoredLayout(key) === undefined)};
}

//---------------------------------------------------------
// Functional Component
//---------------------------------------------------------
export default function DashboardPage() {
	const inst = useInstanceFromURL();
	
	// Check instance health to prevent polling down instances (only on page load, no automatic polling)
	const {health, isLoading: healthLoading, refetch: refreshHealth} = useInstanceHealth(inst, true);
	const isInstanceDown = health?.isHealthy === false;

	// While the /version probe is unresolved (or no instance is selected) the
	// layout must be neither read nor persisted — a denied or in-flight probe
	// must not adopt the wrong flavor's saved geometry, and a save made in
	// that window would land under a flavor the operator never chose. The
	// same resolution drives the card set: gateway summary panels mount only
	// on a PROVEN gateway flavor (registry-checked), so no gateway-only
	// telemetry request can leave for an OSS or unresolved instance.
	const capabilities = useInstanceCapabilities();
	const resolvedFlavor = capabilities.resolved ? capabilities.flavor : undefined;

	// RealTimeRateCard components will handle their own metrics fetching and time series accumulation

	const GW_CARD_COMPONENTS: Record<string, React.JSX.Element> = {
		'gw-ai-events': <GwAiEventsCard instance={inst} />,
		'gw-active-streams': <GwActiveStreamsCard instance={inst} />,
		'gw-worker-freshness': <GwWorkerFreshnessCard instance={inst} />,
		'gw-kv-exact': <GwKvExactCard instance={inst} />,
		'gw-persistence': <GwPersistenceCard instance={inst} />,
	};

	const CARD_CONFIG = [
		// === SYSTEM OVERVIEW ===
		{key: 'system-usage', component: <SystemUsageCard instance={inst} />},
		{key: 'ha', component: <HACard instance={inst} />},

		// === CRITICAL METRICS (Administrator Focus) ===
		{key: 'connection-flows', component: <ConnectionFlowCard title={t('Connection Tracking')} instance={inst} />},
		{key: 'health-status', component: <HealthStatusCard title={t('Endpoint Health')} instance={inst} />},
		{key: 'lb-rules', component: <CriticalMetricCard title={t('Load Balancer Rules')} instance={inst} metricField="loxilb_lb_rules" description={t('Active LB rules')} warningThreshold={50} criticalThreshold={100} />},

		// === REAL-TIME TRAFFIC MONITORING ===
		// Aggregate rates only, derived client-side as per-second deltas of the
		// cumulative counters (the gateway deleted the pre-computed rps_* gauges).
		{key: 'total-traffic-rate', component: <RealTimeRateCard title={t('Total Traffic Rate')} instance={inst} counterField="loxilb_processed_bytes_total" unit="bps" />},
		{key: 'total-packet-rate', component: <RealTimeRateCard title={t('Total Packet Rate')} instance={inst} counterField="loxilb_processed_packets_total" unit="pps" />},
		{key: 'total-error-rate', component: <RealTimeRateCard title={t('Total Error Rate')} instance={inst} counterField="loxilb_errors_total" unit="eps" />},

		// === SYSTEM LOGS AND DIAGNOSTICS ===
		{key: 'system-log', component: <SystemLogCard />},

		// === GATEWAY SUMMARY (registry-composed, gateway flavor only) ===
		...applicableGwSummaryCards(resolvedFlavor).map(c => ({key: c.key, component: GW_CARD_COMPONENTS[c.key]})),
	];

	// Rows are contiguous with NO vertical gaps (the geometry, and the reason it
	// must stay gap-free, live in dashboardLayout.ts next to the gateway rows
	// that chain off its end).
	const DEFAULT_LAYOUT = BASE_DASHBOARD_LAYOUT as LayoutItem[];

	const storageKey = resolvedFlavor ? dashboardLayoutKey(resolvedFlavor) : null;

	// The layout carries the storage key it was read for, and it is read in the
	// render in which that key changes, so the grid always gets a card set and
	// the layout for it together. A grid given the new cards one render before
	// their layout would place them itself and report that as a layout change,
	// over the one the operator saved. The grid stays mounted, so the cards keep
	// what the operator set in them. The exception is a drag in progress: the
	// grid takes no new layout until the release, and then reports the old one
	// under the new key. A new grid drops that drag.
	const [loaded, set_loaded] = useState<ILoadedLayout | null>(null);
	const [gridId, set_gridId] = useState(0);
	const [dragging, set_dragging] = useState(false);
	let current = loaded;
	if (!current || current.key !== storageKey) {
		if (dragging) {
			set_dragging(false);
			set_gridId(gridId + 1);
		}
		current = loadDashboardLayout(storageKey, resolvedFlavor);
		set_loaded(current);
	}
	const layout = current.items;
	const currentKey = useRef(storageKey);
	currentKey.current = storageKey;

	// The flavor's gap-free default: shared base plus the registry-applicable
	// gateway summary rows.
	const FLAVOR_DEFAULT_LAYOUT = defaultLayoutFor(DEFAULT_LAYOUT, resolvedFlavor);

	const handleLayoutChange = (newLayout: any) => {
		// A report from a grid that was rendered for another flavor.
		if (storageKey !== currentKey.current) return;
		set_loaded({key: storageKey, items: newLayout, persist: false});
		if (storageKey) save_local_storage(storageKey, JSON.stringify(newLayout));
	};

	const handleClick = () => {
		set_loaded({key: storageKey, items: FLAVOR_DEFAULT_LAYOUT, persist: false});
		if (storageKey) save_local_storage(storageKey, JSON.stringify(FLAVOR_DEFAULT_LAYOUT));
	};

	const persistKey = current.persist ? current.key : null;
	const persistItems = current.items;
	useEffect(() => {
		if (persistKey) save_local_storage(persistKey, JSON.stringify(persistItems));
	// eslint-disable-next-line react-hooks/exhaustive-deps -- written once per read; a later layout change saves itself
	}, [persistKey]);

	// Show error state if instance is down
	if (isInstanceDown) {
		return (
			<Box
				sx={{
					width: '100%',
					height: '100%',
					display: 'flex',
					flexDirection: 'column',
					alignItems: 'center',
					justifyContent: 'center',
					padding: '40px'
				}}>
				<Alert severity="error" sx={{ width: '100%', maxWidth: '600px', mb: 3 }}>
					<AlertTitle>{t('Instance Unavailable')}</AlertTitle>
					{t('The instance "{{name}}" is currently down or unreachable. Dashboard metrics cannot be loaded.', { name: inst?.name || 'Unknown' })}
				</Alert>
				<Typography
					variant="body2"
					sx={{
						color: 'text.secondary',
						textAlign: 'center',
						mb: 3
					}}>
					{t('Please check the instance status and return to the dashboard once the instance is healthy.')}
				</Typography>
				<Button
					variant="outlined"
					onClick={() => refreshHealth()}
					disabled={healthLoading}
					startIcon={healthLoading ? <CircularProgress size={16} aria-label={t('Loading...')} /> : <RefreshIcon />}
				>
					{healthLoading ? t('Checking...') : t('Recheck Health')}
				</Button>
			</Box>
		);
	}

	// Show loading state while checking health
	if (inst && health === null && healthLoading) {
		return (
			<Box
				sx={{
					width: '100%',
					height: '100%',
					display: 'flex',
					flexDirection: 'column',
					alignItems: 'center',
					justifyContent: 'center',
					padding: '40px'
				}}>
				<CircularProgress size={48} sx={{ mb: 3 }} aria-label={t('Checking Instance Status...')} />
				<Typography variant="h6" component="p" gutterBottom>
					{t('Checking Instance Status...')}
				</Typography>
				<Typography
					variant="body2"
					sx={{
						color: 'text.secondary',
						textAlign: 'center'
					}}>
					{t('Verifying that "{{name}}" is accessible before loading dashboard.', { name: inst?.name || 'Unknown' })}
				</Typography>
			</Box>
		);
	}

	return (
		<Box
			sx={{
				width: '100%',
				height: '100%'
			}}>
			<Box
				sx={{
					display: 'flex',
					gap: '20px',
					marginLeft: '10px'
				}}>
				<Typography variant="h5" component="h2">{t('Dashboard')}</Typography>
				<Button color="secondary" variant="outlined" size="small" onClick={handleClick}>
					{t('Reset Layout')}
				</Button>
			</Box>

			<GatewayReadinessBanner instance={inst} active={resolvedFlavor === 'inference-gateway'} />

			{layout && (
				<DashboardGrid
					key={gridId}
					layout={layout}
					onLayoutChange={handleLayoutChange}
					onDragging={set_dragging}
				>
					{CARD_CONFIG.map(({key, component}) => (
						<Paper
						key={key}
						elevation={0}
						sx={{
							border: '1px solid',
							borderColor: 'divider',
							overflow: 'hidden',
							// Borders-by-default surface idiom: shadow appears only on
							// hover, as a soft lift that doubles as a drag affordance.
							transition: 'box-shadow 200ms ease',
							'&:hover': {boxShadow: '0 2px 10px rgba(17, 51, 81, 0.10)'},
						}}
					>
							{component}
						</Paper>
					))}
				</DashboardGrid>
			)}
		</Box>
	);
}
