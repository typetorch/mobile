/**
 * What a phone account may do on its backend (plans/38), the web explorer's lib/permissions.ts for the app. The backend
 * names the permissions in GET /v1/auth/check (`permissions`, kept on the account, refreshed whenever a backend's screen
 * opens: useAccessSync); a backend from before permissions sends only the role, so the role decides there (`admin` holds
 * everything, `web` what a viewer holds). The backend enforces access either way; these only hide what a session can't use.
 */
import type { Permission } from "@/api/tt/types";
import type { BackendAccount } from "@/store/accounts";

type Access = Pick<BackendAccount, "role" | "permissions"> | null | undefined;

/** What a read-only ("web") session holds on a backend from before permissions: the viewer group. */
const WEB_PERMISSIONS: readonly Permission[] = ["explorer:read", "analytics:sql"];
/** Holding nothing beyond these is read-only: the viewer's reads plus the id lookup and support reads (change nothing). */
const READ_ONLY_PERMISSIONS: readonly string[] = [...WEB_PERMISSIONS, "identity:resolve", "players:read"];

/** Whether the account holds a permission (an older backend: by its role). */
export function can(account: Access, permission: Permission): boolean {
	if (!account) return false;
	if (account.permissions) return account.permissions.includes(permission);
	if (account.role === "admin") return true;
	return account.role === "web" && WEB_PERMISSIONS.includes(permission);
}

/** The account only reads: it holds nothing beyond what a viewer holds. Controls that need one permission ask `can`. */
export function isReadOnly(account: Access): boolean {
	if (!account) return false;
	if (account.permissions) return account.permissions.every((p) => READ_ONLY_PERMISSIONS.includes(p));
	return account.role !== "admin";
}

/** The account's access in a word, for badges: admin (every permission), read-only, else its groups. */
export function accessLabel(account: Pick<BackendAccount, "role" | "permissions" | "groups">): string {
	if (account.role === "admin") return "admin";
	if (isReadOnly(account)) return "read-only";
	return account.groups?.length ? account.groups.join(", ") : "limited";
}
