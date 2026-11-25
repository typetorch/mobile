/**
 * First-play bounce (web components/FirstPlayBounce.tsx): Creator Hub's "First play bounce rate (<60s Average Rate)"
 * chart split by device (Creator Hub has no breakdown for it), from query `first-play-bounce`. Follows the filter bar's
 * range; the headline is the mean of the step rates (Creator Hub's "average over selected period"), with the pooled
 * rate and each device's beside it. `bounce` and `bounceSplit` live in the route, as on the web.
 */
import { useMemo } from "react";
import { View } from "react-native";

import { change } from "@/api/tt/benchmarks";
import { deviceColor, groupLabel } from "@/api/tt/perf";
import type { FirstPlayBounceResult } from "@/api/tt/types";
import { StatGrid } from "@/components/ui";
import { Legend, LineChart, type ChartSeries } from "@/charts/LineChart";
import { InfoStat, Picker } from "@/features/typetorch/analytics-bits";
import { Note, Panel, QueryState } from "@/features/typetorch/bits";
import { useTTAnalytics } from "@/features/typetorch/filters";
import { usePageParam } from "@/features/typetorch/view-link";
import { fmtInt, fmtPct } from "@/lib/format";
import { useTheme } from "@/theme";

const BARS = ["30", "60", "120", "300"];

const barLabel = (seconds: number) => (seconds < 60 ? `${seconds}s` : `${seconds / 60} min`);

function stepLabel(iso: string, bucketMinutes: number): string {
	return bucketMinutes >= 1440 ? iso.slice(5, 10) : `${iso.slice(5, 10)} ${iso.slice(11, 16)}`;
}

export function FirstPlayBounce({ backendId }: { backendId: string }) {
	const [barParam, setBar] = usePageParam("bounce", "60");
	const [splitParam, setSplit] = usePageParam("bounceSplit", "device");
	const bar = BARS.includes(barParam) ? Number(barParam) : 60;
	const split = splitParam !== "total";
	const options = useMemo(() => ({ bounceSeconds: bar }), [bar]);
	const q = useTTAnalytics(backendId, "first-play-bounce", options, { keepPrevious: true });
	return (
		<Panel
			title={`First play bounce rate (<${barLabel(bar)})`}
			note={`New players whose first session was shorter than ${barLabel(bar)}, by the step it started in, in total and per device (Creator Hub doesn't offer that breakdown). Only first sessions that are over count (a leave row or 10 minutes without events); Studio play tests are left out. Lower is better.`}
		>
			<Picker
				label="Split"
				value={split ? "device" : "total"}
				onChange={setSplit}
				options={[
					{ value: "total", label: "Total only" },
					{ value: "device", label: "By device" },
				]}
			/>
			<Picker label="Bounce" value={String(bar)} onChange={setBar} options={BARS.map((b) => ({ value: b, label: `Bounce: <${barLabel(Number(b))}` }))} />
			<QueryState q={q} isEmpty={(r) => r.summary.firstSessions === 0} empty="No new players finished a first session in this range.">
				{(r) => (
					<>
						<Tiles r={r} />
						<Chart r={r} split={split} />
						{r.truncated ? <Note>Too many sessions: part of the range may be missing. Pick a shorter range.</Note> : null}
					</>
				)}
			</QueryState>
		</Panel>
	);
}

function Tiles({ r }: { r: FirstPlayBounceResult }) {
	const s = r.summary;
	const p = r.previous;
	return (
		<StatGrid>
			<InfoStat label="Average rate" info={`The mean of the step rates over the range: Creator Hub's "average over selected period".`} value={fmtPct(s.dailyMean)} change={change(s.dailyMean, p.dailyMean, true)} />
			<InfoStat
				label="Pooled"
				info={`All first sessions of the range together: bounced / first sessions (${fmtInt(s.running)} still running are not counted).`}
				value={fmtPct(s.rate)}
				sub={`${fmtInt(s.bounced)} of ${fmtInt(s.firstSessions)}`}
				change={change(s.rate, p.rate, true)}
			/>
			{r.devices.map((d) => {
				const v = s.byDevice[d];
				return (
					<InfoStat
						key={d}
						label={groupLabel("dev", d)}
						value={fmtPct(v?.rate)}
						sub={v ? `${fmtInt(v.bounced)} of ${fmtInt(v.firstSessions)}` : undefined}
						change={change(v?.rate ?? null, p.byDevice[d]?.rate ?? null, true)}
					/>
				);
			})}
		</StatGrid>
	);
}

function Chart({ r, split }: { r: FirstPlayBounceResult; split: boolean }) {
	const p = useTheme();
	const series = useMemo<ChartSeries[]>(() => {
		const devs = split ? r.devices : [];
		const pct = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(v * 1000) / 10);
		return [
			{ label: "All devices", color: p.brand, points: r.buckets.map((b) => ({ t: b.t, v: pct(b.rate) })) },
			...devs.map((d) => ({ label: groupLabel("dev", d), color: deviceColor(p.chart, d), points: r.buckets.map((b) => ({ t: b.t, v: pct(b.byDevice[d]?.rate) })) })),
		];
	}, [r, split, p]);
	return (
		<View style={{ gap: 6 }}>
			<LineChart series={series} height={200} area={false} gaps format={(v) => `${v}%`} axisFormat={(v) => `${Math.round(v)}%`} timeLabel={(t) => stepLabel(new Date(t).toISOString(), r.bucketMinutes)} />
			{series.length > 1 ? <Legend items={series.map((s) => ({ label: s.label, color: s.color ?? p.brand }))} /> : null}
		</View>
	);
}
