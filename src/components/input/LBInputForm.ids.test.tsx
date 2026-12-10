//---------------------------------------------------------
// LB rule form rendered once, with every section mounted for real: no id
// occurs twice in the document, and every aria-controls names an element.
// Only the server-facing hooks are fixtures.
//---------------------------------------------------------
import 'locales/i18n';
import {cleanup, render} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {IServiceConfiguration} from 'types/load_balancer';
import LBInputForm from './LBInputForm';

vi.mock('hooks/inputFormHook', () => ({
	default: () => ({
		params: {
			serviceArguments: {
				name: {type: 'string'},
				port: {type: 'integer'},
				inactiveTimeOut: {type: 'integer', format: 'int32'},
				host: {type: 'string'},
				path_prefix: {type: 'string'},
				sessionIP: {type: 'boolean'},
				monitor: {type: 'boolean'},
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
vi.mock('hooks/query/queryHooks', async importOriginal => ({
	...(await importOriginal<typeof import('hooks/query/queryHooks')>()),
	useJWTAuthProfiles: () => ({data: [], refetch: vi.fn()}),
	useModelProfiles: () => ({data: undefined, refetch: vi.fn()}),
}));
vi.mock('hooks/query/statusHook', async importOriginal => ({
	...(await importOriginal<typeof import('hooks/query/statusHook')>()),
	useGatewayCapabilities: () => ({data: undefined}),
	useCapabilityVerdict: () => ({kind: 'ready'}),
}));

afterEach(cleanup);

const rule: Partial<IServiceConfiguration> = {
	serviceArguments: {name: 'r', externalIP: '192.0.2.10', port: 8000, protocol: 'tcp', mode: 4, inactiveTimeOut: 0},
	endpoints: [{endpointIP: '10.0.0.1', targetPort: 9000, weight: 1, state: '', counter: ''}],
};

describe('LB rule form ids', () => {
	it('has no duplicated id, and every aria-controls names an element', () => {
		render(<LBInputForm initialData={rule} isEdit={false} onChange={vi.fn()} onValidation={vi.fn()} />);

		const counts = new Map<string, number>();
		document.querySelectorAll('[id]').forEach(node => counts.set(node.id, (counts.get(node.id) ?? 0) + 1));
		expect([...counts].filter(([, count]) => count > 1).map(([id]) => id)).toEqual([]);

		const controls = [...document.querySelectorAll('[aria-controls]')].map(node => node.getAttribute('aria-controls') ?? '');
		// The form draws its sections: the check below is not vacuous.
		expect(controls.length).toBeGreaterThanOrEqual(5);
		expect(controls.filter(id => document.getElementById(id) === null)).toEqual([]);
	});
});
