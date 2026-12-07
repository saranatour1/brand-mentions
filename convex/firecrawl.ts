"use node";

import { type Infer, v } from "convex/values";
import type { SearchResultNews, SearchResultWeb } from "firecrawl";
import { internalAction } from "./_generated/server";
import { firecrawl } from "./lib/firecrawl";

// Firecrawl search as an action, so workflows and default-runtime actions can
// use it. Node actions can also use the client in lib/firecrawl.ts directly.
//
//   await step.runAction(internal.firecrawl.search, { query: "convex" });
//   await ctx.runAction(internal.firecrawl.search, { query: "convex", sources: ["news"] });
//
// Queries and mutations can't call actions directly; schedule it instead.

// Snippets are cut to this length so 100+ results stay well under a
// workflow's 1 MB limit for step data.
const MAX_SNIPPET = 500;

const vSearchResults = v.object({
  web: v.array(
    v.object({ url: v.string(), title: v.string(), description: v.string() }),
  ),
  news: v.array(
    v.object({
      url: v.string(),
      title: v.string(),
      snippet: v.string(),
      // As the search engine reports it, e.g. "2 hours ago".
      date: v.optional(v.string()),
    }),
  ),
});

export const search = internalAction({
  args: {
    query: v.string(),
    // Per source, 1-100. Firecrawl's default is 10. There's no pagination:
    // if a source returns exactly `limit` results, there are probably more.
    limit: v.optional(v.number()),
    // Defaults to ["web"].
    sources: v.optional(v.array(v.union(v.literal("web"), v.literal("news")))),
    // Time filter, e.g. "qdr:d" (past day), "qdr:w", "qdr:m", "qdr:y", or
    // "cdr:1,cd_min:12/01/2026,cd_max:12/07/2026" for a date range.
    tbs: v.optional(v.string()),
    // Hostnames, e.g. ["reddit.com"]. Subdomains match too. Use one or the
    // other: Firecrawl rejects both together.
    includeDomains: v.optional(v.array(v.string())),
    excludeDomains: v.optional(v.array(v.string())),
  },
  returns: vSearchResults,
  handler: async (_ctx, { query, ...options }) => {
    const app = firecrawl();
    const results = await app.search(query, options);

    // Without scrapeOptions, results are plain search hits, not full pages.
    const web = (results.web ?? []) as SearchResultWeb[];
    const news = (results.news ?? []) as SearchResultNews[];

    return {
      web: web
        .filter((hit) => hit.url)
        .map((hit) => ({
          url: hit.url,
          title: hit.title ?? hit.url,
          description: (hit.description ?? "").slice(0, MAX_SNIPPET),
        })),
      news: news.flatMap((hit) =>
        hit.url
          ? [
              {
                url: hit.url,
                title: hit.title ?? hit.url,
                snippet: (hit.snippet ?? "").slice(0, MAX_SNIPPET),
                date: hit.date,
              },
            ]
          : [],
      ),
    } satisfies Infer<typeof vSearchResults>;
  },
});
