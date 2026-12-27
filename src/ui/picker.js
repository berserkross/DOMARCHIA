export function pick(host, box, cancel, done) {
  const events = new AbortController();
  const options = { capture: true, signal: events.signal };
  const cursor = document.createElement("style");
  cursor.textContent = "* { cursor: crosshair !important }";
  document.head.append(cursor);
  cancel.hidden = false;
  function finish(selected = false) {
    events.abort();
    cursor.remove();
    cancel.hidden = box.hidden = true;
    done(selected);
  }
  cancel.addEventListener("click", () => finish(), options);
  window.addEventListener("keydown", e => {
    if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); finish(); }
  }, options);
  function target(e) {
    return e.target instanceof Element && e.target !== host ? e.target : null;
  }
  window.addEventListener("pointermove", e => {
    const element = target(e);
    box.hidden = !element;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    Object.assign(box.style, { left: rect.x + "px", top: rect.y + "px",
      width: rect.width + "px", height: rect.height + "px" });
  }, options);
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
    window.addEventListener(type, e => {
      const element = target(e);
      if (!element || !e.isTrusted) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (type !== "click") return;
      for (const old of document.querySelectorAll("[data-da-selected]")) old.removeAttribute("data-da-selected");
      element.dataset.daSelected = "true";
      const observer = new MutationObserver(() => {
        if (!element.isConnected || !element.hasAttribute("data-da-selected")) {
          element.removeAttribute("data-da-selected");
          observer.disconnect();
        }
      });
      observer.observe(document, { childList: true, subtree: true });
      observer.observe(element, { attributes: true, attributeFilter: ["data-da-selected"] });
      finish(true);
    }, options);
  }
}
