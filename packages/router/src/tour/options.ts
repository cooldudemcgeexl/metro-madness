/**
 * What the tour is optimizing:
 * - "finish": leave at the earliest start and finish as early as possible.
 * - "elapsed": minimize time from first departure to finish, trying later start times.
 */
export type TourObjective = "finish" | "elapsed";

/** Fully resolved search settings. Build them with {@link createTourOptions}. */
export interface TourOptions {
  /** Hubs the tour must visit. */
  requiredHubs: number[];
  /** The same hubs as `requiredHubs`, for fast membership tests. */
  requiredSet: ReadonlySet<number>;
  /** Hubs the tour may start from. Empty lets the search choose any required hub. */
  startHubs: readonly number[];
  /**
   * Hubs the tour may finish at. Empty means "wherever the last required hub is". When set, a
   * tour order always ends with its finish hub, which is one of these.
   */
  finishHubs: readonly number[];
  /** The same hubs as `finishHubs`, for fast membership tests. */
  finishSet: ReadonlySet<number>;
  /** Minutes to allow at a hub before boarding the next journey (not applied at the start). */
  transferBufferMinutes: number;
  /** Whether riding through a hub without getting off counts as visiting it. */
  passThroughCounts: boolean;
  /** Longest hub-to-hub walk allowed as a stage, minutes. 0 disables walking stages. */
  maxWalkMinutes: number;
  objective: TourObjective;
  /** Earliest moment the tour may start, minutes after midnight. */
  earliestStart: number;
  /** For the "elapsed" objective: how far after `earliestStart` to try departing, minutes. */
  startWindowMinutes: number;
  /**
   * Beam search: minutes of "credit" per covered hub when ranking partial tours, so a partial
   * tour that covers more hubs can outrank one that is a little earlier but covers fewer.
   */
  coverageReward: number;
}

export interface TourOptionsInput {
  requiredHubs: number[];
  /** Hubs the tour may start from; omitted or empty lets the search choose. Hubs that aren't
   * required are ignored. */
  startHubs?: readonly number[] | null;
  /** Hubs the tour may finish at; omitted or empty for anywhere. Hubs that aren't required are
   * ignored. */
  finishHubs?: readonly number[] | null;
  transferBufferMinutes?: number;
  passThroughCounts?: boolean;
  maxWalkMinutes?: number;
  objective?: TourObjective;
  earliestStart: number;
  startWindowMinutes?: number;
  coverageReward?: number;
}

export const DEFAULT_START_WINDOW_MINUTES = 180;
/** Tuned on Metro St. Louis: a lower reward works when ride-throughs cover hubs for free. */
export const DEFAULT_COVERAGE_REWARD_WITH_PASS_THROUGH = 7;
export const DEFAULT_COVERAGE_REWARD_WITHOUT_PASS_THROUGH = 11;

/** Fill in defaults and derive the hub sets the search works with. */
export function createTourOptions(input: TourOptionsInput): TourOptions {
  const requiredHubs = [...input.requiredHubs];
  const requiredSet = new Set(requiredHubs);
  const onlyRequired = (hubs: readonly number[] | null | undefined) => [
    ...new Set((hubs ?? []).filter((hub) => requiredSet.has(hub))),
  ];
  const startHubs = onlyRequired(input.startHubs);
  const finishHubs = onlyRequired(input.finishHubs);
  const passThroughCounts = input.passThroughCounts ?? true;

  return {
    requiredHubs,
    requiredSet,
    startHubs,
    finishHubs,
    finishSet: new Set(finishHubs),
    transferBufferMinutes: input.transferBufferMinutes ?? 0,
    passThroughCounts,
    maxWalkMinutes: input.maxWalkMinutes ?? 0,
    objective: input.objective ?? "finish",
    earliestStart: input.earliestStart,
    startWindowMinutes: input.startWindowMinutes ?? DEFAULT_START_WINDOW_MINUTES,
    coverageReward:
      input.coverageReward ??
      (passThroughCounts
        ? DEFAULT_COVERAGE_REWARD_WITH_PASS_THROUGH
        : DEFAULT_COVERAGE_REWARD_WITHOUT_PASS_THROUGH),
  };
}

/** Whether tours must end at one of `finishHubs` (the last hub of an order is then the finish). */
export function hasFixedFinish(options: TourOptions): boolean {
  return options.finishHubs.length > 0;
}

/** The finish hub of `order`, or -1 if the tour may finish anywhere. */
export function finishHubOf(options: TourOptions, order: readonly number[]): number {
  return hasFixedFinish(options) ? order[order.length - 1] : -1;
}

/**
 * Finish hubs a tour starting at `startHub` may end at: the finish candidates other than the
 * start, or the start itself (a round trip) if it is the only candidate. Empty for "anywhere".
 */
export function finishHubsFor(options: TourOptions, startHub: number): number[] {
  const others = options.finishHubs.filter((hub) => hub !== startHub);
  return others.length > 0 ? others : [...options.finishHubs];
}

/** Positions in a tour order that the search may rearrange: everything but the start and finish. */
export function movableRange(
  options: TourOptions,
  orderLength: number,
): { first: number; end: number } {
  return { first: 1, end: orderLength - (hasFixedFinish(options) ? 1 : 0) };
}
