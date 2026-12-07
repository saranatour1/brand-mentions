import { type Infer, v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { AiGatewayError, aiGateway } from "./lib/aiGateway";
import { canonicalUrl } from "./lib/urls";
import {
  type SourceResult,
  vScanArgs,
  vSourceResult,
  workflow,
} from "./mentions";
import { type vSourceName, vStatus } from "./schema";

// One workflow per source. Each one:
//   1. searches Firecrawl for up to 100 results with the exact word,
//   2. skips URLs already saved for the brand (accepted or rejected),
//   3. asks Jev (through the Convex AI Gateway) whether each result is really
//      about the brand,
//   4. saves every verdict: "accepted" or "rejected", with Jev's confidence.
// To change a source, edit its config below.

const LIMIT = 100; // Firecrawl's maximum per source.
const TBS = { day: "qdr:d", week: "qdr:w", month: "qdr:m" } as const;

const vHit = v.object({
  url: v.string(),
  canonicalUrl: v.string(),
  title: v.string(),
  snippet: v.string(),
  publishedAt: v.optional(v.string()),
});
type Hit = Infer<typeof vHit>;

type SourceConfig = {
  name: Infer<typeof vSourceName>;
  // Tells Jev what kind of thing it's reading.
  kind: string;
  includeDomains?: string[];
  excludeDomains?: string[];
  sources?: ("web" | "news")[];
};

const YOUTUBE: SourceConfig = {
  name: "youtube",
  kind: "YouTube video",
  includeDomains: ["youtube.com"],
};
const X: SourceConfig = {
  name: "x",
  kind: "post on X (Twitter)",
  includeDomains: ["x.com"],
};
const REDDIT: SourceConfig = {
  name: "reddit",
  kind: "Reddit post",
  includeDomains: ["reddit.com"],
};
const HACKER_NEWS: SourceConfig = {
  name: "hackerNews",
  kind: "Hacker News post or Y Combinator page",
  // Matches news.ycombinator.com too.
  includeDomains: ["ycombinator.com"],
};
const WEB: SourceConfig = {
  name: "web",
  kind: "web page or news article",
  // Everything else: the sites above have their own workflows.
  excludeDomains: [YOUTUBE, X, REDDIT, HACKER_NEWS].flatMap(
    (source) => source.includeDomains ?? [],
  ),
  sources: ["web", "news"],
};

// True if the URL is on one of the domains or a subdomain of one.
function isExcluded(url: string, domains: string[] = []): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

export const youtube = sourceWorkflow(YOUTUBE);
export const x = sourceWorkflow(X);
export const reddit = sourceWorkflow(REDDIT);
export const hackerNews = sourceWorkflow(HACKER_NEWS);
export const web = sourceWorkflow(WEB);

function sourceWorkflow(source: SourceConfig) {
  return workflow
    .define({ args: vScanArgs, returns: vSourceResult })
    .handler(async (step, { brand, about, since }): Promise<SourceResult> => {
      // 1. Search.
      const results = await step.runAction(
        internal.firecrawl.search,
        {
          query: `"${brand}"`,
          limit: LIMIT,
          sources: source.sources ?? ["web"],
          tbs: since && TBS[since],
          includeDomains: source.includeDomains,
          excludeDomains: source.excludeDomains,
        },
        { retry: true },
      );
      // One hit per page: links that differ only in tracking parameters,
      // "www." and the like share a canonical URL. News first, for its date.
      const hits = new Map<string, Hit>();
      const add = (hit: Omit<Hit, "canonicalUrl">) => {
        // Resolved Google links can point to the sites that have their own
        // workflows; leave those to them.
        if (isExcluded(hit.url, source.excludeDomains)) return;
        const key = canonicalUrl(hit.url);
        if (!hits.has(key)) hits.set(key, { ...hit, canonicalUrl: key });
      };
      for (const n of results.news) {
        add({ url: n.url, title: n.title, snippet: n.snippet, publishedAt: n.date });
      }
      for (const w of results.web) {
        add({ url: w.url, title: w.title, snippet: w.description });
      }

      // 2. Skip pages already saved, so Jev doesn't check them again.
      const unseen = new Set(
        await step.runQuery(
          internal.mentions.unseenUrls,
          { brand, canonicalUrls: [...hits.keys()] },
          { inline: true },
        ),
      );
      const fresh = [...hits.values()].filter((hit) => unseen.has(hit.canonicalUrl));

      // 3. Ask Jev whether each one is really about the brand.
      const verdicts = await step.runAction(
        internal.sources.classify,
        { brand, about, kind: source.kind, hits: fresh },
        { retry: true },
      );

      // 4. Save all verdicts, rejected ones too.
      await step.runMutation(internal.mentions.save, {
        brand,
        mentions: verdicts.map((hit) => ({ ...hit, source: source.name })),
      });

      const count = (status: Infer<typeof vStatus>) =>
        verdicts.filter((hit) => hit.status === status).length;
      return {
        found: hits.size,
        checked: fresh.length,
        accepted: count("accepted"),
        rejected: count("rejected"),
      };
    });
}

const JEV = "typesafe/jev-1.14";
const CONCURRENCY = 5; // Jev requests in flight at once, per source.

// Ask Jev about each hit. Returns every hit Jev answered for, with its status
// and Jev's confidence. A hit that keeps failing is left out (it's not saved,
// so the next scan checks it again).
export const classify = internalAction({
  args: {
    brand: v.string(),
    about: v.string(),
    kind: v.string(),
    hits: v.array(vHit),
  },
  returns: v.array(
    v.object({ ...vHit.fields, status: vStatus, confidence: v.number() }),
  ),
  handler: async (_ctx, { brand, about, kind, hits }) => {
    const results: (Hit & {
      status: Infer<typeof vStatus>;
      confidence: number;
    })[] = [];
    let failed = 0;
    for (let i = 0; i < hits.length; i += CONCURRENCY) {
      const batch = hits.slice(i, i + CONCURRENCY);
      const verdicts = await Promise.allSettled(
        batch.map((hit) => askJev({ hit, brand, about, kind })),
      );
      verdicts.forEach((verdict, j) => {
        if (verdict.status === "rejected") {
          failed++;
          console.warn(`Jev failed for ${batch[j].url}: ${verdict.reason}`);
        } else {
          results.push({
            ...batch[j],
            status: verdict.value.isAbout ? "accepted" : "rejected",
            confidence: verdict.value.confidence,
          });
        }
      });
    }
    // Every request failed: the gateway is probably down or not set up.
    // Throw so the workflow retries this step and then reports the error.
    if (hits.length > 0 && failed === hits.length) {
      throw new Error(`Jev failed for all ${hits.length} results`);
    }
    return results;
  },
});

type Decision = {
  answers: Record<
    string,
    { choice?: string; confidence?: number; probabilities?: Record<string, number> }
  >;
};

// One Jev decision: is this hit about the brand? Retries rate limits and
// server errors up to 3 times.
async function askJev(args: {
  hit: Hit;
  brand: string;
  about: string;
  kind: string;
}): Promise<{ isAbout: boolean; confidence: number }> {
  const { hit, brand, about, kind } = args;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await aiGateway<Decision>("/alpha/decisions", {
        model: JEV,
        state: { kind, url: hit.url, title: hit.title, text: hit.snippet },
        questions: {
          topic: {
            type: "choice",
            instructions: `This ${kind} contains the word "${brand}". Decide whether it is about ${about}.`,
            criteria: {
              yes: `It is about, or refers to, ${about}.`,
              no: `"${brand}" means something else here, or the text isn't about ${about}.`,
            },
          },
        },
      });
      const answer = res.answers.topic;
      const confidence =
        answer?.confidence ?? answer?.probabilities?.[answer.choice ?? ""];
      if (!answer?.choice || confidence === undefined) {
        throw new Error(`Unexpected Jev answer: ${JSON.stringify(answer)}`);
      }
      return { isAbout: answer.choice === "yes", confidence };
    } catch (error) {
      const retryable =
        !(error instanceof AiGatewayError) ||
        error.status === 429 ||
        error.status >= 500;
      if (!retryable || attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
}
