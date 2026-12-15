//---------------------------------------------------------
// The Endpoints tab of a rule with no endpoints says so, and says what the
// rule answers when the gateway reports it. The table itself is stubbed.
//---------------------------------------------------------
import 'locales/i18n';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, render, screen} from '@testing-library/react';
import EndpointsPanel from './EndpointPanel';

vi.mock('components/table/traffic/LBEndpointTable', () => ({default: () => <div>endpoint-table</div>}));

const ENDPOINT = {endpointIP: '10.0.0.1', targetPort: 9000, weight: 1, state: 'active', counter: '0:0'};

afterEach(cleanup);

describe('the Endpoints tab', () => {
	it('of a rule with no endpoints says what it answers', () => {
		render(<EndpointsPanel endpoints={[]} noEndpointStatus={503} />);
		expect(screen.getByText('This rule has no endpoints. It answers each request with 503 and passes none to another rule.')).toBeTruthy();
	});

	it('of a rule with no endpoints and no reported answer says only that it has none', () => {
		render(<EndpointsPanel endpoints={[]} />);
		expect(screen.getByText('This rule has no endpoints.')).toBeTruthy();
	});

	it('pin: of a rule with endpoints says nothing about it', () => {
		render(<EndpointsPanel endpoints={[ENDPOINT]} noEndpointStatus={503} />);
		expect(screen.queryByText(/This rule has no endpoints/)).toBeNull();
		expect(screen.getByText('endpoint-table')).toBeTruthy();
	});
});
