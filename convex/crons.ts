import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

const BRAND = "convex";
const ABOUT = "Convex, the backend and database platform at convex.dev";

// Both jobs search the past day. URLs already saved are skipped, so Jev only
// checks new results; Firecrawl still bills for every result it returns.
// To stop a job, remove it and push.

// Every hour: all sources. Convex picks the minute, to spread runs across
// the hour.
// Paused: web results come back as Google redirect links that change on
// every search, so each run saved the same pages again. Turn it back on once
// URLs are deduplicated by their canonical form.
// crons.hourly("scan convex mentions", {}, internal.mentions.scan, {
//   brand: BRAND,
//   about: ABOUT,
//   since: "day",
// });

// Every 6 hours: X on its own.
crons.interval("scan convex on x", { hours: 6 }, internal.mentions.scanSource, {
  source: "x",
  brand: BRAND,
  about: ABOUT,
  since: "day",
});

export default crons;
