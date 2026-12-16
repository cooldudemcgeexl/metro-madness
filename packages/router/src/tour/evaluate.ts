// Timing a tour.
//
// A tour is described by an *order*: a permutation of the required hubs, starting at the start
// hub and, if the finish is fixed, ending at its finish hub (one of the finish candidates).
// Evaluating it walks the order from the start, taking the earliest journey to each next hub. Hubs
// that were already covered on the way (because an earlier journey stopped at or rode through
// them) are skipped, and the walk stops as soon as every required hub but the finish is covered;
// then it travels to the finish. So the order is a *priority list*, not a literal
// itinerary: the same order can produce fewer stages than it has hubs.

import {
  createArrivalLookup,
  earliestArrival,
  type ProfileTable,
} from "../dataset/profileTable.ts";
import { finishHubOf, type TourOptions } from "./options.ts";

/** One journey of a timed tour, from one hub to the next. */
export interface TourStage {
  fromHub: number;
  toHub: number;
  /** Profile entry used, or WALK_ENTRY (-1) for a hub-to-hub walk. */
  entry: number;
  departure: number;
  arrival: number;
  /** When the traveller was ready to leave `fromHub` (arrival plus transfer buffer). */
  readyAt: number;
}

export interface FeasibleTour {
  feasible: true;
  /** Departure of the first journey. */
  startTime: number;
  finishTime: number;
  legCount: number;
  /** What the search minimizes: the objective in minutes × 1000 + legs (fewer vehicles break ties). */
  cost: number;
  /** Empty unless evaluated with `withStages`. */
  stages: TourStage[];
}

export interface InfeasibleTour {
  feasible: false;
  cost: number;
  finishTime: number;
}

export type TourEvaluation = FeasibleTour | InfeasibleTour;

export interface EvaluateOptions {
  /** Record each stage (needed to show the tour; skipped in the search for speed). */
  withStages?: boolean;
  /** For delay analysis: arrive `delayMinutes` late at the end of stage `delayAfterStage`. */
  delayAfterStage?: number;
  delayMinutes?: number;
}

/** Weight of minutes against legs in a tour's cost. */
export const MINUTES_COST_WEIGHT = 1000;

const INFEASIBLE: InfeasibleTour = Object.freeze({
  feasible: false,
  cost: Infinity,
  finishTime: Infinity,
});
const NO_STAGES: TourStage[] = [];

/** Time a tour order departing no earlier than `departAt`. */
export function evaluateTour(
  table: ProfileTable,
  order: number[],
  options: TourOptions,
  departAt: number,
  evaluateOptions: EvaluateOptions = {},
): TourEvaluation {
  const finishHub = finishHubOf(options, order);
  if (finishHub >= 0 && !options.finishSet.has(finishHub)) return INFEASIBLE;
  const tour = new TourInProgress(table, order[0], finishHub, departAt, options, evaluateOptions);

  for (let position = 1; position < order.length; position++) {
    if (tour.coveredAll()) break;
    const hub = order[position];
    if (hub === finishHub || tour.hasCovered(hub)) continue;
    if (!tour.travelTo(hub)) return INFEASIBLE;
  }
  if (!tour.coveredAll()) return INFEASIBLE;

  if (finishHub >= 0 && tour.currentHub !== finishHub && !tour.travelTo(finishHub)) {
    return INFEASIBLE;
  }
  return tour.result();
}

// Which hubs the tour being timed has covered. Evaluation is the search's innermost loop and a
// Set per tour was a quarter of its time, so instead every evaluation shares one array and gets a
// fresh stamp: hub h is covered iff coveredStamps[h] equals the current stamp. Starting a tour is
// then O(1), with no clearing. Evaluations never overlap (they are synchronous and not nested).
let coveredStamps = new Uint32Array(0);
let lastStamp = 0;
const MAX_STAMP = 0xffffffff;

/** A stamp no hub carries yet, growing the array to `hubCount` if needed. */
function nextCoverageStamp(hubCount: number): number {
  if (coveredStamps.length < hubCount) {
    coveredStamps = new Uint32Array(hubCount);
    lastStamp = 0;
  }
  if (lastStamp === MAX_STAMP) {
    coveredStamps.fill(0);
    lastStamp = 0;
  }
  return ++lastStamp;
}

/** The mutable state of a tour while it is being timed. */
class TourInProgress {
  currentHub: number;
  private time: number;
  /** This tour's mark in {@link coveredStamps}: a hub is covered when its stamp equals it. */
  private readonly stamp: number;
  /** How many required hubs other than the finish hub are covered. */
  private coveredTargets = 0;
  /** How many hubs must be covered before heading to the finish: every required hub but it. */
  private readonly targetCount: number;
  private startTime = -1;
  private legCount = 0;
  private stageCount = 0;
  private readonly stages: TourStage[];
  private readonly lookup = createArrivalLookup();

  constructor(
    private readonly table: ProfileTable,
    startHub: number,
    /** The hub the tour must end at (covered by arriving there last), or -1 for anywhere. */
    private readonly finishHub: number,
    private readonly departAt: number,
    private readonly options: TourOptions,
    private readonly evaluateOptions: EvaluateOptions,
  ) {
    this.targetCount = options.requiredSet.size - (finishHub >= 0 ? 1 : 0);
    this.stamp = nextCoverageStamp(table.hubCount);
    this.currentHub = startHub;
    this.time = departAt;
    this.cover(startHub);
    this.stages = evaluateOptions.withStages ? [] : NO_STAGES;
  }

  coveredAll(): boolean {
    return this.coveredTargets === this.targetCount;
  }

  hasCovered(hub: number): boolean {
    return coveredStamps[hub] === this.stamp;
  }

  private cover(hub: number): void {
    if (coveredStamps[hub] === this.stamp) return;
    coveredStamps[hub] = this.stamp;
    if (hub !== this.finishHub && this.options.requiredSet.has(hub)) this.coveredTargets++;
  }

  /** Take the earliest journey to `hub`. Returns false if it can't be reached that day. */
  travelTo(hub: number): boolean {
    const { options, lookup } = this;
    // No transfer buffer before the very first departure.
    const readyAt = this.stageCount === 0 ? this.time : this.time + options.transferBufferMinutes;
    const arrival = earliestArrival(
      this.table,
      this.currentHub,
      hub,
      readyAt,
      options.maxWalkMinutes,
      lookup,
    );
    if (arrival === Infinity) return false;

    if (this.stageCount === 0) this.startTime = lookup.departure;
    if (this.evaluateOptions.withStages) {
      this.stages.push({
        fromHub: this.currentHub,
        toHub: hub,
        entry: lookup.entry,
        departure: lookup.departure,
        arrival,
        readyAt,
      });
    }
    this.legCount += lookup.legCount;
    if (options.passThroughCounts) {
      for (const touched of lookup.touchedHubs) this.cover(touched);
    }
    this.cover(hub);
    this.time = arrival;
    this.currentHub = hub;
    if (this.stageCount === this.evaluateOptions.delayAfterStage) {
      this.time += this.evaluateOptions.delayMinutes ?? 0;
    }
    this.stageCount++;
    return true;
  }

  result(): FeasibleTour {
    const startTime = this.startTime < 0 ? this.departAt : this.startTime;
    const objectiveMinutes =
      this.options.objective === "elapsed" ? this.time - startTime : this.time;
    return {
      feasible: true,
      finishTime: this.time,
      startTime,
      legCount: this.legCount,
      cost: objectiveMinutes * MINUTES_COST_WEIGHT + this.legCount,
      stages: this.stages,
    };
  }
}
