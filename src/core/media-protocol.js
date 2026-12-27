const validNonce = value => typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
const validId = value => typeof value === "string" && /^m\d{1,6}$/.test(value);
const integer = (value, max) => Number.isInteger(value) && value >= 0 && value <= max;
const listErrors = ["unsupported", "internal", "identity"];
const rateErrors = [...listErrors, "stale", "bad-targets"];

export const validRate = rate => Number.isFinite(rate) && rate >= 0.25 && rate <= 4;
export const validCounts = ({ count, stale }) =>
  integer(count, 10000) && integer(stale, 10000) && count + stale <= 10000;

// Malformed envelopes get no reply. Bad target sets are a protocol error
// and must never be treated as an omitted (apply-to-all) selection.
export function validateRequest(data) {
  if (data?.ns !== "domarchia" || data.v !== 1 || !validNonce(data.nonce)) return;
  if (data.type === "media:list") {
    if ("rate" in data || "targets" in data || "listNonce" in data) return;
  } else if (data.type === "media:rate") {
    if (!validRate(data.rate)) return;
    if ("listNonce" in data && (!validNonce(data.listNonce) || !("targets" in data))) return;
    if ("targets" in data) {
      if (!Array.isArray(data.targets) || data.targets.length > 100) return "bad-targets";
      for (const id of data.targets) if (!validId(id)) return "bad-targets";
    }
  } else return;
  return "ok";
}

export function httpOrigin(value) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    if (url.protocol === "http:" || url.protocol === "https:") return url.origin;
  } catch { /* invalid or opaque */ }
  return "";
}

export function cleanItems(items) {
  if (!Array.isArray(items) || items.length > 1000) return null;
  const result = [], seen = new Set();
  for (const item of items) {
    if (!validId(item?.id) || seen.has(item.id) ||
        (item.kind !== "video" && item.kind !== "audio") ||
        !integer(item.durationSec, 86400) || typeof item.paused !== "boolean") continue;
    const { id, kind, durationSec, paused } = item;
    result.push({ id, kind, durationSec, paused });
    seen.add(id);
  }
  return result;
}

export function parseReply(data, request) {
  if (data?.ns !== "domarchia" || data.v !== 1 || data.nonce !== request.nonce ||
      data.type !== request.type + ":result" || typeof data.ok !== "boolean") return;
  const list = request.type === "media:list";
  if (!data.ok) {
    if (!(list ? listErrors : rateErrors).includes(data.code)) return;
    if (list ? !Array.isArray(data.items) || data.items.length : data.count !== 0) return;
    return { ok: false, code: data.code };
  }
  if (list) {
    const origin = httpOrigin(data.referrerOrigin);
    // The collector reports malformed lists as explicit rejections.
    return { ok: true, items: data.items, referrerOrigin: origin === data.referrerOrigin ? origin : "" };
  }
  if (validCounts(data)) return { ok: true, count: data.count, stale: data.stale };
}
