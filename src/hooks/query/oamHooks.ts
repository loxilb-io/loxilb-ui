//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {useQueries} from '@tanstack/react-query';
import {query_get_ha_state_all} from 'connector/instance/status';
import {query_get_instance_list, query_get_log_archives, query_get_me, query_get_oam_logs} from 'connector/oam/oam';
import {useCallback, useMemo} from 'react';
import {useQueryOAMData} from './common';
import {LOG_READER_ROLES, TUserRole} from 'types/role';

//---------------------------------------------------------
// Functions
//---------------------------------------------------------
export function useOAMLogs() {
	return useQueryOAMData(['logs'], query_get_oam_logs);
}

export function useOAMLogArchives() {
	return useQueryOAMData(['log_archives'], query_get_log_archives);
}

export function useInstances() {
	const query = useQueryOAMData(['instance_list'], query_get_instance_list);
	const {data: instance_list = [], refetch} = query;

	const get_instance = useCallback((id: number) => instance_list.find(item => item.id === id), [instance_list]);
	const get_instance_name = useCallback((id: number) => instance_list.find(item => item.id === id)?.name || 'INVALID INSTANCE', [instance_list]);

	// `query` is the un-defaulted read. The `= ` default above is
	// what let a failed /oam/loxilbs render the landing page as an operator
	// who has simply registered nothing — the one screen where that lie costs
	// the most, because there is no other page to notice it on.
	return {get_instance, get_instance_name, instance_list, refetch, query};
}

export function useInstanceWithHA() {
	const {instance_list, query, refetch} = useInstances();

	const queries = useMemo(
		() =>
			instance_list.map(instance => ({
				// The id, as useHAState's key: a name can be another instance's id ("3").
				queryKey: ['ha_state', String(instance.id)],
				queryFn: () => query_get_ha_state_all(instance),
				enabled: !!instance.name,
				refetchOnReconnect: true,
				staleTime: 5000,
			})),
		[instance_list],
	);

	const haQueries = useQueries({queries});
	// When each answer arrived, not the answers: they are arrays of objects,
	// which join to "[object Object]" whatever the state, so a MASTER that
	// became BACKUP was never shown.
	const answeredAt = haQueries.map(q => q.dataUpdatedAt).join(',');
	// eslint-disable-next-line react-hooks/exhaustive-deps -- haQueries is a new array on every render; answeredAt changes whenever one of its answers does
	const queryData = useMemo(() => haQueries.map(query => query.data), [answeredAt]);

	const instance_set = useMemo(() => {
		return instance_list.map((instance, idx) => {
			const ha = queryData[idx]?.at(0) ?? null;
			return {instance, ha};
		});
	}, [instance_list, queryData]);

	return {instance_set, instance_query: query, refetch};
}

export function useMyInfo() {
	const {data: my_info} = useQueryOAMData(['my_info'], query_get_me);
	return my_info;
}

//---------------------------------------------------------
// Role / capabilities (RBAC, docs/SECURITY_RBAC_PLAN.md §5)
//---------------------------------------------------------
export type {TUserRole} from 'types/role';

// Maps a backend role onto the 3-role model ('user' is the legacy alias of
// operator). Exported for non-hook contexts.
export function normalize_role(raw: string | undefined): TUserRole | null {
	if (!raw) return null;
	if (raw === 'user') return 'operator';
	return raw as TUserRole;
}

// Role + capability flags for the logged-in user, derived from /users/me.
// `role` is null while the query is loading — treat that as "unknown", not
// viewer, to avoid hiding UI from admins during load. These flags are UX
// only; the OAM server enforces every capability independently.
export function useRole() {
	const my_info = useMyInfo();
	const role = normalize_role(my_info?.role);

	return {
		role,
		is_admin: role === 'admin',
		is_operator: role === 'operator',
		is_viewer: role === 'viewer',
		can_write_gateway: role === 'admin' || role === 'operator',
		// The management backend serves an instance's process log and its
		// archives to operators and administrators only (LOG_READER_ROLES).
		can_read_instance_logs: role !== null && LOG_READER_ROLES.includes(role),
		can_manage_users: role === 'admin',
		can_manage_instances: role === 'admin',
		can_manage_config: role === 'admin',
	};
}
