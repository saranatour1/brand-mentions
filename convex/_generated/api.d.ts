/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as backfill from "../backfill.js";
import type * as crons from "../crons.js";
import type * as firecrawl from "../firecrawl.js";
import type * as lib_aiGateway from "../lib/aiGateway.js";
import type * as lib_firecrawl from "../lib/firecrawl.js";
import type * as lib_urls from "../lib/urls.js";
import type * as mentions from "../mentions.js";
import type * as sources from "../sources.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  backfill: typeof backfill;
  crons: typeof crons;
  firecrawl: typeof firecrawl;
  "lib/aiGateway": typeof lib_aiGateway;
  "lib/firecrawl": typeof lib_firecrawl;
  "lib/urls": typeof lib_urls;
  mentions: typeof mentions;
  sources: typeof sources;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  workflow: import("@convex-dev/workflow/_generated/component.js").ComponentApi<"workflow">;
};
