// The tour search: find the best tour order from every candidate start hub within a time budget.
//
//   Phase 1 (≤45% of the budget)  Beam search from each candidate start hub to each candidate
//                                 finish hub (and, for the "elapsed" objective, each start time
//                                 on a 30-minute grid).
//   Phase 2                       Local search on each start hub's best tour.
//   Phase 3 (until the deadline)  Iterated local search: kick one of the leading tours, polish it,
//                                 keep it if it beats that start hub's best.
//
// The search keeps the best tour per (start hub, finish hub) pair, so with several finish
// candidates a good tour to one finish isn't dropped for a slightly better one to another before
// it has been polished. The result is the best tour per start hub, ranked by cost.
// docs/algorithm.md explains each phase.

import type { ProfileTable } from "../dataset/profileTable.ts";
import { beamSearch } from "./beamSearch.ts";
import { systemClock, systemRandom, type Clock, type RandomSource } from "./environment.ts";
import { evaluateTour, type FeasibleTour, type TourEvaluation } from "./evaluate.ts";
import { localSearch } from "./localSearch.ts";
import {
  finishHubOf,
  finishHubsFor,
  hasFixedFinish,
  movableRange,
  type TourOptions,
} from "./options.ts";
import { perturb } from "./perturbation.ts";
import { bestDepartureTime } from "./startTime.ts";

export interface TourCandidate {
  startHub: number;
  order: number[];
  /** Time the order was evaluated from (the actual first departure may be later). */
  departAt: number;
  cost: number;
}

export interface SearchProgress {
  /** Rough fraction of the work done, 0..1. */
  fraction: number;
  /** Best tour found so far, if any. */
  best: { startTime: number; finishTime: number; cost: number } | null;
}

export interface SearchOptions {
  /** Wall-clock budget for the whole search, milliseconds. */
  budgetMs: number;
  /**
   * Search only from these of the candidate start hubs. Used to split one search across workers
   * (see {@link splitStartHubs}); each start's result is the same kind of result it would get in
   * a single search, and merging the parts' candidates by cost gives the overall ranking.
   */
  onlyStartHubs?: readonly number[];
  onProgress?: (progress: SearchProgress) => void;
  clock?: Clock;
  random?: RandomSource;
}

// Budget split and tuning constants (see docs/algorithm.md for the reasoning).
const BEAM_PHASE_SHARE = 0.45;
const BEAM_PROGRESS_SHARE = 0.4;
const POLISH_PROGRESS_SHARE = 0.6;
const BEAM_EVALUATION_BUDGET = 9000;
const MIN_BEAM_WIDTH = 40;
const MAX_BEAM_WIDTH = 400;
const BEAM_TOURS_KEPT = 25;
const START_TIME_GRID_MINUTES = 30;
/** Each kick-and-polish round gets at most this long. */
const ROUND_TIME_LIMIT_MS = 1500;
/** Kicks are applied to one of the top N tours... */
const LEADERS_CONSIDERED = 10;
/** ...picked with probability skewed towards the very best (higher = more skewed). */
const LEADER_BIAS_EXPONENT = 2.2;
const PROGRESS_EVERY_ROUNDS = 4;

/** Search for the best tour from every candidate start hub. Returns candidates best first. */
export function searchTours(
  table: ProfileTable,
  options: TourOptions,
  searchOptions: SearchOptions,
): TourCandidate[] {
  const search = new TourSearch(table, options, searchOptions);
  search.runBeamPhase();
  search.runPolishPhase();
  search.runKickPhase();
  const seenStarts = new Set<number>();
  const candidates: TourCandidate[] = [];
  for (const best of search.ranked()) {
    if (seenStarts.has(best.startHub)) continue;
    seenStarts.add(best.startHub);
    candidates.push({
      startHub: best.startHub,
      order: best.order,
      departAt: best.departAt,
      cost: best.evaluation.cost,
    });
  }
  return candidates;
}

/** The best tour found so far for one start hub and finish hub (-1 when the finish is free). */
interface BestForRun {
  startHub: number;
  finishHub: number;
  order: number[];
  departAt: number;
  evaluation: FeasibleTour;
}

class TourSearch {
  private readonly clock: Clock;
  private readonly random: RandomSource;
  private readonly startedAt: number;
  private readonly deadline: number;
  /** Keyed by {@link runKey}. */
  private readonly bestByRun = new Map<string, BestForRun>();

  constructor(
    private readonly table: ProfileTable,
    private readonly options: TourOptions,
    private readonly searchOptions: SearchOptions,
  ) {
    this.clock = searchOptions.clock ?? systemClock;
    this.random = searchOptions.random ?? systemRandom;
    this.startedAt = this.clock();
    this.deadline = this.startedAt + searchOptions.budgetMs;
  }

  /**
   * Phase 1: beam search from every start hub to every finish hub it may end at (and every start
   * time), keeping each start's best.
   */
  runBeamPhase(): void {
    const { table, options } = this;
    const startHubs = candidateStartHubs(options, this.searchOptions.onlyStartHubs);
    const departureTimes = candidateDepartureTimes(options);
    const finishesOf = (startHub: number) => {
      const finishes = finishHubsFor(options, startHub);
      return finishes.length > 0 ? finishes : [-1];
    };
    const finishesByStart = startHubs.map(finishesOf);
    // The width is sized for the whole search, not this part of it, so a search split across
    // workers builds the same beams as a single one and spends its extra time on later phases.
    const runs = candidateStartHubs(options).reduce(
      (sum, startHub) => sum + finishesOf(startHub).length,
      0,
    );
    const beamWidth = Math.max(
      MIN_BEAM_WIDTH,
      Math.min(MAX_BEAM_WIDTH, Math.round(BEAM_EVALUATION_BUDGET / (runs * departureTimes.length))),
    );
    const phaseMs = this.searchOptions.budgetMs * BEAM_PHASE_SHARE;

    for (const [startIndex, startHub] of startHubs.entries()) {
      // Each start gets at least one run, and may use time earlier starts left over, so a slow
      // start (say, with many finish candidates) can't crowd out the starts after it.
      const startDeadline = this.startedAt + (phaseMs * (startIndex + 1)) / startHubs.length;
      const runsFromStart = departureTimes.flatMap((departAt) =>
        finishesByStart[startIndex].map((finishHub) => ({ departAt, finishHub })),
      );
      for (const { departAt, finishHub } of runsFromStart) {
        const orders = beamSearch(table, options, startHub, finishHub, departAt, beamWidth);
        for (const order of orders.slice(0, BEAM_TOURS_KEPT)) {
          this.consider(startHub, order, departAt, evaluateTour(table, order, options, departAt));
        }
        if (this.clock() > startDeadline) break;
      }
      this.reportProgress((BEAM_PROGRESS_SHARE * (startIndex + 1)) / startHubs.length);
    }
  }

  /** Phase 2: local search on every start (and finish) hub's best tour, then re-time it. */
  runPolishPhase(): void {
    const { table, options } = this;
    for (const best of this.ranked()) {
      if (this.clock() > this.deadline) break;
      const polished = localSearch(
        table,
        options,
        best.order,
        best.departAt,
        this.deadline,
        this.clock,
      );
      const timed = bestDepartureTime(table, options, polished.order);
      this.consider(best.startHub, polished.order, timed.departAt, timed.evaluation);
    }
    this.reportProgress(POLISH_PROGRESS_SHARE);
  }

  /** Phase 3: until the deadline, kick a leading tour and polish it again. */
  runKickPhase(): void {
    const { table, options } = this;
    const elapsedObjective = options.objective === "elapsed";
    let round = 0;
    while (this.clock() < this.deadline) {
      const leaders = this.ranked();
      if (leaders.length === 0) break;
      const leader = this.pickLeader(leaders);

      const range = movableRange(options, leader.order.length);
      const fixedTail = hasFixedFinish(options) ? 1 : 0;
      const kicked = perturb(leader.order, range, fixedTail, this.random);

      const departAt = elapsedObjective ? leader.departAt : options.earliestStart;
      const roundDeadline = Math.min(this.deadline, this.clock() + ROUND_TIME_LIMIT_MS);
      const polished = localSearch(table, options, kicked, departAt, roundDeadline, this.clock);
      const timed = elapsedObjective
        ? bestDepartureTime(table, options, polished.order)
        : { departAt, evaluation: polished.evaluation };
      this.consider(leader.startHub, polished.order, timed.departAt, timed.evaluation);

      round++;
      if (round % PROGRESS_EVERY_ROUNDS === 0) {
        const timeShare = (this.clock() - this.startedAt) / this.searchOptions.budgetMs;
        this.reportProgress(POLISH_PROGRESS_SHARE + (1 - POLISH_PROGRESS_SHARE) * timeShare);
      }
    }
  }

  /** The best tour of every (start, finish) pair, best first. */
  ranked(): BestForRun[] {
    return [...this.bestByRun.values()].sort(
      (first, second) => first.evaluation.cost - second.evaluation.cost,
    );
  }

  /**
   * Keep `order` if it is feasible and beats the best tour so far from `startHub` to the same
   * finish hub.
   */
  private consider(
    startHub: number,
    order: number[],
    departAt: number,
    evaluation: TourEvaluation,
  ): void {
    if (!evaluation.feasible) return;
    const finishHub = finishHubOf(this.options, order);
    const key = runKey(startHub, finishHub);
    const incumbent = this.bestByRun.get(key);
    if (!incumbent || evaluation.cost < incumbent.evaluation.cost) {
      this.bestByRun.set(key, { startHub, finishHub, order, departAt, evaluation });
    }
  }

  /** One of the top tours, chosen at random with a strong bias towards the best. */
  private pickLeader(leaders: BestForRun[]): BestForRun {
    const pool = Math.min(leaders.length, LEADERS_CONSIDERED);
    const index = Math.floor(Math.pow(this.random(), LEADER_BIAS_EXPONENT) * pool);
    return leaders[Math.min(leaders.length - 1, index)];
  }

  private reportProgress(fraction: number): void {
    const onProgress = this.searchOptions.onProgress;
    if (!onProgress) return;
    let best: FeasibleTour | null = null;
    for (const candidate of this.bestByRun.values()) {
      if (!best || candidate.evaluation.cost < best.cost) best = candidate.evaluation;
    }
    onProgress({
      fraction,
      best: best && { startTime: best.startTime, finishTime: best.finishTime, cost: best.cost },
    });
  }
}

const runKey = (startHub: number, finishHub: number) => `${startHub}>${finishHub}`;

/**
 * The chosen start hubs, or else every required hub except one that is the only finish candidate
 * (a free start never makes a round trip, unless there is just one hub). With `only`, just those
 * of them.
 */
export function candidateStartHubs(options: TourOptions, only?: readonly number[]): number[] {
  let starts: number[];
  if (options.startHubs.length > 0) starts = [...options.startHubs];
  else {
    const [onlyFinish] = options.finishHubs.length === 1 ? options.finishHubs : [-1];
    starts = options.requiredHubs.filter(
      (hub) => hub !== onlyFinish || options.requiredHubs.length === 1,
    );
  }
  if (!only) return starts;
  const wanted = new Set(only);
  return starts.filter((hub) => wanted.has(hub));
}

/**
 * Split the candidate start hubs into at most `parts` non-empty groups of near-equal size, for
 * running one search as several in parallel (pass each group as `onlyStartHubs`). Starts are
 * dealt out in turn so neighbouring hubs, which tend to cost the same to search, spread evenly.
 */
export function splitStartHubs(options: TourOptions, parts: number): number[][] {
  const starts = candidateStartHubs(options);
  const groups: number[][] = Array.from(
    { length: Math.max(1, Math.min(parts, starts.length)) },
    () => [],
  );
  starts.forEach((hub, index) => groups[index % groups.length].push(hub));
  return groups;
}

/** The earliest start, or for "elapsed" every 30 minutes across the start window. */
function candidateDepartureTimes(options: TourOptions): number[] {
  if (options.objective !== "elapsed") return [options.earliestStart];
  const times: number[] = [];
  const latest = options.earliestStart + options.startWindowMinutes;
  for (let time = options.earliestStart; time <= latest; time += START_TIME_GRID_MINUTES)
    times.push(time);
  return times;
}
