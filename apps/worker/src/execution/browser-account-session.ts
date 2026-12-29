import type { PlannedAction } from "../conversion/types/conversion.types.js";

export const browserAccountProviders = {
  instagram: {
    label: "Instagram",
    loginUrl: "https://www.instagram.com/accounts/login/",
    hosts: ["instagram.com", "www.instagram.com"],
    cookieDomains: ["instagram.com", "www.instagram.com"],
    authCookies: ["sessionid"],
    signInPath: /^\/(?:accounts\/(?:login|onetap|two_factor|signup|password|suspended)|challenge|checkpoint)(?:\/|$)/i,
  },
  gmail: {
    label: "Gmail",
    loginUrl: "https://mail.google.com/mail/",
    hosts: ["mail.google.com"],
    cookieDomains: ["google.com", "mail.google.com"],
    authCookies: ["SID", "__Secure-1PSID", "__Secure-3PSID"],
    signInPath: /^\/(?:accounts|signin)(?:\/|$)/i,
  },
  tiktok: {
    label: "TikTok",
    loginUrl: "https://www.tiktok.com/login",
    hosts: ["tiktok.com", "www.tiktok.com"],
    cookieDomains: ["tiktok.com", "www.tiktok.com"],
    authCookies: ["sessionid", "sessionid_ss"],
    signInPath: /^\/(?:login|signup|challenge)(?:\/|$)/i,
  },
  facebook: {
    label: "Facebook",
    loginUrl: "https://www.facebook.com/login/",
    hosts: ["facebook.com", "www.facebook.com", "messenger.com", "www.messenger.com"],
    cookieDomains: ["facebook.com", "www.facebook.com", "messenger.com", "www.messenger.com"],
    authCookies: ["c_user"],
    signInPath: /^\/(?:login(?:\.php)?|checkpoint|recover|two_step_verification)(?:\/|$)/i,
  },
};

export type BrowserAccountProvider = keyof typeof browserAccountProviders;
export const browserAccountProviderIds = Object.keys(browserAccountProviders) as BrowserAccountProvider[];

export function browserAccountStateVariable(provider: BrowserAccountProvider) {
  return `QA_${provider.toUpperCase()}_STORAGE_STATE`;
}

export function browserAccountProviderForUrl(value: string): BrowserAccountProvider | undefined {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.port || url.username || url.password) return undefined;
    return browserAccountProviderIds.find(provider => browserAccountProviders[provider].hosts.includes(url.hostname));
  } catch {
    return undefined;
  }
}

export function isBrowserAccountSignInUrl(provider: BrowserAccountProvider, value: string): boolean {
  if (provider === "gmail" && value.startsWith("https://accounts.google.com/")) return true;
  return browserAccountProviderForUrl(value) === provider && browserAccountProviders[provider].signInPath.test(new URL(value).pathname);
}

export function facebookMessengerThreadId(value: string): string | undefined {
  if (browserAccountProviderForUrl(value) !== "facebook") return undefined;
  const { hostname, pathname } = new URL(value);
  const prefix = hostname.endsWith(".facebook.com") || hostname === "facebook.com" ? "messages/" : "";
  return pathname.match(new RegExp(`^/${prefix}(?:e2ee/)?t/([A-Za-z0-9._-]+)/?$`, "i"))?.[1];
}

export function facebookMessagesUrl(value: string, origins?: ReadonlySet<string>): string {
  const id = facebookMessengerThreadId(value);
  const facebook = "https://www.facebook.com";
  if (!id || (origins && !origins.has(facebook))) return value;
  const url = new URL(value);
  if (!["messenger.com", "www.messenger.com"].includes(url.hostname)) return value;
  return facebook + "/messages" + url.pathname;
}

export function browserAccountProviderForCase(actions: readonly PlannedAction[]): BrowserAccountProvider | undefined {
  const first = actions[0];
  if (first?.type !== "navigate") return undefined;
  const provider = browserAccountProviderForUrl(first.url);
  return provider && !isBrowserAccountSignInUrl(provider, first.url) ? provider : undefined;
}

export function requiresBrowserAccountSignIn(provider: BrowserAccountProvider, actions: readonly PlannedAction[]): boolean {
  const first = actions[0];
  if (provider === "gmail") return true;
  if (provider === "instagram" && actions.some(action => action.type === "verifyLinkedInstagramReply")) return true;
  if (provider === "instagram" && first?.type === "navigate" && isInstagramPostUrl(first.url)
    && actions.some(action => action.type === "click" && /^post$/i.test(action.locator.name ?? action.locator.value))) return true;
  if (first?.type === "navigate" && /^\/(?:direct|messages|t)(?:\/|$)/i.test(new URL(first.url).pathname)) return true;
  return actions.some(action => action.type === "click" && /^(?:message|send message|comment|write a comment|reply|messenger|inbox)$/i.test(action.locator.name ?? action.locator.value));
}

export function isInstagramPostUrl(value: string): boolean {
  return browserAccountProviderForUrl(value) === "instagram" && /^\/p\/[A-Za-z0-9_-]+\/?$/.test(new URL(value).pathname);
}
