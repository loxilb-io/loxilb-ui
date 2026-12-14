//---------------------------------------------------------
// Validation messages that carry values.
//
// Such an issue keeps its English text in `message` (diagnostics, the
// client-side create backstop) and gives the form a locale key with its
// values. In English the key, rendered with those values, must be the
// message byte for byte.
//---------------------------------------------------------
import i18n from 'locales/i18n';
import {beforeAll, describe, expect, it} from 'vitest';
import {AIValidationIssue, IModelProfileEntry, validateAIConfiguration, validateProfileSelection} from './ai_gateway';
import {IServiceArguments, IServiceConfiguration} from './load_balancer';

const profile: IModelProfileEntry = {
	profileId: 'qwen3-chat',
	gen: 4,
	baseModel: 'Qwen/Qwen3-32B',
	aliasPolicy: 'list',
	allowedAliases: ['qwen-chat'],
	supportedApis: ['chat'],
	tokenizerSha256: 'a'.repeat(64),
};
const rule = (serviceArguments: Partial<IServiceArguments>) => ({serviceArguments, endpoints: []}) as unknown as IServiceConfiguration;
const withValues = (issues: AIValidationIssue[]) => issues.filter(issue => issue.key !== undefined);

const cases: {name: string; issues: AIValidationIssue[]}[] = [
	{name: 'hash algorithm', issues: validateAIConfiguration(rule({mode: 4, kvEngineType: 'vllm', kvHashAlgo: 'blockhash_trtllm'}))},
	{name: 'admission number', issues: validateAIConfiguration(rule({mode: 4, sse_mode: true, fc_max_outstanding: 100001}))},
	{name: 'profile model', issues: validateProfileSelection({model_name: 'other/model', kvModelProfile: 'qwen3-chat', kvExactMode: 1}, profile)},
	{name: 'API surface', issues: validateProfileSelection({model_name: 'Qwen/Qwen3-32B', kvModelProfile: 'qwen3-chat', kvExactMode: 1, kvExactApiMode: 'both'}, profile)},
];

beforeAll(async () => {
	await i18n.changeLanguage('en');
});

describe('a validation message with values', () => {
	it.each(cases)('$name: its key with its values renders the message in English', ({issues}) => {
		const [issue] = withValues(issues);
		expect(issue?.key).toBeDefined();
		expect(i18n.t(issue.key!, {...issue.values, lng: 'en'})).toBe(issue.message);
	});

	it('the cases cover four different keys', () => {
		expect(new Set(cases.flatMap(({issues}) => withValues(issues).map(issue => issue.key))).size).toBe(4);
	});
});
