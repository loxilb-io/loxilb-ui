//---------------------------------------------------------
// The answer of a rule with no endpoints, as the form and the detail show it.
// The value comes from the gateway; one outside 503 and 500 is shown as sent.
//---------------------------------------------------------
import 'locales/i18n';
import {describe, expect, it} from 'vitest';
import {noEndpointStatusText} from './lb_no_endpoint';

describe('the answer as shown', () => {
	it.each([
		[503, '503 Service Unavailable (no_healthy_backend)'],
		[500, '500 Internal Server Error (no_backend)'],
	])('names %s', (status, text) => {
		expect(noEndpointStatusText(status)).toBe(text);
	});

	it('shows an answer it does not know as the gateway sent it', () => {
		expect(noEndpointStatusText(502)).toBe('502');
	});
});
