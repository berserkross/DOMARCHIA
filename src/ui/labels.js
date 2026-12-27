// Labels and rules come from external JSON. Keep the DOM text-only, including
// direction controls that could otherwise make an ID appear to belong to a name.
export function isolate(value) {
  return value.replace(/[\u0000-\u001f\u007f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, "�");
}

export function riskMessage(id, source) {
  if (source !== undefined) return "这段代码可能读取页面数据或发起网络请求。请先核对源码。";
  if (id === "dom:revealPassword") return "将明文显示当前页面的密码。请确认周围无人旁观。";
  return "请核对本次要运行的动作。";
}
