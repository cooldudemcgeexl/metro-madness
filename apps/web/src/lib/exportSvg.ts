// Saves a run as an SVG file, with the route, stations and direction markers as separate layers.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { Common } from "../data/types.ts";
import { planName, type OkPlan } from "./plan.ts";

// The export is drawn in the light theme's colors whatever the page uses: it is meant to sit on
// white paper or a light map. Keep in step with :root in styles.css.
const LIGHT: Record<string, string> = {
  "--surface": "#ffffff",
  "--ink": "#111821",
  "--s1": "#2a78d6",
  "--s2": "#eb6834",
  "--s3": "#1baf7a",
  "--net": "#cfd6de",
  "--rail": "#98a5b5",
};

/** A color for the file: a theme variable becomes its light-theme value. */
function exportColor(color: string): string {
  const name = /^var\((--[\w-]+)\)$/.exec(color)?.[1];
  if (!name) return color;
  return (
    LIGHT[name] ??
    (getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#111821")
  );
}

const INKSCAPE = "http://www.inkscape.org/namespaces/inkscape";

/** The run as SVG text. Layers are Inkscape layers, and named groups for other tools. */
export async function routeSvgText(common: Common, plan: OkPlan, color: string): Promise<string> {
  const { RouteSvg } = await import("../components/RouteSvg.tsx");
  // Rendered off-screen with the page's own React, then serialized as XML.
  const host = document.createElement("div");
  const root = createRoot(host);
  let markup: string;
  try {
    flushSync(() =>
      root.render(
        createElement(RouteSvg, {
          common,
          plan,
          title: planName(common, plan),
          colors: {
            route: exportColor(color),
            paper: LIGHT["--surface"],
            ink: LIGHT["--ink"],
            bus: LIGHT["--net"],
            rail: LIGHT["--rail"],
          },
        }),
      ),
    );
    const svg = host.querySelector("svg");
    if (!svg) throw new Error("The route did not render");
    markup = new XMLSerializer().serializeToString(svg);
  } finally {
    root.unmount();
  }
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    markup
      .replace("<svg ", `<svg xmlns:inkscape="${INKSCAPE}" `)
      .replaceAll(/data-layer="([^"]*)"/g, 'inkscape:groupmode="layer" inkscape:label="$1"')
  );
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replaceAll("→", " to ")
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "");

/** Downloads the run as `metro-run-<start>-to-<finish>.svg`. */
export async function downloadRouteSvg(common: Common, plan: OkPlan, color: string) {
  const text = await routeSvgText(common, plan, color);
  const url = URL.createObjectURL(new Blob([text], { type: "image/svg+xml" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `metro-run-${slug(planName(common, plan)) || "route"}.svg`;
  document.body.append(a);
  a.click();
  a.remove();
  // Give the download a moment to start before the URL goes.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
