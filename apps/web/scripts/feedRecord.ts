// data/feed.json: which copy of Metro's GTFS feed is in data/gtfs_raw. Written by updateFeed.ts,
// read by buildData.ts (for the download date) and updateFeed.ts (to tell whether Metro published
// a new feed).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface FeedRecord {
  url: string;
  /** YYYY-MM-DD (UTC) */
  downloadedOn: string;
  /** SHA-256 over the feed's .txt files (names and contents), so a re-zipped copy of the same data matches. */
  contentSha256: string;
  /** YYYYMMDD, from calendar.txt / calendar_dates.txt */
  serviceStart: string;
  serviceEnd: string;
  /** HTTP headers from the download, for reference. */
  lastModified?: string;
  etag?: string;
}

export const webDirectory = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
export const feedRecordFile = path.join(webDirectory, "data", "feed.json");

export function readFeedRecord(): FeedRecord | undefined {
  if (!fs.existsSync(feedRecordFile)) return undefined;
  return JSON.parse(fs.readFileSync(feedRecordFile, "utf8")) as FeedRecord;
}

export function writeFeedRecord(record: FeedRecord): void {
  fs.writeFileSync(feedRecordFile, `${JSON.stringify(record, null, 2)}\n`);
}
