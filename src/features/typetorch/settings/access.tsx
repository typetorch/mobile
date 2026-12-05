/**
 * Settings → Access (plans/38): what this phone's sign-in may do on the backend, read-only. The groups and permissions
 * come from GET /v1/auth/check (kept on the account, refreshed when a backend's screen opens). Keys, groups and members
 * are managed in the web explorer or the CLI.
 */
import { View } from "react-native";

import { PERMISSION_INFO, type Permission } from "@/api/tt/types";
import { Badge, Card, Section, Txt } from "@/components/ui";
import type { BackendAccount } from "@/store/accounts";
import { useTheme } from "@/theme";

import { isReadOnly } from "../roles";

export function AccessSection({ account }: { account: BackendAccount }) {
	const p = useTheme();
	const { permissions, groups } = account;
	return (
		<Section title="Access">
			<Card style={{ gap: 8 }}>
				{permissions === undefined ? (
					<Txt variant="muted">
						This backend names no permissions (a version from before groups): the {account.role === "admin" ? "admin role reads and manages everything" : "read-only role sees the dashboard and runs read-only SQL"}.
					</Txt>
				) : (
					<>
						<View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
							<Txt variant="muted">Groups</Txt>
							{groups?.length ? groups.map((g) => <Badge key={g} label={g} tone={g === "admin" ? "brand" : "muted"} />) : <Txt variant="small">none</Txt>}
							{isReadOnly(account) ? <Badge label="read-only" /> : null}
						</View>
						{permissions.length ? (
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
					</>
				)}
				<Txt variant="small">Follows your membership on the backend; owners change groups and members in the web explorer or the CLI.</Txt>
			</Card>
		</Section>
	);
}
