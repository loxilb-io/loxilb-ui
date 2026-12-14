//---------------------------------------------------------
// LB rule form pre-flight: inputs the gateway refuses make the form invalid
// (submit off) and are named at the field, before any request is sent.
//
// Pins: a JWT credential policy without a profile; Inactive Timeout as an
// integer from 0 to 86400 on the gateway; the UTF-8 byte limits of Host and
// Path Prefix, the combined routing key, embedded NUL and the wildcard host
// form; Port Max 0 or empty as a single port. A plain loxilb instance gets
// only what its own spec states, and an edit does not re-judge a stored value
// the operator did not change.
//
// Basic and Advanced settings are mounted for real, because they draw the
// field errors. The AI, endpoint and address-list sections are stubbed: their
// own tests cover them, and the stub of the AI section hands back its
// onChange so a test can change the model name after mount.
//---------------------------------------------------------
import i18n from 'locales/i18n';
import jaJSON from 'locales/ja.json';
import koJSON from 'locales/ko.json';
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {IServiceArguments, IServiceConfiguration} from 'types/load_balancer';
import LBInputForm from './LBInputForm';

const env = vi.hoisted(() => ({
	flavor: 'inference-gateway' as 'inference-gateway' | 'loxilb',
	aiOnChange: undefined as undefined | ((delta: Partial<IServiceArguments>) => void),
}));

vi.mock('hooks/inputFormHook', () => ({
	default: () => ({
		params: {
			serviceArguments: {
				name: {type: 'string'},
				port: {type: 'integer'},
				portMax: {type: 'integer', description: 'Inclusive range end. Zero uses a single service port.'},
				inactiveTimeOut: {type: 'integer', format: 'int32'},
				host: {type: 'string'},
				path_prefix: {type: 'string'},
			},
			endpoints: {},
		},
	}),
}));
vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/flavorHook', () => ({
	useInstanceCapabilities: () => ({
		resolved: true,
		flavor: env.flavor,
		hasField: () => env.flavor === 'inference-gateway',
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
vi.mock('./subforms/EndpointListForm', () => ({default: () => null}));
vi.mock('./IPListInputForm', () => ({SecondaryIPListInputForm: () => null, AllowedSourcesListInputForm: () => null}));

const rule = (over: Partial<IServiceArguments> = {}): Partial<IServiceConfiguration> => ({
	serviceArguments: {name: 'r', externalIP: '192.0.2.10', port: 8000, protocol: 'tcp', mode: 4, inactiveTimeOut: 0, ...over},
	endpoints: [{endpointIP: '10.0.0.1', targetPort: 9000, weight: 1, state: '', counter: ''}],
});

function mount(initialData: Partial<IServiceConfiguration>, isEdit = false) {
	const onValidation = vi.fn();
	render(<LBInputForm initialData={initialData} isEdit={isEdit} onChange={vi.fn()} onValidation={onValidation} />);
	return () => onValidation.mock.calls.at(-1)?.[0] as boolean;
}

/** A message drawn as the helper text of a field, not only in a summary. */
const atField = (message: string) =>
	screen.queryAllByText(message).some(node => node.classList.contains('MuiFormHelperText-root'));

afterEach(() => {
	cleanup();
	env.flavor = 'inference-gateway';
	env.aiOnChange = undefined;
});

describe('the base rule of these tests', () => {
	it('is valid', () => {
		expect(mount(rule())()).toBe(true);
	});
});

describe('JWT credential policy', () => {
	it.each(['jwt', 'apikey-or-jwt'] as const)('%s without a profile makes the form invalid', mode => {
		expect(mount(rule({api_key_auth: mode}))()).toBe(false);
		expect(screen.getByText('A JWT mode requires a profile. The rule is rejected without one.')).toBeTruthy();
	});

	it('is valid with a profile', () => {
		expect(mount(rule({api_key_auth: 'jwt', jwt_auth_profile: 'realm-a'}))()).toBe(true);
	});

	it('is valid on edit with the policy left unchanged (no mode)', () => {
		expect(mount(rule({api_key_auth: undefined}), true)()).toBe(true);
	});
});

describe('Inactive Timeout', () => {
	const message = 'Enter an integer from 0 to 86400.';

	it.each([0, 86400])('%s is valid', value => {
		expect(mount(rule({inactiveTimeOut: value}))()).toBe(true);
		expect(atField(message)).toBe(false);
	});

	it.each([86401, 1.5])('%s is invalid, with a field error', value => {
		expect(mount(rule({inactiveTimeOut: value}))()).toBe(false);
		expect(atField(message)).toBe(true);
	});

	// The plain loxilb spec states an int32 integer and no maximum.
	it('has no 86400 maximum on plain loxilb, and still needs an integer', () => {
		env.flavor = 'loxilb';
		expect(mount(rule({mode: 0, inactiveTimeOut: 86401}))()).toBe(true);
		cleanup();
		expect(mount(rule({mode: 0, inactiveTimeOut: 1.5}))()).toBe(false);
		expect(atField('Enter a whole number of seconds.')).toBe(true);
	});
});

describe('Host and Path Prefix', () => {
	const hostBytes = 'Host must fit in 255 UTF-8 bytes.';
	const key = 'Host, Path Prefix and Model Name together must fit in 511 UTF-8 bytes, separators included.';

	it('accepts 255 bytes and refuses 256, at the field', () => {
		expect(mount(rule({host: 'a'.repeat(255)}))()).toBe(true);
		cleanup();
		expect(mount(rule({host: 'a'.repeat(256)}))()).toBe(false);
		expect(atField(hostBytes)).toBe(true);
	});

	it('refuses a Path Prefix of 86 Hangul syllables (258 bytes), at the field', () => {
		expect(mount(rule({path_prefix: '가'.repeat(86)}))()).toBe(false);
		expect(atField('Path Prefix must fit in 255 UTF-8 bytes.')).toBe(true);
	});

	it('refuses an embedded NUL', () => {
		expect(mount(rule({host: 'api\0.example.com'}))()).toBe(false);
		expect(atField('Host must not contain a NUL character.')).toBe(true);
	});

	it.each(['*', '*.', 'a*.example.com', '*.*.example.com'])('refuses the wildcard %j', host => {
		expect(mount(rule({host}))()).toBe(false);
		expect(atField('A wildcard host is "*." followed by one or more labels, such as *.example.com. "*" is allowed nowhere else.')).toBe(true);
	});

	it('accepts *.example.com', () => {
		expect(mount(rule({host: '*.example.com'}))()).toBe(true);
	});

	it('refuses a host|path|model key of 512 bytes, at the fields', () => {
		expect(mount(rule({host: 'a'.repeat(200), path_prefix: 'p'.repeat(200), model_name: 'm'.repeat(109)}))()).toBe(true);
		cleanup();
		expect(mount(rule({host: 'a'.repeat(200), path_prefix: 'p'.repeat(200), model_name: 'm'.repeat(110)}))()).toBe(false);
		expect(atField(key)).toBe(true);
	});

	// The plain loxilb spec states no limit and no wildcard rule for host.
	it('are not judged on plain loxilb', () => {
		env.flavor = 'loxilb';
		expect(mount(rule({mode: 0, host: 'a*.'.repeat(100)}))()).toBe(true);
	});
});

describe('an edit judges what the operator changed', () => {
	it('keeps a stored host it would refuse today editable', () => {
		expect(mount(rule({host: 'a'.repeat(300)}), true)()).toBe(true);
	});

	it('judges a host the operator types', () => {
		const valid = mount(rule({host: 'api.example.com'}), true);
		expect(valid()).toBe(true);
		act(() => env.aiOnChange?.({host: 'a*.example.com'}));
		expect(valid()).toBe(false);
	});

	// The key is one value: changing any of its three parts re-judges it.
	it('re-judges the key when only the model name changes', () => {
		const valid = mount(rule({host: 'a'.repeat(255), path_prefix: 'p'.repeat(200), model_name: 'm'.repeat(54)}), true);
		expect(valid()).toBe(true);
		act(() => env.aiOnChange?.({model_name: 'm'.repeat(55)}));
		expect(valid()).toBe(false);
		expect(atField('Host, Path Prefix and Model Name together must fit in 511 UTF-8 bytes, separators included.')).toBe(true);
	});
});

describe('Port Max', () => {
	const invalidPort = 'Invalid port number.';

	it.each([0, undefined])('%s is a single port: no field error, form valid', portMax => {
		expect(mount(rule({portMax}))()).toBe(true);
		expect(screen.queryByText(invalidPort)).toBeNull();
	});

	it('below Port Min is invalid', () => {
		expect(mount(rule({port: 8000, portMax: 7999}))()).toBe(false);
		expect(screen.getAllByText('Port Min must be less than or equal to Port Max').length).toBeGreaterThan(0);
	});

	it('65536 is invalid', () => {
		expect(mount(rule({portMax: 65536}))()).toBe(false);
		expect(screen.getByText(invalidPort)).toBeTruthy();
	});

	// The tooltip says what 0 means, through the locale files, instead of the
	// spec's English description.
	it('says in its tooltip that 0 or empty is a single port', async () => {
		mount(rule());
		fireEvent.mouseOver(screen.getByLabelText('Port Max'));
		expect((await screen.findByRole('tooltip')).textContent).toBe('Last port of a port range. 0 or empty uses the single port in Port Min.');
	});

	it('leaves Port Min 0 invalid, with its field error', () => {
		expect(mount(rule({port: 0}))()).toBe(false);
		expect(screen.getByText(invalidPort)).toBeTruthy();
	});
});

// The AI Gateway section's refusals read in the operator's language, a fixed
// sentence and one that carries values alike.
describe('AI Gateway refusals', () => {
	const CATALOGUES: Record<string, Record<string, string>> = {ko: koJSON, ja: jaJSON};
	const EXACT_MODE = 'KV exact mode must be 0, 1, or 3; mode 2 is reserved.';
	const HASH = 'Hash algorithm {{algorithm}} is incompatible with {{engine}}.';

	afterEach(async () => {
		await i18n.changeLanguage('en');
	});

	it.each(['ko', 'ja'])('a fixed refusal is in %s', async lng => {
		await i18n.changeLanguage(lng);
		expect(mount(rule({kvExactMode: 2}))()).toBe(false);
		expect(CATALOGUES[lng]).toHaveProperty([EXACT_MODE]);
		expect(document.body.textContent).toContain(CATALOGUES[lng][EXACT_MODE]);
	});

	it.each(['ko', 'ja'])('a refusal with values is in %s, with the values filled in', async lng => {
		await i18n.changeLanguage(lng);
		expect(mount(rule({kvEngineType: 'vllm', kvHashAlgo: 'blockhash_trtllm'}))()).toBe(false);
		expect(CATALOGUES[lng]).toHaveProperty([HASH]);
		expect(document.body.textContent).toContain(CATALOGUES[lng][HASH].replace('{{algorithm}}', 'blockhash_trtllm').replace('{{engine}}', 'vllm'));
	});
});
