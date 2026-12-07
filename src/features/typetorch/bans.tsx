/**
 * A player's Roblox bans on the TypeTorch player screen (web: components/player-detail/BansView.tsx): GET
 * /v1/players/<pid>/bans, read by the backend from Open Cloud user restrictions. The current experience-wide ban, then
 * every ban and unban Roblox logged (the whole experience or one place; by a person or a game server script such as the
 * anti-cheat). Owners also see the private reason and who banned; viewers don't. Read only: banning is on the project's
 * Bans screen (Open Cloud with your own sign-in).
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Linking, Pressable, View } from "react-native";

import { ApiError } from "@/api/backend";
import type { BanLog, BanState, PlayerBans } from "@/api/tt/types";
import { Badge, Button, Card, EmptyState, notify, Txt } from "@/components/ui";
import { Note, QueryState } from "@/features/typetorch/bits";
import { useTTQuery } from "@/features/typetorch/hooks";
import { fmtAgo, fmtTime } from "@/lib/format";
import { useBackend } from "@/store/accounts";
import { space, useTheme } from "@/theme";

/** "45 min", "3 h", "7 d", "permanent". */
export function fmtBanLength(seconds: number | null | undefined): string {
	if (seconds === null || seconds === undefined) return "permanent";
	if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min`;
	if (seconds < 86_400) return `${Math.round(seconds / 3600)} h`;
	return `${Math.round(seconds / 86_400)} d`;
}

/** Whether the current ban holds now (active and not past its end). */
export function isBannedNow(current: BanState | null | undefined, now = Date.now()): boolean {
	if (!current?.active) return false;
	return !current.ends || Date.parse(current.ends) > now;
}

export function usePlayerBans(backendId: string, pid: string) {
	// An older backend answers 404: no badge, and the Bans view says to update.
	return useTTQuery(backendId, ["player-bans", pid], (api, s) => api.playerBans(pid, false, s), { retry: false, staleTime: 60_000 });
}

/** The "Banned" badge under the player's name (nothing when not banned or unknown). */
export function BanBadge({ bans }: { bans: PlayerBans | undefined }) {
	if (!isBannedNow(bans?.current)) return null;
	const c = bans?.current as BanState;
	return <Badge tone="critical" icon="ban-outline" label={c.ends ? `Banned until ${fmtTime(c.ends)}` : "Banned permanently"} />;
}

function Field({ label, value }: { label: string; value: string }) {
	return (
		<View style={{ gap: 2 }}>
			<Txt variant="small">{label}</Txt>
			<Txt selectable>{value}</Txt>
		</View>
	);
}

function Who({ by }: { by: BanLog["by"] }) {
	const p = useTheme();
	if (by.kind === "user")
		return (
			<Pressable onPress={() => Linking.openURL(`https://www.roblox.com/users/${by.uid}/profile`)}>
				<Txt color={p.brand} style={{ fontWeight: "600" }}>
					UserId {by.uid}
				</Txt>
			</Pressable>
		);
	return <Txt variant="muted">{by.kind === "script" ? "a game server script" : by.kind === "hidden" ? "owners only" : "unknown"}</Txt>;
}

function Current({ current }: { current: BanState | null | undefined }) {
	if (!current?.active) return <Txt>Not banned from the experience right now.</Txt>;
	const holds = isBannedNow(current);
	return (
		<View style={{ gap: space.sm }}>
			<View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
				<Badge tone={holds ? "critical" : "muted"} label={holds ? "Banned" : "Ban ended"} />
				<Badge label={fmtBanLength(current.durationSeconds)} />
				{current.inherited ? <Badge label="alt account ban" /> : null}
				{current.excludeAltAccounts ? <Badge label="alts not banned" /> : null}
			</View>
			<Field label="Since" value={fmtTime(current.start)} />
			<Field label="Ends" value={current.ends ? fmtTime(current.ends) : "never"} />
			<Field label="Shown to the player" value={current.displayReason || "–"} />
			{"privateReason" in current ? <Field label="Private reason" value={current.privateReason || "–"} /> : null}
		</View>
	);
}

function HistoryItem({ h, owner }: { h: BanLog; owner: boolean }) {
	return (
		<Card style={{ gap: 6 }}>
			<View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
				<Badge tone={h.active ? "critical" : "good"} label={h.active ? "Banned" : "Unbanned"} />
				{h.active ? <Badge label={fmtBanLength(h.durationSeconds)} /> : null}
				<Txt variant="small">{h.placeId ? `place ${h.placeId}` : "whole experience"}</Txt>
			</View>
			<Txt variant="mono">
				{fmtTime(h.time)} ({fmtAgo(h.time)})
			</Txt>
			{h.displayReason ? <Field label="Shown to the player" value={h.displayReason} /> : null}
			{owner ? (
				<>
					<View style={{ gap: 2 }}>
						<Txt variant="small">By</Txt>
						<Who by={h.by} />
					</View>
					<Field label="Private reason" value={h.privateReason || "–"} />
				</>
			) : null}
		</Card>
	);
}

export function BansView({ backendId, pid }: { backendId: string; pid: string }) {
	const q = usePlayerBans(backendId, pid);
	const { api } = useBackend(backendId);
	const client = useQueryClient();
	const refresh = useMutation({
		mutationFn: () => api!.playerBans(pid, true),
		onSuccess: (bans) => client.setQueryData(["tt", backendId, "player-bans", pid], bans),
		onError: (e) => notify("Couldn't refresh the bans", (e as Error).message),
	});
	if (q.error instanceof ApiError && q.error.status === 404) return <EmptyState icon="ban-outline" title="Bans need a newer backend" body="Update this TypeTorch backend to see the player's Roblox bans here." />;
	return (
		<QueryState q={q} rows={3}>
			{(b) =>
				!b.linked ? (
					<EmptyState icon="ban-outline" title="No UserId" body="This player has no known UserId, so their Roblox bans can't be looked up." />
				) : b.configured === false ? (
					<EmptyState icon="ban-outline" title="Bans are off" body="The backend needs OPENCLOUD_API_KEY with universe.user-restriction:read and TYPETORCH_UNIVERSE_ID." />
				) : (
					<View style={{ gap: space.md }}>
						<Card style={{ gap: space.sm }}>
							<View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
								<Txt variant="h3" style={{ flex: 1 }}>
									Now
								</Txt>
								<Button title="Refresh" small icon="refresh-outline" loading={refresh.isPending} disabled={!api} onPress={() => refresh.mutate()} />
							</View>
							<Current current={b.current} />
							<Note>
								Read {fmtAgo(b.readAt)}
								{b.stale ? " (Roblox busy: an older answer)" : ""}
							</Note>
						</Card>
						<Txt variant="h3">History</Txt>
						{(b.history ?? []).length === 0 ? <Note>No bans or unbans on record.</Note> : (b.history ?? []).map((h, i) => <HistoryItem key={`${h.time}-${i}`} h={h} owner={Boolean(b.owner)} />)}
						{b.more ? <Note>The newest 100; Creator Hub has the rest.</Note> : null}
						{!b.owner ? <Note>Private reasons and who banned are for owners only.</Note> : null}
					</View>
				)
			}
		</QueryState>
	);
}
