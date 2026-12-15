//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import React from 'react';
import {Alert, Stack, Typography} from '@mui/material';
import {isValidIPAddress} from 'common';
import useFormWithParams from 'hooks/inputFormHook';
import {useInstanceFromURL} from 'hooks/instanceHook';
import {useInstanceCapabilities} from 'hooks/query/flavorHook';
import {useModelProfiles} from 'hooks/query/queryHooks';
import {useGatewayCapabilities} from 'hooks/query/statusHook';
import {t} from 'i18next';
import {validateBackendTls} from 'types/backend_tls';
import {validateListenerLimits} from 'types/listener_limits';
import {validateInactiveTimeout, validateRoutingFields} from 'types/lb_limits';
import {describesNoEndpointStatus, noEndpointReasonText, noEndpointRefusal} from 'types/lb_no_endpoint';
import {circuitBreakerEditSeed, isAIEngineChange, validateAIConfiguration, validateProfileSelection} from 'types/ai_gateway';
import {lbSourceBudgetNotice, SourceBudgetNotice} from 'types/capability_status';
import {IServiceConfiguration} from 'types/load_balancer';
import {requiresKvBlockConfirmation} from 'types/kv_block_confirmation';
import {AllowedSourcesListInputForm, SecondaryIPListInputForm} from './IPListInputForm';
import AdvancedSettingsForm from './subforms/AdvancedSettingsForm';
import AIGatewaySettingsForm from './subforms/AIGatewaySettingsForm';
import BasicSettingsForm from './subforms/BasicSettingsForm';
import EndpointListForm from './subforms/EndpointListForm';
// import HealthCheckForm from './subforms/HealthCheckForm'; // Moved to EndpointListForm
//---------------------------------------------------------
// Component
//---------------------------------------------------------
// A warning only: submit stays enabled and the gateway's 412 stays the authority.
function SourceBudgetNoticeView({notice}: {notice: SourceBudgetNotice}) {
	if (notice.kind === 'caption') {
		return (
			<Typography variant="caption" color="text.secondary">
				{t('{{free}} of {{limit}} source-check slots free', {free: notice.free, limit: notice.limit})}
			</Typography>
		);
	}
	if (notice.kind === 'warning') {
		return <Alert severity="warning">{notice.reason || t('The gateway reports that the next rule created cannot carry allowed sources.')}</Alert>;
	}
	return null;
}

/**
 * A rule that can no longer stand with no endpoints gives up the answer it
 * held, the form's own 503 included: the gateway refuses 500 there
 * (rules_no_endpoint.go:78-81) and reads nothing back. The key stays, empty,
 * so that an edit carries the removal over the value the rule was read with.
 */
function withoutStrandedNoEndpointStatus(sa: IServiceConfiguration['serviceArguments']): IServiceConfiguration['serviceArguments'] {
	if (sa.no_endpoint_status === undefined || noEndpointRefusal(sa as unknown as Record<string, unknown>) === null) return sa;
	return {...sa, no_endpoint_status: undefined};
}

interface LBInputFormProps {
	onChange: (data: IServiceConfiguration & { isValid?: boolean; errors?: any }) => void;
	onValidation?: (isValid: boolean) => void;
}

export default function LBInputForm({ initialData, isEdit = false, onChange, onValidation }: LBInputFormProps & { initialData?: Partial<IServiceConfiguration>; isEdit?: boolean }) {
	// Initialize form data with initialData (same pattern as EndpointInputForm)
	const [formData, setFormData] = React.useState<IServiceConfiguration>({
		serviceArguments: {
			// Spread initialData first
			...initialData?.serviceArguments,
			// Then apply defaults (these will override the spread values)
			externalIP: initialData?.serviceArguments?.externalIP || '',
			port: initialData?.serviceArguments?.port || 0,
			protocol: initialData?.serviceArguments?.protocol || 'tcp',
			name: initialData?.serviceArguments?.name || '',
			sel: initialData?.serviceArguments?.sel ?? 0,
			mode: initialData?.serviceArguments?.mode ?? 0,
			monitor: initialData?.serviceArguments?.monitor || false,
			probetype: initialData?.serviceArguments?.probetype || '',
			// Filter out -1 sentinel values for health check fields
			probeport: (initialData?.serviceArguments?.probeport && initialData.serviceArguments.probeport !== -1) ? initialData.serviceArguments.probeport : undefined,
			probereq: initialData?.serviceArguments?.probereq || '',
			proberesp: initialData?.serviceArguments?.proberesp || '',
			probeTimeout: initialData?.serviceArguments?.probeTimeout || 1800,
			probeRetries: (initialData?.serviceArguments?.probeRetries && initialData.serviceArguments.probeRetries !== -1) ? initialData.serviceArguments.probeRetries : undefined,
			block: initialData?.serviceArguments?.block ?? 0,
			inactiveTimeOut: initialData?.serviceArguments?.inactiveTimeOut ?? 0,
			// New optional fields for API updates
			path_prefix: initialData?.serviceArguments?.path_prefix,
			path_match_mode: initialData?.serviceArguments?.path_match_mode,
			backend_protocol: initialData?.serviceArguments?.backend_protocol,
			...(isEdit ? circuitBreakerEditSeed(initialData?.serviceArguments) : {}),
		},
		secondaryIPs: initialData?.secondaryIPs || [],
		allowedSources: initialData?.allowedSources || [],
		endpoints: initialData?.endpoints || [],
	});
	const [blockSizeConfirmed, setBlockSizeConfirmed] = React.useState(false);
	// A row without an IP on the endpoint list (EndpointListForm hands over
	// only rows with one).
	const [blankEndpointRows, setBlankEndpointRows] = React.useState(false);
	// Match the form's mount-time seed; parent renders must not reclassify an edit.
	const originalServiceArguments = React.useRef(initialData?.serviceArguments ? {...initialData.serviceArguments} : undefined).current;

	// Get params for validation (still use useFormWithParams for param definitions)
	const {params} = useFormWithParams<IServiceConfiguration>('IServiceConfiguration');

	// Published profile registry for strict-rule pre-flight validation.
	// Gateway-only endpoint: never fetched for a loxilb instance.
	const inst = useInstanceFromURL();
	const caps = useInstanceCapabilities();
	const profilesQuery = useModelProfiles(caps.resolved && caps.flavor === 'inference-gateway' ? inst : null);
	// Source-check slot budget (lb_allowed_sources), CREATE only: the verdict is
	// about the next slot the gateway hands out, never about the rule being
	// edited (types/capability_status.ts). Gateway-only endpoint, so plain
	// loxilb never sees the request. The edit path relies on the gateway's 412.
	const {data: capabilityList} = useGatewayCapabilities(!isEdit && caps.resolved && caps.flavor === 'inference-gateway' ? inst : null);
	const publishedProfiles = profilesQuery.data?.profiles;

	// Derive validation from formData (no setState-in-effect — that pattern caused
	// an infinite render loop / "Maximum update depth exceeded"). The gateway
	// LoadbalanceEntry key is externalIP+port+protocol and each endpoint requires
	// endpointIP+targetPort+weight, so gate on those rather than name/IP alone.
	// Whether this instance lets a rule stand with no endpoints.
	const takesNoEndpointStatus = describesNoEndpointStatus(caps, params?.serviceArguments);

	const {errors, isValid, endpointIssues, endpointSeverity} = React.useMemo(() => {
		const e: Record<string, string> = {};
		const sa = formData.serviceArguments;
		const gateway = caps.resolved && caps.flavor === 'inference-gateway';
		const isPort = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 65535;

		if (!sa?.name?.trim()) e.name = t('Service Name is required');

		if (!sa?.externalIP?.trim()) e.externalIP = t('External IP is required');
		else if (!isValidIPAddress(sa.externalIP.trim())) e.externalIP = t('Enter a valid IP address');

		// port is the composite key with externalIP+protocol; required 1-65535.
		if (!isPort(sa?.port)) e.port = t('Port must be between 1 and 65535');

		// portMax is optional, but when set must be a valid port >= port (range).
		if (sa?.portMax !== undefined && sa.portMax !== null && (sa.portMax as number) !== 0) {
			if (!isPort(sa.portMax)) e.portMax = t('Port Max must be between 1 and 65535');
			else if (isPort(sa?.port) && (sa.portMax as number) < (sa.port as number)) e.portMax = t('Port Max must be greater than or equal to Port Min');
		}

		// The fullproxy (mode=4) L7 path terminates in the userspace
		// sockproxy, which is TCP-only: a UDP/SCTP rule in this mode is
		// programmed but dead-drops at the datapath, so the form blocks it.
		if (sa?.mode === 4 && sa?.protocol && sa.protocol !== 'tcp') {
			e.protocol = t('Full-proxy mode requires the TCP protocol');
		}

		// At least one endpoint, each with a valid IP, target port and weight.
		// An instance that takes `no_endpoint_status` lets a rule of the shape
		// in types/lb_no_endpoint stand with none; on any other fullproxy rule
		// there the form says why it may not. Each issue is a sentence of the
		// catalogue, drawn as its own line.
		const eps = formData.endpoints ?? [];
		const refusal = noEndpointRefusal(sa as unknown as Record<string, unknown>);
		const endpointIssues: string[] = [];
		if (eps.length === 0) {
			if (!takesNoEndpointStatus || refusal !== null) endpointIssues.push(t('At least one endpoint is required'));
			if (takesNoEndpointStatus && refusal !== null && refusal !== 'not-fullproxy') endpointIssues.push(noEndpointReasonText(refusal));
		} else {
			const bad = eps.some(ep => !ep.endpointIP?.trim() || !isValidIPAddress(ep.endpointIP.trim()) || !isPort(ep.targetPort) || !(typeof ep.weight === 'number' && ep.weight >= 1));
			if (bad) endpointIssues.push(t('Each endpoint needs a valid IP, target port (1-65535) and weight (>= 1)'));
		}
		if (blankEndpointRows) endpointIssues.push(t('Enter an IP for each endpoint row or delete the row.'));
		// An empty list alone is a list not filled in yet; a row that is wrong is an error.
		const endpointSeverity: 'info' | 'error' = eps.length === 0 && !blankEndpointRows ? 'info' : 'error';

		// The same messages are drawn beside the fields (AdvancedSettingsForm);
		// this entry keeps the submit button off and says why while that
		// section is folded.
		const backendTlsIssues = validateBackendTls(sa);
		if (validateListenerLimits(sa).length > 0) e.listenerLimits = t('Enter an integer from 0 to 4294967295, or leave blank.');
		if (backendTlsIssues.length > 0) e.backendTls = backendTlsIssues.map(issue => t(issue.message)).join(' ');

		// Limits each instance's own spec states: both say an int32 integer for
		// the inactive timeout; only the gateway's states 86400, the byte limits
		// of host and path prefix, the routing key and the wildcard form. These
		// are drawn beside the fields in AdvancedSettingsForm.
		const inactiveIssue = validateInactiveTimeout(sa?.inactiveTimeOut, gateway);
		if (inactiveIssue) e.inactiveTimeOut = t(inactiveIssue);
		if (gateway) {
			// An edit judges only what the operator changed, so a rule the
			// gateway holds stays editable; the key is one value, re-judged
			// when any of its three parts changes.
			const seed = isEdit ? originalServiceArguments : undefined;
			const changed = (field: 'host' | 'path_prefix' | 'model_name') => !seed || (seed[field] ?? '') !== (sa[field] ?? '');
			for (const issue of validateRoutingFields(sa)) {
				const judged = issue.field === 'routingKey' ? changed('host') || changed('path_prefix') || changed('model_name') : changed(issue.field);
				if (judged) e[issue.field] = t(issue.message);
			}
		}

		const aiIssues = validateAIConfiguration(formData);
		if (isEdit && isAIEngineChange(initialData?.serviceArguments?.kvEngineType, sa.kvEngineType)) {
			aiIssues.unshift({field: 'kvEngineType', message: 'The AI engine is immutable. Delete and recreate the rule to change it.'});
		}
		// Strict-rule profile pre-flight (AC-05): field-level block BEFORE the
		// POST; the gateway admission stays the final authority. Skipped while
		// the registry has not answered yet — an in-flight list must not brand
		// a valid selection "stale"; the submit-time freshness check covers it.
		if (sa.kvModelProfile && publishedProfiles !== undefined) {
			aiIssues.push(...validateProfileSelection(sa, publishedProfiles.find(profile => profile.profileId === sa.kvModelProfile)));
		}
		// New strict rules declare their API surface explicitly instead
		// of leaning on the gateway's profile-default resolution.
		if (!isEdit && sa.kvModelProfile && !sa.kvExactApiMode) {
			aiIssues.push({field: 'kvExactApiMode', message: 'Select the API surface this strict rule serves.'});
		}
		if (aiIssues.length > 0) {
			e.aiGateway = aiIssues.map(issue => t(issue.key ?? issue.message, issue.values ?? {})).join(' ');
		}
		if (requiresKvBlockConfirmation(sa, isEdit ? originalServiceArguments : undefined) && !blockSizeConfirmed) {
			e.aiGateway = [
				e.aiGateway,
				t('Confirm that the KV block/page size matches the live engine before submitting.'),
			].filter(Boolean).join(' ');
		}

		return {errors: e, isValid: Object.keys(e).length === 0 && endpointIssues.length === 0, endpointIssues, endpointSeverity};
	}, [blankEndpointRows, blockSizeConfirmed, caps.flavor, caps.resolved, takesNoEndpointStatus, formData, initialData?.serviceArguments?.kvEngineType, isEdit, originalServiceArguments, publishedProfiles]);

	// Notify the parent via refs so callback identity does not drive the effect
	// (another loop source). Runs only when the derived state actually changes.
	const onChangeRef = React.useRef(onChange);
	const onValidationRef = React.useRef(onValidation);
	onChangeRef.current = onChange;
	onValidationRef.current = onValidation;

	React.useEffect(() => {
		onChangeRef.current({...formData, isValid, errors});
		onValidationRef.current?.(isValid);
	}, [formData, isValid, errors]);

	// Stable per-field change handlers. Passing a fresh closure each render
	// (`handleChange('field')` re-invoked in JSX) gave every child sub-form a
	// NEW onChange identity per render; child effects that depend on `onChange`
	// (e.g. BasicSettingsForm) then re-fired every render → setState →
	// "Maximum update depth exceeded". Memoizing keeps onChange identity
	// stable so child effects only run on real value changes.
	// serviceArguments updates are DELTAS merged over prev: at dialog mount
	// several enum dropdowns auto-announce their defaults in the same effects
	// flush, and when each sent a full {...staleSA, field} snapshot the last
	// write clobbered the others (e.g. backend_protocol wiped by kvHashAlgo) —
	// and MUI Select never re-fires onChange for the already-displayed value,
	// so a clobbered field could never reach the POST payload afterwards.
	const handleServiceArguments = React.useCallback(
		(delta: any) => setFormData(prev => ({...prev, serviceArguments: withoutStrandedNoEndpointStatus({...prev.serviceArguments, ...delta})})),
		[],
	);
	const handleSecondaryIPs = React.useCallback((value: any) => setFormData(prev => ({...prev, secondaryIPs: value})), []);
	const handleAllowedSources = React.useCallback((value: any) => setFormData(prev => ({...prev, allowedSources: value})), []);
	const handleEndpoints = React.useCallback((value: any) => setFormData(prev => ({...prev, endpoints: value})), []);

	const advancedErrors = [...new Set([errors.inactiveTimeOut, errors.host, errors.path_prefix, errors.routingKey].filter(Boolean))].join(' ');

	// Don't render until params are loaded to avoid issues
	if (!params) {
		return null;
	}

	// No height cap and no inner scroll region: the dialog body (PopUp) is the
	// single scroll container, capped at 90vh with the title and action buttons
	// fixed. The old 400px inner cap stacked a second scrollbar inside it and
	// left most of the viewport unused under this six-section form.
	return (
		<Stack width="100%" spacing={2}>
			<Typography variant="h6" component="h2">
				{isEdit ? t('Edit Load Balancer Rule') : t('Add Load Balancer Rule')}
			</Typography>

			<Stack width="100%" padding="15px 5px" spacing={2}>
				<BasicSettingsForm
					value={formData?.serviceArguments ?? {}}
					onChange={handleServiceArguments}
					params={params?.serviceArguments}
					isEdit={isEdit}
				/>
				{errors.protocol && <Alert severity="warning">{errors.protocol}</Alert>}
				<AdvancedSettingsForm value={formData?.serviceArguments ?? {}} onChange={handleServiceArguments} params={params?.serviceArguments} isEdit={isEdit} fieldErrors={errors} />
				{errors.backendTls && <Alert severity="error">{errors.backendTls}</Alert>}
				{/* The same messages are beside the fields; this one says why submit is off while the section is folded. */}
				{advancedErrors && <Alert severity="error">{advancedErrors}</Alert>}
				<AIGatewaySettingsForm
					value={formData?.serviceArguments ?? {}}
					onChange={handleServiceArguments}
					params={params?.serviceArguments}
					isEdit={isEdit}
					blockSizeConfirmed={blockSizeConfirmed}
					onBlockSizeConfirmed={setBlockSizeConfirmed}
				/>
				{errors.aiGateway && <Alert severity="error">{errors.aiGateway}</Alert>}
				<SecondaryIPListInputForm values={formData?.secondaryIPs ?? []} onChange={handleSecondaryIPs} description={params?.secondaryIPs?.description} />
				<AllowedSourcesListInputForm
					values={formData?.allowedSources ?? []}
					onChange={handleAllowedSources}
					description={params?.allowedSources?.description}
					notice={isEdit ? null : <SourceBudgetNoticeView notice={lbSourceBudgetNotice(capabilityList, (formData?.allowedSources ?? []).length > 0)} />}
				/>
				<EndpointListForm
					values={formData?.endpoints ?? []}
					onChange={handleEndpoints}
					params={params?.endpoints}
					serviceArguments={formData?.serviceArguments}
					onServiceArgumentsChange={handleServiceArguments}
					serviceArgumentsParams={params?.serviceArguments}
					onBlankRowsChange={setBlankEndpointRows}
				/>
				{endpointIssues.length > 0 && (
					<Alert severity={endpointSeverity}>
						{endpointIssues.map(issue => (
							<div key={issue}>{issue}</div>
						))}
					</Alert>
				)}
				{/* <HealthCheckForm value={formData?.serviceArguments ?? {}} onChange={handleChange('serviceArguments')} params={params?.serviceArguments} /> */}
				{/* Health check fields moved to EndpointListForm */}
			</Stack>
		</Stack>
	);
}
