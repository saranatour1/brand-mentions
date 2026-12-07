"use node";

import { type Infer, v } from "convex/values";
import type { SearchResultNews, SearchResultWeb } from "firecrawl";
import { internalAction } from "./_generated/server";
import { firecrawl } from "./lib/firecrawl";
import { isGoogleRedirect } from "./lib/urls";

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

    // Some results are Google redirect links whose tokens change on every
    // search. Swap them for the page they point to; drop any that can't be
    // resolved, since they could never be matched to a saved result.
    const webUrls = await resolveUrls(web.map((hit) => hit.url ?? ""));
    const newsUrls = await resolveUrls(news.map((hit) => hit.url ?? ""));
    const dropped =
      webUrls.filter((url) => url === null).length +
      newsUrls.filter((url) => url === null).length;
    if (dropped > 0) {
      console.warn(`Dropped ${dropped} Google links that couldn't be resolved`);
    }

    return {
      web: web.flatMap((hit, i) => {
        const url = webUrls[i];
        return url
          ? [
              {
                url,
                title: hit.title ?? url,
                description: (hit.description ?? "").slice(0, MAX_SNIPPET),
              },
            ]
          : [];
      }),
      news: news.flatMap((hit, i) => {
        const url = newsUrls[i];
        return url
          ? [
              {
                url,
                title: hit.title ?? url,
                snippet: (hit.snippet ?? "").slice(0, MAX_SNIPPET),
                date: hit.date,
              },
            ]
          : [];
      }),
    } satisfies Infer<typeof vSearchResults>;
  },
});

const RESOLVE_TIMEOUT_MS = 5000;
const RESOLVE_CONCURRENCY = 10;

// Follow a Google redirect link (google.com/url or /goto) to the page it
// points to. Returns null if it can't be resolved.
async function resolveGoogleRedirect(url: string): Promise<string | null> {
  let current = url;
  for (let hop = 0; hop < 3 && isGoogleRedirect(current); hop++) {
    const res = await fetch(current, {
      redirect: "manual",
      signal: AbortSignal.timeout(RESOLVE_TIMEOUT_MS),
      headers: { "User-Agent": "Mozilla/5.0 (compatible; brand-mentions)" },
    });
    const location = res.headers.get("location");
    if (location) {
      current = new URL(location, current).toString();
      continue;
    }
    // Some redirect pages are HTML: a meta refresh, or a page with the link.
    const html = await res.text();
    const target =
      html.match(/http-equiv=["']?refresh["']?[^>]*url=([^"'>\s]+)/i)?.[1] ??
      html.match(/<a[^>]+href=["'](https?:\/\/[^"']+)["']/i)?.[1];
    if (!target) return null;
    current = new URL(target.replace(/&amp;/g, "&"), current).toString();
  }
  return isGoogleRedirect(current) ? null : current;
}

/** Resolve many Google redirect links; other URLs are returned as they are. */
export async function resolveUrls(urls: string[]): Promise<(string | null)[]> {
  const out: (string | null)[] = [];
  for (let i = 0; i < urls.length; i += RESOLVE_CONCURRENCY) {
    const batch = urls.slice(i, i + RESOLVE_CONCURRENCY);
    const resolved = await Promise.all(
      batch.map((url) =>
        isGoogleRedirect(url)
          ? resolveGoogleRedirect(url).catch((error) => {
              console.warn(`Couldn't resolve ${url}: ${error}`);
              return null;
            })
          : url,
      ),
    );
    out.push(...resolved);
  }
  return out;
}

/** npx convex run firecrawl:resolve '{"urls": ["https://www.google.com/url?..."]}' */
export const resolve = internalAction({
  args: { urls: v.array(v.string()) },
  returns: v.array(v.union(v.string(), v.null())),
  handler: async (_ctx, { urls }) => await resolveUrls(urls),
});
