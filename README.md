# brand-mentions

Finds mentions of a brand on YouTube, X, Reddit, Hacker News and the rest of the web with [Firecrawl](https://firecrawl.dev), checks each one with [Jev](https://docs.typesafe.ai/introduction) through the [Convex AI Gateway](https://docs.convex.dev/ai-gateway/overview), and stores every verdict in [Convex](https://convex.dev): `accepted` or `rejected`, with Jev's confidence.

## How a scan works

`mentions:scan` starts a [Convex Workflow](https://www.convex.dev/components/workflow) that runs one child workflow per source:

1. **YouTube, X, Reddit, Hacker News** run in parallel.
2. **The rest of the web** (web and news, with those four sites excluded) runs after them.

Each source workflow (`convex/sources.ts`):

1. **Search**: Firecrawl finds up to 100 results containing the exact word (e.g. `"convex"`), limited to that site.
2. **Skip known pages**: results already saved for the brand, accepted or rejected, aren't checked again. Pages are matched by their canonical URL (see Duplicates below).
3. **Classify**: Jev (`typesafe/jev-1.14`) decides for each result whether it's about what you described in `about` (e.g. Convex the database, not convex optimization), with a confidence from 0 to 1.
4. **Save**: every verdict goes into the `mentions` table with `status` (`accepted` or `rejected`), `source` and `confidence`. Rejected ones are kept so later scans skip them instead of paying Jev again. Results Jev failed on aren't saved, so the next scan tries them again.

If one source fails, the others still run, and the scan reports `null` for that source.

### Duplicates

Search often returns several links to one page, and links that change on every search. To save each page once:

- **Google redirect links** (`google.com/url?q=...`, `google.com/goto?url=...`) are followed to the page they point to before anything else. Ones that can't be resolved are dropped.
- **Canonical URL**: every result gets a `canonicalUrl` (`convex/lib/urls.ts`) that is the same for every link to one page. It drops the scheme, `www.`, `m.` and similar prefixes, trailing slashes, and tracking and signature parameters (`utm_*`, `srsltid`, `fbclid`, `si`, `x-amz-*`, ...). It also maps `twitter.com` to `x.com` and `youtu.be/ID` to `youtube.com/watch?v=ID`, and keeps only the post ID of Reddit links. A scan sends Jev only pages whose canonical URL isn't saved yet.

When you change `canonicalUrl()`, run the backfill so saved rows match the new rules. It only sets `url` and `canonicalUrl` on rows that need it, and deletes nothing:

```bash
npx convex run backfill:canonicalUrls
```

Then remove rows that now share a canonical URL. It keeps one row per page: the oldest or, if the rows disagree (accepted and rejected), the one Jev was most confident about. Do a dry run first to see how many would go:

```bash
npx convex run backfill:removeDuplicates '{"dryRun": true}'
npx convex run backfill:removeDuplicates
```

## Setup

Requires a paid Convex plan (for the AI Gateway) and a Firecrawl API key.

```bash
npm install
```

```bash
npx convex dev
```

The first run logs you in, creates a deployment, writes `CONVEX_DEPLOYMENT` to `.env.local` (git-ignored) and generates `convex/_generated/`. Commit `convex/_generated/`.

Set your Firecrawl key on the deployment (not in a file). The AI Gateway needs no key.

```bash
npx convex env set FIRECRAWL_API_KEY fc-your-key
```

## Usage

With `npx convex dev` running in another terminal:

```bash
npx convex run mentions:scan '{"brand": "convex", "about": "Convex, the backend and database platform at convex.dev"}'
```

Add `"since": "day"`, `"week"` or `"month"` to only search recent results. It returns a workflow ID:

```bash
npx convex run mentions:status '{"workflowId": "<id>"}'
```

```bash
npx convex run mentions:list '{"brand": "convex"}'
```

`list` returns accepted mentions by default. To see what Jev rejected:

```bash
npx convex run mentions:list '{"brand": "convex", "status": "rejected"}'
```

## Scheduled scans

`convex/crons.ts` runs two jobs, both searching the past day (`"since": "day"`):

- **Every hour (paused):** a full scan for `convex` on all sources. Turned off while duplicate results were fixed. To turn it on, uncomment it in `convex/crons.ts` and push.
- **Every 6 hours:** X on its own, through `mentions:scanSource`.

Each run skips pages already saved and sends only new results to Jev. Firecrawl bills for every result it returns, so each run costs credits even when nothing is new. Change the brand, `about` or schedules there; to stop a job, remove it and push.

To scan one source by hand:

```bash
npx convex run mentions:scanSource '{"source": "x", "brand": "convex", "about": "Convex, the backend and database platform at convex.dev"}'
```

## Using Firecrawl and the AI Gateway elsewhere

- **`internal.firecrawl.search`**: search action for any workflow or action. Takes `query`, `limit` (1-100 per source), `sources`, `tbs`, and `includeDomains` or `excludeDomains`. Returns `{ web, news }`, with Google redirect links resolved.
- **`firecrawl()`** from `convex/lib/firecrawl.ts`: the full Firecrawl SDK client (search, scrape, crawl, ...) for Node actions (`"use node"` files). Call it inside the handler.
- **`aiGateway(path, body)`** from `convex/lib/aiGateway.ts`: POSTs to any AI Gateway endpoint from any action, e.g. `/v1/chat/completions` or `/alpha/decisions`.

Firecrawl search has no pagination. If a source returns exactly `limit` results there are probably more; split the time range with `tbs` to get them.

## Files

- `convex/mentions.ts`: the `scan` and `scanSource` mutations, the parent workflow, `save`, and `status` / `list` queries
- `convex/sources.ts`: one workflow per source (edit the configs at the top to change a source) and the Jev `classify` action
- `convex/crons.ts`: the scheduled scans
- `convex/firecrawl.ts`: the reusable `search` action, and the Google redirect resolver
- `convex/lib/urls.ts`: `canonicalUrl()`, used to dedupe results
- `convex/backfill.ts`: sets canonical URLs on saved rows and removes duplicate rows
- `convex/lib/firecrawl.ts`: the Firecrawl client (`firecrawl` JS SDK), for Node actions
- `convex/lib/aiGateway.ts`: the AI Gateway helper
- `convex/schema.ts`: the `mentions` table
- `convex/convex.config.ts`: installs the workflow component
