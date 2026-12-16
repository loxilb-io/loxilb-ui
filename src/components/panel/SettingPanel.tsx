//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {Alert, Grid, Stack} from '@mui/material';
import modes from 'assets/json/modes.json';
import sels from 'assets/json/sels.json';
import SingleTextBox from 'components/element/SingleTextBox';
import ValueBunch from 'components/element/ValueBunch';
import {t} from 'i18next';
import {IEnumItem} from 'types/global';
import {resolveCircuitBreaker} from 'types/ai_gateway';
import {backendTlsApplies, backendTlsRequested} from 'types/backend_tls';
import {noEndpointStatusText} from 'types/lb_no_endpoint';
import {IServiceArguments} from 'types/load_balancer';

//---------------------------------------------------------
// Read-back helpers
//---------------------------------------------------------
type HalfCloseEffective = NonNullable<IServiceArguments['half_close_effective']>;

/**
 * The half-close mode in force, with who decided it. The gateway resolves it
 * from three places — the rule, the process default, and a process-wide block
 * — so the mode alone would not say why a rule is not holding. A default the
 * gateway could not apply to this rule carries its own reason, shown verbatim.
 * A mode or source this UI does not know is passed through, not guessed at.
 */
export function halfCloseReadBack(effective: HalfCloseEffective | undefined): string | undefined {
	if (!effective?.mode) return undefined;
	const mode = effective.mode === 'hold' ? t('Hold') : effective.mode === 'off' ? t('Off') : effective.mode;
	if (effective.not_applied) return t('{{mode}} (gateway default not applied: {{reason}})', {mode, reason: effective.not_applied});
	switch (effective.source) {
		case 'rule': return t('{{mode}} (set on the rule)', {mode});
		case 'default': return t('{{mode}} (gateway default)', {mode});
		case 'blocked': return t('{{mode}} (holds are blocked on this gateway)', {mode});
		default: return effective.source ? `${mode} (${effective.source})` : mode;
	}
}

type BackendTlsEffective = NonNullable<IServiceArguments['backend_tls_effective']>;

export interface BackendTlsInstalledState {
	severity: 'success' | 'info' | 'warning' | 'error';
	message: string;
	/** Whether the other members describe a policy a listener runs. */
	hasPolicy: boolean;
}

/**
 * What the listener has installed for the TLS leg to the endpoints, as the
 * gateway reports it beside what the rule asks for. Only `applied` says the
 * two agree, and even that is the policy new connections are made under, not
 * a verified connection. `pending` and `unsupported` carry filler members —
 * nothing is installed, or nothing can be — so they describe no policy. A
 * gateway that reports nothing is said to report nothing: an older build
 * leaves the field out, and "not verified" would be this UI making it up.
 */
export function backendTlsInstalledState(effective: BackendTlsEffective | undefined): BackendTlsInstalledState {
	if (!effective) {
		return {severity: 'info', hasPolicy: false, message: t('Not reported: this gateway does not say what the listener has installed. The requested settings above are what the rule asks for, not what is in force.')};
	}
	switch (effective.status) {
		case 'applied':
			return {severity: 'success', hasPolicy: true, message: t('Applied: the listener runs the backend TLS policy this rule asks for. New connections to endpoints are made under it; this does not say that any connection was verified.')};
		case 'pending':
			return {severity: 'warning', hasPolicy: false, message: t('Pending: the rule has no listener in the data plane yet. No backend TLS policy is installed.')};
		case 'failed':
			return {severity: 'error', hasPolicy: true, message: t('Failed: the listener runs a different backend TLS policy than this rule asks for. The values below are what is installed.')};
		case 'unsupported':
			return {severity: 'warning', hasPolicy: false, message: t('Unsupported: this gateway was built without client-certificate support. The leg to the endpoints is TLS without verification or a client certificate, whatever the rule asks for.')};
		default:
			return {
				severity: 'warning',
				hasPolicy: true,
				message: effective.status
					? t('The gateway reported a status this UI does not know: {{status}}. The values below are shown as reported.', {status: effective.status})
					: t('The gateway reported an installed policy without a status. The values below are shown as reported.'),
			};
	}
}

const SOCKMAP_MODE_NAMES: Record<string, string> = {
	off: 'Off',
	both: 'Both directions',
	request: 'Request only (client to backend)',
	response: 'Response only (backend to client)',
};

/** The declared sockmap mode by name; an unknown one is shown as sent. */
export function sockMapReadBack(mode: IServiceArguments['sockMapMode']): string | undefined {
	if (!mode) return undefined;
	return SOCKMAP_MODE_NAMES[mode] ? t(SOCKMAP_MODE_NAMES[mode]) : mode;
}

//---------------------------------------------------------
// Functional Component
//---------------------------------------------------------
export default function SettingsPanel(props: {serviceArguments: IServiceArguments}) {
	const {serviceArguments} = props;

	const sel_list: IEnumItem[] = sels;
	const mode_list: IEnumItem[] = modes;

	const sel = serviceArguments.sel ?? 0;
	const mode = serviceArguments.mode ?? 0;

	const selValue = sel_list.find(item => item.id === sel)?.name || '';
	const modeValue = mode_list.find(item => item.id === mode)?.name || '';

	const blockValue = serviceArguments.block ?? 0;
	const timeoutValue = serviceArguments.probeTimeout ?? 1800;
	const inactiveTimeOutValue = serviceArguments.inactiveTimeOut ?? 0;

	// Absent on non-fullproxy rules; the fields then render as "None".
	const mtls = serviceArguments.mtls_frontend ?? {};

	// Fullproxy read-backs. A gateway that does not report one gets no row,
	// rather than an "Off" this UI would be making up.
	const halfClose = mode === 4 ? halfCloseReadBack(serviceArguments.half_close_effective) : undefined;
	const backendTlsLeg = backendTlsApplies(serviceArguments);
	const backendTls = backendTlsLeg && backendTlsRequested(serviceArguments);
	const installed = serviceArguments.backend_tls_effective;
	const installedState = backendTlsInstalledState(installed);
	const sockMap = mode === 4 ? sockMapReadBack(serviceArguments.sockMapMode) : undefined;

	return (
		<Stack spacing={2}>
			<ValueBunch name={t('Service Identity')}>
				<Grid container spacing={2}>
					<SingleTextBox label={t('Name')} value={serviceArguments.name} />
					<SingleTextBox label={t('External IP')} value={serviceArguments.externalIP} />
					<SingleTextBox label={t('Private IP')} value={serviceArguments.privateIP} />
					<SingleTextBox label={t('Port')} value={serviceArguments.port} />
					<SingleTextBox label={t('Port Max')} value={serviceArguments.portMax} />
					<SingleTextBox label={t('Protocol')} value={serviceArguments.protocol} />
					<SingleTextBox label={t('BGP')} value={serviceArguments.bgp ?? false} tooltip={t('Flag to enable BGP')}/>
					<SingleTextBox label={t('SEL')} value={selValue} tooltip={t('Value for load balance algorithm(0-rr, 1-hash, 2-priority, 3-persist, 4-lc, 5-n2, 6-n3, 8-chwbl, 0-default)')}/>
					<SingleTextBox label={t('Mode')} value={modeValue} tooltip={t('Value for NAT mode (0-DNAT, 1-onearm, 2-fullnat, 3-dsr, 4-fullproxy, 5-hostonearm, 0-default)')}/>
					<SingleTextBox label={t('Block')} value={blockValue} tooltip={t('Value for Firewall block (0-disabled, Other-Firewall number)')} />
					<SingleTextBox label={t('SNAT')} value={serviceArguments.snat ?? false} tooltip={t('Flag to enable SNAT')} />
					<SingleTextBox label={t('Egress')} value={serviceArguments.egress} tooltip={t('Flag to indicate an egress rule')}/>
					<SingleTextBox label={t('Operation')} value={serviceArguments.oper} tooltip={t('End-point specific op (0-create, 1-attachEP, 2-detachEP)')}/>
					<SingleTextBox label={t('Inactive Timeout')} value={inactiveTimeOutValue} tooltip={t('Value for inactive timeout seconds')} />
					{serviceArguments.connectionLimit !== undefined && <SingleTextBox label={t('Concurrent Connection Limit')} value={serviceArguments.connectionLimit ?? 0} />}
					{serviceArguments.timeoutTcpInspect !== undefined && <SingleTextBox label={t('Header Deadline (ms)')} value={serviceArguments.timeoutTcpInspect || 10000} />}
					{serviceArguments.no_endpoint_status !== undefined && (
						<SingleTextBox
							label={t('Answer with no endpoints')}
							value={noEndpointStatusText(serviceArguments.no_endpoint_status)}
							tooltip={t('What this rule answers while it has no endpoints. Its requests go to no other rule. Ignored while it has endpoints.')}
						/>
					)}
				</Grid>
			</ValueBunch>

			<ValueBunch name={t('Probe Information')}>
				<Grid container spacing={2}>
					<SingleTextBox label={t('Type')} value={serviceArguments.probetype} />
					<SingleTextBox label={t('Port')} value={serviceArguments.probeport} />
					<SingleTextBox label={t('Request')} value={serviceArguments.probereq} />
					<SingleTextBox label={t('Response')} value={serviceArguments.proberesp} />
					<SingleTextBox label={t('Timeout')} value={timeoutValue} />
					<SingleTextBox label={t('Retries')} value={serviceArguments.probeRetries} />
					<SingleTextBox label={t('Monitoring')} value={serviceArguments.monitor ?? false} />
				</Grid>
			</ValueBunch>
			<ValueBunch name={t('L7 Proxy Information')}>
				<Grid container spacing={2}>
					<SingleTextBox label={t('Host')} value={serviceArguments.host} tooltip={t('Ingress specific host URL path')}/>
					<SingleTextBox label={t('Path Prefix')} value={serviceArguments.path_prefix} tooltip={t('URL path prefix for L7 routing (e.g., /v1/users)')}/>
					<SingleTextBox label={t('Path Match Mode')} value={serviceArguments.path_match_mode} tooltip={t("Path matching mode ('disabled', 'prefix', or 'exact')")}/>
					<SingleTextBox label={t('Security')} value={serviceArguments.security} tooltip={t('Value for Security mode (0-Plain, 1-https/tls, 2-e2ehttps, 0-default) in fullproxy mode')}/>
					<SingleTextBox label={t('Backend Protocol')} value={serviceArguments.backend_protocol} tooltip={t("Backend protocol capability for ALPN negotiation ('http1', 'http2', or 'both')")}/>
					<SingleTextBox label={t('Proxy Protocol v2')} value={serviceArguments.proxyprotocolv2} tooltip={t('Flag to enable proxy protocol v2')} />
					{/* Fullproxy only, and a read-back: absent means off (see resolveCircuitBreaker). */}
					{mode === 4 && <SingleTextBox label={t('Circuit Breaker')} value={resolveCircuitBreaker(serviceArguments, true) ? t('Enabled') : t('Disabled')} tooltip={t('Per-endpoint circuit breaker as resolved by the gateway.')} />}
					{halfClose !== undefined && (
						<SingleTextBox
							label={t('Half-Close')}
							value={halfClose}
							width={serviceArguments.half_close_effective?.not_applied ? 'wide' : 'normal'}
							tooltip={t('What the gateway does with a client that shuts down its write side after sending its request: hold keeps it open until the answer is out, off closes it at once. This is the mode in force and where it came from.')}
						/>
					)}
					{sockMap !== undefined && (
						<SingleTextBox
							label={t('Sockmap Mode')}
							value={sockMap}
							tooltip={t('The sockmap acceleration this rule declares. A declared mode is not proof that traffic is accelerated: the gateway must also be started with sockmap support.')}
						/>
					)}
					{/* Frontend mTLS is TLS configuration, not AI routing, so it belongs
					    with the L7 proxy settings rather than in the AI Gateway tab. */}
					{/* Backend TLS as the rule declares it. Rows only for a rule that asks
					    for something: an unauthenticated leg is the default, not a state.
					    Labelled as requested — what the listener runs is reported apart,
					    in its own section below. */}
					{backendTls && (
						<SingleTextBox
							label={t('Requested Backend Verification')}
							value={serviceArguments.mtls_backend?.verify_server_cert ? t('Verify against {{ca}}', {ca: serviceArguments.backend_ca_cert_id || '?'}) : t('No verification requested')}
							width="wide"
							tooltip={t('Whether the rule asks the gateway to verify the certificate of the endpoints it connects to, and against which CA bundle. What the listener has installed is shown separately.')}
						/>
					)}
					{backendTls && serviceArguments.backend_client_cert_id && (
						<SingleTextBox label={t('Requested Backend Client Cert ID')} value={serviceArguments.backend_client_cert_id} tooltip={t('The certificate the rule asks the gateway to present to endpoints that ask for one.')} />
					)}
					{backendTls && serviceArguments.backend_tls_server_name && (
						<SingleTextBox label={t('Requested Backend TLS Server Name')} value={serviceArguments.backend_tls_server_name} width="wide" tooltip={t('The DNS name the rule asks the gateway to send as SNI to every endpoint.')} />
					)}
					<SingleTextBox label={t('Client Cert Mode')} value={mtls.client_cert_mode} tooltip={t("Client-certificate verification ('disabled', 'optional', or 'required'); fullproxy + TLS only")} />
					{/* Filesystem paths and CN patterns run long — the wide column keeps
					    them on one line. */}
					<SingleTextBox label={t('Client CA Path')} value={mtls.client_ca_path} width="wide" tooltip={t('Path to the client CA bundle (PEM) on the gateway')} />
					<SingleTextBox label={t('Client CA Data')} value={mtls.client_ca_cert_data ? t('Provided') : undefined} tooltip={t('Inline base64 PEM client CA bundle (alternative to the path)')} />
					<SingleTextBox label={t('Require Client CN')} value={mtls.require_client_cn} tooltip={t('Additionally require the client certificate CN to match a pattern')} />
					<SingleTextBox label={t('Client CN Pattern')} value={mtls.client_cn_pattern} width="wide" tooltip={t('CN pattern to match, wildcard supported (used with Require Client CN)')} />
					<SingleTextBox label={t('Client CRL Path')} value={mtls.client_crl_path} width="wide" tooltip={t('Optional static CRL (PEM) for leaf-certificate revocation')} />
				</Grid>
			</ValueBunch>
			{/* The re-encrypting leg only (fullproxy with e2ehttps): no other rule has
			    a backend TLS policy, so no other rule gets the section. */}
			{backendTlsLeg && (
				<ValueBunch name={t('Installed Backend TLS')}>
					<Stack spacing={1.5} sx={{
						width: '100%'
					}}>
						<Alert severity={installedState.severity}>{installedState.message}</Alert>
						<Grid container spacing={2}>
							<SingleTextBox
								label={t('Listener')}
								value={`${serviceArguments.externalIP}:${serviceArguments.port}/${serviceArguments.protocol}`}
								tooltip={t('A listener has one backend TLS policy. Every rule on the same address, port and protocol reports the same one.')}
							/>
							{installed && installedState.hasPolicy && (
								<>
									<SingleTextBox
										label={t('Installed Verification')}
										value={typeof installed.verify !== 'boolean' ? t('Not reported') : installed.verify ? t('Endpoint certificates are verified') : t('Not verified')}
										width="wide"
										tooltip={t('Whether the listener verifies the certificate of the endpoints it connects to.')}
									/>
									<SingleTextBox label={t('Installed CA Bundle')} value={installed.ca ?? t('Not reported')} tooltip={t('Certificate ID of the CA bundle the listener uses, or "none".')} />
									<SingleTextBox
										label={t('Installed Client Certificate')}
										value={typeof installed.client_cert !== 'boolean' ? t('Not reported') : installed.client_cert ? t('Presented') : t('Not presented')}
										tooltip={t('Whether the listener presents a client certificate to endpoints that ask for one.')}
									/>
									{installed.client_cert_id && <SingleTextBox label={t('Installed Client Cert ID')} value={installed.client_cert_id} />}
									<SingleTextBox
										label={t('Installed Server Name')}
										value={installed.server_name || t('Endpoint address')}
										width="wide"
										tooltip={t('The name the listener sends as SNI and expects of an endpoint certificate. Without one, the endpoint address is expected.')}
									/>
									<SingleTextBox
										label={t('Policy Generation')}
										value={installed.generation ?? t('Not reported')}
										tooltip={t('How many times the backend TLS policy of this listener was replaced in place since the listener was created.')}
									/>
								</>
							)}
						</Grid>
					</Stack>
				</ValueBunch>
			)}
			<ValueBunch name={t('Kubernetes Information')}>
				<Grid container spacing={2}>
					<SingleTextBox label={t('Managed')} value={serviceArguments.managed ?? false} tooltip={t('Kubernetes Load Balancer externally managed rule or not')} />					
				</Grid>
			</ValueBunch>
		</Stack>
	);
}
