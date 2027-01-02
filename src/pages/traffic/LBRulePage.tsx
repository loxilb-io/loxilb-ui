//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {Stack, Typography} from '@mui/material';
import SubTabs from 'components/element/SubTabs';
import LBInputForm from 'components/input/LBInputForm';
import LowerSection from 'components/layout/LowerSection';
import ErrorPopUp from 'components/modal/ErrorPopUp';
import AIGatewayPanel from 'components/panel/AIGatewayPanel';
import AllowedSourcesPanel from 'components/panel/AllowedSourcePanel';
import ConntrackTablePanel from 'components/panel/ConntrackTablePanel';
import EndpointsPanel from 'components/panel/EndpointPanel';
import MirrorPanel from 'components/panel/MirrorPanel';
import QoSPanel from 'components/panel/QOSPanel';
import SecondaryIPsPanel from 'components/panel/SecondaryIPPanel';
import SettingsPanel from 'components/panel/SettingPanel';
import LBTable from 'components/table/traffic/LBTable';
import {buildLBCreateBody, LBCreateBodyOptions, query_get_load_balancer_config_all, request_create_load_balancer_config, request_delete_lb_by_full_key, request_delete_lb_by_name, request_patch_load_balancer_config} from 'connector/instance/load_balancer';
import {query_get_model_profile} from 'connector/instance/model_profile';
import {useQueryClient} from '@tanstack/react-query';
import {useInstanceFromURL} from 'hooks/instanceHook';
import {InstanceFlavor} from 'api/capabilities';
import {useInstanceCapabilities} from 'hooks/query/flavorHook';
import {usePopUp} from 'hooks/popupHook';
import {useErrorPopup} from 'hooks/useErrorPopup';
import {useLoadBalancerConfig, useMirrors, useQOSPolicies} from 'hooks/query/queryHooks';
import {fromQueryRefetch} from 'hooks/query/reconcile';
import {capabilityQueryPrefix} from 'hooks/query/statusHook';
import {useReconcileReporter} from 'hooks/query/reconcileReport';
import {lbRuleAppeared, lbRulesGone} from 'hooks/query/confirmPredicates';
import {lbRuleApplied, lbRuleIdentityArguments, LBRuleSubmission, sameEndpointSet} from 'hooks/query/lbRuleApplied';
import {t} from 'i18next';
import {Fragment, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import {IEndpoint, ILBData, IServiceConfiguration} from 'types/load_balancer';
import {foldHostCase, lbRuleRowId, sameLBRuleKey} from 'types/lb_identity';
import {buildFullproxyReplaceBody, changedFullproxyIdentity, fullproxyReplaceableChanges, FullproxyReplacePlan, planFullproxyReplace} from 'types/lb_fullproxy_replace';
import {noEndpointRefusal, withNoEndpointStatusForShape} from 'types/lb_no_endpoint';
import {IMirrorConfiguration} from 'types/mirror';
import {IInstance} from 'types/oam';
import {buildQoSRuleTarget, IPolicyConfiguration} from 'types/qos';
import {toPageState} from 'components/state/pageState';
import {OpResult} from 'connector/fetcher/opResult';
import {opErrorText} from 'connector/fetcher/opResultText';
import {STATUS_LOCALE_KEYS} from 'connector/fetcher/opResultCodes';
import {DialogActionResult} from 'types/global';

export type LBEditStrategy = 'create' | 'merge-patch' | 'reconcile' | 'replace-fullproxy' | 'block-fullproxy';

export function selectLBEditStrategy({
	keyChanged,
	hasCompositeKey,
	mode,
	canMergePatch,
}: {
	keyChanged: boolean;
	hasCompositeKey: boolean;
	mode?: number;
	canMergePatch: boolean;
}): LBEditStrategy {
	if (keyChanged || !hasCompositeKey) return 'create';
	// The Gateway registers the tuple PATCH route for L4 rules, but explicitly
	// rejects fullproxy/L7 rules (mode 4). What it does take for them is a POST
	// of the whole rule on the same identity, which it treats as a replace.
	// Upstream loxilb has neither, so a fullproxy edit stays blocked there: a
	// client-side delete + create would interrupt traffic unannounced.
	if (mode === 4) return canMergePatch ? 'replace-fullproxy' : 'block-fullproxy';
	return canMergePatch ? 'merge-patch' : 'reconcile';
}

// The serviceArguments fields an edit actually changed, relative to the rule's
// read-back. Immutable fields are rejected by the gateway's PATCH with 400.
// Keys the form carried over unchanged from the read-back (including fields
// this UI does not know) are equal to it and so never widen the patch.
const LB_IMMUTABLE_SERVICE_ARGUMENTS = new Set(['externalIP', 'port', 'protocol', 'mode', 'security', 'egress', 'oper', 'managed']);
// Backends omit zero-value fields on read-back while the form emits them as
// 0/''/false — a form default over an absent field is NOT a change (it would
// spuriously widen the gateway patch and, on loxilb, escalate endpoint-only
// edits into a delete + re-create).
const isZero = (v: any) => v === undefined || v === null || v === 0 || v === '' || v === false;
// LBInputForm's non-zero injected defaults: over an absent read-back field they
// are form scaffolding, not an operator edit.
const LB_FORM_DEFAULTS: Record<string, unknown> = {
	probeTimeout: 1800,
	path_match_mode: 'disabled',
	backend_protocol: 'http1',
	chwbl_prefix_hash_level: 1,
	// The answer select draws and writes 503 when the rule holds none. The
	// gateway reads 503 back on every rule that may stand with no endpoints
	// (rules.go:1368-1371) and nothing on any other shape, so an absent
	// read-back with the form's 503 is not an edit.
	no_endpoint_status: 503,
};
const isFormDefault = (key: string, value: unknown): boolean => {
	if (value === LB_FORM_DEFAULTS[key]) return true;
	// The mTLS dropdown materializes the Swagger default on mount,
	// even when the persisted rule omitted the whole object. Over a rule
	// read without the object, one with no mode or `disabled` is not sent,
	// whatever else it holds, so it is no change.
	if (key === 'mtls_frontend' && value && typeof value === 'object') {
		const mode = (value as Record<string, unknown>).client_cert_mode;
		return isZero(mode) || mode === 'disabled';
	}
	return false;
};

/** Why the gateway cannot make a change on an existing fullproxy rule. */
function fullproxyRefusalText(plan: Extract<FullproxyReplacePlan, {kind: 'refused'}>): string {
	switch (plan.reason) {
		case 'secondary-ips':
			return t('The gateway refuses a change to the secondary IPs of an existing rule. Nothing was sent.');
	}
}

/**
 * What the rule list shows after a write the gateway did not accept. Only
 * what was read: a rule that is listed is not thereby a rule that serves.
 */
function observedRuleText(rows: IServiceConfiguration[] | undefined, listed: (rows: IServiceConfiguration[]) => boolean, applied: (rows: IServiceConfiguration[]) => boolean): string {
	if (!rows) return t('The rule could not be read back, so its current state is unknown.');
	if (applied(rows)) return t('The rule reads back with the submitted values even though the gateway reported a failure.');
	if (listed(rows)) return t('The rule is still listed and does not hold the submitted values.');
	return t('The rule is no longer listed on the gateway.');
}

/**
 * Error dialog data of a create or update that was not confirmed. A 400 marked
 * as the gateway's carries the gateway's own text as the details, as sent: it
 * can name the argument, the mapped text cannot (see opResultText.ts).
 */
function writeErrorData(res: OpResult, message: string = opErrorText(res)) {
	return res.httpStatus === 400 && res.origin === 'gateway' && res.rawDetail ? {message, details: res.rawDetail} : message;
}

/**
 * The rows still hold the rule as it was selected: the baseline an edit form
 * was opened on. On the gateway by value, with the comparison a write
 * confirmation uses (fields it does not compare are listed in
 * LB_FIELD_CONFIRMATION); on plain loxilb by identity only.
 */
export function ruleStillAsSelected(selected: IServiceConfiguration, flavor: InstanceFlavor): (rows: IServiceConfiguration[]) => boolean {
	const {managed, ...serviceArguments} = selected.serviceArguments;
	// A list the gateway reads back as null is an empty one, as in the form.
	const asSelected = {
		serviceArguments,
		endpoints: (selected.endpoints ?? []).map(({state, counter, ...endpoint}) => endpoint) as IEndpoint[],
		secondaryIPs: selected.secondaryIPs ?? [],
		allowedSources: selected.allowedSources ?? [],
	} as IServiceConfiguration;
	return flavor === 'inference-gateway' ? lbRuleApplied(buildLBCreateBody(asSelected, flavor)) : lbRuleAppeared(asSelected);
}

/**
 * A dialog action that ends in one outer catch. A throw the action did not
 * expect leaves what was sent unknown, so the form is not kept: `onThrow`
 * says so and reads the list again, and the throw goes on to the dialog,
 * which closes on it.
 */
function withUnexpectedFailure(onThrow: () => void, action: () => Promise<DialogActionResult>): () => Promise<DialogActionResult> {
	return async () => {
		try {
			return await action();
		} catch (error) {
			onThrow();
			throw error;
		}
	};
}

/**
 * Why a rule may not be created now: the list cannot be read, or a listed rule
 * has its key and would be replaced by it (gateway rules.go ruleKey; plain
 * loxilb keys by host and tuple and changes such a rule in place). Null when
 * the key is free. The host's ASCII capitals are folded only on the gateway;
 * plain loxilb keys the host as it was sent. `self` is the rule an edit
 * started from, which is not compared with itself.
 */
async function listedKeyRefusal(inst: IInstance, flavor: InstanceFlavor, rule: IServiceConfiguration, self?: IServiceConfiguration): Promise<string | null> {
	let listed: IServiceConfiguration[];
	try {
		listed = await query_get_load_balancer_config_all(inst);
	} catch {
		return t('The rule list could not be read, so nothing was sent. Try again.');
	}
	const foldHost = flavor === 'inference-gateway';
	const holder = listed.find(row => (self === undefined || lbRuleRowId(row) !== lbRuleRowId(self)) && sameLBRuleKey(row, rule, {foldHost}));
	if (!holder) return null;
	const args = holder.serviceArguments;
	return t('A rule with the same address, port, protocol, host, path and model already exists ({{rule}}). Nothing was sent. Edit that rule instead.', {
		rule: args.name || `${args.externalIP}:${args.port}/${args.protocol}`,
	});
}

const isListed = (rule: IServiceConfiguration, listed: IServiceConfiguration[]) => listed.some(row => lbRuleRowId(row) === lbRuleRowId(rule));

/** The rule has a name that no other listed rule has. */
function deletesByName(rule: IServiceConfiguration, listed: IServiceConfiguration[]): boolean {
	const name = rule.serviceArguments.name;
	return Boolean(name) && !listed.some(row => lbRuleRowId(row) !== lbRuleRowId(rule) && row.serviceArguments.name === name);
}

/**
 * Why the given rule gets no delete request, or null. A rule the list just
 * read does not hold may have been removed and another made on its key, so
 * nothing is sent for it. The delete routes by address read the host "any" as
 * no host, so a rule with that host is deleted by name or not at all.
 */
function deleteRefusal(rule: IServiceConfiguration, listed: IServiceConfiguration[]): string | null {
	if (!isListed(rule, listed)) {
		return t('This rule is no longer on the gateway as it was selected: it was removed or its identity changed. Nothing was sent for it. The list is being read again.');
	}
	if (rule.serviceArguments.host === 'any' && !deletesByName(rule, listed)) {
		return t('The host of this rule is the word "any", which the server reads as no host in a delete by address, so the request could remove another rule. Nothing was sent. This rule can be deleted only by its name, when no other rule has that name.');
	}
	return null;
}

/**
 * Deletes the given rule and no other. The server's delete by name removes
 * every rule that has the name, so it is used only for a name no other
 * listed rule has; any other rule is deleted by its full key. `listed` is the
 * rule list as just read.
 */
function deleteRule(inst: IInstance, rule: IServiceConfiguration, listed: IServiceConfiguration[]) {
	return deletesByName(rule, listed) ? request_delete_lb_by_name(inst, rule.serviceArguments.name) : request_delete_lb_by_full_key(inst, rule);
}

export function lbServiceArgumentsPatch(edited: Record<string, any>, readBack: Record<string, any>): Record<string, any> {
	const patch: Record<string, any> = {};
	Object.entries(edited).forEach(([k, v]) => {
		if (LB_IMMUTABLE_SERVICE_ARGUMENTS.has(k)) return;
		const prev = readBack[k];
		if (prev === undefined && (isZero(v) || isFormDefault(k, v))) return;
		if (JSON.stringify(v) !== JSON.stringify(prev)) patch[k] = v;
	});
	return patch;
}

//---------------------------------------------------------
// Functional Component
//---------------------------------------------------------
export default function LBRulePage() {
	const inst = useInstanceFromURL();
	const caps = useInstanceCapabilities();
	const queryClient = useQueryClient();
	// Writes must fail toward the smaller OSS contract until /version positively
	// identifies IGW. The IGW-only controls are also hidden while unresolved, so
	// this fallback cannot discard an operator-visible Gateway setting.
	const effectiveFlavor: InstanceFlavor = caps.flavor ?? 'loxilb';

	const [searchParams] = useSearchParams();
	const servName = searchParams.get('servName');
	const qosTarget = searchParams.get('qosTarget');

	const lb_query = useLoadBalancerConfig(inst);
	const {data: lb_data, refetch} = lb_query;
	const lb_info: ILBData = useMemo(() => ({lbAttr: lb_data ?? []}), [lb_data]);

	const {data: data_qos} = useQOSPolicies(inst);
	const qos_info: IPolicyConfiguration = useMemo(() => ({polAttr: data_qos ?? []}), [data_qos]);
	const {data: data_mirror} = useMirrors(inst);
	const mirror_info: IMirrorConfiguration = useMemo(() => ({mirrAttr: data_mirror ?? []}), [data_mirror]);

	const [selected_rows, set_selected_rows] = useState<(string | number)[]>([]); // holds opaque/full rule identities
	const [cur_tab_idx, set_cur_tab_idx] = useState(0);

	// Appended at the END: existing tab indices (and the E2E tab-name queries
	// that depend on them) stay stable.
	const tabs = ['Settings', 'Endpoints', 'Secondary IPs', 'Allowed Sources', 'Conntrack', 'QoS', 'Mirror', 'AI Gateway'];

	// Resolve selected items by matching stable hash ids against the raw data
	const selectedItems = useMemo(
		() =>
			selected_rows
				.map(h => lb_info.lbAttr.find(a => lbRuleRowId(a) === h))
				.filter((x): x is IServiceConfiguration => x != null),
		[selected_rows, lb_info],
	);
	const selectedItem: IServiceConfiguration | null = selectedItems.length === 1 ? selectedItems[0] : null;
	const rule_name = selectedItem ? selectedItem.serviceArguments.name || 'unnamed' : null;
	const lb_target = selectedItem ? buildQoSRuleTarget(selectedItem.serviceArguments) : null;

	// Selection handler: store the stable hash ids directly
	const handleSelectionChange = (identities: (string | number)[]) => set_selected_rows(identities);

	// Reset the detail tab whenever the selection changes
	useEffect(() => {
		set_cur_tab_idx(0);
	}, [selected_rows]);

	const {openPopUp, enableYes} = usePopUp();
	const {errorPopup, showAddError, showUpdateError, showDeleteError, closeErrorPopup} = useErrorPopup();
	const {report, reconcile} = useReconcileReporter();

	// A write is confirmed by reading the rule back. On the gateway the values
	// are compared too, against the body that actually went on the wire; the
	// field-by-field rules were read from the gateway's own source. Upstream
	// loxilb is a different server, so there the rule's identity is the check.
	const confirmRuleWritten = useCallback(
		(written: IServiceConfiguration, options?: LBCreateBodyOptions) =>
			effectiveFlavor === 'inference-gateway' ? lbRuleApplied(buildLBCreateBody(written, effectiveFlavor, options)) : lbRuleAppeared(written),
		[effectiveFlavor],
	);

	// Every LB create and delete moves the source-check slot budget
	// (lb_allowed_sources), so the capability read is re-asked after any write
	// here. A failed write moved nothing; re-asking then is harmless and keeps
	// this one rule with no exceptions.
	const invalidateCapabilities = useCallback(() => {
		if (inst) void queryClient.invalidateQueries({queryKey: capabilityQueryPrefix(inst)});
	}, [inst, queryClient]);

	const handleDelete = useCallback(async () => {
		if (!inst || selectedItems.length === 0) return;

		// Which route names exactly the selected rule depends on the names the
		// other rules have now, so the list is read first.
		let listed: IServiceConfiguration[];
		try {
			listed = await query_get_load_balancer_config_all(inst);
		} catch {
			showDeleteError('load balancer rule(s)', t('The rule list could not be read, so nothing was sent. Try again.'));
			return;
		}

		// Delete multiple selected load balancers. A rule with a refusal gets
		// no request and counts as failed with the refusal as its error.
		const refusals = selectedItems.map(selectedLB => deleteRefusal(selectedLB, listed));
		const results = await Promise.all(selectedItems.map((selectedLB, i) => (refusals[i] === null ? deleteRule(inst, selectedLB, listed) : null)));
		invalidateCapabilities();
		// The table shows a row the gateway no longer has: read the list again.
		if (selectedItems.some(selectedLB => !isListed(selectedLB, listed))) void refetch();
		// {result:"fail"} envelopes now map to failed — a dataplane-rejected
		// delete can no longer be counted as succeeded.
		const errors = results.map((res, i) => (res === null ? refusals[i] : res.status === 'confirmed' ? null : opErrorText(res)));
		const failures = errors.filter((error): error is string => error !== null);

		if (failures.length === 0) {
			set_selected_rows([]);
			// Confirmation is "the rules are gone from the list", not "the DELETE
			// was accepted" — a dataplane that rejects after acceptance leaves
			// the rows in place, which the operator must be told about.
			await report({refetch: fromQueryRefetch(refetch), confirm: lbRulesGone(selectedItems)}, t('Deleted {{count}} item(s) successfully.', {count: selectedItems.length}));
		} else if (failures.length < results.length) {
			// Partial success: the error popup already carries the outcome, so
			// reconcile silently — but only against the rules that actually
			// went (Promise.all preserves order, so results[i] is selectedItems[i]).
			showDeleteError('load balancer rule(s)', t('{{succeeded}} succeeded, {{failed}} failed. {{error}}', {succeeded: results.length - failures.length, failed: failures.length, error: failures[0]}));
			const deleted = selectedItems.filter((_, i) => errors[i] === null);
			await reconcile({refetch: fromQueryRefetch(refetch), confirm: lbRulesGone(deleted)});
		} else {
			// All failed
			showDeleteError('load balancer rule(s)', failures[0]);
		}
	}, [inst, selectedItems, showDeleteError, refetch, report, reconcile, invalidateCapabilities]);

	const instanceRef = useRef<IServiceConfiguration | null>(null);
	const openAddDialog = useCallback(function openAddDialog() {
		if (!inst || !caps.resolved) return;

		const input_form = (
			<LBInputForm
				key={Date.now()}
				onChange={data => {
					// Keep client-side validation state (isValid/errors) out of the
					// POST payload — the gateway schema has no such keys.
					const {isValid, errors, ...serviceConfig} = data;
					instanceRef.current = serviceConfig;
					enableYes(isValid); // Only enable if form is valid
				}}
			/>
		);

		// A create that does not go through keeps the form as the operator
		// typed it: the action answers 'keep-open' and the error popup opens
		// over the form. A create on the key of a listed rule would replace
		// that rule (gateway rules.go:4653), so it is refused before it is
		// sent; a create then changes no other rule, and the form never
		// stands on a baseline that stopped being true.
		openPopUp(
			'',
			input_form,
			t('Create'),
			t('Cancel'),
			withUnexpectedFailure(() => {
				showAddError('load balancer rule', t(STATUS_LOCALE_KEYS.unknown));
				void refetch();
			}, async () => {
				if (!instanceRef.current) return;

				const submitted = instanceRef.current;
				const profileId = submitted.serviceArguments?.kvModelProfile;

				// Submit-time freshness check: the discovery cache the
				// selector was built from may predate a registry reload. A
				// profile that vanished answers 404 here — block the POST, keep
				// the form, refresh the registry. Any other failure falls
				// through: the gateway POST is the admission authority.
				if (profileId) {
					try {
						await query_get_model_profile(inst, profileId);
					} catch (error) {
						if ((error as any)?.status === 404) {
							showAddError('load balancer rule', t('The selected model profile is no longer published — the registry changed after it was chosen. The profile list has been refreshed; reselect a profile and submit again.'));
							// The mounted form reads the same profile query, so it
							// shows the refreshed list without being built again.
							void queryClient.invalidateQueries({queryKey: ['ai_model_profiles']});
							return 'keep-open';
						}
					}
				}

				const refusal = await listedKeyRefusal(inst, effectiveFlavor, submitted);
				if (refusal !== null) {
					showAddError('load balancer rule', refusal);
					return 'keep-open';
				}

				const body = withNoEndpointStatusForShape(submitted);
				const res = await request_create_load_balancer_config(inst, body, effectiveFlavor);
				invalidateCapabilities();
				if (res.status === 'confirmed') {
					set_selected_rows([]);
					await report({refetch: fromQueryRefetch(refetch), confirm: confirmRuleWritten(body)}, t('Added successfully.'));
				} else {
					// Localized mapped message; raw prose stays in diagnostics —
					// except on a 412 and on the gateway's 400, where only the
					// gateway's sentence names what to change (see opResultText.ts).
					showAddError('load balancer rule', writeErrorData(res));
					// Every create that is not confirmed keeps the form: an
					// invalid or conflicting one so the operator can correct it,
					// a precondition refusal or an outage so six sections need
					// not be typed again. When no answer came back the rule may
					// exist after all, so the list is read again before the
					// operator decides to send it once more.
					if (res.status === 'unknown') void refetch();
					return 'keep-open';
				}
			}),
			true,
			// The LB form is the heaviest dialog in the app (six sub-sections
			// of row-laid fields) — it gets the wide dialog size.
			{size: 'wide'},
		);
	// Flavor resolves asynchronously. Rebuild this callback when it changes so
	// an IGW dialog cannot submit through the initial OSS-safe projection and
	// silently strip the Gateway-only fields the operator just entered.
	// eslint-disable-next-line react-hooks/exhaustive-deps -- deps intentionally frozen: widening this list changes refetch/render behavior; verify at runtime before changing
	}, [inst, caps.resolved, effectiveFlavor, showAddError, refetch, enableYes, queryClient, invalidateCapabilities, confirmRuleWritten]);

	// The table's Add button passes its click event; the dialog takes none.
	const handleAdd = useCallback(() => openAddDialog(), [openAddDialog]);

	// Update handler for LB rules
	const updateFormRef = useRef<(IServiceConfiguration & {isValid?: boolean; errors?: any}) | null>(null);
	// `draft` reopens the dialog on what the operator had entered, after a
	// write that did not go through. Changes are still measured against the
	// rule as selected, never against the draft.
	const openUpdateDialog = useCallback(function openUpdateDialog(selectedLB: IServiceConfiguration, draft?: IServiceConfiguration) {
		if (!inst || !caps.resolved) return;

		// Convert selected LB rule to format expected by LBInputForm
		// Exclude fields that are "Not required in Edit" (managed, state, counter).
		// `security` stays: it cannot be changed here and is never sent as a
		// change, but the frontend mTLS and backend TLS controls are offered
		// by it, and without it they are locked on every existing rule.
		const {managed, ...editableServiceArguments} = selectedLB.serviceArguments;
		const editableEndpoints = selectedLB.endpoints.map(endpoint => {
			const {state, counter, ...editableEndpoint} = endpoint;
			return editableEndpoint;
		});
		
		const formData: Partial<IServiceConfiguration> = {
			serviceArguments: editableServiceArguments,
			secondaryIPs: selectedLB.secondaryIPs,
			allowedSources: selectedLB.allowedSources,
			endpoints: editableEndpoints as IEndpoint[],
		};
		
		const update_form = (
			<LBInputForm
				key={Date.now()}
				initialData={draft ?? formData}
				isEdit={true}
				onChange={data => {
					updateFormRef.current = data;
					enableYes(data.isValid);
				}}
			/>
		);

		// After a write that did not confirm, the form stays only while the
		// rule reads back as it was selected: the edit is still measured
		// against a baseline that is true. Where a write changed the rule in
		// place and only its identity can be compared (plain loxilb), or the
		// list cannot be read, the form closes and the operator is told what
		// was found. Reading the list here also refreshes the table.
		const stillAsSelected = ruleStillAsSelected(selectedLB, effectiveFlavor);
		const readBack = () => fromQueryRefetch(refetch)().catch(() => undefined);
		const keepsBaseline = (rows: IServiceConfiguration[] | undefined): rows is IServiceConfiguration[] => rows !== undefined && stillAsSelected(rows);
		// What the read-back says about the rule a failed write named. Plain
		// loxilb can be compared by identity only, so a rule it still lists
		// gets no sentence about its values.
		const found = (rows: IServiceConfiguration[] | undefined, writtenRule: IServiceConfiguration, applied: (rows: IServiceConfiguration[]) => boolean) =>
			effectiveFlavor !== 'inference-gateway' && rows !== undefined && lbRuleAppeared(writtenRule)(rows) ? '' : ` ${observedRuleText(rows, lbRuleAppeared(writtenRule), applied)}`;
		const unexpectedFailure = () => {
			showUpdateError('load balancer rule', t(STATUS_LOCALE_KEYS.unknown));
			void refetch();
		};

		openPopUp(
			'',
			update_form,
			t('Update'),
			t('Cancel'),
			withUnexpectedFailure(unexpectedFailure, async () => {
				if (!updateFormRef.current) return;

				// Extract only the service configuration data, excluding validation properties
				const {isValid, errors, ...serviceConfig} = updateFormRef.current as IServiceConfiguration & {isValid?: boolean; errors?: any};

				const osa = selectedLB.serviceArguments;
				const sa = serviceConfig.serviceArguments ?? ({} as any);
				// PATCH on the per-VIP path is gateway-only; upstream loxilb
				// answers 405 (capability map, gatewayOnlyMethods).
				const canMergePatch = caps.hasMethod('patch', '/config/loadbalancer/externalipaddress/{ip_address}/port/{port}/protocol/{proto}');
				// A gateway fullproxy rule is keyed by more than its tuple: a
				// different host, path or model names a different rule too.
				const identityChanged = osa.mode === 4 && canMergePatch && changedFullproxyIdentity(sa, osa).length > 0;
				const keyChanged = sa.externalIP !== osa.externalIP || sa.port !== osa.port || sa.protocol !== osa.protocol || identityChanged;
				const editStrategy = selectLBEditStrategy({
					keyChanged,
					hasCompositeKey: Boolean(osa.externalIP && osa.port != null && osa.protocol),
					mode: osa.mode,
					canMergePatch,
				});

				let res;
				// What the read-back is held to: the body of whichever write
				// this edit turns into.
				let confirm = confirmRuleWritten(serviceConfig);
				// The rule that write names, for what the read-back says.
				let written: IServiceConfiguration = serviceConfig;
				// Plain loxilb: the write sends the rule again in place (or
				// deletes and re-creates it), and only identity can be read.
				let inPlaceIdentityOnly = false;
				const successText = t('Load balancer rule updated successfully.');
				if (editStrategy === 'create') {
					// A different address, port, protocol, host, path or model
					// names a different rule, and the server refuses a create
					// that carries the id of the rule that was read. An edit
					// cannot move a rule: nothing is read and nothing is sent.
					if (keyChanged) {
						showUpdateError('load balancer rule', t('An edit cannot change the address, port, protocol, host, path or model of a rule; these identify the rule. Nothing was sent. To move the rule, add a rule with the new values and delete this one; when only the path match mode changes, delete this one first.'));
						return 'keep-open';
					}
					// The write below adds a rule; it removes nothing, once no
					// other listed rule holds the key it is sent under.
					const created = withNoEndpointStatusForShape(serviceConfig);
					const refusal = await listedKeyRefusal(inst, effectiveFlavor, created, selectedLB);
					if (refusal !== null) {
						showUpdateError('load balancer rule', refusal);
						return 'keep-open';
					}
					// The rule was read without an address, port or protocol,
					// so no write in place can name it: it is sent as a create.
					// The form was seeded with the selected rule, so a frontend
					// mTLS object that rule was read with is the rule's own.
					const asRead: LBCreateBodyOptions = {keepFrontendMtls: selectedLB.serviceArguments.mtls_frontend !== undefined};
					res = await request_create_load_balancer_config(inst, created, effectiveFlavor, asRead);
					confirm = confirmRuleWritten(created, asRead);
					written = created;
				} else {
					// Change detection shared by both update strategies. A
					// fullproxy replace compares the host as the gateway keys
					// and stores it, ASCII capitals folded (rules.go:4207): a
					// change of case alone is no change.
					const formPatch = lbServiceArgumentsPatch(sa, osa);
					const sameFoldedHost = foldHostCase(sa.host ?? '') === foldHostCase(osa.host ?? '');
					const saPatch = editStrategy === 'replace-fullproxy'
						? fullproxyReplaceableChanges(Object.fromEntries(Object.entries(formPatch).filter(([field]) => field !== 'host' || !sameFoldedHost)))
						: formPatch;
					const endpointsChanged = JSON.stringify(serviceConfig.endpoints) !== JSON.stringify(editableEndpoints);
					// Read-back reports empty lists as null; the form emits [] —
					// normalize both sides so that difference is not a "change".
					const listChanged = (a: unknown, b: unknown) => JSON.stringify(a ?? []) !== JSON.stringify(b ?? []);
					const secondaryChanged = listChanged(serviceConfig.secondaryIPs, selectedLB.secondaryIPs);
					const allowedChanged = listChanged(serviceConfig.allowedSources, selectedLB.allowedSources);

					if (Object.keys(saPatch).length === 0 && !endpointsChanged && !secondaryChanged && !allowedChanged) {
						openPopUp(t('Success'), t('No changes to apply.'), t('OK'));
						return;
					}

						if (editStrategy === 'block-fullproxy') {
							const changedFields = [
								...Object.keys(saPatch).map(field => `serviceArguments.${field}`),
								...(endpointsChanged ? ['endpoints'] : []),
								...(secondaryChanged ? ['secondaryIPs'] : []),
								...(allowedChanged ? ['allowedSources'] : []),
							];
							showUpdateError(
								'load balancer rule',
								t(
									'Fullproxy (mode 4) rules cannot be updated in place. Create and verify a replacement rule with a different VIP, port, or protocol, then remove the original rule. Changed fields: {{fields}}.',
									{fields: changedFields.join(', ')},
								),
							);
						return 'keep-open';
					}

					if (editStrategy === 'replace-fullproxy') {
						// The replace carries the WHOLE rule and clears what it
						// leaves out, so it is built on the rule as it is NOW —
						// found by its full identity, never by VIP and port, which
						// a sibling host, path or model rule shares. What it does
						// is judged on that rule too, as the gateway judges it on
						// the rule it holds.
						let fresh: IServiceConfiguration | undefined;
						try {
							fresh = (await query_get_load_balancer_config_all(inst)).find(lb => lbRuleRowId(lb) === lbRuleRowId(selectedLB));
						} catch {
							showUpdateError('load balancer rule', t('The rule could not be read from the gateway before the change, so nothing was sent. Try again.'));
							return 'keep-open';
						}
						if (!fresh) {
							showUpdateError('load balancer rule', t('This rule is no longer on the gateway as it was selected: it was removed or its identity changed. Nothing was sent. Refresh the list and start the edit again.'));
							void refetch();
							return;
						}

						const upsert = withNoEndpointStatusForShape(buildFullproxyReplaceBody(fresh, {
							argumentsPatch: saPatch,
							endpoints: endpointsChanged ? serviceConfig.endpoints : undefined,
							secondaryIPs: undefined,
							allowedSources: allowedChanged ? serviceConfig.allowedSources : undefined,
						}));
						const freshEndpoints = fresh.endpoints ?? [];
						const mayStandEmpty = noEndpointRefusal(upsert.serviceArguments as unknown as Record<string, unknown>) === null;

						// An endpoint change was made on the list the dialog
						// opened with. Another writer changed that list since, or
						// changed the rule so that it may not be sent with no
						// endpoints (the gateway refuses that before it changes
						// anything, rules.go:4657-4664): the change is not sent.
						if (endpointsChanged && (!sameEndpointSet(freshEndpoints, editableEndpoints) || (serviceConfig.endpoints.length === 0 && !mayStandEmpty))) {
							showUpdateError('load balancer rule', t('This rule changed since the dialog opened. Nothing was sent. The list has been read again; open the rule and make the change again.'));
							void refetch();
							return;
						}

						// The gateway keeps the running rule when a list goes
						// from none to some or from some to none on a rule
						// whose new shape may stand empty (rules.go:4659,
						// :5008-5009), against the list it holds.
						const zeroEndpointEdge = endpointsChanged && (freshEndpoints.length === 0) !== (serviceConfig.endpoints.length === 0) && mayStandEmpty;
						const plan = planFullproxyReplace({
							changedArguments: Object.keys(saPatch),
							endpointsChanged,
							secondaryChanged,
							allowedChanged,
							selectors: [fresh.serviceArguments.sel, upsert.serviceArguments.sel],
							zeroEndpointEdge,
						});
						if (plan.kind === 'none') return;
						if (plan.kind === 'refused') {
							showUpdateError('load balancer rule', fullproxyRefusalText(plan));
							return 'keep-open';
						}

						// A frontend mTLS object the rule holds is sent as read, so
						// the gateway finds no change in it unless the form made one.
						const asRead: LBCreateBodyOptions = {keepFrontendMtls: fresh.serviceArguments.mtls_frontend !== undefined};
						const applied = confirmRuleWritten(upsert, asRead);

						// `keep` is how the form stays when the rule still reads as
						// selected: in place, or reopened from the draft after the
						// rebuild confirmation has replaced it.
						const send = async (keep: () => DialogActionResult): Promise<DialogActionResult> => {
							const sent = await request_create_load_balancer_config(inst, upsert, effectiveFlavor, asRead);
							invalidateCapabilities();
							if (sent.status === 'confirmed') {
								set_selected_rows([]);
								await report(
									{refetch: fromQueryRefetch(refetch), confirm: applied},
									plan.kind === 'recreate' ? t('Endpoint pool rebuilt. The rule reads back with the submitted values.') : t('Load balancer rule updated successfully.'),
								);
								return;
							}
							// Read the rule back before saying anything about it.
							const rows = await readBack();
							if (sent.httpStatus === 409 && rows && applied(rows)) {
								// The gateway answers 409 to a replace it finds no
								// change in. That is only good news if the rule
								// really holds what was asked for.
								openPopUp(t('Success'), t('The gateway reported no change, and the rule already reads back with these values.'), t('OK'));
								return;
							}
							showUpdateError(
								'load balancer rule',
								sent.httpStatus === 409
									? t('The gateway found nothing in this request that it acts on, and the rule does not hold the submitted values. Changed fields: {{fields}}.', {fields: plan.fields.join(', ')})
									: writeErrorData(sent, `${opErrorText(sent).replace(/[.\s]+$/, '')}. ${observedRuleText(rows, lbRuleAppeared(upsert), applied)}`),
							);
							// The replace may have changed the rule before it
							// failed; the read-back above decides.
							return keepsBaseline(rows) ? keep() : undefined;
						};

						if (plan.kind === 'recreate') {
							// Asked BEFORE the write: the interruption is the
							// operator's decision, and "Back" returns their input.
							openPopUp(
								t('Rebuild endpoint pool'),
								<Stack spacing={1}>
									<Typography variant="body2">
										{t('The gateway keeps the listening socket of this rule and builds its endpoint pool again. Requests waiting in its queue are ended, and its session and conversation affinity and its counts start over.')}
									</Typography>
									<Typography variant="body2">
										{t('If the gateway does not accept the change, the rule is read back and what is found is reported.')}
									</Typography>
									<Typography variant="body2" sx={{
										color: 'text.secondary'
									}}>
										{t('Changed fields: {{fields}}.', {fields: plan.fields.join(', ')})}
									</Typography>
								</Stack>,
								t('Rebuild endpoint pool'),
								t('Back to the form'),
								withUnexpectedFailure(unexpectedFailure, () => send(() => openUpdateDialog(selectedLB, serviceConfig))),
								false,
								{handle_no: () => openUpdateDialog(selectedLB, serviceConfig)},
							);
							return;
						}
						return send(() => 'keep-open');
					}

					if (editStrategy === 'merge-patch') {
						// RFC 7386 merge-patch: send only changed, mutable fields.
						const patch: Partial<IServiceConfiguration> = {};
						if (Object.keys(saPatch).length > 0) patch.serviceArguments = saPatch as any;
						if (endpointsChanged) patch.endpoints = serviceConfig.endpoints;
						if (secondaryChanged) patch.secondaryIPs = serviceConfig.secondaryIPs;
						if (allowedChanged) patch.allowedSources = serviceConfig.allowedSources;
						res = await request_patch_load_balancer_config(inst, osa.externalIP, osa.port, osa.protocol, patch);
						// The patch names the rule by its tuple and carries only
						// what changed, so that is all the read-back can be held
						// to: the row as selected, with the patched members on it.
						const patched: LBRuleSubmission = {...patch, serviceArguments: {...lbRuleIdentityArguments(osa), ...saPatch} as IServiceConfiguration['serviceArguments']};
						confirm = lbRuleApplied(patched, {write: 'patch'});
						written = selectedLB;
					} else {
						// Upstream loxilb has no in-place update for serviceArguments:
						// a re-POST reconciles ONLY the endpoint set and 409s
						// ("lbrule-exists") on any other change — verified live
						// 2026-08-13. Endpoint-only edits use that native reconcile;
						// anything else must delete + re-create the rule.
						//
						// The re-POST carries the WHOLE rule, and the dialog may have
						// been built from a cached table row (the query cache survives
						// reloads) — so re-read the rule's current state and lay only
						// the operator's changes on top. Found live: submitting the
						// form body as-is reverted a freshly-set inactiveTimeOut.
						let freshAll: IServiceConfiguration[];
						try {
							freshAll = await query_get_load_balancer_config_all(inst);
						} catch {
							showUpdateError('load balancer rule', t('The rule could not be read from the gateway before the change, so nothing was sent. Try again.'));
							return 'keep-open';
						}
						// Found by its full identity, never by address, port and
						// protocol, which a sibling host or block rule shares.
						const base = freshAll.find(lb => lbRuleRowId(lb) === lbRuleRowId(selectedLB));
						if (!base) {
							showUpdateError('load balancer rule', t('This rule is no longer on the gateway as it was selected: it was removed or its identity changed. Nothing was sent. Refresh the list and start the edit again.'));
							void refetch();
							return;
						}
						const stripReadFields = (eps: any[]) => (eps ?? []).map(({state, counter, ...ep}: any) => ep);
						const upsert: IServiceConfiguration = {
							serviceArguments: {...base.serviceArguments, ...saPatch} as any,
							endpoints: (endpointsChanged ? serviceConfig.endpoints : stripReadFields(base.endpoints as any[])) as IEndpoint[],
							secondaryIPs: (secondaryChanged ? serviceConfig.secondaryIPs : base.secondaryIPs) ?? [],
							allowedSources: (allowedChanged ? serviceConfig.allowedSources : base.allowedSources) ?? [],
						};
						if (Object.keys(saPatch).length > 0 || secondaryChanged || allowedChanged) {
							const refusal = deleteRefusal(selectedLB, freshAll);
							if (refusal !== null) {
								showUpdateError('load balancer rule', refusal);
								return 'keep-open';
							}
							const del = await deleteRule(inst, selectedLB, freshAll);
							if (del.status !== 'confirmed') {
								invalidateCapabilities();
								// A delete removes the rule or leaves it; it does not
								// change it in place, so its identity is enough here.
								const rows = await readBack();
								if (keepsBaseline(rows)) {
									showUpdateError('load balancer rule', opErrorText(del));
									return 'keep-open';
								}
								showUpdateError('load balancer rule', `${opErrorText(del).replace(/[.\s]+$/, '')}.${found(rows, selectedLB, () => false)}`);
								return;
							}
						}
						res = await request_create_load_balancer_config(inst, upsert, effectiveFlavor);
						confirm = confirmRuleWritten(upsert);
						written = upsert;
						inPlaceIdentityOnly = true;
					}
				}
				// A create adds a rule and the upsert deletes and re-creates
				// one: both move the slot budget.
				invalidateCapabilities();
				if (res.status === 'confirmed') {
					// The delete+re-create strategy can move the rule's key, so
					// confirm against the EDITED identity, not the original row.
					set_selected_rows([]);
					await report({refetch: fromQueryRefetch(refetch), confirm}, successText);
				} else {
					// Localized mapped message; raw prose stays in diagnostics —
					// except on a 412 and on the gateway's 400, as on create: a
					// PATCH adding allowedSources to a rule past the source-check
					// slot range is refused with a 412, and only the gateway's
					// sentence says what to change.
					const rows = await readBack();
					if (!inPlaceIdentityOnly && keepsBaseline(rows)) {
						showUpdateError('load balancer rule', writeErrorData(res));
						return 'keep-open';
					}
					showUpdateError('load balancer rule', writeErrorData(res, `${opErrorText(res).replace(/[.\s]+$/, '')}.${found(rows, written, confirm)}`));
				}
			}),
			true,
			// The LB form is the heaviest dialog in the app (six sub-sections
			// of row-laid fields) — it gets the wide dialog size.
			{size: 'wide'},
		);
	// eslint-disable-next-line react-hooks/exhaustive-deps -- deps intentionally frozen: widening this list changes refetch/render behavior; verify at runtime before changing
	}, [inst, caps, effectiveFlavor, showUpdateError, refetch, enableYes, invalidateCapabilities, confirmRuleWritten]);

	const handleUpdate = useCallback(() => {
		if (selectedItem) openUpdateDialog(selectedItem);
	}, [selectedItem, openUpdateDialog]);

	const handleRefresh = () => {
		set_selected_rows([]);
		refetch();
	};

	useEffect(() => {
		if ((!servName && !qosTarget) || !lb_info || lb_info.lbAttr.length === 0) return;
		const match = lb_info.lbAttr.find(attr =>
			servName
				? attr.serviceArguments.name === servName
				: buildQoSRuleTarget(attr.serviceArguments) === qosTarget,
		);
		if (match) {
			set_selected_rows([lbRuleRowId(match)]);
			set_cur_tab_idx(0);
		}
	}, [servName, qosTarget, lb_info]);

	return lb_info && inst ? (
		<Fragment>
			<LBTable
				data={lb_info}
				selected_rows={selected_rows}
				onChangeSelectedRows={handleSelectionChange}
				// Do not open a mutation dialog until /version has selected the exact
				// OSS or IGW write contract. A popup stores its submit callback at open
				// time; opening during the unresolved OSS-safe fallback can otherwise
				// strip IGW fields even if the controls appear a moment later.
				onAdd={caps.resolved ? handleAdd : undefined}
				onDelete={handleDelete}
				onUpdate={caps.resolved ? handleUpdate : undefined}
					onRefresh={handleRefresh}
					state={toPageState(lb_query, {op: 'lb.list'})}
			/>

			{selectedItem && (
				<LowerSection>
					<Stack spacing={2}>
						<SubTabs tabs={tabs} onChange={(index: number) => set_cur_tab_idx(index)} />

						{cur_tab_idx === 0 && <SettingsPanel serviceArguments={selectedItem.serviceArguments} />}
						{cur_tab_idx === 1 && <EndpointsPanel endpoints={selectedItem.endpoints} noEndpointStatus={selectedItem.serviceArguments.no_endpoint_status} />}
						{cur_tab_idx === 2 && <SecondaryIPsPanel secondaryIPs={selectedItem.secondaryIPs} />}
						{cur_tab_idx === 3 && <AllowedSourcesPanel allowedSources={selectedItem.allowedSources} />}
						{cur_tab_idx === 4 && rule_name && <ConntrackTablePanel lb_name={rule_name} />}
							{cur_tab_idx === 5 && lb_target && <QoSPanel data={qos_info} lb_target={lb_target} />}
						{cur_tab_idx === 6 && rule_name && <MirrorPanel data={mirror_info} lb_name={rule_name} />}
						{cur_tab_idx === 7 && <AIGatewayPanel serviceArguments={selectedItem.serviceArguments} readAtMs={lb_query.dataUpdatedAt} />}
					</Stack>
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
	) : null;
}
