"use node";

import { Firecrawl } from "firecrawl";

// Convex exposes deployment env vars on process.env. Declared here so the
// project doesn't need @types/node just for this.
declare const process: { env: Record<string, string | undefined> };

/**
 * A Firecrawl client for any Node action (a file starting with "use node"):
 *
 *   import { firecrawl } from "./lib/firecrawl";
 *
 *   const app = firecrawl();
 *   await app.search("convex workflows", { limit: 5 });
 *   await app.scrape("https://firecrawl.dev", { formats: ["markdown"] });
 *
 * Call it inside the action handler, so a key set after deploying is used.
 * Workflows, queries and mutations can't call it; they use the actions in
 * convex/firecrawl.ts instead.
 */
export function firecrawl(): Firecrawl {
  const apiKey = process.env.FIRECRAWL_API_KEY;
  if (!apiKey) {
    throw new Error(
      "FIRECRAWL_API_KEY is not set. Run: npx convex env set FIRECRAWL_API_KEY fc-...",
    );
  }
  return new Firecrawl({ apiKey });
}
