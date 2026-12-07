/**
 * A TypeTorch backend's API, ported from the explorer web app (backend/web/src/lib/api.ts) with a Bearer mobile token
 * instead of the session cookie. Keep the method list in step with the web file so screens can be ported one to one.
 * Every call answers parsed JSON or throws an ApiError carrying the server's own message; every call has a 30 s deadline.
 */
import type {
	AlertRulesStatus,
	AuditFilters,
	AuditPage,
	AuthInfo,
	BackupsStatus,
	BackendStats,
	BackfillResult,
	BlessedDevice,
	DebugAuditEntry,
	DebugBundle,
	ErrorDetail,
	ErrorList,
	ErrorPlayers,
	PlayerErrors,
	ExperimentChangeRequest,
	ExperimentOverrides,
	ExperimentPlayers,
	MigrateStatus,
	PreparedExperimentChange,
	RobloxDemographics,
	Filters,
	FleetAlert,
	FleetReports,
	FleetServerDetail,
	FleetServers,
	GoneServer,
	Health,
	Identity,
	PlaceCardInfo,
	RobloxAcquisition,
	RobloxProductInfo,
	RobloxServerLogs,
	PlayerBans,
	PlayerProfile,
	QueryInfo,
	SavedQuery,
	SavedQueryInput,
	ServerErrors,
	QueryName,
	QueryResults,
	RemoteCommand,
	RemoteOp,
	SettingsView,
	SqlResult,
	StatsWindow,
	StorageReport,
	TestAlertResult,
	WatchReply,
	LiveMapServer,
	ServerStreams,
	DropPreview,
	ErrorDropRules,
	GameColumn,
	MigrateAction,
	MigrateStartInput,
	NotifyConfigView,
	NotifyRecentView,
	NotifyStatus,
	NotifyTestInput,
	NotifyTestResult,
	NotifyUserLookup,
	NotifyUsersParams,
	NotifyUsersView,
	NotifyUserView,
} from "./tt/types";
import { decodeGeometry, type ExportStatus, type MapGeometry, type MapOverride, type MapsView, type Vec3 } from "@/features/maps/maps";
import { openEventStream, type SseConnection, type SseHandlers } from "./tt/sse";
import type { DeployMark, PerfServer, ServerMetricPoint } from "./tt/perf";
import type { LiftReport, LiveEvent, LiveEventInput, LiveEventsView, SignCommands } from "./tt/live-events";
import type { DeployDetail, DeployPage } from "./tt/deploys";
import { deadline } from "./http";

/** The header the backend wants on cookie-authenticated requests that change something. */
export const CSRF_HEADER = "x-typetorch";

export class ApiError extends Error {
	override name = "ApiError";
	constructor(
		readonly status: number,
		message: string,
		readonly path: string,
		/** The parsed JSON body of the answer, when it had one (a 401 from the auth check says which logins are on). */
		readonly body?: unknown,
	) {
		super(message);
	}

	/** Not signed in (or the session ended). */
	get unauthorized(): boolean {
		return this.status === 401;
	}

	/** The endpoint doesn't exist on this server (an older server version, or the part is off). */
	get notFound(): boolean {
		return this.status === 404;
	}
}

export interface ApiOptions {
	/** The backend's URL (https://..., no trailing slash). */
	base: string;
	/** The mobile token (ttm_...), sent as Authorization: Bearer. */
	token: string;
	fetch?: typeof fetch;
	timeoutMs?: number;
	/** Called on a 401 (the token was revoked or ran out). */
	onUnauthorized?: () => void;
}

/** The filters and options of GET /v1/experiments/<key>/players as URL parameters (lists repeat; the variant filter as inExperiment + inVariant). */
export function experimentPlayerQuery(filters: Filters, options: { variant?: string; limit?: number } = {}): string {
	const params = new URLSearchParams();
	const f = cleanFilters(filters);
	for (const [key, value] of Object.entries(f)) {
		if (key === "variant") {
			const v = value as NonNullable<Filters["variant"]>;
			params.set("inExperiment", v.experiment);
			for (const one of Array.isArray(v.variant) ? v.variant : [v.variant]) params.append("inVariant", one);
		} else if (Array.isArray(value)) for (const one of value) params.append(key, String(one));
		else params.set(key, String(value));
	}
	if (options.variant) params.set("variant", options.variant);
	if (options.limit !== undefined) params.set("limit", String(options.limit));
	const text = params.toString();
	return text ? `?${text}` : "";
}

/** Drops empty values so the server sees only the filters that are set (and cache keys stay stable). */
export function cleanFilters(filters: Filters): Filters {
	const out: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(filters)) {
		if (value === undefined || value === null || value === "") continue;
		if (Array.isArray(value) && value.length === 0) continue;
		if (key === "variant") {
			const v = value as Filters["variant"];
			if (!v?.experiment || !v.variant || (Array.isArray(v.variant) && !v.variant.length)) continue;
		}
		out[key] = value;
	}
	return out as Filters;
}

/** The map geometry download's deadline (a few MB of TTMP on a slow link). */
export const MAP_GEOMETRY_TIMEOUT_MS = 120_000;

export function createApi(options: ApiOptions) {
	const base = options.base.replace(/\/+$/, "");
	const doFetch = options.fetch ?? ((input: string, init?: RequestInit) => fetch(input, init));

	async function request<T>(path: string, init?: RequestInit): Promise<T> {
		let response: Response;
		const { signal, done } = deadline(options.timeoutMs ?? 30_000, init?.signal ?? undefined);
		try {
			response = await doFetch(`${base}${path}`, {
				...init,
				signal,
				headers: {
					accept: "application/json",
					authorization: `Bearer ${options.token}`,
					...(init?.body ? { "content-type": "application/json" } : {}),
					...(init?.method && init.method !== "GET" ? { [CSRF_HEADER]: "1" } : {}),
					...(init?.headers as Record<string, string> | undefined),
				},
			});
		} catch (error) {
			done();
			const reason = signal.aborted ? ((signal.reason as Error | undefined)?.message ?? "aborted") : (error as Error).message;
			throw new ApiError(0, `cannot reach the backend: ${reason}`, path);
		}
		done();
		const text = await response.text();
		let body: unknown = undefined;
		try {
			body = text ? JSON.parse(text) : undefined;
		} catch {
			// a proxy error page, not JSON
		}
		if (!response.ok) {
			const b = body as { error?: string; detail?: string } | undefined;
			const message = b?.error
				? b.detail
					? `${b.error}: ${b.detail}`
					: b.error
				: response.status === 502 || response.status === 504
					? "the backend is not answering"
					: `HTTP ${response.status}`;
			if (response.status === 401) options.onUnauthorized?.();
			throw new ApiError(response.status, message, path, body);
		}
		if (body === undefined) throw new ApiError(response.status, "the answer is not JSON", path);
		return body as T;
	}

	/** A GET whose answer is bytes (map geometry, images): the status, the content type, the bytes; never throws on a status. */
	async function binary(path: string, outer?: AbortSignal, timeoutMs = options.timeoutMs ?? 30_000): Promise<{ status: number; contentType: string; bytes: ArrayBuffer; error?: string }> {
		const { signal, done } = deadline(timeoutMs, outer);
		try {
			const response = await doFetch(`${base}${path}`, { signal, headers: { authorization: `Bearer ${options.token}` } });
			const bytes = await response.arrayBuffer();
			const contentType = response.headers.get("content-type") ?? "";
			let error: string | undefined;
			if (!response.ok && contentType.includes("json")) {
				try {
					error = (JSON.parse(String.fromCharCode(...new Uint8Array(bytes.slice(0, 4096)))) as { error?: string }).error;
				} catch {
					// not JSON
				}
			}
			if (response.status === 401) options.onUnauthorized?.();
			return { status: response.status, contentType, bytes, ...(error ? { error } : {}) };
		} catch (error) {
			if (outer?.aborted) throw error;
			const reason = signal.aborted ? ((signal.reason as Error | undefined)?.message ?? "aborted") : (error as Error).message;
			throw new ApiError(0, `cannot reach the backend: ${reason}`, path);
		} finally {
			done();
		}
	}

	/**
	 * A request whose answer is a file (CSV, a backup tar): the bytes, the server's file name and its headers. Throws an
	 * ApiError with the server's message on a status.
	 */
	async function download<B>(path: string, init: RequestInit, outer: AbortSignal | undefined, timeoutMs: number, fallbackName: string, read: (response: Response) => Promise<B>): Promise<{ name: string; body: B; headers: Headers }> {
		const { signal, done } = deadline(timeoutMs, outer);
		let response: Response;
		try {
			response = await doFetch(`${base}${path}`, {
				...init,
				signal,
				headers: { authorization: `Bearer ${options.token}`, ...(init.method && init.method !== "GET" ? { [CSRF_HEADER]: "1" } : {}) },
			});
		} catch (error) {
			done();
			const reason = signal.aborted ? ((signal.reason as Error | undefined)?.message ?? "aborted") : (error as Error).message;
			throw new ApiError(0, `cannot reach the backend: ${reason}`, path);
		}
		try {
			if (!response.ok) {
				const body = (await response.json().catch(() => undefined)) as { error?: string } | undefined;
				if (response.status === 401) options.onUnauthorized?.();
				throw new ApiError(response.status, body?.error ?? `HTTP ${response.status}`, path, body);
			}
			const name = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName;
			return { name, body: await read(response), headers: response.headers };
		} finally {
			done();
		}
	}

	const post = <T>(path: string, body: unknown, signal?: AbortSignal) =>
		request<T>(path, { method: "POST", body: JSON.stringify(body), ...(signal ? { signal } : {}) });
	const get = <T>(path: string, signal?: AbortSignal) => request<T>(path, signal ? { signal } : undefined);
	const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
		const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "" && v !== false);
		return entries.length ? `?${new URLSearchParams(entries.map(([k, v]) => [k, v === true ? "1" : String(v)])).toString()}` : "";
	};

	return {
		/** A named query: POST /v1/query/<name> { filters, options } -> result. */
		async query<N extends QueryName>(name: N, filters: Filters = {}, queryOptions: object = {}, signal?: AbortSignal): Promise<QueryResults[N]> {
			const answer = await post<{ result: QueryResults[N]; ms: number }>(
				`/v1/query/${encodeURIComponent(name)}`,
				{ filters: cleanFilters(filters), options: queryOptions },
				signal,
			);
			return answer.result;
		},
		/** The raw answer of any named query (the Query page). */
		raw(name: string, body: unknown, signal?: AbortSignal): Promise<{ result: unknown; ms: number }> {
			return post(`/v1/query/${encodeURIComponent(name)}`, body, signal);
		},
		queries: (signal?: AbortSignal) => get<{ queries: QueryInfo[] }>("/v1/queries", signal).then((r) => r.queries),
		sql: (sql: string, limit?: number, signal?: AbortSignal) => post<SqlResult>("/v1/sql", { sql, ...(limit ? { limit } : {}) }, signal),
		health: (signal?: AbortSignal) => get<Health>("/healthz", signal),
		/** Who is signed in; a 401 (ApiError.body.login) says which logins this backend offers. */
		authCheck: (signal?: AbortSignal) => get<AuthInfo>("/v1/auth/check", signal),
		login: (token: string, signal?: AbortSignal) => post<AuthInfo>("/v1/auth/login", { token }, signal),
		logout: (signal?: AbortSignal) => post<{ ok: boolean }>("/v1/auth/logout", {}, signal),
		/** Error kinds seen in a window (see backend README "Error logs"). */
		errors: (params: ErrorParams = {}, signal?: AbortSignal) => get<ErrorList>(`/v1/errors${qs({ ...params })}`, signal),
		errorKind: (fp: string, params: ErrorParams = {}, signal?: AbortSignal) => get<ErrorDetail>(`/v1/errors/${encodeURIComponent(fp)}${qs({ ...params })}`, signal),
		/** The players who hit one kind (at most 200), under the same window and filters. */
		errorPlayers: (fp: string, params: ErrorParams = {}, signal?: AbortSignal) => get<ErrorPlayers>(`/v1/errors/${encodeURIComponent(fp)}/players${qs({ ...params })}`, signal),
		/** The error kinds one player hit (most occurrences first, at most 200). */
		playerErrors: (pid: string, params: ErrorParams = {}, signal?: AbortSignal) => get<PlayerErrors>(`/v1/players/${encodeURIComponent(pid)}/errors${qs({ ...params })}`, signal),
		/** The error kinds one game server reported (most occurrences first, at most 200). */
		serverErrors: (job: string, params: ErrorParams = {}, signal?: AbortSignal) => get<ServerErrors>(`/v1/servers/${encodeURIComponent(job)}/errors${qs({ ...params })}`, signal),
		/** Saved queries (every signed-in role reads; admins change them). Run one with `sql(query.sql)`. */
		savedQueries: (signal?: AbortSignal) => get<{ queries: SavedQuery[] }>("/v1/saved-queries", signal).then((r) => r.queries),
		createSavedQuery: (input: SavedQueryInput & { name: string; sql: string }) => post<{ query: SavedQuery }>("/v1/saved-queries", input).then((r) => r.query),
		updateSavedQuery: (id: number, patch: SavedQueryInput) => request<{ query: SavedQuery }>(`/v1/saved-queries/${id}`, { method: "PATCH", body: JSON.stringify(patch) }).then((r) => r.query),
		deleteSavedQuery: (id: number) => request<{ ok: boolean }>(`/v1/saved-queries/${id}`, { method: "DELETE" }),
		/** The experiment overrides the server knows (weights, active, forced variant; read-only). */
		experimentOverrides: (signal?: AbortSignal) => get<ExperimentOverrides>("/v1/experiments", signal),
		/** The players in one experiment (at most 200; one variant or all), under the filter bar's range and filters. */
		experimentPlayers: (experiment: string, filters: Filters = {}, options: { variant?: string; limit?: number } = {}, signal?: AbortSignal) =>
			get<ExperimentPlayers>(`/v1/experiments/${encodeURIComponent(experiment)}/players${experimentPlayerQuery(filters, options)}`, signal),
		/**
		 * Owners: the signed CLI command that would start / stop / clear / re-split / settle an experiment (the server
		 * applies nothing; the person runs the command in the game's folder).
		 */
		experimentChange: (experiment: string, change: ExperimentChangeRequest, signal?: AbortSignal) =>
			post<PreparedExperimentChange>(`/v1/experiments/${encodeURIComponent(experiment)}/change`, change, signal),
		/** The live SSE stream's URL (EventSource sends the session cookie; the dev proxy adds the token). */
		liveUrl: (topics: string[] = []) => `${base}/v1/live${qs({ topics: topics.join(",") })}`,
		/** What the server keeps on disk (measured at most every 30 s). */
		storage: (signal?: AbortSignal) => get<StorageReport>("/v1/storage", signal),
		/** pid <-> UserId: the identities of a pid or a UserId (most recently seen first). */
		identity: (who: { pid: string } | { uid: number | string }, signal?: AbortSignal) =>
			get<{ identities: Identity[] }>(`/v1/identity${qs("pid" in who ? { pid: who.pid } : { uid: String(who.uid) })}`, signal).then((r) => r.identities),
		/** How many pids are mapped, and whether the server can backfill older ones from the DataStore. */
		identitySummary: (signal?: AbortSignal) => get<{ count: number; backfill: boolean }>("/v1/identity", signal),
		backfillIdentities: (pageToken?: string, signal?: AbortSignal) => post<BackfillResult>("/v1/identity/backfill", pageToken ? { pageToken } : {}, signal),
		/** A pid's UserId and its Roblox name, display name and headshot (the backend asks Roblox and caches the answer). */
		/** The player's Roblox bans: current and history (owners also get private reasons and who banned). 404 on older backends. */
		playerBans: (pid: string, fresh = false, signal?: AbortSignal) => get<PlayerBans>(`/v1/players/${encodeURIComponent(pid)}/bans${fresh ? "?fresh=1" : ""}`, signal),
		playerProfile: (pid: string, signal?: AbortSignal) => get<PlayerProfile>(`/v1/identity/${encodeURIComponent(pid)}/profile`, signal),
		/** Live CCU, servers, today's peak, the last `minutes` per minute and the last hour's sessions (docs/PUSH_WATCH_WIDGETS.md). */
		mobileLive: (minutes = 30, signal?: AbortSignal) => get<MobileLive>(`/v1/mobile/live${qs({ minutes })}`, signal),
		/** Registers this phone's Expo push token for this mobile token (one registration per token; a refresh needs a new one). */
		// `alerts` only when on: a backend from before alert pushes refuses the key (400)
		pushRegister: (token: string, milestones: boolean, alerts = false, signal?: AbortSignal) =>
			post<{ ok: true; milestones: boolean; alerts?: boolean }>("/v1/mobile/push", alerts ? { token, milestones, alerts } : { token, milestones }, signal),
		pushUnregister: (signal?: AbortSignal) => request<{ ok: true }>("/v1/mobile/push", { method: "DELETE", ...(signal ? { signal } : {}) }),
		/** One test push to this phone (409 not_registered when it has no registration). */
		pushTest: (signal?: AbortSignal) => post<{ ok: true; ticket?: { status: string; message?: string } }>("/v1/mobile/push/test", {}, signal),
		/** The game's name, live players and icon for the sidebar card. */
		place: (signal?: AbortSignal) => get<PlaceCardInfo>("/v1/place", signal),
		/** Game pass and developer product names, prices and icons (at most 50 ids in all; the backend asks Roblox). */
		robloxProducts: (ids: { gamepass?: number[]; product?: number[] }, signal?: AbortSignal) =>
			get<{ items: RobloxProductInfo[] }>(`/v1/roblox/products${qs({ gamepass: ids.gamepass?.join(","), product: ids.product?.join(",") })}`, signal).then((r) => r.items),
		/**
		 * One page of the errors and warnings Roblox kept for a game server (the backend asks Open Cloud). The place and
		 * version come from the server's heartbeats; a 409 with `placeVersion: null` means it must be given here.
		 */
		/**
		 * Roblox's own play-through rate, impressions and qualified plays for the last `days` full UTC days and the days
		 * before (the backend asks Open Cloud's Analytics Query API; 409 while the key lacks universe.analytics:read).
		 */
		robloxAcquisition: (days: number, signal?: AbortSignal) => get<RobloxAcquisition>(`/v1/roblox/analytics/acquisition${qs({ days })}`, signal),
		/** Creator Hub's Demographics cards (daily active users per breakdown; 409 while the key lacks universe.analytics:read). */
		robloxDemographics: (params: { from?: string; to?: string; dev?: string; players?: string; country?: string }, signal?: AbortSignal) =>
			get<RobloxDemographics>(`/v1/roblox/demographics${qs(params)}`, signal),
		robloxServerLogs: (job: string, params: { search?: string; order?: "asc" | "desc"; pageToken?: string; placeId?: number; placeVersion?: number } = {}, signal?: AbortSignal) =>
			get<RobloxServerLogs>(`/v1/roblox/servers/${encodeURIComponent(job)}/logs${qs(params)}`, signal),
		fleetServers: (branch?: string, signal?: AbortSignal) => get<FleetServers>(`/v1/fleet/servers${qs({ branch })}`, signal),
		fleetAlerts: (params: { since?: number; level?: string; unacked?: boolean; limit?: number } = {}, signal?: AbortSignal) =>
			get<{ alerts: FleetAlert[] }>(`/v1/fleet/alerts${qs(params)}`, signal).then((r) => r.alerts),
		fleetReport: (params: { seq?: number; artifact?: string; branch?: string } = {}, signal?: AbortSignal) =>
			get<FleetReports>(
				`/v1/fleet/reports${params.seq || params.artifact ? qs(params) : `?latest${params.branch ? `&branch=${encodeURIComponent(params.branch)}` : ""}`}`,
				signal,
			),
		/** The error drop rules with their drop counts (any signed-in role reads; owners change them through settings). */
		errorDropRules: (signal?: AbortSignal) => get<ErrorDropRules>("/v1/errors/drop-rules", signal),
		/** What one rule would drop over the kept error log (nothing is saved). */
		previewDropRule: (expr: string, signal?: AbortSignal) => post<DropPreview>("/v1/errors/drop-rules/preview", { expr }, signal),
		/** Plans/29: the notifications' live state (owners / admin only). */
		notifyStatus: (signal?: AbortSignal) => get<NotifyStatus>("/v1/notify/status", signal),
		/** The pushed `notifications` config (read-only in the explorer; `typetorch notify push` changes it). */
		notifyConfig: (signal?: AbortSignal) => get<NotifyConfigView>("/v1/notify/config", signal),
		/** One test send to a UserId (owners; marked test, outside the stats). */
		notifyTest: (input: NotifyTestInput, signal?: AbortSignal) => post<NotifyTestResult>("/v1/notify/test", input, signal),
		/** One player's notifications (owners): consent, sends, intents and their notify rows, by UserId, pid or a cached name. */
		notifyUser: (lookup: NotifyUserLookup, signal?: AbortSignal) => get<NotifyUserView>(`/v1/notify/user${qs(lookup)}`, signal),
		notifyRecent: (opts: { limit?: number; kind?: string } = {}, signal?: AbortSignal) =>
			get<NotifyRecentView>(`/v1/notify/recent${qs({ ...(opts.limit ? { limit: String(opts.limit) } : {}), ...(opts.kind ? { kind: opts.kind } : {}) })}`, signal),
		/** The opt-in list (owners): one page of a state (subscribed by default) and the counts of every state. */
		notifyUsers: (params: NotifyUsersParams = {}, signal?: AbortSignal) => get<NotifyUsersView>(`/v1/notify/users${qs({ ...params })}`, signal),
		/** The opt-in list of a state as CSV text (at most 10 000 rows; `truncated` when there were more). */
		async notifyUsersCsv(params: Omit<NotifyUsersParams, "limit" | "cursor"> = {}, signal?: AbortSignal): Promise<{ name: string; text: string; truncated: boolean }> {
			const answer = await download(`/v1/notify/users${qs({ ...params, format: "csv" })}`, { method: "GET" }, signal, 120_000, "notify-users.csv", (r) => r.text());
			return { name: answer.name, text: answer.body, truncated: answer.headers.get("x-truncated") === "1" };
		},
		/** Pause, resume or cancel the running move; answers the new status (409 when the action doesn't apply). */
		migrateAction: (action: MigrateAction, signal?: AbortSignal) => post<MigrateStatus>("/v1/admin/migrate", { action }, signal),
		/** A page cut off mid-send to Basin: send it again or leave it out; answers the new status. */
		migrateResolve: (page: string, choice: "resend" | "skip", signal?: AbortSignal) => post<MigrateStatus>("/v1/admin/migrate", { action: "resolve", page, choice }, signal),
		/** Starts a move from the old server; the token goes in the body once and is never sent back. */
		migrateStart: (input: MigrateStartInput, signal?: AbortSignal) => post<MigrateStatus>("/v1/admin/migrate", { action: "start", ...input }, signal),
		/** A fresh backup as a tar file (the backend leaves the webhook URL and instance.key out). Up to 10 minutes. */
		downloadBackup: (signal?: AbortSignal) =>
			download("/v1/admin/backups/download", { method: "POST" }, signal, 600_000, "typetorch-backup.tar", (r) => r.arrayBuffer()).then((a) => ({ name: a.name, bytes: a.body })),
		/** Plans/34: the columns the game declared for the Fleet table (hidden until picked). */
		fleetColumns: (signal?: AbortSignal) => get<{ columns: GameColumn[] }>("/v1/fleet/columns", signal).then((r) => r.columns),
		/** Runtime settings: values, sources, bounds and the audit list (the webhook only as set / not set). */
		settings: (signal?: AbortSignal) => get<SettingsView>("/v1/admin/settings", signal),
		/** Saves a partial change: { key: value }, or { key: null } to go back to the environment. Answers the new view. */
		saveSettings: (changes: Record<string, unknown>, signal?: AbortSignal) =>
			request<SettingsView>("/v1/admin/settings", { method: "PATCH", body: JSON.stringify(changes), ...(signal ? { signal } : {}) }),
		/** One test alert through the saved webhook (the backend allows 3 a minute). */
		testAlert: (signal?: AbortSignal) => post<TestAlertResult>("/v1/admin/settings/test-alert", {}, signal),
		/** The backend alert rules' state on the last run (the rules themselves are the backendAlerts setting). */
		alertRules: (signal?: AbortSignal) => get<AlertRulesStatus>("/v1/admin/alert-rules", signal),
		/** The server's own metrics (the Backend stats page): rates, latency, memory, per route group over `window`. */
		backendStats: (window: StatsWindow, signal?: AbortSignal) => get<BackendStats>(`/v1/admin/stats${qs({ window })}`, signal),
		/** Owners: a move from another server or Basin (the history-importing banner reads its state). */
		migrateStatus: (signal?: AbortSignal) => get<MigrateStatus>("/v1/admin/migrate", signal),
		/** The audit log (owners only): newest first, a page at a time; `facets` adds the actors and actions to filter by. */
		audit: (filters: AuditFilters & { facets?: boolean } = {}, signal?: AbortSignal) =>
			get<AuditPage>(`/v1/admin/audit${qs({ actor: filters.actor, action: filters.action, outcome: filters.outcome, before: filters.before, limit: filters.limit, facets: filters.facets ? 1 : undefined })}`, signal),
		/** Backups (owners only): the schedule, the last outcome, the local backups. */
		backups: (signal?: AbortSignal) => get<BackupsStatus>("/v1/admin/backups", signal),
		/** A local backup now; answers the new status. */
		backupNow: (signal?: AbortSignal) => post<BackupsStatus>("/v1/admin/backups", {}, signal),
		/** Sign in with typetorch.dev: the browsers trusted for full admin (owners only). */
		devices: (signal?: AbortSignal) => get<{ devices: BlessedDevice[] }>("/v1/admin/devices", signal).then((r) => r.devices),
		revokeDevice: (id: string, signal?: AbortSignal) =>
			request<{ ok: boolean; devices: BlessedDevice[] }>(`/v1/admin/devices/${encodeURIComponent(id)}`, { method: "DELETE", ...(signal ? { signal } : {}) }).then((r) => r.devices),
		/**
		 * Trusts this browser for full admin through typetorch.dev: the admin token once (sets the device cookie). `upgraded`: this
		 * browser's read-only owner session became admin in place (re-check auth).
		 */
		blessDevice: (token: string, signal?: AbortSignal) => post<{ ok: boolean; blessed: boolean; upgraded?: boolean }>("/auth/device", { token }, signal),
		/** Chart marks: releases, kernel publishes and backup refreshes in a window, oldest first (GET /v1/fleet/marks). */
		fleetMarks: (params: { since?: number; until?: number; branch?: string; kinds?: string; limit?: number } = {}, signal?: AbortSignal) =>
			get<{ marks: DeployMark[] }>(`/v1/fleet/marks${qs(params)}`, signal).then((r) => r.marks),
		/** Scheduled live events and the signed schedule (`refresh`: read the servers' schedule again). */
		liveEvents: (refresh = false, signal?: AbortSignal) => get<LiveEventsView>(`/v1/live-events${qs({ refresh: refresh ? 1 : undefined })}`, signal),
		createLiveEvent: (input: LiveEventInput, signal?: AbortSignal) => post<{ event: LiveEvent; commands: SignCommands }>("/v1/live-events", input, signal),
		cancelLiveEvent: (id: string, signal?: AbortSignal) => post<{ event: LiveEvent; commands: SignCommands }>(`/v1/live-events/${encodeURIComponent(id)}/cancel`, {}, signal),
		liveEventLift: (id: string, params: { weeks?: number; afterDays?: number } = {}, signal?: AbortSignal) =>
			get<{ event: LiveEvent; report: LiftReport; cached: boolean }>(`/v1/live-events/${encodeURIComponent(id)}/lift${qs(params)}`, signal),
		/** The deploy history, newest first, one page (`before`: the last page's `next`). */
		fleetDeploys: (params: { branch?: string; before?: number; limit?: number } = {}, signal?: AbortSignal) => get<DeployPage>(`/v1/fleet/deploys${qs(params)}`, signal),
		/** One release: its outcome, its report while the reports are kept, its alerts, the releases before and after it. */
		fleetDeploy: (seq: number, signal?: AbortSignal) => get<DeployDetail>(`/v1/fleet/deploys/${encodeURIComponent(String(seq))}`, signal),
		/** Live servers with the heartbeat-metrics fields when the backend has them (tps, memMb...). */
		perfServers: (branch?: string, signal?: AbortSignal) => get<{ servers: PerfServer[]; players: number }>(`/v1/fleet/servers${qs({ branch })}`, signal),
		/** One server's TPS / memory history (the heartbeat-metrics contract; 404 on backends before it). */
		/** Closed and lost servers, the most recently gone first (the Fleet page's Recently gone). */
		fleetGoneServers: (branch?: string, signal?: AbortSignal) => get<{ servers: GoneServer[] }>(`/v1/fleet/servers${qs({ gone: 1, branch, limit: 200 })}`, signal).then((r) => r.servers),
		/** Kernel 0.5.3: one debug bundle with its body (no playerLogs for the read-only role). */
		debugBundle: (id: string, signal?: AbortSignal) => get<{ bundle: DebugBundle }>(`/v1/fleet/bundles/${encodeURIComponent(id)}`, signal).then((r) => r.bundle),
		serverMetrics: (job: string, since?: number, signal?: AbortSignal) =>
			get<{ points: ServerMetricPoint[] }>(`/v1/fleet/servers/${encodeURIComponent(job)}/metrics${qs({ since })}`, signal).then((r) => r.points),
		/** Plans/25: one server by JobId (any age), its state and its remote debug session. */
		fleetServer: (job: string, signal?: AbortSignal) => get<FleetServerDetail>(`/v1/fleet/servers/${encodeURIComponent(job)}`, signal),
		/** The server page is open: the server polls for commands from its next heartbeat on, or at once when the backend can wake it (lapses after 60 s). */
		watchServer: (job: string, signal?: AbortSignal) => post<WatchReply>(`/v1/fleet/servers/${encodeURIComponent(job)}/watch`, {}, signal),
		/** Queues one read-only op; the answer comes back through remoteResult. */
		remoteCommand: (job: string, op: RemoteOp, args?: Record<string, unknown>, signal?: AbortSignal) =>
			post<RemoteCommand>(`/v1/fleet/servers/${encodeURIComponent(job)}/commands`, { op, ...(args ? { args } : {}) }, signal),
		/** A queued command's state and, once answered, its result (only for whoever queued it; answers are kept 3 minutes). */
		remoteResult: (job: string, id: string, signal?: AbortSignal) => get<RemoteCommand>(`/v1/fleet/servers/${encodeURIComponent(job)}/commands/${encodeURIComponent(id)}`, signal),
		/** The remote debug audit: the last queued commands, newest first (who, op, job, an args summary; never an answer). */
		debugAudit: (limit = 100, signal?: AbortSignal) => get<{ entries: DebugAuditEntry[] }>(`/v1/fleet/debug/audit${qs({ limit })}`, signal).then((r) => r.entries),
		/** Acknowledges a fleet alert (admin). */
		ackAlert: (id: number, by?: string, signal?: AbortSignal) => post<{ ok: boolean }>(`/v1/fleet/alerts/${id}/ack`, by ? { by } : {}, signal),
		/** The SSE stream's URL (EventSource can't set headers; the proxy adds the token). */
		streamUrl: (params: { branch?: string; types?: string } = {}) => `${base}/v1/fleet/stream${qs(params)}`,
		/**
		 * An SSE stream with the Bearer token (React Native has no EventSource): `/v1/fleet/stream?branch` or
		 * `/v1/live?topics=error`. The caller reopens it when `onClose` comes (useEventStream).
		 */
		/**
		 * An SSE stream with the Bearer. The backend closes a stream once its token is revoked (it re-checks on every
		 * ping); the hook's reopen then gets a 401, which signs the backend out like any other request's.
		 */
		eventStream: (path: string, handlers: SseHandlers): SseConnection =>
			openEventStream(`${base}${path}`, { authorization: `Bearer ${options.token}` }, {
				...handlers,
				onClose: (reason) => {
					if (reason.status === 401) options.onUnauthorized?.();
					handlers.onClose?.(reason);
				},
			}),
		/** Plans/34: one server's declared streams and its frames after `since` (owners; the server watch makes the kernel post them). */
		serverStreams: (job: string, since?: number, signal?: AbortSignal) => get<ServerStreams>(`/v1/fleet/servers/${encodeURIComponent(job)}/streams${qs({ since })}`, signal),
		/** Plans/34: the live map is open (every 20 s; lapses after 60 s): live servers post positions every 3 s. Owners only. */
		watchLiveMap: (signal?: AbortSignal) => post<{ ok: true; until: number; wake: boolean }>("/v1/fleet/live-map/watch", {}, signal),
		/** Plans/34: every live server's latest positions. Owners only. */
		liveMap: (signal?: AbortSignal) => get<{ servers: LiveMapServer[]; watchedUntil: number | null }>("/v1/fleet/live-map", signal),
		/** Plans/33: the exported maps, the export's state, out of date, the overrides. */
		maps: (signal?: AbortSignal) => get<MapsView>("/v1/maps", signal),
		/** Starts an export (owners; one at a time); `names` adds map names to look for. */
		exportMaps: (names: string[] = []) => post<{ export: ExportStatus; names: string[] }>("/v1/maps/export", names.length ? { names } : {}),
		/** A map's manual override (owners): the model path (next export) and / or an offset (at once). */
		setMapOverride: (name: string, body: { path?: string; offset?: Vec3 }) =>
			request<{ override: MapOverride | null }>(`/v1/maps/${encodeURIComponent(name)}/override`, { method: "PUT", body: JSON.stringify(body) }),
		removeMapOverride: (name: string) => request<{ override: null }>(`/v1/maps/${encodeURIComponent(name)}/override`, { method: "DELETE" }),
		/**
		 * One map's geometry (binary TTMP, v=2: with the texture section), decoded. A big export is several MB, which on
		 * mobile data can take longer than the usual 30 s: it gets MAP_GEOMETRY_TIMEOUT_MS (the web has no deadline).
		 */
		async mapGeometry(name: string, signal?: AbortSignal): Promise<MapGeometry> {
			const path = `/v1/maps/${encodeURIComponent(name)}/geometry`;
			const answer = await binary(`${path}?v=2`, signal, Math.max(options.timeoutMs ?? 0, MAP_GEOMETRY_TIMEOUT_MS));
			if (answer.status !== 200) throw new ApiError(answer.status, answer.error ?? `HTTP ${answer.status}`, path);
			return decodeGeometry(new Uint8Array(answer.bytes));
		},
		/** A Roblox image from the backend's store: 200 the bytes, 202 still resolving, else none (never throws on a status). */
		image: (id: string, signal?: AbortSignal) => binary(`/v1/images/${encodeURIComponent(id)}`, signal),
		/**
		 * Plans/36: an animation clip read by the export task (`{ id, length, looped, keyframes, priority? }`), null on a 404
		 * (not exported yet, or no such endpoint); other errors throw.
		 */
		async anim(id: string, signal?: AbortSignal): Promise<unknown | null> {
			try {
				return await get<unknown>(`/v1/anims/${encodeURIComponent(id)}`, signal);
			} catch (error) {
				if (error instanceof ApiError && error.status === 404) return null;
				throw error;
			}
		},
	};
}

/** Window and filters of the error log reads. `window` is a number and m, h or d (30m, 24h, 7d). */
export interface ErrorParams {
	window?: string;
	from?: number;
	to?: number;
	branch?: string;
	build?: string;
	realm?: string;
	q?: string;
	limit?: number;
	/** The list's order: count, lastAt, firstAt, total or realm, `-` in front for largest first (default -count). */
	sort?: string;
	bucket?: number;
}

export type Api = ReturnType<typeof createApi>;

/** GET /v1/mobile/live (docs/PUSH_WATCH_WIDGETS.md). */
export interface MobileLive {
	at: string;
	game: { name: string; universeId: number | null };
	ccu: number;
	servers: number;
	delta: number | null;
	peakToday: number | null;
	series: { t: number; ccu: number }[];
	lastHour: { at: string; avgSessionSeconds: number | null; medianSessionSeconds: number | null; sessionsEnded: number; playtimeHours: number } | null;
}

