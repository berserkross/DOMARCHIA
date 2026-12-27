// Original line work, assembled from fixed paths. Command data is never markup.
const paths = {
  close: "M6 6l12 12M18 6 6 18",
  search: "M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM15 15l5 5",
  pick: "M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M4 15v4a1 1 0 0 0 1 1h4M10 10l11 4-5 2-2 5Z",
  manage: "M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm8 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z",
  terminal: "M4 6l6 6-6 6m8 0h8",
  settings: "M10 3h4l.6 2.3 2.3 1.3 2.3-.6 2 3.5-1.7 1.7v2.1l1.7 1.7-2 3.5-2.3-.6-2.3 1.3L14 21h-4l-.6-1.8-2.3-1.3-2.3.6-2-3.5 1.7-1.7v-2.1L2.8 9.5l2-3.5 2.3.6 2.3-1.3ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  "media:rate": "M3.6 18a9.4 9.4 0 1 1 16.8 0M12 14l5-5M6 13h.5M8 8.5l.3.4M12 7v.5M13.4 14a1.4 1.4 0 1 1-2.8 0 1.4 1.4 0 1 1 2.8 0Z",
  "media:list": "M4 5h16M4 11h8M4 17h6m5-6 6 4-6 4Z",
  "dom:revealPassword": "M2 12S5.5 5 12 5s10 7 10 7-3.5 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  "dom:outline": "M3 3h4v4H3Zm14 0h4v4h-4ZM3 17h4v4H3Zm14 0h4v4h-4ZM7 5h10M5 7v10m14-10v10M7 19h10",
  "clipboard:copySelection": "M9 4h6v4H9Zm0 2H6a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1h-3M9 12h6m-6 4h4",
  "clipboard:copyHTML": "M7 7l-5 5 5 5m10-10 5 5-5 5M14 4l-4 16",
  script: "M8 3q-3 0-3 3v3q0 3-3 3 3 0 3 3v3q0 3 3 3m8-18q3 0 3 3v3q0 3 3 3-3 0-3 3v3q0 3-3 3M10 12h.1m4 0h.1",
  action: "M12 3l9 9-9 9-9-9ZM9 12h6m-3-3v6",
  warning: "M12 3 2 20h20ZM12 9v5m0 3v.1",
};

export function glyph(name) {
  return `<svg class="glyph" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"
    stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round">
    <path d="${paths[name] ?? paths.action}"/></svg>`;
}

// Dynamic buttons already contain a text label. Only add the relevant local icon.
export function markCommand(button, command) {
  const ns = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(ns, "svg");
  const path = document.createElementNS(ns, "path");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("class", "glyph");
  icon.setAttribute("aria-hidden", "true");
  path.setAttribute("d", paths[command.actionId ?? command.id] ?? paths[command.kind] ?? paths.action);
  icon.append(path);
  button.prepend(icon);
}

export const crest = `<svg class="crest" width="42" height="46" viewBox="0 0 48 52" aria-hidden="true"
  fill="none" stroke="currentColor" stroke-width="1.5">
  <path d="M5 42V23a19 19 0 0 1 38 0v19M9 42V23a15 15 0 0 1 30 0v19M14 42V25a10 10 0 0 1 20 0v17"/>
  <path d="M2 45h44M6 49h36M3 23h13m16 0h13M3 27h13m16 0h13M3 41h13m16 0h13M24 0v11"/>
  <path d="M24 20 26 26 31 28 26 30 24 36 22 30 17 28 22 26Z" stroke="none" fill="currentColor"/>
  <path d="M24 35v9m-4-3v-3m8 3v-3" stroke-width="1"/>
</svg>`;

// A section through the arcade. Reuse the same arch at different elevations.
const arch = `<path d="M0 96V49a19 19 0 0 1 38 0v47M3 96V49a16 16 0 0 1 32 0v47M6 96V49a13 13 0 0 1 26 0v47M0 48h7m24 0h7M0 51h7m24 0h7M19 26v9M5 35l5 5m23-5-5 5"/>`;

export const arcade = `<svg class="arcade" viewBox="0 0 320 96" aria-hidden="true"
  stroke="currentColor" stroke-width=".85" fill="none">
  <g opacity=".4">
    <circle cx="171" cy="80" r="74"/><circle cx="171" cy="80" r="68"/>
    <path d="M0 80h320M68 49h200M171 0v94M94 8l154 88M248 8 94 96M18 90h290M50 27h225" stroke-dasharray="2 4"/>
  </g>
  <g opacity=".9">
    <path d="M117 96V44L171 12l54 32v52M114 44h114M127 44l44-26 44 26M117 48h108"/>
    <path d="M139 96V81a32 32 0 0 1 64 0v15m-59 0V81a27 27 0 0 1 54 0v15M131 48v48m80-48v48M136 81h11m48 0h11M136 84h11m48 0h11"/>
    <path d="M171 22l2.2 6.8L180 31l-6.8 2.2L171 40l-2.2-6.8L162 31l6.8-2.2Z" fill="currentColor"/>
  </g>
  <g opacity=".68">
    ${[3,41,79,225,263].map(x => `<g transform="translate(${x} 25)">${arch}</g>`).join("")}
    <path d="M0 51h117m108 0h95M0 54h117m108 0h95M113 44h9v52m98 0V44h9"/>
  </g>
</svg>`;
