"use node";

import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction } from "./_generated/server";
import { resolveUrls } from "./firecrawl";
import { canonicalUrl, isGoogleRedirect } from "./lib/urls";

/**
 * Set the canonical URL of rows that are missing one (saved before it existed)
 * or whose one is out of date (lib/urls.ts changed since), so scans skip those
 * pages too. Google redirect links are swapped for the page they point to
 * first. Only url and canonicalUrl change; nothing is deleted. Safe to run
 * again: rows that are up to date are left alone.
 *
 *   npx convex run backfill:canonicalUrls
 */
export const canonicalUrls = internalAction({
  args: {},
  returns: v.object({
    updated: v.number(), // rows whose canonical URL was set
    resolved: v.number(), // of those, Google links swapped for the real page
    unresolved: v.number(), // Google links that couldn't be resolved; kept as they were
  }),
  handler: async (ctx) => {
    let cursor: string | null = null;
    let updated = 0;
    let resolved = 0;
    let unresolved = 0;
    for (;;) {
      const page: {
        rows: { id: Id<"mentions">; url: string }[];
        cursor: string;
        isDone: boolean;
      } = await ctx.runQuery(internal.mentions.rowsToCanonicalize, { cursor });

      const urls = await resolveUrls(page.rows.map((row) => row.url));
      const rows = page.rows.map((row, i) => {
        if (isGoogleRedirect(row.url)) {
          if (urls[i]) resolved++;
          else unresolved++;
        }
        const url = urls[i] ?? row.url;
        return { id: row.id, url, canonicalUrl: canonicalUrl(url) };
      });
      if (rows.length > 0) {
        await ctx.runMutation(internal.mentions.setUrls, { rows });
        updated += rows.length;
      }

      if (page.isDone) break;
      cursor = page.cursor;
    }
    return { updated, resolved, unresolved };
  },
});
