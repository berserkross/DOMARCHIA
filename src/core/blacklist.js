export const defaultBlacklist = ["chrome://*", "about:*", "paypal.com", "alipay.com",
  "bankofchina.com", "hsbc.com.hk", "mail.google.com", "outlook.live.com"];

function globMatches(href, pattern) {
  const pieces = pattern.split(/\*+/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp("^" + pieces.join(".*") + "$", "i").test(href);
}

// A serialized http(s) URL always has an authority and a leading path slash.
// NUL cannot occur literally in those URLs or in the allowed rule here. A
// wildcard that consumes it must therefore cover any replacement text.
export function blocksEverySite(patterns) {
  const globs = patterns.filter(pattern => pattern.includes("*") && !pattern.includes("\0") &&
    pattern.replace(/\*/g, "").length <= "https:///".length);
  return ["http://\0/\0", "https://\0/\0"].every(shape => globs.some(pattern => globMatches(shape, pattern)));
}

export function isBlocked(href, patterns) {
  const url = new URL(href);
  return patterns.some(pattern => {
    if (/^[a-z0-9.-]+$/i.test(pattern)) {
      const domain = pattern.toLowerCase();
      return url.hostname === domain || url.hostname.endsWith("." + domain);
    }
    return globMatches(href, pattern);
  });
}
