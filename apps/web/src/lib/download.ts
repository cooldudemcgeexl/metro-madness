import type { Common } from "../data/types.ts";
import { planName, type Plan } from "./plan.ts";

const slug = (s: string) =>
  s
    .toLowerCase()
    .replaceAll("→", " to ")
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "");

/** `metro-run-<start>-to-<finish>.<ext>`, for files made from a run. */
export const runFileName = (common: Common, plan: Plan, ext: string) =>
  `metro-run-${slug(planName(common, plan)) || "route"}.${ext}`;

/** Saves text as a file through the browser's download. */
export function downloadText(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  // Give the download a moment to start before the URL goes.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
