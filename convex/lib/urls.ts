// URL helpers for deduplicating mentions. Pure functions: safe in queries,
// mutations and actions, in either runtime.

// Query parameters that never change which page a URL points to: tracking,
// sharing and translation parameters. srsltid is Google's: it's added to
// shop links in results and changes on every search.
const DROP_PARAMS = new Set([
  "context",
  "dub_id",
  "fbclid",
  "feature",
  "gclid",
  "gsessionid",
  "igsh",
  "mc_cid",
  "mc_eid",
  "ref",
  "ref_src",
  "s",
  "share_id",
  "si",
  "srsltid",
  "tl",
]);

// Also dropped: utm_* tracking, and x-amz-* signatures on signed file links,
// which expire and change on every request.
const DROP_PREFIXES = ["utm_", "x-amz-"];

const HOST_PREFIX = /^(www|m|mobile|old|new)\./;

/**
 * Google search redirect links, e.g. google.com/url?q=... or
 * google.com/goto?url=.... Their tokens change on every search, so the
 * same page gets a new link each time.
 */
export function isGoogleRedirect(url: string): boolean {
  try {
    const u = new URL(url);
    return (
      /(^|\.)google\.[a-z.]+$/.test(u.hostname) &&
      (u.pathname === "/url" || u.pathname === "/goto")
    );
  } catch {
    return false;
  }
}

/**
 * A key that is the same for every link to one page, e.g.
 *
 *   https://www.reddit.com/r/AskProgramming/comments/1r6x2n4/convex_for/?tl=de
 *   -> reddit.com/r/askprogramming/comments/1r6x2n4
 *
 * Drops the scheme, "www." and similar prefixes, fragments, trailing slashes
 * and tracking parameters. Not a URL to open: keep the original for that.
 */
export function canonicalUrl(url: string): string {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return url.trim();
  }
  let host = u.hostname.toLowerCase().replace(HOST_PREFIX, "");
  let path = u.pathname.replace(/\/+$/, "") || "/";
  let params = [...u.searchParams].filter(([key]) => {
    const k = key.toLowerCase();
    return !DROP_PARAMS.has(k) && !DROP_PREFIXES.some((prefix) => k.startsWith(prefix));
  });

  if (host === "twitter.com") host = "x.com";

  if (host === "youtu.be") {
    params = [["v", path.slice(1)]];
    host = "youtube.com";
    path = "/watch";
  } else if (host === "youtube.com" && path === "/watch") {
    // The video ID is all that matters, not the playlist or start time.
    params = params.filter(([key]) => key === "v");
  }

  if (host === "reddit.com") {
    // /r/<sub>/comments/<id>/<slug>: the post ID is enough.
    const post = path.match(/^\/r\/[^/]+\/comments\/[a-z0-9]+/i);
    if (post) path = post[0];
    path = path.toLowerCase();
    params = [];
  }

  params.sort(([a, av], [b, bv]) => a.localeCompare(b) || av.localeCompare(bv));
  const query = new URLSearchParams(params).toString();
  return host + path + (query ? `?${query}` : "");
}
