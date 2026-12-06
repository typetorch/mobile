/**
 * What a phone account may do on its backend (plans/38), the web explorer's lib/permissions.ts for the app. The backend
 * names the permissions and roles in GET /v1/auth/check (= /v1/auth/me; kept on the account, refreshed whenever a
 * backend's screen opens: useAccessSync). A backend from before permissions sends only the deprecated role: `admin`
 * holds every permission, `web` what the viewer role holds. The backend enforces access either way; these only hide
 * what a session can't use, and every check is "does the account hold permission X".
 */
import type { Permission } from "@/api/tt/types";
import type { BackendAccount } from "@/store/accounts";

type Access = Pick<BackendAccount, "role" | "permissions"> | null | undefined;
type Labelled = Pick<BackendAccount, "role" | "permissions" | "roles">;

/** The viewer role's permissions: what the deprecated `web` role held on a backend from before permissions. */
const LEGACY_WEB_PERMISSIONS: readonly Permission[] = ["explorer:read", "analytics:sql"];

/** Whether the account holds a permission (a backend from before permissions: by its deprecated role). */
export function can(account: Access, permission: Permission): boolean {
	if (!account) return false;
	if (account.permissions) return account.permissions.includes(permission);
	if (account.role === "admin") return true;
	return account.role === "web" && LEGACY_WEB_PERMISSIONS.includes(permission);
}

/** The account's roles: the backend's, else what the deprecated role stands for (admin, or viewer for web). */
export function accountRoles(account: Labelled): string[] {
	if (account.permissions) return account.roles ?? [];
	if (account.role === "admin") return ["admin"];
	return account.role === "web" ? ["viewer"] : [];
}

/** The account's access in a word or two, for badges: its roles. */
export function accessLabel(account: Labelled): string {
	const roles = accountRoles(account);
	if (roles.length) return roles.join(", ");
	const n = account.permissions?.length ?? 0;
	return n ? `${n} permission${n === 1 ? "" : "s"}` : "no access";
}

/** The badge's tone: brand for an account that manages access (access:manage), muted otherwise. */
export function accessTone(account: Access): "brand" | "muted" {
	return can(account, "access:manage") ? "brand" : "muted";
}
