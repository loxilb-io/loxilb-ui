//---------------------------------------------------------
// The threshold chip of a metric card follows the operator's language.
//---------------------------------------------------------
import i18n from 'locales/i18n';
import jaJSON from 'locales/ja.json';
import koJSON from 'locales/ko.json';
import {cleanup, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import CriticalMetricCard from './CriticalMetricCard';

const CATALOGUES: Record<string, Record<string, string>> = {ko: koJSON, ja: jaJSON};

// One stable response: the card's effect depends on the metrics object, so a
// new object on every call would render without end.
const live = vi.hoisted(() => ({
	metrics: {timestamp: 1, critical: {loxilb_lb_rules: 5}, important: {}, total_metrics: 1, available: true},
	isLoading: false,
	failure: undefined,
	refetch: () => undefined,
}));

vi.mock('hooks/query/metricsHook', () => ({
	useLiveMetrics: () => live,
}));

afterEach(async () => {
	cleanup();
	await i18n.changeLanguage('en');
});

describe('CriticalMetricCard — status chip', () => {
	it.each(['ko', 'ja'])('says "Normal" in %s below the warning threshold', async lng => {
		await i18n.changeLanguage(lng);
		render(<CriticalMetricCard title="Load Balancer Rules" instance={{id: 1, name: 'gw'} as any} metricField="loxilb_lb_rules" warningThreshold={50} criticalThreshold={100} showGraph={false} />);
		expect(CATALOGUES[lng]).toHaveProperty(['Normal']);
		expect(await screen.findByText(CATALOGUES[lng]['Normal'])).toBeTruthy();
	});
});
