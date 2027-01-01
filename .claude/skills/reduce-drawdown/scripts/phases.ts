/**
 * QQQ's market phase at each day's close as it looked that day, from the
 * app's own code, so the skill can't drift from the page. analyze.py bundles
 * this with the frontend's esbuild and pipes in {bars, days}; out comes
 * {day: phase}.
 */
import type { OHLCVBar } from "$lib/api";
import { marketPhases } from "$lib/marketPhases";
import { readFileSync } from "node:fs";

const { bars, days } = JSON.parse(readFileSync(0, "utf8")) as { bars: OHLCVBar[]; days: string[] };
const at = new Map(bars.map((b, i) => [b.time, i]));
const out: Record<string, string | null> = {};
for (const day of days) {
  const i = at.get(day);
  if (i === undefined) continue;
  out[day] = marketPhases(bars.slice(0, i + 1)).find((s) => s.from <= i && i <= s.to)?.phase ?? null;
}
process.stdout.write(JSON.stringify(out));
