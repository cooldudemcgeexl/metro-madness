// Build the Metro St. Louis dataset served by the app.
//
// Usage: pnpm data:build [gtfsDirectory=data/gtfs_raw] [outputDirectory=public/data]
//
// Everything Metro-specific lives here; the algorithm is in @metro-madness/router.
import fs from "node:fs";
import path from "node:path";
import {
  buildDataset,
  readGtfsFeed,
  servicePeriod,
  typicalServiceDate,
  type GtfsFeed,
  type ServiceDayDefinition,
} from "@metro-madness/router/build";
import type { MetroHubAttributes } from "../src/data/types.ts";
import { HUBS } from "./hubs.ts";
import { readFeedRecord } from "./feedRecord.ts";

/** St. Louis, for flat-earth geometry approximations. */
const REFERENCE_LATITUDE = 38.6;

const gtfsDirectory = path.resolve(process.argv[2] ?? "data/gtfs_raw");
const outputDirectory = path.resolve(process.argv[3] ?? "public/data");

/** When data/gtfs_raw was downloaded, from data/feed.json (written by `pnpm data:update`). */
const feedDownloadedOn = readFeedRecord()?.downloadedOn ?? new Date().toISOString().slice(0, 10);

/**
 * One sample date per service pattern: the feed's typical weekday, Saturday and Sunday on or after
 * the download date, so holidays and short temporary schedules are skipped.
 */
function sampleDays(feed: GtfsFeed, from: string): ServiceDayDefinition[] {
  const patterns = [
    { key: "wk", label: "Weekday", daysOfWeek: [1, 2, 3, 4, 5] },
    { key: "sat", label: "Saturday", daysOfWeek: [6] },
    { key: "sun", label: "Sunday", daysOfWeek: [0] },
  ];
  return patterns.map(({ key, label, daysOfWeek }) => {
    const date = typicalServiceDate(feed, daysOfWeek, from);
    if (!date) throw new Error(`The feed has no ${label.toLowerCase()} service`);
    return { key, label, date };
  });
}

/**
 * MetroBus Illinois routes reuse the short names 1–23 of Missouri routes, so the app prefixes
 * their names with "IL". Route ids change between feeds, so they are found by what they serve: a
 * bus route that stops at Illinois hubs and at no Missouri hub. (Location alone is unreliable:
 * Sauget and Cahokia Heights routes run right along the river.)
 */
const GTFS_ROUTE_TYPE_BUS = 3;
function illinoisBusRoutes(feed: GtfsFeed): Map<string, string> {
  const stateOfStop = new Map(HUBS.flatMap((hub) => hub.stops.map((stop) => [stop, hub.state])));
  const routeOfTrip = new Map(feed.trips.map((trip) => [trip.trip_id, trip.route_id]));
  const statesOfRoute = new Map<string, Set<string>>();
  for (const stopTime of feed.stopTimes) {
    const state = stateOfStop.get(stopTime.stop_id);
    const route = routeOfTrip.get(stopTime.trip_id);
    if (state === undefined || route === undefined) continue;
    const states = statesOfRoute.get(route) ?? new Set<string>();
    states.add(state);
    statesOfRoute.set(route, states);
  }
  const routes = new Map(
    feed.routes
      .filter((route) => Number(route.route_type) === GTFS_ROUTE_TYPE_BUS)
      .filter((route) => {
        const states = statesOfRoute.get(route.route_id);
        return states?.has("IL") && !states.has("MO");
      })
      .map((route) => [route.route_id, route.route_short_name]),
  );
  if (routes.size === 0) throw new Error("Found no MetroBus Illinois routes; check the feed");
  return routes;
}

const feed = readGtfsFeed((fileName) => {
  const file = path.join(gtfsDirectory, fileName);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined;
});

const period = servicePeriod(feed);
const days = sampleDays(feed, feedDownloadedOn.replaceAll("-", ""));
const illinoisRoutes = illinoisBusRoutes(feed);
console.log(`Feed downloaded ${feedDownloadedOn}, service ${period.start}–${period.end}`);
console.log(`Sample days: ${days.map((day) => `${day.label} ${day.date}`).join(", ")}`);
console.log(`Illinois bus routes: ${[...illinoisRoutes.values()].join(", ")}`);

console.time("build");
const dataset = buildDataset(feed, {
  hubs: HUBS.map(({ id, name, state, official, station, stops }) => ({
    id,
    name,
    stopIds: stops,
    attributes: {
      state,
      official,
      kind: station ? "station" : "transit-center",
    } satisfies MetroHubAttributes,
  })),
  days,
  downloadedOn: feedDownloadedOn,
  referenceLatitude: REFERENCE_LATITUDE,
  flagRoute: (route) => illinoisRoutes.has(route.route_id),
  onProgress: (message) => console.log(`  ${message}`),
});
console.timeEnd("build");

fs.mkdirSync(outputDirectory, { recursive: true });
const write = (fileName: string, data: unknown) => {
  const file = path.join(outputDirectory, fileName);
  fs.writeFileSync(file, JSON.stringify(data));
  console.log(`${fileName} ${(fs.statSync(file).size / 1e6).toFixed(2)} MB`);
};
write("common.json", dataset.common);
for (const day of dataset.days) write(`day_${day.key}.json`, day);
