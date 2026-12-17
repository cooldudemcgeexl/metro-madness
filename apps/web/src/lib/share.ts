// Share links: runs carried in the URL's fragment, so they never reach a server. A run is its
// order of centers, its departure time and its settings; the itinerary is rebuilt on opening.
//
// Links are written in the compact form (version 2) and fall back to the readable one (version 1)
// if a run names a center or day the compact form has no code for. Both are read.
//
// Version 2:  #2.<timetable>.<run>.<run>…
//   timetable  its download date, as days since 2020-01-01 in base 36
//   run        fields joined by "~"; an empty field means the default:
//              departure (minutes after midnight, base 36)
//              flags: day × 4 + 2 if least time on the clock + 1 if ride-throughs count (base 36)
//              earliest start (minutes, base 36)   change buffer (min)   walk limit (min)
//              start candidates   finish candidates   (one character per center, HUB_CODES)
//              centers (a bit per center, 6 to a character; empty = the official ones)
//              order (one character per center)    label (URI-escaped; may be absent)
//   The search budget isn't carried: it is how long the opener is willing to wait, not a rule.
//
// Version 1:  #v=1&feed=20261215&run=480,sun,0800,3,f,1,0,30000,CWE,,*,CWE.UMS.RRD…,
//   Each run's fields, comma-separated: departure (minutes after midnight), day, earliest start
//   (HHMM), change buffer, objective (f/e), ride-throughs count (1/0), walk minutes, search budget
//   (ms), start candidates, finish candidates, centers (* = the official ones), order, label.
//   Lists of center ids are dot-separated.
import type { Common } from "../data/types.ts";
import { DEFAULT_SETTINGS, sanitizeSettings, type Settings } from "./plan.ts";

export interface SharedRun {
  /** Center ids, in visiting order. */
  order: string[];
  t0: number;
  st: Settings;
  label: string | null;
}

export interface Shared {
  /** The timetable the link was made on: its download date, YYYYMMDD. */
  feed: string;
  runs: SharedRun[];
}

/** The id of the timetable a link is made on. */
export const feedId = (common: Common) => common.feed.downloaded.replaceAll("-", "");

/** The fragment (without "#") for these runs: compact if it can be, else readable. */
export function encodeShare(shared: Shared): string {
  return encodeV2(shared) ?? encodeV1(shared);
}

/** Runs from a URL fragment, or null if it isn't a share link. Runs that don't parse are left out. */
export function decodeShare(hash: string): Shared | null {
  const fragment = hash.replace(/^#/, "");
  const shared = fragment.startsWith("2.") ? decodeV2(fragment) : decodeV1(fragment);
  return shared?.runs.length ? shared : null;
}

/** "20261215" as "12/15/2026", for messages. */
export function feedDate(feed: string): string {
  return /^\d{8}$/.test(feed) ? `${feed.slice(4, 6)}/${feed.slice(6)}/${feed.slice(0, 4)}` : feed;
}

// ---- version 2 -------------------------------------------------------------------------------

/** Characters that need no escaping in a URL fragment, one per code. */
const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_";

/**
 * Each center's one-character code is its position here. Add new centers at the end, and never
 * reorder or remove one, or links already shared will name the wrong centers. A center missing
 * from this list still shares, in the longer version 1 form. Room for 64.
 */
const HUB_CODES = [
  "BAL", "BRW", "CAT", "CWE", "CIV", "CLA", "DEL", "FPD", "HGR", "MPW",
  "NBR", "NCO", "NHA", "RHT", "RIV", "RRD", "SHR", "WEL", "GRD", "UMS",
  "LRH", "LT1", "LT2", "UMN", "SKN", "UCB", "FOR", "SUN", "CTX", "UNS",
  "STD", "8PN", "CNV", "LCL", "5MO", "BEL", "COL", "EMP", "FVH", "JJK",
  "MEM", "SHS", "SWA", "WPK", "ERF", "MAA",
]; // prettier-ignore

/** Service days, by position in the flags. Append only, as HUB_CODES. */
const DAYS = ["wk", "sat", "sun"];

const codeOf = new Map(HUB_CODES.map((id, i) => [id, ALPHABET[i]]));
const idOf = new Map(HUB_CODES.map((id, i) => [ALPHABET[i], id]));

/** Center ids as codes, or null if one has no code. */
function toCodes(ids: readonly string[]): string | null {
  let out = "";
  for (const id of ids) {
    const c = codeOf.get(id);
    if (!c) return null;
    out += c;
  }
  return out;
}

function fromCodes(s: string): string[] | null {
  const ids: string[] = [];
  for (const c of s) {
    const id = idOf.get(c);
    if (!id) return null;
    ids.push(id);
  }
  return ids;
}

/** A set of centers as bits, six to a character, trailing empty characters dropped. */
function toBits(ids: readonly string[]): string | null {
  const groups = Array.from({ length: Math.ceil(HUB_CODES.length / 6) }, () => 0);
  for (const id of ids) {
    const i = HUB_CODES.indexOf(id);
    if (i < 0) return null;
    groups[Math.floor(i / 6)] |= 1 << (i % 6);
  }
  while (groups.length > 1 && groups[groups.length - 1] === 0) groups.pop();
  return groups.map((g) => ALPHABET[g]).join("");
}

function fromBits(s: string): string[] | null {
  const ids: string[] = [];
  for (let k = 0; k < s.length; k++) {
    const g = ALPHABET.indexOf(s[k]);
    if (g < 0) return null;
    for (let j = 0; j < 6; j++) {
      if (!(g & (1 << j))) continue;
      const id = HUB_CODES[k * 6 + j];
      if (!id) return null;
      ids.push(id);
    }
  }
  return ids;
}

const b36 = (n: number) => Math.round(n).toString(36);
const fromB36 = (s: string) => (/^[0-9a-z]+$/.test(s) ? Number.parseInt(s, 36) : undefined);

const EPOCH = Date.UTC(2020, 0, 1);
const DAY_MS = 86_400_000;

function feedToB36(feed: string): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(feed);
  if (!m) return null;
  const days = (Date.UTC(+m[1], +m[2] - 1, +m[3]) - EPOCH) / DAY_MS;
  return days >= 0 ? b36(days) : null;
}

function feedFromB36(s: string): string {
  const days = fromB36(s);
  if (days === undefined) return "";
  return new Date(EPOCH + days * DAY_MS).toISOString().slice(0, 10).replaceAll("-", "");
}

const toMinutes = (hhmm: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  return m ? +m[1] * 60 + +m[2] : undefined;
};
const fromMinutes = (min: number) =>
  `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

// A label is URI-escaped, plus the two characters this form uses as separators.
const escapeLabel = (s: string) =>
  encodeURIComponent(s).replaceAll(".", "%2E").replaceAll("~", "%7E");

function encodeRunV2(run: SharedRun): string | null {
  const { st } = run;
  const day = DAYS.indexOf(st.day);
  const start = toMinutes(st.start);
  const starts = toCodes(st.startHubs);
  const ends = toCodes(st.endHubs);
  const centers = st.centers ? toBits(st.centers) : "";
  const order = toCodes(run.order);
  if (day < 0 || start === undefined || starts === null || ends === null) return null;
  if (centers === null || order === null || !order) return null;
  const fields = [
    b36(run.t0),
    b36(day * 4 + (st.objective === "elapsed" ? 2 : 0) + (st.pass ? 1 : 0)),
    st.start === DEFAULT_SETTINGS.start ? "" : b36(start),
    st.dwell === DEFAULT_SETTINGS.dwell ? "" : b36(st.dwell),
    st.walk === DEFAULT_SETTINGS.walk ? "" : b36(st.walk),
    starts,
    ends,
    centers,
    order,
  ];
  if (run.label) fields.push(escapeLabel(run.label));
  return fields.join("~");
}

function encodeV2(shared: Shared): string | null {
  const feed = feedToB36(shared.feed);
  const runs = shared.runs.map(encodeRunV2);
  if (feed === null || runs.some((r) => r === null)) return null;
  return ["2", feed, ...runs].join(".");
}

function decodeRunV2(s: string): SharedRun | null {
  const f = s.split("~");
  if (f.length < 9) return null;
  const [t0, flags, start, dwell, walk, starts, ends, centers, order] = f;
  const departAt = fromB36(t0);
  const bits = fromB36(flags);
  if (departAt === undefined || bits === undefined) return null;
  const day = DAYS[bits >> 2];
  const startAt = start ? fromB36(start) : undefined;
  const startHubs = fromCodes(starts);
  const endHubs = fromCodes(ends);
  const chosen = centers ? fromBits(centers) : null;
  const visits = fromCodes(order);
  if (!day || startHubs === null || endHubs === null || visits === null || !visits.length)
    return null;
  if (centers && chosen === null) return null;
  const st = sanitizeSettings({
    day,
    start: startAt !== undefined && startAt < 24 * 60 ? fromMinutes(startAt) : undefined,
    dwell: dwell ? fromB36(dwell) : undefined,
    walk: walk ? fromB36(walk) : undefined,
    objective: bits & 2 ? "elapsed" : "finish",
    pass: !!(bits & 1),
    startHubs,
    endHubs,
    centers: chosen,
  });
  return { order: visits, t0: departAt, st, label: decodeLabel(f.slice(9).join("~")) };
}

function decodeV2(fragment: string): Shared {
  const [, feed = "", ...runs] = fragment.split(".");
  return {
    feed: feedFromB36(feed),
    runs: runs.map(decodeRunV2).filter((r): r is SharedRun => r !== null),
  };
}

// ---- version 1 -------------------------------------------------------------------------------

const ids = (list: readonly string[]) => list.join(".");
const parseIds = (s: string) => (s ? s.split(".").filter(Boolean) : []);

// A number that doesn't parse is left out, so the setting falls back to its default.
const num = (v: string) => (/^\d+$/.test(v) ? Number(v) : undefined);

function decodeLabel(label: string): string | null {
  try {
    return label ? decodeURIComponent(label) : null;
  } catch {
    return null; // a mangled label: drop it, keep the run
  }
}

function encodeRunV1(run: SharedRun): string {
  const { st } = run;
  return [
    Math.round(run.t0),
    st.day,
    st.start.replace(":", ""),
    st.dwell,
    st.objective === "elapsed" ? "e" : "f",
    st.pass ? 1 : 0,
    st.walk,
    st.budget,
    ids(st.startHubs),
    ids(st.endHubs),
    st.centers ? ids(st.centers) : "*",
    ids(run.order),
    run.label ? encodeURIComponent(run.label) : "",
  ].join(",");
}

function decodeRunV1(s: string): SharedRun | null {
  const f = s.split(",");
  if (f.length < 12) return null;
  const [
    t0,
    day,
    start,
    dwell,
    objective,
    pass,
    walk,
    budget,
    starts,
    ends,
    centers,
    order,
    label,
  ] = f;
  const departAt = num(t0);
  if (departAt === undefined || !/^\d{4}$/.test(start)) return null;
  const st = sanitizeSettings({
    day,
    start: `${start.slice(0, 2)}:${start.slice(2)}`,
    dwell: num(dwell),
    objective: objective === "e" ? "elapsed" : "finish",
    pass: pass === "1",
    walk: num(walk),
    budget: num(budget),
    startHubs: parseIds(starts),
    endHubs: parseIds(ends),
    centers: centers === "*" ? null : parseIds(centers),
  });
  const visits = parseIds(order);
  if (!visits.length) return null;
  return { order: visits, t0: departAt, st, label: decodeLabel(label ?? "") };
}

function encodeV1(shared: Shared): string {
  return ["v=1", `feed=${shared.feed}`, ...shared.runs.map((r) => `run=${encodeRunV1(r)}`)].join(
    "&",
  );
}

function decodeV1(fragment: string): Shared | null {
  const params = fragment.split("&");
  const get = (key: string) =>
    params.filter((p) => p.startsWith(`${key}=`)).map((p) => p.slice(key.length + 1));
  if (get("v")[0] !== "1") return null;
  return {
    feed: get("feed")[0] ?? "",
    runs: get("run")
      .map(decodeRunV1)
      .filter((r): r is SharedRun => r !== null),
  };
}
