// Rules stay in the top document. No pattern or browsing address is sent to
// a media agent. Path globs in the startup blacklist keep their old meaning.
function parseRule(value) {
  if (typeof value !== "string") return;
  const input = value.trim();
  if (!input || /[\s*@?#\\%]/.test(input)) return;
  const full = /^https?:\/\/[^/]+\/?$/i.test(input);
  if (full ? /:\/?$/.test(input) : /[:/]/.test(input)) return;
  try {
    const url = new URL(full ? input : "https://" + input);
    const hostname = url.hostname.replace(/\.$/, "");
    if (!hostname || hostname.split(".").includes("")) return;
    if (full) return { origin: url.origin };
    return { hostname };
  } catch { /* malformed rule */ }
}

export function validateMediaScope(scope) {
  if (scope === undefined) return;
  if (!scope || typeof scope !== "object" || Array.isArray(scope) ||
      Object.keys(scope).some(key => key !== "mode" && key !== "exclude") ||
      !["all", "filter", "top"].includes(scope.mode) || !Array.isArray(scope.exclude)) {
    throw new TypeError("媒体范围设置无效");
  }
  for (const [i, value] of scope.exclude.entries()) {
    if (!parseRule(value)) throw new TypeError("iframe 排除项第 " + (i + 1) + " 条应为域名或完整来源");
  }
}

export function mediaPolicy(blacklist, scope) {
  validateMediaScope(scope);
  const mode = scope?.mode ?? "all";
  if (mode !== "filter") return { mode };
  const rules = [...blacklist, ...scope.exclude].map(parseRule).filter(Boolean);
  return {
    mode,
    excludes(origin) {
      const hostname = new URL(origin).hostname.replace(/\.$/, "");
      return rules.some(rule => rule.origin ? rule.origin === origin :
        hostname === rule.hostname || hostname.endsWith("." + rule.hostname));
    }
  };
}
