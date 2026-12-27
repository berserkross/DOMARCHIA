export const editions = [
  { name: "DOMARCHIA", entry: "src/main.js", output: "dist/domarchia.user.js", local: false },
  { name: "DOMARCHIA 无代理版", entry: "src/noagent.js", output: "dist/domarchia-noagent.user.js", local: true }
];

export function headerFor(edition, source) {
  const header = source.replaceAll("\r\n", "\n").trimEnd();
  if (!/^\/\/ @name +DOMARCHIA$/m.test(header) || /@noframes/.test(header)) {
    throw new Error("标准版元数据不符合预期");
  }
  if (!edition.local) return header;
  return header.replace(/^\/\/ @name +DOMARCHIA$/m, "// @name         " + edition.name)
    .replace(/^\/\/ @description +.*$/m, "// @description  只在顶层运行的桌面网页控制台，可调整同源媒体")
    .replace("// @run-at", "// @noframes\n// @run-at");
}
