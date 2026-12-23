//---------------------------------------------------------
// Frontend mTLS on the LB rule form: a change of one member.
//
// A rule may name its client CA by a certificate ID, which the form has no
// control for. The form changes one member at a time, and the change has to
// carry what else the rule was read with.
//---------------------------------------------------------
import 'locales/i18n';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {IServiceArguments} from 'types/load_balancer';
import AdvancedSettingsForm from './AdvancedSettingsForm';

vi.mock('hooks/query/flavorHook', () => ({
	useInstanceCapabilities: () => ({
		resolved: true,
		flavor: 'inference-gateway',
		hasField: () => true,
		hasFeature: () => true,
		allowedEnum: (_site: string, values: unknown[]) => values,
		resolution: {state: 'resolved'},
	}),
}));

// The ID checks beside the backend certificate IDs read the instance from the URL.
vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));

function renderForm(mtls_frontend: Record<string, unknown>) {
	const value = {name: 'r', externalIP: '192.0.2.10', inactiveTimeOut: 0, port: 8443, protocol: 'tcp', mode: 4, security: 1, mtls_frontend} as unknown as IServiceArguments;
	const onChange = vi.fn();
	render(<AdvancedSettingsForm value={value} onChange={onChange} params={{}} isEdit />);
	return onChange;
}

// By label text: the section is a collapsed accordion, and an accessible name
// is not computed from a hidden label.
const control = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

afterEach(cleanup);

describe('a change of one frontend mTLS member', () => {
	it('keeps the client CA certificate ID the rule was read with', () => {
		const onChange = renderForm({client_cert_mode: 'required', client_ca_cert_id: 'client-ca'});
		fireEvent.click(control('Require Client CN'));
		expect(onChange).toHaveBeenLastCalledWith({mtls_frontend: {client_cert_mode: 'required', client_ca_cert_id: 'client-ca', require_client_cn: true}});
		cleanup();

		const onPattern = renderForm({client_cert_mode: 'required', client_ca_cert_id: 'client-ca', require_client_cn: true});
		fireEvent.change(control('Client CN Pattern'), {target: {value: '*.internal.example'}});
		expect(onPattern).toHaveBeenLastCalledWith({
			mtls_frontend: {client_cert_mode: 'required', client_ca_cert_id: 'client-ca', require_client_cn: true, client_cn_pattern: '*.internal.example'},
		});
	});
});
