// Owns the search Web Workers. A search is split across a small pool of workers, each searching
// from its share of the start hubs for the whole budget, and their results are merged. Stopping
// a search terminates the pool; the next search starts fresh workers (and re-sends the profiles).
import {
  splitStartHubs,
  type ProfileTable,
  type SearchProgress,
  type TourCandidate,
  type TourOptions,
} from "@metro-madness/router";
import type { SearchRequest, WorkerMessage } from "./protocol.ts";

/**
 * Most workers to run at once. Each keeps its own copy of the day's profiles (about 18 MB for
 * Metro), so this bounds memory as well as CPU.
 */
const MAX_WORKERS = 6;
/** Combined progress is reported at most this often. */
const PROGRESS_INTERVAL_MS = 200;

interface PoolWorker {
  worker: Worker;
  /** The day whose profiles this worker holds, if any. */
  dayKey: string | null;
}

let pool: PoolWorker[] = [];
/** Increments with every search, so messages from a superseded search are ignored. */
let searchId = 0;

export interface SearchHandlers {
  onProgress: (progress: SearchProgress) => void;
  onDone: (candidates: TourCandidate[]) => void;
  onError: (message: string) => void;
}

/** Leave a core for the page itself. */
function workerCount(): number {
  const cores = navigator.hardwareConcurrency || 2;
  return Math.max(1, Math.min(MAX_WORKERS, cores - 1));
}

export function startSearch(
  dayKey: string,
  profiles: ProfileTable,
  options: TourOptions,
  budgetMs: number,
  handlers: SearchHandlers,
): void {
  const id = ++searchId;
  const groups = splitStartHubs(options, workerCount());
  while (pool.length < groups.length) {
    pool.push({
      worker: new Worker(new URL("./search.worker.ts", import.meta.url), { type: "module" }),
      dayKey: null,
    });
  }

  const progress: SearchProgress[] = groups.map(() => ({ fraction: 0, best: null }));
  const results: (TourCandidate[] | null)[] = groups.map(() => null);
  let lastProgressAt = 0;

  groups.forEach((onlyStartHubs, index) => {
    const slot = pool[index];
    const request: SearchRequest = { dayKey, options, budgetMs, onlyStartHubs };
    if (slot.dayKey !== dayKey) {
      request.profiles = profiles;
      slot.dayKey = dayKey;
    }
    // Assigned rather than added: each search replaces the previous search's handlers.
    // oxlint-disable-next-line unicorn/prefer-add-event-listener
    slot.worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      if (id !== searchId) return;
      const message = event.data;
      if (message.type === "progress") {
        progress[index] = message.progress;
        const now = Date.now();
        if (now - lastProgressAt < PROGRESS_INTERVAL_MS) return;
        lastProgressAt = now;
        handlers.onProgress(combineProgress(progress));
        return;
      }
      results[index] = message.candidates;
      progress[index] = { ...progress[index], fraction: 1 };
      if (results.every((part) => part !== null)) {
        // Each worker searched different starts, so this is one result per start, best first.
        handlers.onDone(results.flat().sort((first, second) => first.cost - second.cost));
      }
    };
    // oxlint-disable-next-line unicorn/prefer-add-event-listener
    slot.worker.onerror = (event) => {
      if (id !== searchId) return;
      cancelSearch();
      handlers.onError(event.message || "A search worker crashed.");
    };
    slot.worker.postMessage(request);
  });
}

/** Average progress across workers, with the best tour any of them has found. */
function combineProgress(parts: SearchProgress[]): SearchProgress {
  let best: SearchProgress["best"] = null;
  let fraction = 0;
  for (const part of parts) {
    fraction += part.fraction / parts.length;
    if (part.best && (!best || part.best.cost < best.cost)) best = part.best;
  }
  return { fraction, best };
}

export function cancelSearch(): void {
  searchId++;
  for (const slot of pool) slot.worker.terminate();
  pool = [];
}
