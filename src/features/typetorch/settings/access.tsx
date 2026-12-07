/**
 * Settings → Access (plans/38): what this phone's sign-in may do on the backend, read-only: its roles and the
 * permissions they give, from GET /v1/auth/check (= /v1/auth/me; kept on the account, refreshed when a backend's screen
 * opens). Users, roles and API keys are managed in the web explorer or the CLI (access:manage).
 */
import { View } from "react-native";

import { PERMISSION_INFO, type Permission } from "@/api/tt/types";
import { Badge, Card, Section, Txt } from "@/components/ui";
import type { BackendAccount } from "@/store/accounts";
import { useTheme } from "@/theme";

import { accountRoles } from "../roles";

export function AccessSection({ account }: { account: BackendAccount }) {
	const p = useTheme();
	const { permissions } = account;
	const roles = accountRoles(account);
	return (
		<Section title="Access">
			<Card style={{ gap: 8 }}>
				<View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
					<Txt variant="muted">Roles</Txt>
					{roles.length ? roles.map((r) => <Badge key={r} label={r} tone={r === "admin" ? "brand" : "muted"} />) : <Txt variant="small">none</Txt>}
				</View>
				{permissions === undefined ? (
					<Txt variant="muted">
						This backend names no permissions (a version from before roles): {account.role === "admin" ? "the admin role holds every permission" : account.role === "web" ? "the viewer role sees the dashboard and runs read-only SQL" : "this sign-in can't see the dashboard"}.
					</Txt>
				) : permissions.length ? (
					permissions.map((perm) => (
						<View key={perm} style={{ gap: 2 }}>
							<Txt variant="mono" color={p.foreground}>
								{perm}
							</Txt>
							{perm in PERMISSION_INFO ? <Txt variant="small">{PERMISSION_INFO[perm as Permission]}</Txt> : null}
						</View>
					))
				) : (
					<Txt variant="muted">No permissions: this sign-in can't see anything here.</Txt>
				)}
				<Txt variant="small">Follows your roles on the backend. Users, roles and API keys are managed in the web explorer or the CLI (access:manage).</Txt>
			</Card>
		</Section>
	);
}
