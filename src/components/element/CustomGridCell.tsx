//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import BedtimeIcon from '@mui/icons-material/Bedtime';
import CircleIcon from '@mui/icons-material/Circle';
import CoronavirusIcon from '@mui/icons-material/Coronavirus';
import HotelIcon from '@mui/icons-material/Hotel';
import PauseIcon from '@mui/icons-material/Pause';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import {Box, capitalize, Chip, Typography} from '@mui/material';
import {get_root_url, is_active_status} from 'common';
import {t} from 'i18next';
import {FONT_MONO} from 'theme';
import SimpleButton from './SimpleButton';
import TooltipMark from './TooltipMark';

//---------------------------------------------------------
// Functional Component
//---------------------------------------------------------
export const UsageCell = (params: any) => {
	const amount = params.value.amount;
	const percent = params.value.percent; // includes % sign

	const percent_number = Number(percent.replace('%', ''));
	const cur_color = percent_number > 80 ? 'error' : percent_number > 50 ? 'warning' : 'success';

	return (
		<Box
			sx={{
				width: '100%',
				height: '100%',
				display: 'flex',
				alignItems: 'center',
				justifyContent: 'flex-start',
				gap: '5px'
			}}>
			<CircleIcon color={cur_color} sx={{fontSize: '16px'}} />
			<Typography variant="body2" sx={{color: `${cur_color}.main`}}>
				{`${amount} (${percent})`}
			</Typography>
		</Box>
	);
};

export const StatusCell = (params: any) => {
	const status_map = {
		D: {label: 'Uninterruptible Sleep', icon: HotelIcon, color: 'warning.main'},
		S: {label: 'Sleeping', icon: BedtimeIcon, color: 'info.main'},
		R: {label: 'Running', icon: PlayArrowIcon, color: 'success.main'},
		T: {label: 'Stopped', icon: PauseIcon, color: 'error.main'},
		Z: {label: 'Zombie', icon: CoronavirusIcon, color: 'grey.500'},
	};
	// A state not in the map is shown as sent; an absent one shows nothing.
	const state = params.value as keyof typeof status_map;

	return (
		<Box
			sx={{
				height: '100%',
				display: 'flex',
				gap: '5px',
				alignItems: 'center'
			}}>
			<Box
				sx={{
					display: 'flex',
					justifyContent: 'center',
					alignItems: 'center'
				}}>
				{params.value === 'D' && <HotelIcon sx={{color: 'warning.main', height: '20px'}} />}
				{params.value === 'S' && <BedtimeIcon sx={{color: 'info.main', height: '16px'}} />}
				{params.value === 'R' && <PlayArrowIcon sx={{color: 'success.main', height: '22px'}} />}
				{params.value === 'T' && <PauseIcon sx={{color: 'error.main', height: '20px'}} />}
				{params.value === 'Z' && <CoronavirusIcon sx={{color: 'grey.500', height: '16px'}} />}
			</Box>
			<Typography variant="caption">
				{status_map[state]?.label ? t(status_map[state].label) : state ? t('Unknown ({{value}})', {value: state}) : ''}
			</Typography>
		</Box>
	);
};

// Single semantic mapping for state values, shared by every state column:
// healthy → green, in-transition → amber, deliberately off → gray, and only
// genuine failure → red. Before this, CONNECTING rendered as red — a tunnel
// coming up looked identical to a broken one.
// Domain vocabularies the generic is_active_status list doesn't know:
// HA MASTER holds the VIP (healthy-active); a cert reading VALID is fine.
const ACTIVE_STATES = ['master', 'valid'];
// 'expires in' catches the cert countdown ("EXPIRES IN 12d") — urgent, not broken.
const TRANSITIONAL_STATES = ['connecting', 'pending', 'init', 'rekeying', 'negotiating', 'installing', 'routed', 'starting', 'expires in'];
// HA BACKUP is a healthy standby and NOT_DEFINED means HA isn't configured —
// neither is a failure, so both stay gray instead of red.
const NEUTRAL_STATES = ['disabled', 'off', 'none', 'unknown', 'n/a', 'inactive', 'backup', 'not_defined'];

export function state_color(value: any): 'success' | 'warning' | 'error' | 'disabled' {
	if (is_active_status(value)) return 'success';
	if (typeof value === 'string') {
		const lower = value.trim().toLowerCase();
		// A blank state is "not reported", not a failure — e.g. a cert whose
		// notAfter is missing. Red here is a false alarm with no label to explain it.
		if (lower === '') return 'disabled';
		if (ACTIVE_STATES.includes(lower)) return 'success';
		if (TRANSITIONAL_STATES.some(s => lower.includes(s))) return 'warning';
		if (NEUTRAL_STATES.includes(lower)) return 'disabled';
	}
	return 'error';
}

export const StateCell = (params: any) => {
	const cur_color = state_color(params.value);
	const state_msg = typeof params.value === 'string' ? params.value.toUpperCase() : t(params.value ? 'OK' : 'Error');

	return (
		<Box
			sx={{
				height: '100%',
				display: 'flex',
				alignItems: 'center',
				gap: '5px'
			}}>
			<CircleIcon color={cur_color} sx={{fontSize: '16px'}} />
			<Typography variant="body2" sx={{color: cur_color === 'disabled' ? 'text.secondary' : `${cur_color}.main`}}>
				{state_msg}
			</Typography>
		</Box>
	);
};

// The gateway's dataplane status codes. 5 is in transition, not a failure.
function sync_text(code: any): string {
	switch (code) {
		case 0:
			return t('OK');
		case 1:
			return t('Create failed');
		case 2:
			return t('Remove failed');
		case 3:
			return t('Change failed');
		case 4:
			return t('Unknown error');
		case 5:
			return t('In progress');
		default:
			return t('Error{{code}}', {code: `(${code})`});
	}
}

export const SyncCell = (params: any) => {
	const cur_color = params.value === 0 ? 'success' : params.value === 5 ? 'warning' : 'error';
	const state_msg = sync_text(params.value);

	return (
		<Box
			sx={{
				height: '100%',
				display: 'flex',
				alignItems: 'center',
				gap: '5px'
			}}>
			<CircleIcon color={cur_color} sx={{fontSize: '16px'}} />
			<Typography variant="body2" sx={{color: `${cur_color}.main`}}>
				{state_msg}
			</Typography>
		</Box>
	);
};

export const BooleanCell = (params: any) => {
	const cur_color = is_active_status(params.value) ? 'success' : 'disabled';
	const state_msg = typeof params.value === 'string' ? capitalize(t(params.value).toLowerCase()) : t(params.value ? 'True' : 'False');

	return (
		<Box
			sx={{
				height: '100%',
				display: 'flex',
				alignItems: 'center',
				gap: '5px'
			}}>
			<CircleIcon color={cur_color} sx={{fontSize: '16px'}} />
			<Typography variant="body2" sx={{color: cur_color === 'success' ? 'success.main' : undefined}}>
				{state_msg}
			</Typography>
		</Box>
	);
};

// Compact variant for dashboard-card inner tables; shares the semantic
// mapping above so e.g. HA BACKUP/NOT_DEFINED never render red.
export const StateCellSmall = (params: any) => {
	const cur_color = state_color(params.value);
	const state_msg = typeof params.value === 'string' ? params.value.toUpperCase() : t(params.value ? 'OK' : 'Error');

	return (
		<Box
			sx={{
				height: '100%',
				display: 'flex',
				alignItems: 'center',
				gap: '5px'
			}}>
			<CircleIcon color={cur_color} sx={{fontSize: '12px'}} />
			<Typography variant="caption" sx={{
				color: cur_color === 'disabled' ? 'text.secondary' : `${cur_color}.main`,
				paddingTop: '2px'
			}}>
				{state_msg}
			</Typography>
		</Box>
	);
};

export const OnOffCell = (params: any) => {
	const reported = typeof params.value === 'boolean';
	const cur_color = reported ? (params.value ? 'success' : 'error') : 'disabled';
	const label = t(reported ? (params.value ? 'Enabled' : 'Disabled') : 'Not reported');
	return (
		<Box
			sx={{
				height: '100%',
				display: 'flex',
				alignItems: 'center',
				gap: '5px'
			}}>
			<CircleIcon color={cur_color} sx={{fontSize: '16px'}} />
			<Typography variant="body2">{label}</Typography>
		</Box>
	);
};

export const MultiLineCell = (params: any) => (
	<Box
		sx={{
			height: '100%',
			display: 'flex',
			alignItems: 'center'
		}}>
		<Typography
			variant="body2"
			sx={{
				width: '100%',
				whiteSpace: 'pre-wrap'
			}}>
			{params.value}
		</Typography>
	</Box>
);

export const TextCell = (params: any) => {
	// Empty cells render an explicit dash: a blank cell reads as a rendering
	// bug, a dash reads as "no value" (AWS-console convention).
	const has_value = params.value !== null && params.value !== undefined && params.value.toString() !== '';
	return (
		<Box
			sx={{
				height: '100%',
				display: 'flex',
				alignItems: 'center'
			}}>
			<Typography
				variant="body2"
				sx={{
					color: has_value ? undefined : 'text.secondary',
					width: '100%',
					textOverflow: 'ellipsis',
					overflow: 'hidden',
					whiteSpace: 'nowrap'
				}}>
				{has_value ? params.value.toString() : '–'}
			</Typography>
		</Box>
	);
};

// Identifiers (IPs, MACs, CIDRs, ports, IDs) and counters: monospace with
// tabular digits so values align vertically and copy cleanly.
export const MonoCell = (params: any) => {
	const has_value = params.value !== null && params.value !== undefined && params.value.toString() !== '';
	return (
		<Box
			sx={{
				height: '100%',
				display: 'flex',
				alignItems: 'center'
			}}>
			<Typography
				variant="body2"
				sx={{
					color: has_value ? undefined : 'text.secondary',
					width: '100%',
					textAlign: params.colDef?.align ?? 'left',
					textOverflow: 'ellipsis',
					overflow: 'hidden',
					whiteSpace: 'nowrap',
					fontFamily: FONT_MONO,
					fontVariantNumeric: 'tabular-nums'
				}}>
				{has_value ? params.value.toString() : '–'}
			</Typography>
		</Box>
	);
};

// Neutral type badge for enum-ish values (protocol, NAT mode, …): outlined
// gray, never colored — color stays reserved for state columns so a row's
// single status indicator remains the eye-catcher.
export const TagCell = (params: any) => {
	const label = params.value !== null && params.value !== undefined ? params.value.toString() : '';
	if (!label)
		return (
			<Box
				sx={{
					height: '100%',
					display: 'flex',
					alignItems: 'center'
				}}>
				<Typography variant="body2" sx={{
					color: 'text.secondary'
				}}>
					–
				</Typography>
			</Box>
		);
	return (
		<Box
			sx={{
				height: '100%',
				display: 'flex',
				alignItems: 'center'
			}}>
			<Chip size="small" variant="outlined" label={label} sx={{borderRadius: '4px', color: 'text.secondary', fontWeight: 500}} />
		</Box>
	);
};

// Generic labelled chip. value: {label, color?} | null — null renders nothing.
// The label always carries the meaning in text (a11y: never color alone).
export const ChipCell = (params: any) => {
	if (!params.value?.label) return null;
	return (
		<Box
			sx={{
				height: '100%',
				display: 'flex',
				alignItems: 'center'
			}}>
			<Chip size="small" label={t(params.value.label)} color={params.value.color ?? 'default'} sx={{borderRadius: '4px'}} />
		</Box>
	);
};

export const LogLevelCell = (params: any) => {
	// Handle both old format (severity/level) and new format (just level)
	const value = params.value || '';
	const parts = value.split('/');
	const level = parts.length > 1 ? parts[1] : parts[0]; // If split by /, use second part, otherwise use first part
	
	// The level name is body2 — normal-size text, so its color must clear
	// WCAG AA at 4.5:1. DEBUG used to render in `secondary` (brand orange,
	// 3.18:1) and failed; it is the lowest severity, so muted gray both reads
	// correctly and passes. The dot takes the same token as the text: one
	// color per level, and the text always carries the meaning on its own.
	const color = ((): string => {
		switch (level?.toUpperCase()) {
			case 'INFO':
				return 'info.main';
			case 'WARNING':
				return 'warning.main';
			case 'ERROR':
				return 'error.main';
			case 'DEBUG':
				return 'text.secondary';
			case 'CRITICAL':
				return 'error.main';
			default:
				return 'primary.main';
		}
	})();

	return (
		<Box
			sx={{
				height: '100%',
				display: 'flex',
				alignItems: 'center',
				gap: '5px'
			}}>
			<CircleIcon sx={{color, fontSize: '16px'}} />
			<Typography variant="body2" sx={{color}}>
				{level?.toUpperCase() || 'UNKNOWN'}
			</Typography>
		</Box>
	);
};

export const StateAndNameCell = (params: any) => {
	const state: boolean = params.value.split('%')[0] === 'true';
	const name = params.value.split('%')[1];

	const cur_color = state ? 'success' : 'disabled';

	return (
		<Box
			sx={{
				height: '100%',
				display: 'flex',
				alignItems: 'center',
				gap: '5px'
			}}>
			<CircleIcon color={cur_color} sx={{fontSize: '16px'}} />
			<Typography variant="body2">{name}</Typography>
		</Box>
	);
};

export const LinkCell = (params: any) => {
	const url = params.value.url ? params.value.url : '#';
	const text = params.value.data ? params.value.data : '';

	const handleOpenLink = () => {
		const root_url = get_root_url();
		window.open(root_url + url, '_blank', 'noopener,noreferrer');
	};

	return (
		<Box
			sx={{
				height: '100%',
				display: 'flex',
				alignItems: 'center'
			}}>
			<Typography variant="body2" color="primary">
				{text}
			</Typography>
			{text && text !== '-' && <SimpleButton type="jump" onClick={handleOpenLink} />}
		</Box>
	);
};

export const SublineHeader = (props: {header: string; subheader: string}) => {
	return (
		<Box
			sx={{
				display: 'flex',
				alignItems: 'center',
				gap: '5px'
			}}>
			<Typography variant="subtitle2">{props.header}</Typography>
			<Typography variant="caption">{props.subheader}</Typography>
		</Box>
	);
};

export const ToolTipHeader = (props: {header: string; tooltip: string}) => {
	return (
		<Box
			sx={{
				display: 'flex',
				alignItems: 'center',
				gap: '5px'
			}}>
			<Typography variant="subtitle2">{props.header}</Typography>
			<TooltipMark content={props.tooltip} />
		</Box>
	);
};
