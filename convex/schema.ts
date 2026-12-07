import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

// Where a mention was found. One workflow per source, see sources.ts.
export const vSourceName = v.union(
  v.literal("youtube"),
  v.literal("x"),
  v.literal("reddit"),
  v.literal("hackerNews"),
  v.literal("web"),
);

// Jev's verdict: "accepted" if it's about the brand, "rejected" if not.
// Rejected ones are kept so later scans don't pay to check them again.
export const vStatus = v.union(v.literal("accepted"), v.literal("rejected"));

export const vMention = v.object({
  url: v.string(),
  title: v.string(),
  snippet: v.string(),
  source: vSourceName,
  // News results only, as the search engine reports it, e.g. "2 hours ago".
  publishedAt: v.optional(v.string()),
  status: vStatus,
  // Jev's confidence (0-1) in its verdict.
  confidence: v.number(),
});

export default defineSchema({
  mentions: defineTable({ brand: v.string(), ...vMention.fields })
    // Newest first per brand and status (ties broken by _creationTime).
    .index("by_brand_and_status", ["brand", "status"])
    // Dedupe: one row per brand + URL, whatever its status.
    .index("by_brand_and_url", ["brand", "url"]),
});
