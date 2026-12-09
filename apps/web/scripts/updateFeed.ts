// Download Metro's GTFS feed and, if its contents changed, replace data/gtfs_raw,
// data/metro_gtfs.zip and data/feed.json. Run `pnpm data:build` afterwards to rebuild the dataset.
//
// Usage: pnpm data:update [--force]
//
// Prints whether the feed changed. In GitHub Actions it also sets the step outputs
// `changed` (true/false) and `period` (the new service period).
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseCsv, servicePeriod } from "@metro-madness/router/build";
import { readFeedRecord, webDirectory, writeFeedRecord } from "./feedRecord.ts";

const FEED_URL = "https://www.metrostlouis.org/Transit/google_transit.zip";
const REQUIRED_FILES = ["stops.txt", "routes.txt", "trips.txt", "stop_times.txt"];

const dataDirectory = path.join(webDirectory, "data");
const gtfsDirectory = path.join(dataDirectory, "gtfs_raw");
const zipFile = path.join(dataDirectory, "metro_gtfs.zip");
const force = process.argv.includes("--force");

function setOutput(name: string, value: string) {
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

const sha256 = (data: Buffer | string) => crypto.createHash("sha256").update(data).digest("hex");

/** Hash of every .txt file's name and contents, independent of zip timestamps and compression. */
function contentHash(directory: string): string {
  const files = fs
    .readdirSync(directory)
    .filter((name) => name.endsWith(".txt"))
    .sort();
  return sha256(
    files
      .map((name) => `${name}:${sha256(fs.readFileSync(path.join(directory, name)))}`)
      .join("\n"),
  );
}

const response = await fetch(FEED_URL, { headers: { "User-Agent": "metro-madness-feed-check" } });
if (!response.ok) throw new Error(`Downloading ${FEED_URL} failed: HTTP ${response.status}`);
const zip = Buffer.from(await response.arrayBuffer());

const workDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "metro-gtfs-"));
try {
  const downloadedZip = path.join(workDirectory, "feed.zip");
  const extracted = path.join(workDirectory, "gtfs");
  fs.writeFileSync(downloadedZip, zip);
  execFileSync("unzip", ["-q", "-o", downloadedZip, "-d", extracted]);
  for (const name of REQUIRED_FILES) {
    if (!fs.existsSync(path.join(extracted, name))) throw new Error(`The new feed has no ${name}`);
  }

  const hash = contentHash(extracted);
  const previous = readFeedRecord();
  // Without a record, compare against the files already checked in.
  const previousHash =
    previous?.contentSha256 ?? (fs.existsSync(gtfsDirectory) ? contentHash(gtfsDirectory) : "");
  const readOptional = (name: string) => {
    const file = path.join(extracted, name);
    return fs.existsSync(file) ? parseCsv(fs.readFileSync(file, "utf8")) : [];
  };
  const period = servicePeriod({
    stops: [],
    routes: [],
    trips: [],
    stopTimes: [],
    shapes: [],
    calendar: readOptional("calendar.txt"),
    calendarDates: readOptional("calendar_dates.txt"),
  });
  const periodLabel = `${period.start}-${period.end}`;

  if (hash === previousHash && !force) {
    console.log(`Feed unchanged (service ${periodLabel}).`);
    setOutput("changed", "false");
  } else {
    fs.rmSync(gtfsDirectory, { recursive: true, force: true });
    fs.mkdirSync(gtfsDirectory, { recursive: true });
    for (const name of fs.readdirSync(extracted)) {
      if (name.endsWith(".txt"))
        fs.copyFileSync(path.join(extracted, name), path.join(gtfsDirectory, name));
    }
    fs.copyFileSync(downloadedZip, zipFile);
    writeFeedRecord({
      url: FEED_URL,
      downloadedOn: new Date().toISOString().slice(0, 10),
      contentSha256: hash,
      serviceStart: period.start,
      serviceEnd: period.end,
      lastModified: response.headers.get("last-modified") ?? undefined,
      etag: response.headers.get("etag") ?? undefined,
    });
    console.log(`New feed saved (service ${periodLabel}). Run pnpm data:build next.`);
    setOutput("changed", "true");
  }
  setOutput("period", periodLabel);
} finally {
  fs.rmSync(workDirectory, { recursive: true, force: true });
}
