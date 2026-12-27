import { createMediaIndex } from "./media.js";
import { httpOrigin, validateRequest } from "./media-protocol.js";

export function startFrameAgent(win) {
  if (typeof win.addEventListener !== "function" || typeof win.postMessage !== "function") return;
  const index = createMediaIndex();
  let lastList;
  win.addEventListener("message", event => {
    if (event.isTrusted === false || event.source !== win.top) return;
    const data = event.data;
    const verdict = validateRequest(data);
    if (!verdict) return;
    const port = event.ports?.[0];
    if (!port && (!event.origin || event.origin === "null")) return;
    const list = data.type === "media:list";
    const reply = { ns: "domarchia", v: 1, type: data.type + ":result", nonce: data.nonce };
    function fail(code) {
      Object.assign(reply, { ok: false, code }, list ? { items: [], referrerOrigin: "" } : { count: 0 });
    }

    try {
      if (verdict !== "ok") {
        fail(verdict);
      } else if (list) {
        const { local } = index.scan(win.document);
        const items = index.list(local).slice(0, 1000).map(({ frame, ...item }) => item);
        let referrerOrigin = "";
        try { referrerOrigin = httpOrigin(win.document.referrer); } catch { /* not exposed */ }
        lastList = data.nonce;
        Object.assign(reply, { ok: true, items, referrerOrigin });
      } else if (data.listNonce && data.listNonce !== lastList) {
        fail("stale");
      } else {
        const { local } = index.scan(win.document);
        Object.assign(reply, { ok: true }, index.apply(local, data.rate, data.targets));
      }
    } catch { fail("internal"); }

    try {
      if (port) port.postMessage(reply);
      else event.source.postMessage(reply, event.origin);
    } catch { /* sender navigated or closed its port */ }
    finally { port?.close?.(); }
  });
}
