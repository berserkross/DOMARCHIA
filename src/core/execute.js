function runPage(source) {
  const script = document.createElement("script");
  // Only a display result crosses back. No userscript API or command listener is exposed.
  const finished = new Promise((resolve, reject) => {
    script.addEventListener("domarchia-result", () => {
      if (script.dataset.error === "true") reject(new Error(script.textContent));
      else resolve(script.textContent);
    }, { once: true });
  });
  script.textContent = `(function (element) {
    "use strict";
    element.dataset.started = "true";
    function finish(value, error) {
      try { element.textContent = value == null ? "已执行" : String(value); }
      catch { element.textContent = "执行结果无法显示"; }
      element.dataset.error = String(error);
      element.dispatchEvent(new Event("domarchia-result"));
    }
    (async function () {
${source}
    })().then(value => finish(value, false), error => finish(error?.message ?? error, true));
  })(document.currentScript);`;
  try {
    document.documentElement.append(script);
    if (script.dataset.started !== "true") throw new Error("页面未执行脚本，请检查源码语法或页面的内容安全策略。");
  } finally {
    script.remove();
  }
  return finished;
}

function runSandbox(source) {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  return new AsyncFunction('"use strict";\n' + source)();
}

export function parseLine(text, world) {
  const line = text.trimStart();
  if (line.startsWith("eval:")) {
    const source = line.slice(5);
    if (!source.trim()) throw new Error("请在 eval: 后输入 JavaScript");
    return { kind: "script", name: "手输 JS", source, world, danger: true, enabled: true };
  }
  return line.trim();
}

export async function execute(request, registry, args, host, confirm,
    runners = { sandbox: runSandbox, page: runPage }, context) {
  const command = typeof request === "string" ? registry.get(request) : request;
  if (!command?.enabled) throw new Error("命令不存在或已停用。手输 JS 请使用 eval: 前缀。");
  const action = command.kind === "action" ? registry.get(command.actionId) : command;
  const name = command.name || action.name || command.id;
  const world = command.world;
  if (world !== "sandbox" && world !== "page") throw new Error("执行域无效");
  const isScript = command.kind === "script";
  if ((isScript || command.danger || world === "page") &&
      !await confirm({ name, world, source: isScript ? command.source : undefined })) return "已取消";
  if (isScript) return (await runners[world](command.source)) ?? "已执行";
  if (world === "page") throw new Error("此内置动作缺少页面执行实现");
  const values = {};
  for (const [key, rule] of Object.entries(action.parameters ?? {})) {
    const value = args?.[key] ?? command.args?.[key] ?? rule.default;
    if (!rule.validate(value)) throw new Error(rule.label + "参数无效");
    values[key] = value;
  }
  return action.handler(values, host, context);
}
