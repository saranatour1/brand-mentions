import {
  vWorkflowId,
  type WorkflowId,
  WorkflowManager,
} from "@convex-dev/workflow";
import { ConvexError, type Infer, v } from "convex/values";
import { components, internal } from "./_generated/api";
import {
  internalMutation,
  internalQuery,
  type QueryCtx,
} from "./_generated/server";
import { canonicalUrl } from "./lib/urls";
import { vMention, vSourceName, vStatus } from "./schema";

export const workflow = new WorkflowManager(components.workflow);

// Arguments for a scan and for each source workflow in sources.ts.
export const vScanArgs = {
  // The word to search for, e.g. "convex".
  brand: v.string(),
  // What counts as a real mention, for Jev, e.g.
  // "Convex, the backend and database platform at convex.dev".
  about: v.string(),
  // Only results from the past day, week or month. Omit for any time.
  since: v.optional(
    v.union(v.literal("day"), v.literal("week"), v.literal("month")),
  ),
};

export const vSourceResult = v.object({
  found: v.number(), // search results
  checked: v.number(), // new ones sent to Jev
  accepted: v.number(), // Jev: about the brand
  rejected: v.number(), // Jev: not about the brand
  // checked - accepted - rejected = Jev failed; those are retried next scan.
});
export type SourceResult = Infer<typeof vSourceResult>;

// Everything here is internal: `npx convex run` can call internal functions,
// but nobody can start scans (and spend credits) from the public URL.

/**
 * Start a scan. Returns the workflow ID.
 *
 *   npx convex run mentions:scan '{"brand": "convex", "about": "Convex, the backend and database platform at convex.dev"}'
 */
export const scan = internalMutation({
  args: vScanArgs,
  returns: vWorkflowId,
  handler: async (ctx, args): Promise<WorkflowId> => {
    const brand = args.brand.trim();
    const about = args.about.trim();
    if (!brand || !about) throw new ConvexError("brand and about are required");
    return await workflow.start(ctx, internal.mentions.scanWorkflow, {
      brand,
      about,
      since: args.since,
    });
  },
});

/**
 * Scan one source on its own, e.g. from a cron. Returns the workflow ID.
 *
 *   npx convex run mentions:scanSource '{"source": "x", "brand": "convex", "about": "Convex, the backend and database platform at convex.dev"}'
 */
export const scanSource = internalMutation({
  args: { source: vSourceName, ...vScanArgs },
  returns: vWorkflowId,
  handler: async (ctx, { source, ...args }): Promise<WorkflowId> => {
    const brand = args.brand.trim();
    const about = args.about.trim();
    if (!brand || !about) throw new ConvexError("brand and about are required");
    return await workflow.start(ctx, internal.sources[source], {
      brand,
      about,
      since: args.since,
    });
  },
});

// null means that source's workflow failed; the others still ran.
const vMaybeResult = v.union(vSourceResult, v.null());
type ScanResult = Record<
  "youtube" | "x" | "reddit" | "hackerNews" | "web",
  SourceResult | null
>;

export const scanWorkflow = workflow
  .define({
    args: vScanArgs,
    returns: v.object({
      youtube: vMaybeResult,
      x: vMaybeResult,
      reddit: vMaybeResult,
      hackerNews: vMaybeResult,
      web: vMaybeResult,
    }),
  })
  .handler(async (step, args): Promise<ScanResult> => {
    // Each source runs as its own workflow (see sources.ts). If one fails,
    // log it and carry on with the others.
    const run = (
      source: typeof internal.sources.web,
    ): Promise<SourceResult | null> =>
      step.runWorkflow(source, args).catch((error) => {
        console.error(error);
        return null;
      });

    // 1. YouTube, X, Reddit and Hacker News, in parallel.
    const [youtube, x, reddit, hackerNews] = await Promise.all([
      run(internal.sources.youtube),
      run(internal.sources.x),
      run(internal.sources.reddit),
      run(internal.sources.hackerNews),
    ]);

    // 2. Then the rest of the web.
    const web = await run(internal.sources.web);

    return { youtube, x, reddit, hackerNews, web };
  });

// Rows saved for this brand and page. first(), not unique(): rows saved
// before canonical URLs existed can share one.
async function findSaved(ctx: QueryCtx, brand: string, key: string) {
  return await ctx.db
    .query("mentions")
    .withIndex("by_brand_and_canonicalUrl", (q) =>
      q.eq("brand", brand).eq("canonicalUrl", key),
    )
    .first();
}

/** The canonical URLs (see lib/urls.ts) not yet saved for the brand. */
export const unseenUrls = internalQuery({
  args: { brand: v.string(), canonicalUrls: v.array(v.string()) },
  returns: v.array(v.string()),
  handler: async (ctx, { brand, canonicalUrls }) => {
    const unseen: string[] = [];
    for (const key of canonicalUrls) {
      if (!(await findSaved(ctx, brand, key))) unseen.push(key);
    }
    return unseen;
  },
});

export const save = internalMutation({
  args: { brand: v.string(), mentions: v.array(vMention) },
  returns: v.number(),
  handler: async (ctx, { brand, mentions }) => {
    let saved = 0;
    for (const mention of mentions) {
      const key = mention.canonicalUrl ?? canonicalUrl(mention.url);
      // Re-check: another source may have saved the same page meanwhile.
      if (await findSaved(ctx, brand, key)) continue;
      await ctx.db.insert("mentions", { brand, ...mention, canonicalUrl: key });
      saved++;
    }
    return saved;
  },
});

/**
 * One page of rows whose canonical URL is missing (saved before it existed)
 * or out of date (lib/urls.ts changed since), for backfill.ts.
 */
export const rowsToCanonicalize = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.object({
    rows: v.array(v.object({ id: v.id("mentions"), url: v.string() })),
    cursor: v.string(),
    isDone: v.boolean(),
  }),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db
      .query("mentions")
      .paginate({ cursor, numItems: 100 });
    return {
      rows: page.page
        .filter((row) => row.canonicalUrl !== canonicalUrl(row.url))
        .map((row) => ({ id: row._id, url: row.url })),
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/** Set the URL and canonical URL of rows, for backfill.ts. */
export const setUrls = internalMutation({
  args: {
    rows: v.array(
      v.object({ id: v.id("mentions"), url: v.string(), canonicalUrl: v.string() }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { rows }) => {
    for (const { id, url, canonicalUrl } of rows) {
      await ctx.db.patch(id, { url, canonicalUrl });
    }
    return null;
  },
});

/**
 * One page of rows in brand + canonical URL order (oldest first for each
 * page), for backfill.ts.
 */
export const rowsByCanonicalUrl = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.object({
    rows: v.array(
      v.object({
        id: v.id("mentions"),
        key: v.optional(v.string()), // brand + canonical URL
        status: vStatus,
        confidence: v.number(),
      }),
    ),
    cursor: v.string(),
    isDone: v.boolean(),
  }),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db
      .query("mentions")
      .withIndex("by_brand_and_canonicalUrl")
      .paginate({ cursor, numItems: 200 });
    return {
      rows: page.page.map((row) => ({
        id: row._id,
        key:
          row.canonicalUrl === undefined
            ? undefined
            : JSON.stringify([row.brand, row.canonicalUrl]),
        status: row.status,
        confidence: row.confidence,
      })),
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/** Delete rows by ID, for backfill.ts. */
export const remove = internalMutation({
  args: { ids: v.array(v.id("mentions")) },
  returns: v.null(),
  handler: async (ctx, { ids }) => {
    for (const id of ids) await ctx.db.delete(id);
    return null;
  },
});

/** npx convex run mentions:status '{"workflowId": "..."}' */
export const status = internalQuery({
  args: { workflowId: vWorkflowId },
  handler: async (ctx, { workflowId }) => {
    return await workflow.status(ctx, workflowId);
  },
});

/**
 * Newest mentions for a brand. Accepted ones by default:
 *
 *   npx convex run mentions:list '{"brand": "convex"}'
 *   npx convex run mentions:list '{"brand": "convex", "status": "rejected"}'
 */
export const list = internalQuery({
  args: {
    brand: v.string(),
    status: v.optional(vStatus),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = Math.min(Math.max(Math.floor(args.limit ?? 20), 1), 100);
    return await ctx.db
      .query("mentions")
      .withIndex("by_brand_and_status", (q) =>
        q.eq("brand", args.brand.trim()).eq("status", args.status ?? "accepted"),
      )
      .order("desc")
      .take(limit);
  },
});
