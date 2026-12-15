//---------------------------------------------------------
// The answer of a rule with no endpoints, on the rule detail.
//
// The gateway reads `no_endpoint_status` back only on a rule that may stand
// with no endpoints, as the value in force; on any other rule, and on a
// gateway from before the field, it is absent and no row is drawn.
//---------------------------------------------------------
import 'locales/i18n';
import {afterEach, describe, expect, it} from 'vitest';
import {cleanup, render, screen} from '@testing-library/react';
import {IServiceArguments} from 'types/load_balancer';
import SettingsPanel from './SettingPanel';

function args(over: Record<string, unknown> = {}): IServiceArguments {
	return {name: 'r', externalIP: '192.0.2.10', inactiveTimeOut: 0, port: 8000, protocol: 'tcp', mode: 4, host: 'api.example', ...over} as IServiceArguments;
}

// SingleTextBox is a caption over a value, not a labelled control.
const answerValue = () => screen.queryByText('Answer with no endpoints')?.closest('.MuiStack-root')?.querySelector('.MuiTypography-body2')?.textContent;

afterEach(cleanup);

describe('answer with no endpoints', () => {
	it('shows 503 as the gateway reports it', () => {
		render(<SettingsPanel serviceArguments={args({no_endpoint_status: 503})} />);
		expect(answerValue()).toBe('503 Service Unavailable (no_healthy_backend)');
	});

	it('shows 500 as the gateway reports it', () => {
		render(<SettingsPanel serviceArguments={args({no_endpoint_status: 500})} />);
		expect(answerValue()).toBe('500 Internal Server Error (no_backend)');
	});

	it('pin: draws no row when the rule does not report the field', () => {
		render(<SettingsPanel serviceArguments={args()} />);
		expect(screen.queryByText('Answer with no endpoints')).toBeNull();
	});
});
