export async function readValue(key, fallback) {
  if (typeof GM !== "undefined" && typeof GM.getValue === "function") {
    return GM.getValue(key, fallback);
  }
  if (typeof GM_getValue === "function") return GM_getValue(key, fallback);
  throw new Error("脚本管理器未提供 GM 存储读取接口");
}

export async function writeValue(key, value) {
  if (value === undefined) {
    if (typeof GM !== "undefined" && typeof GM.deleteValue === "function") return GM.deleteValue(key);
    return GM_deleteValue(key);
  }
  if (typeof GM !== "undefined" && typeof GM.setValue === "function") return GM.setValue(key, value);
  return GM_setValue(key, value);
}

export async function copyText(text) {
  if (typeof GM !== "undefined" && typeof GM.setClipboard === "function") return GM.setClipboard(text);
  return GM_setClipboard(text);
}
