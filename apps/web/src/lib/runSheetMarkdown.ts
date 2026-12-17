// The run sheet as Markdown, for notes apps, chats and issues: a summary, a checklist of every
// center in the order it is reached, then each stage's rides, walks and waits.
import type { Segment } from "@metro-madness/router";
import type { Common } from "../data/types.ts";
import { dur, fmt, fmtS } from "./format.ts";
import { planName, routeLabel, stopName, towards, type OkPlan } from "./plan.ts";

/** Text with Markdown's special characters escaped, so names print as written. */
const md = (s: string) => s.replace(/[\\`*_[\]<>|#~]/g, "\\$&");

// A hard line break inside a list item: two trailing spaces, then a line indented to the item.
const BR = "  \n  ";

function delayNote(cost: number): string {
  if (cost === 0) return "5 minutes late here: no effect";
  if (!Number.isFinite(cost)) return "5 minutes late here: **the run fails**";
  return `5 minutes late here: finish **+${dur(cost)}** later`;
}

function legLine(C: Common, p: OkPlan, x: Segment): string {
  const [a, b] = [fmtS(x.departure), fmtS(x.arrival)];
  const span = a === b ? `\`${a}\`` : `\`${a}–${b}\``;
  if (x.kind === "wait") return `- \`${fmtS(x.departure)}\` Wait ${dur(x.arrival - x.departure)}`;
  if (x.kind === "walk") return `- ${span} Walk to ${md(stopName(C, x.to))}`;
  const passed = x.hubPasses
    .filter((pass) =>
      p.x.visits.some((v) => v.hub === pass.hub && v.kind === "pass" && v.time === pass.time),
    )
    .map((pass) => md(C.hubs[pass.hub].name));
  return [
    `- ${span} **${md(routeLabel(C, x.routeIndex))}** toward ${md(towards(x.headsign))}`,
    `${md(stopName(C, x.from))} → ${md(stopName(C, x.to))}`,
    ...(passed.length ? [`*Rides through ${passed.join(", ")}*`] : []),
  ].join(BR);
}

/** The run sheet for this run, with a link back to it when one is given. */
export function runSheetMarkdown(C: Common, dayLabel: string, p: OkPlan, link?: string): string {
  const s = p.x.stats;
  const stages = p.x.stages;
  const out: string[] = [`# ${md(planName(C, p))}`, ""];
  if (p.label) out.push(`*${md(p.label)}*`, "");
  out.push(
    [
      `**${md(dayLabel)}**`,
      `leave **${fmt(s.startTime)}**`,
      `done **${fmt(s.finishTime)}**`,
      `**${dur(s.elapsedMinutes)}** on the clock`,
      `${s.vehicleCount} vehicles`,
    ].join(" · "),
    "",
    "## Checklist",
    "",
  );
  for (const v of p.x.visits) {
    const how = v.kind === "start" ? " (start)" : v.kind === "pass" ? " *(ride through)*" : "";
    out.push(`- [ ] \`${fmtS(v.time)}\` ${md(C.hubs[v.hub].name)}${how}`);
  }

  out.push(
    "",
    "## Itinerary",
    "",
    `### ${fmtS(s.startTime)} · Start at ${md(C.hubs[p.order[0]].name)}`,
  );
  stages.forEach((sg, si) => {
    const [from, to] = p.x.stageSegments[si];
    out.push("", `### ${fmtS(sg.arrival)} · ${md(C.hubs[sg.toHub].name)}`, "");
    for (const x of p.x.segments.slice(from, to)) out.push(legLine(C, p, x));
    if (si < stages.length - 1) out.push("", `> ${delayNote(p.x.delayCosts[si])}`);
  });

  const skipped = p.order.filter((h, i) => i > 0 && !stages.some((sg) => sg.toHub === h));
  if (skipped.length)
    out.push(
      "",
      `Covered on the way, no separate stop needed: ${skipped.map((h) => md(C.hubs[h].name)).join(", ")}.`,
    );
  if (link) out.push("", `[Open this run](${link})`);
  return out.join("\n") + "\n";
}
