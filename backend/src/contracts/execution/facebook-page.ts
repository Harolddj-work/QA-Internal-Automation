import { browserAccountProviderForUrl } from "./browser-account-session.js";

function facebookUrl(value: string) {
  if (browserAccountProviderForUrl(value) !== "facebook") return;
  const url = new URL(value);
  if (url.hostname === "facebook.com" || url.hostname === "www.facebook.com") return url;
}

const reservedPaths = new Set([
  "home", "feed", "login", "checkpoint", "recover", "messages", "groups", "watch", "marketplace",
  "events", "reels", "stories", "friends", "settings", "help", "search", "share", "photo", "photos",
  "notifications", "pages", "people", "posts", "privacy", "business", "gaming", "videos", "h.profile",
]);

export function facebookPageKey(value: string): string | undefined {
  const url = facebookUrl(value);
  if (!url) return;
  if (url.pathname === "/profile.php") {
    const id = url.searchParams.get("id");
    if (id && /^\d+$/.test(id) && url.searchParams.getAll("id").length === 1) return id;
    return;
  }
  const people = url.pathname.match(/^\/people\/[^/]+\/(\d+)\/?$/i);
  if (people) return people[1];
  const key = url.pathname.match(/^\/([a-z0-9.]+)\/?$/i)?.[1]?.toLowerCase();
  if (key && !reservedPaths.has(key) && !key.endsWith(".php") && !/^\.+$/.test(key)) return key;
}

export function facebookPost(value: string): { owner: string; id: string; url: string } | undefined {
  const url = facebookUrl(value);
  if (!url) return;
  if (url.pathname === "/permalink.php" || url.pathname === "/story.php") {
    const owner = url.searchParams.get("id");
    const id = url.searchParams.get("story_fbid");
    if (!owner || !id || !/^\d+$/.test(owner) || !/^[a-z0-9_-]+$/i.test(id)
      || url.searchParams.getAll("id").length !== 1 || url.searchParams.getAll("story_fbid").length !== 1) return;
    return { owner, id, url: url.origin + "/permalink.php?story_fbid=" + id + "&id=" + owner };
  }
  const path = url.pathname.match(/^\/([a-z0-9.]+)\/posts\/([a-z0-9_-]+)\/?$/i);
  if (!path) return;
  const owner = facebookPageKey(url.origin + "/" + path[1]);
  if (owner) return { owner, id: path[2]!, url: url.origin + "/" + path[1] + "/posts/" + path[2] };
}

export function isSameFacebookPost(first: string, second: string) {
  const expected = facebookPost(first);
  const actual = facebookPost(second);
  return Boolean(expected && actual && expected.owner === actual.owner && expected.id === actual.id);
}
