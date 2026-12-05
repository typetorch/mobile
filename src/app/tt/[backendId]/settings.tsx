/**
 * Settings for one backend. For everyone: this device's session, the app sessions (the web's Mobile app sessions card:
 * owners see every phone's, a viewer their own; revoke one, owners Revoke all, revoked / expired ones on request), the experience it
 * is linked to, the server's health. For owners (the web's Settings page, owner-only there): the runtime settings per
 * group with Save / Undo / Reset to env / Reset all to env, the write-only webhook and Send test alert, the backend
 * alert rules with their last run, Sign in with typetorch.dev (trusted browsers, revoke), Backups and disk (Back up
 * now, Download backup through the share sheet), Migration (start, pause / resume / cancel, resolve) and Recent
 * changes (features/typetorch/settings/).
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { listSessions, refreshFailure, refreshToken, revokeAllSessions, revokeSession } from "@/api/backend-auth";
import { Badge, Button, Card, confirm, ErrorState, Field, KV, List, Row, Section, Segmented, Skeleton, Txt } from "@/components/ui";
import { useTTQuery } from "@/features/typetorch/hooks";
import { TTScreen } from "@/features/typetorch/screen";
import { BackupCard, CentralLoginSection, MigrationCard } from "@/features/typetorch/settings/cards";
import { SETTINGS_KEY, SettingsAudit, SettingsForm } from "@/features/typetorch/settings/form";
import { daysLeft, fmtAgo, fmtDate, fmtInt } from "@/lib/format";
import { AccessSection } from "@/features/typetorch/settings/access";
import { accessLabel, can, isReadOnly } from "@/features/typetorch/roles";
import { useAccounts, type BackendAccount } from "@/store/accounts";
import { useTheme } from "@/theme";

export default function BackendSettingsScreen() {
	return <TTScreen title="Settings">{({ account }) => <BackendSettings account={account} />}</TTScreen>;
}

function BackendSettings({ account }: { account: BackendAccount }) {
	const p = useTheme();
	const queryClient = useQueryClient();
	const { backendToken, removeBackend, replaceToken, updateBackend } = useAccounts();
	// Plans/38: each part by its permission (an older backend: the admin role holds them all).
	const sensitive = can(account, "sensitive:read");
	const manageAccess = can(account, "access:manage");
	const [ended, setEnded] = useState(false);
	const [universeText, setUniverseText] = useState(account.universeId ? String(account.universeId) : "");
	const token = backendToken(account.id) ?? "";

	const health = useTTQuery(account.id, ["health"], (api, s) => api.health(s), { staleTime: 30_000 });
	const sessions = useTTQuery(account.id, ["mobile-sessions", ended], () => listSessions(account.url, token, account.tokenId, ended), { staleTime: 0 });
	const settings = useTTQuery(account.id, SETTINGS_KEY, (api, s) => api.settings(s), { enabled: sensitive, retry: false, staleTime: 0 });

	const revoke = useMutation({
		mutationFn: (id: string) => revokeSession(account.url, token, id),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["tt", account.id, "mobile-sessions"] }),
	});
	const revokeAll = useMutation({
		mutationFn: () => revokeAllSessions(account.url, token),
		// This phone's token went too: the backend shows as signed out here (Sign in again).
		onSuccess: () => updateBackend(account.id, { signedOut: true }),
	});
	const refresh = useMutation({
		mutationFn: async () => replaceToken(account.id, await refreshToken(account.url, token), { permissions: account.permissions, groups: account.groups }),
		onError: (error) => {
			if (refreshFailure(error) === "signed_out") void updateBackend(account.id, { signedOut: true });
		},
	});
	const sessionCount = sessions.data?.sessions.filter((s) => !s.revokedAt && (s.expiresAt ?? Infinity) > Date.now()).length ?? 0;

	async function disconnect() {
		if (!(await confirm("Disconnect this backend?", "The app signs out (the backend revokes this device's token) and forgets it.", "Disconnect"))) return;
		await removeBackend(account.id);
		router.replace("/backends");
	}

	const left = daysLeft(account.expiresAt);
	const user = account.user;

	return (
		<>
			<Section title="This device">
				<Card>
					<KV label="Signed in as" value={user && user.kind === "roblox" ? `@${user.name}` : user ? "admin token" : "–"} />
					<KV label="Access" value={<Badge label={accessLabel(account)} tone={isReadOnly(account) ? "muted" : "brand"} />} />
					<KV label="Token" value={`${fmtDate(account.expiresAt)} (${left} d left)`} />
					<KV label="Session id" value={account.tokenId || "–"} mono />
					<View style={{ flexDirection: "row", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
						<Button title="Renew token" small icon="refresh" loading={refresh.isPending} onPress={() => refresh.mutate()} />
						<Button title="Sign in again" small icon="log-in-outline" onPress={() => router.push(`/backend/connect?reauth=${account.id}`)} />
						<Button title="Disconnect" small variant="destructive" icon="log-out-outline" onPress={disconnect} />
					</View>
					{refresh.error ? <Txt variant="small" color={p.destructive}>{(refresh.error as Error).message}</Txt> : null}
				</Card>
			</Section>

			<Section title="Experience">
				<Card style={{ gap: 8 }}>
					<Txt variant="muted">The project in the app whose TypeTorch tab opens this dashboard.</Txt>
					<Field value={universeText} onChangeText={setUniverseText} keyboardType="number-pad" placeholder="Universe ID" />
					<Button
						title="Save"
						small
						disabled={!/^\d+$/.test(universeText.trim()) || Number(universeText) === account.universeId}
						onPress={() => updateBackend(account.id, { universeId: Number(universeText.trim()) })}
						style={{ alignSelf: "flex-start" }}
					/>
				</Card>
			</Section>

			<Section
				title="App sessions"
				right={<Segmented options={[{ value: 0, label: "Active" }, { value: 1, label: "+ ended" }]} value={ended ? 1 : 0} onChange={(v) => setEnded(v === 1)} style={{ width: 170 }} />}
			>
				<Txt variant="muted">
					{manageAccess ? "Every phone" : "Your phones"} signed in to this backend with the TypeTorch app. A session lasts {sessions.data?.lifetimeDays ?? 60} days and renews itself while the app is used; revoking one signs that phone out at once.
				</Txt>
				{sessions.error ? (
					<ErrorState error={sessions.error} onRetry={() => sessions.refetch()} />
				) : !sessions.data ? (
					<Skeleton height={80} />
				) : !sessions.data.sessions.length ? (
					<Txt variant="muted">No phone is signed in. The TypeTorch app signs in with Roblox in the phone's browser, or with the admin token once.</Txt>
				) : (
					<List>
						{[...sessions.data.sessions]
							.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
							.map((s) => {
								const over = !!s.revokedAt || (s.expiresAt !== null && s.expiresAt <= Date.now());
								const who = s.user ? (s.user.kind === "roblox" ? `@${s.user.name}${s.user.userId ? ` (${s.user.userId})` : ""}${s.user.login === "typetorch.dev" ? " via typetorch.dev" : ""}` : "Admin token") : "";
								const state = s.revokedAt ? `revoked ${fmtAgo(s.revokedAt)}${s.revokeReason ? ` (${s.revokeReason})` : ""}` : over ? `expired ${fmtDate(s.expiresAt)}` : `ends ${fmtDate(s.expiresAt)}`;
								return (
									<Row
										key={s.id}
										title={
											<View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
												<Txt numberOfLines={1} style={{ flexShrink: 1, fontWeight: "500" }} color={over ? p.mutedForeground : undefined}>
													{s.device ?? "Unknown device"}
												</Txt>
												{s.current ? <Badge label="this phone" tone="brand" /> : null}
												{s.role ? <Badge label={s.role === "admin" ? "admin" : "limited"} tone={s.role === "admin" ? "brand" : "muted"} /> : null}
											</View>
										}
										subtitle={`${who ? `${who} · ` : ""}made ${fmtAgo(s.createdAt)} · used ${s.lastUsedAt ? fmtAgo(s.lastUsedAt) : "never"} · ${state}`}
										right={
											s.current || over ? undefined : (
												<Button
													title="Revoke"
													small
													variant="ghost"
													loading={revoke.isPending && revoke.variables === s.id}
													disabled={revokeAll.isPending}
													onPress={async () => {
														if (await confirm("Revoke this session?", `${s.device ?? "The device"} is signed out right away.`, "Revoke")) revoke.mutate(s.id);
													}}
												/>
											)
										}
									/>
								);
							})}
					</List>
				)}
				{manageAccess && sessionCount > 0 ? (
					<Button
						title="Revoke all"
						small
						variant="destructive"
						icon="log-out-outline"
						loading={revokeAll.isPending}
						style={{ alignSelf: "flex-start" }}
						onPress={async () => {
							const n = sessionCount;
							if (
								await confirm(
									`Revoke all ${n} mobile app ${n === 1 ? "session" : "sessions"}?`,
									"Every phone signed in to this backend with the TypeTorch app signs out at once, this one included, and has to sign in again. Rotating the admin token doesn't do this for Roblox sign-ins.",
									"Revoke all",
								)
							)
								revokeAll.mutate();
						}}
					/>
				) : null}
				{revokeAll.isSuccess ? <Txt variant="small">Revoked {revokeAll.data} mobile app {revokeAll.data === 1 ? "session" : "sessions"}. Sign in again to use this backend.</Txt> : null}
				{revokeAll.error ? <Txt variant="small" color={p.destructive}>{(revokeAll.error as Error).message}</Txt> : null}
				{revoke.error ? <Txt variant="small" color={p.destructive}>{(revoke.error as Error).message}</Txt> : null}
			</Section>

			<Section title="Server">
				{health.error ? (
					<ErrorState error={health.error} />
				) : health.data ? (
					<Card>
						<KV label="Status" value={<Badge label={health.data.ok ? "ok" : "not ok"} tone={health.data.ok ? "good" : "critical"} />} />
						{health.data.runtime ? <KV label="Runtime" value={health.data.runtime} /> : null}
						{health.data.uptimeSeconds !== undefined ? <KV label="Up" value={fmtAgo(Date.now() - health.data.uptimeSeconds * 1000).replace(" ago", "")} /> : null}
						{health.data.rssMb !== undefined ? <KV label="Memory" value={`${fmtInt(health.data.rssMb)} MB`} /> : null}
						{health.data.analytics ? <KV label="Analytics lag" value={`${fmtInt(health.data.analytics.loaderLagSeconds)} s`} /> : null}
						{health.data.fleet ? <KV label="Fleet streams" value={`${health.data.fleet.streams} · ${health.data.fleet.unacked} unacked alerts`} /> : null}
					</Card>
				) : (
					<Skeleton height={80} />
				)}
			</Section>

			<AccessSection account={account} />

			{sensitive ? (
				settings.error ? (
					<Section title="Runtime settings">
						<ErrorState error={settings.error} onRetry={() => settings.refetch()} />
					</Section>
				) : !settings.data ? (
					<Section title="Runtime settings">
						<Skeleton height={120} />
					</Section>
				) : (
					<>
						<Section title="Runtime settings">
							<SettingsForm backendId={account.id} data={settings.data} canWrite={can(account, "settings:write")} />
						</Section>
						{settings.data.centralLogin && manageAccess ? <CentralLoginSection backendId={account.id} info={settings.data.centralLogin} /> : null}
						{can(account, "data:manage") ? (
							<>
								<BackupCard backendId={account.id} />
								<MigrationCard backendId={account.id} />
							</>
						) : null}
						<SettingsAudit entries={settings.data.audit} envOnly={settings.data.envOnly} />
					</>
				)
			) : null}
		</>
	);
}
