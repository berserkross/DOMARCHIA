export const defaultBlacklist = ["chrome://*", "about:*", "paypal.com", "alipay.com",
  "bankofchina.com", "hsbc.com.hk", "mail.google.com", "outlook.live.com"];

export function isBlocked(href, patterns) {
  const url = new URL(href);
  return patterns.some(pattern => {
    if (/^[a-z0-9.-]+$/i.test(pattern)) {
      const domain = pattern.toLowerCase();
      return url.hostname === domain || url.hostname.endsWith("." + domain);
    }
    const pieces = pattern.split(/\*+/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return new RegExp("^" + pieces.join(".*") + "$", "i").test(href);
  });
}
