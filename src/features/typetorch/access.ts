/**
 * Keeps a phone account's permissions and roles current (plans/38): a mobile token follows its user's roles on the
 * backend (a user moved from admin to viewer keeps a token with fewer permissions), so whenever a backend's screen opens the app reads
 * GET /v1/auth/check (the same cached query the backend header and the Backends list use) and saves what changed.
 */
import { useEffect } from "react";

import { parseAccess } from "@/api/backend-auth";
import { useAccounts, type BackendAccount } from "@/store/accounts";

import { useTTQuery } from "./hooks";

export const AUTH_CHECK_KEY = ["check"] as const;

const same = (a: readonly string[] | undefined, b: readonly string[] | undefined) => (a === undefined ? b === undefined : b !== undefined && a.join("\n") === b.join("\n"));

export function useAccessSync(account: BackendAccount | null) {
	const { updateBackend } = useAccounts();
	const id = account?.id ?? "";
	const check = useTTQuery(id, AUTH_CHECK_KEY, (api, signal) => api.authCheck(signal), { staleTime: 60_000, enabled: !!account });
	const data = check.data;
	useEffect(() => {
		if (!account || !data) return;
		const next = parseAccess(data);
		if (next.role === account.role && same(next.permissions, account.permissions) && same(next.roles, account.roles)) return;
		// An older backend sends no permissions: drop any kept ones, so the role decides again.
		void updateBackend(account.id, { role: next.role, permissions: next.permissions, roles: next.roles }).catch(() => undefined);
	}, [account, data, updateBackend]);
	return check;
}
