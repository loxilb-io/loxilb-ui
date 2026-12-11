//---------------------------------------------------------
// Test stub: the field descriptors of a BGP policy definition
// (POST /config/bgp/policy/definitions), shaped as the gateway's /meta builds
// them from the vendored request schema (BGPPolicyDefinitionsMod): an object
// becomes a map of its properties with no `type` or `properties` level and
// keeps its description as a string entry; an array keeps `type`, `required`
// and `items`, and `items` is shaped the same way; a leaf keeps `type` and
// `required`. Only the test files import it.
//---------------------------------------------------------
const leaf = (type: string) => ({type, required: false});
const list = () => ({type: 'array', required: false, items: leaf('string')});
const matchSet = () => ({communitySet: leaf('string'), matchSetOptions: leaf('string')});
const community = () => ({options: leaf('string'), setCommunityMethod: list()});

export function bgpPolicyFields() {
	return {
		name: {type: 'string', required: false, description: 'Policy definition name, not a neighbor IP address.'},
		statements: {
			type: 'array',
			required: false,
			items: {
				name: leaf('string'),
				conditions: {
					bgpConditions: {
						afiSafiIn: list(),
						asPathLength: {operator: leaf('string'), value: leaf('integer')},
						matchAsPathSet: {asPathSet: leaf('string'), matchSetOptions: leaf('string')},
						matchCommunitySet: matchSet(),
						matchExtCommunitySet: matchSet(),
						matchLargeCommunitySet: matchSet(),
						nextHopInList: list(),
						rpki: leaf('string'),
						routeType: leaf('string'),
					},
					matchNeighborSet: {matchSetOption: leaf('string'), neighborSet: leaf('string')},
					matchPrefixSet: {matchSetOption: leaf('string'), prefixSet: leaf('string')},
					description: 'Supply an object; the current POST handler dereferences it despite its optional schema declaration.',
				},
				actions: {
					routeDisposition: leaf('string'),
					bgpActions: {
						setMed: leaf('string'),
						setNextHop: leaf('string'),
						setLocalPerf: leaf('integer'),
						setCommunity: community(),
						setExtCommunity: community(),
						setLargeCommunity: community(),
						setAsPathPrepend: {as: leaf('string'), repeatN: leaf('integer')},
					},
					description: 'Supply an object; the current POST handler dereferences it despite its optional schema declaration.',
				},
				description: 'BGP statement conditions and actions.',
			},
		},
	};
}
