import { useState } from "react";
import type { Common } from "../data/types.ts";
import { isOk, type Plan } from "../lib/plan.ts";
import { encodeShare, feedId } from "../lib/share.ts";
import { useAppStore } from "../store/useAppStore.ts";
import { Button } from "./ui.tsx";

/** A link that opens these runs, in this order, on this page. */
export function shareUrl(common: Common, plans: Plan[]): string {
  const fragment = encodeShare({
    feed: feedId(common),
    runs: plans.filter(isOk).map((p) => ({
      order: p.order.map((i) => common.hubs[i].id),
      t0: p.t0,
      st: p.st,
      label: p.label,
    })),
  });
  return `${location.origin}${location.pathname}#${fragment}`;
}

/** Copies a link to the given runs (by plan id, in order), for sharing. */
export function ShareLinkButton({ ids, title }: { ids: number[]; title: string }) {
  const common = useAppStore((s) => s.common);
  const plans = useAppStore((s) => s.plans);
  const [copied, setCopied] = useState(false);
  const runs = ids.map((id) => plans[id]).filter(isOk);

  const copy = async () => {
    if (!common || !runs.length) return;
    const url = shareUrl(common, runs);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard blocked: offer the link to copy by hand
      window.prompt("Copy this link:", url);
    }
  };

  return (
    <Button variant="ghost" disabled={!common || !runs.length} title={title} onClick={copy}>
      {copied ? "Link copied" : "Copy link"}
    </Button>
  );
}
