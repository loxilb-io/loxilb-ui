//---------------------------------------------------------
// LB rule form: the answer of a rule with no endpoints, as the select shows it.
//
// The form is mounted with the real endpoint list, which draws the answer
// select. A held 500 must still be shown after the rule passes through a
// shape that may not stand with no endpoints (the select is hidden there)
// and back: a select that comes back on an empty value writes its first
// item, 503, without the operator choosing it.
//
// The AI and address-list sections are stubbed; the AI stub hands back the
// callback the form gives it.
//---------------------------------------------------------
import i18n from 'locales/i18n';
import userEvent from '@testing-library/user-event';
import {act, cleanup, render, screen} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {IServiceArguments, IServiceConfiguration} from 'types/load_balancer';
import LBInputForm from './LBInputForm';

const env = vi.hoisted(() => ({
	aiOnChange: undefined as undefined | ((delta: Partial<IServiceArguments>) => void),
}));

vi.mock('hooks/inputFormHook', () => ({
	default: () => ({
		params: {
			serviceArguments: {
				name: {type: 'string'},
				port: {type: 'integer'},
				inactiveTimeOut: {type: 'integer', format: 'int32'},
				host: {type: 'string'},
				path_prefix: {type: 'string'},
				no_endpoint_status: {type: 'integer', format: 'int32', enum: [503, 500]},
			},
			endpoints: {},
		},
	}),
}));
vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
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
vi.mock('hooks/query/queryHooks', () => ({useModelProfiles: () => ({data: undefined})}));
vi.mock('hooks/query/statusHook', () => ({useGatewayCapabilities: () => ({data: undefined})}));
vi.mock('./subforms/AIGatewaySettingsForm', () => ({
	default: (props: {onChange: (delta: Partial<IServiceArguments>) => void}) => {
		env.aiOnChange = props.onChange;
		return null;
	},
}));
vi.mock('./IPListInputForm', () => ({SecondaryIPListInputForm: () => null, AllowedSourcesListInputForm: () => null}));

vi.setConfig({testTimeout: 30_000});

const ANSWER = 'Answer with no endpoints';

/** A rule that may stand with no endpoints, read with the answer 500. */
const rule: Partial<IServiceConfiguration> = {
	serviceArguments: {name: 'r', externalIP: '192.0.2.10', port: 8000, protocol: 'tcp', mode: 4, sel: 0, host: 'api.example', inactiveTimeOut: 0, no_endpoint_status: 500} as IServiceConfiguration['serviceArguments'],
	endpoints: [{endpointIP: '10.0.0.1', targetPort: 9000, weight: 1, state: '', counter: ''}],
};

beforeEach(async () => {
	await i18n.changeLanguage('en');
});

afterEach(() => {
	cleanup();
	env.aiOnChange = undefined;
});

describe('the answer select of a rule whose selector changes', () => {
	it('shows 500, not 503, after the selector goes to chwbl and back to rr', async () => {
		const user = userEvent.setup();
		render(<LBInputForm initialData={rule} isEdit={true} onChange={vi.fn()} />);
		await user.click(screen.getByRole('heading', {level: 6, name: 'Endpoints'}));
		expect(screen.getByRole('combobox', {name: ANSWER}).textContent).toBe('500 Internal Server Error (no_backend)');

		act(() => env.aiOnChange?.({sel: 8}));
		expect(screen.queryByRole('combobox', {name: ANSWER})).toBeNull();
		act(() => env.aiOnChange?.({sel: 0}));

		expect(screen.getByRole('combobox', {name: ANSWER}).textContent).toBe('500 Internal Server Error (no_backend)');
	});
});
