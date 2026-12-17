// Stands in for every card, the readiness banner and the two probes of the page.
import React, {useSyncExternalStore} from 'react';

export default function Card() { return <p>Card</p>; }
export {Card as GwAiEventsCard, Card as GwActiveStreamsCard, Card as GwWorkerFreshnessCard, Card as GwKvExactCard, Card as GwPersistenceCard};

export function useInstanceHealth() { return {health: {isHealthy: true}, isLoading: false, refetch: () => {}}; }

// `?flavor=` is the flavor at load; without it the probe stays unresolved
// until the spec dispatches `fixture:flavor`.
let flavor = new URLSearchParams(window.location.search).get('flavor') ?? undefined;
function subscribe(notify) {
	const onFlavor = event => { flavor = event.detail; notify(); };
	window.addEventListener('fixture:flavor', onFlavor);
	return () => window.removeEventListener('fixture:flavor', onFlavor);
}
export function useInstanceCapabilities() {
	const current = useSyncExternalStore(subscribe, () => flavor);
	return {flavor: current, resolved: current !== undefined};
}
