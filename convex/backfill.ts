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

type Row = {
  id: Id<"mentions">;
  key?: string;
  status: "accepted" | "rejected";
  confidence: number;
};

/**
 * Delete rows that repeat a page already saved for the brand (same canonical
 * URL), left from before scans deduplicated. Keeps one row per page: the
 * oldest, or, if the rows disagree (accepted and rejected), the one Jev was
 * most confident about. Run backfill:canonicalUrls first. Pass
 * "dryRun": true to count without deleting.
 *
 *   npx convex run backfill:removeDuplicates '{"dryRun": true}'
 *   npx convex run backfill:removeDuplicates
 */
export const removeDuplicates = internalAction({
  args: { dryRun: v.optional(v.boolean()) },
  returns: v.object({
    pages: v.number(), // pages that had more than one row
    deleted: v.number(), // rows deleted (or that would be, in a dry run)
    disagreed: v.number(), // pages whose rows disagreed; kept the most confident
  }),
  handler: async (ctx, { dryRun }) => {
    const toDelete: Id<"mentions">[] = [];
    let pages = 0;
    let disagreed = 0;

    // Rows come sorted by brand and canonical URL, so each page's rows are
    // next to each other, oldest first.
    let group: Row[] = [];
    const finish = () => {
      if (group.length > 1) {
        pages++;
        let keep = group[0];
        if (new Set(group.map((row) => row.status)).size > 1) {
          disagreed++;
          for (const row of group) if (row.confidence > keep.confidence) keep = row;
        }
        for (const row of group) if (row !== keep) toDelete.push(row.id);
      }
      group = [];
    };

    let cursor: string | null = null;
    for (;;) {
      const page: { rows: Row[]; cursor: string; isDone: boolean } =
        await ctx.runQuery(internal.mentions.rowsByCanonicalUrl, { cursor });
      for (const row of page.rows) {
        if (group.length > 0 && row.key !== group[0].key) finish();
        // Rows without a canonical URL can't be compared; leave them.
        if (row.key !== undefined) group.push(row);
      }
      if (page.isDone) break;
      cursor = page.cursor;
    }
    finish();

    if (!dryRun) {
      for (let i = 0; i < toDelete.length; i += 100) {
        await ctx.runMutation(internal.mentions.remove, {
          ids: toDelete.slice(i, i + 100),
        });
      }
    }
    return { pages, deleted: toDelete.length, disagreed };
  },
});
