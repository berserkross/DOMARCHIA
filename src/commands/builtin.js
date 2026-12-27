import { copyText } from "../core/shim/gm-api.js";
import { createMediaIndex } from "../core/media.js";

function selection() {
  const target = document.querySelector('[data-da-selected="true"]');
  if (!target) throw new Error("请先选取元素");
  return target;
}

const number = (label, initial, min, max) => ({
  label, default: initial, validate: n => Number.isFinite(n) && n >= min && n <= max
});

export const definitions = [
  {
    id: "media:rate", name: "媒体倍速", parameters: { rate: number("倍速", 2, 0.25, 4) },
    async handler({ rate, targets }, host, context) {
      if (context) return context.frames.rate(rate, targets ?? context.targets);
      const media = document.querySelectorAll("video,audio");
      for (const element of media) element.playbackRate = rate;
      return "已调整 " + media.length + " 个媒体元素";
    }
  },
  {
    id: "media:list", name: "媒体列表",
    async handler(args, host, context) {
      if (context) return context.frames.list();
      return createMediaIndex().list([{ frame: 0, doc: document, elements: document.querySelectorAll("video,audio") }]);
    }
  },
  {
    id: "dom:revealPassword", name: "显示密码", danger: true,
    handler() {
      const inputs = document.querySelectorAll('input[type=password]');
      for (const input of inputs) input.type = "text";
      return "已显示 " + inputs.length + " 个密码框";
    }
  },
  {
    id: "dom:outline", name: "元素描边", parameters: {
      color: { label: "颜色", default: "#008577", validate: s => typeof s === "string" && /^#[0-9a-f]{6}$/i.test(s) },
      width: number("线宽", 1, 1, 12)
    },
    handler({ color, width }, host) {
      for (const element of document.querySelectorAll("body, body *")) {
        if (element === host || !element.style) continue;
        element.style.outline = width + "px solid " + color;
        element.dataset.daOutlined = "true";
      }
      return "已应用描边";
    }
  },
  ...[["copySelection", "复制文本"], ["copyHTML", "复制 HTML"]].map(([id, name]) => ({
    id: "clipboard:" + id, name, async handler() {
      const target = selection();
      await copyText(id === "copyHTML" ? target.outerHTML : target.textContent);
      return "已复制";
    }
  }))
].map(action => ({ ...action, allowReference: true }));
