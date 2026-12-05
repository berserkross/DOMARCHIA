# ADR 0007 · iframe 媒体控制：顶层承诺与无界面 frame 代理

2026-12-05 · 已采纳（v0.2 范围决策；实现与真机验收待排期）。

## 决策摘要

v0.2 同时支持同源与跨源 iframe 的媒体倍速。控制台仍只在顶层页面挂载；跨源 iframe 由无界面代理接收顶层消息并设置本 frame 内媒体的 `playbackRate`。为此移除 `@noframes`，并把“只在顶层页面启动”明确为“控制台 UI 只在顶层挂载”，而不是“脚本代码永不在子 frame 执行”。

## 背景

- ADR 0004 用 `@noframes` 把控制台限定在顶层，并把 iframe 内媒体控制留到 v0.2；首版没有跨 frame 消息协议。
- 当前 `src/main.js` 在 `window.top !== window.self` 时直接返回；`src/commands/builtin.js` 的 `media:rate` 只查询当前 `document` 的 `video,audio`。
- v0.2 的目标是两者都解决：同源 iframe 可直达 DOM；跨源 iframe 受同源策略限制，必须让代码进入子 frame，或依赖站点自有播放器 API。后者不通用，前者需要一条消息协议。
- README 现有措辞：“控制台只在顶层页面启动”“iframe 内的页面不挂载控制台”“iframe 内的媒体控制尚未实现”。

## 承诺的解释（关键决策）

“只在顶层页面启动”有两种读法：

| 读法 | 后果 |
|---|---|
| 严格：脚本代码永不在子 frame 执行 | 跨源 iframe 的 DOM 不可达，通用方案不存在；只能为提供官方播放器 API 的站点写适配，覆盖有限，与 v0.2 目标冲突。 |
| UI 层：控制台 / 主球 / 面板只在顶层挂载 | 子 frame 可以运行无界面代理；跨源通用控制可行；用户可见行为与承诺一致。 |

**本 ADR 采用 UI 层解释。** 理由：

1. 现有文字约束的是“控制台”“挂载”，不是脚本执行；ADR 0004 把 iframe 控制留到 v0.2，若同时禁止 frame 执行，该计划自相矛盾。
2. 代理能力压到最小：不挂 UI、不读写配置、不调用 `GM.*`、不发网络请求、不向页面暴露 API；只响应一条媒体倍速消息。
3. 承诺的用户价值是“不会在每个 iframe 里冒出第二个控制台”，而不是“脚本绝不进入 iframe”；实现落地时把 README 改成后者可验证的表述。

**代价**：脚本注入面扩大到所有 http/https 子 frame。用“被动启动（只挂一个消息监听）+ 逐条校验 + 最小命令集”抵消；不引入轮询、观察器或持久状态。

## 架构

### 顶层（唯一控制台）

- 启动流程不变：顶层加载配置、检查黑名单、挂载面板。
- 生成每次顶层页面加载一枚 16 字节随机 `nonce`（`crypto.getRandomValues`），仅用于关联请求与回复，不作为认证密钥。
- `media:rate` 执行时：
  1. 设置顶层文档内所有 `video,audio` 的 `playbackRate`；
  2. 递归进入同源 iframe 的 `contentDocument`，设置其中的媒体（深度上限 8，`visited` 防重）；
  3. 收集“经同源文档可达”的跨源 iframe 的 `contentWindow`，向每个发送一条消息；
  4. 等待回复，超时 800ms；超时的 frame 计入“未响应”，不影响其他媒体。
- 不向同源 frame 发消息，避免与直接 DOM 操作重复。
- 不覆盖“跨源 frame 内部的跨源子 frame”：顶层看不到那个 WindowProxy，v0.2 不保证。

### frame 代理（无界面）

- `window.top !== window.self` 时进入代理模式；不加载配置、不挂载面板、不写存储、不调用 `GM.*`。
- 只注册一个 `message` 监听；消息不合法就静默丢弃，不抛错、不回错误详情。
- 只操作本 frame 文档及其同源子树中的 `video,audio`；不向跨源子 frame 转发。
- 回复只含 `ok`、`count` 和固定错误码；不含 URL、页面内容、堆栈。
- 不做轮询，不观察 DOM 变化，不持久化任何状态。
- 现有 `node --test` 的“子 frame 跳过存储”用例继续成立：代理引导只做 `window.top` 比较和 `message` 监听，不读配置；测试桩缺少相关 DOM API 时不得抛错。

### 消息协议

请求（顶层 → frame）：

```js
{
  ns: "domarchia", v: 1, type: "media:rate",
  nonce: "<32 hex>", rate: 2
}
```

回复（frame → 顶层）：

```js
{ ns: "domarchia", v: 1, type: "media:rate:result",
  nonce: "<同一个>", ok: true, count: 3 }
```

规则：

- 顶层用 `postMessage(request, "*")` 发送：首条消息前不知道 frame origin；消息不含用户数据或配置，`*` 的暴露面仅为 `rate` 与随机 `nonce`。
- frame 只接受 `event.source === window.top`；校验 `ns`、`v`、`type`、`nonce` 格式与 `rate` 为 0.25–4 的有限数；否则丢弃。
- frame 用 `event.source.postMessage(reply, event.origin)` 回复，`targetOrigin` 为顶层实际 origin。
- 顶层按 `event.source` 关联目标 frame，并校验 `nonce`、`ok`、`count`（0–10000 的整数）；不匹配的回复丢弃。
- `nonce` 是关联 ID，不是秘密：embedding page 的脚本可以观察到发给它的消息；协议的认证边界是 `event.source === window.top`，不是 `nonce`。
- 命令幂等：重复设置同一倍速无副作用。

### 命令语义

- 只改 `playbackRate`，范围 0.25–4；不新增播放、暂停或音量命令。
- 结果为一行中文：`已调整 N 个媒体元素；跨源 frame M 个已响应，K 个未响应`。没有跨源 frame 时省略后半句。
- `N` 含顶层、同源子树与已响应 frame 的计数；未响应 frame 中的媒体不计入。
- 参数校验沿用现有 `number("倍速", 2, 0.25, 4)`；代理侧再做一次 clamp，防止伪造消息越界。

## 黑名单与启动

- 顶层黑名单语义不变：命中则不挂载、不生成 nonce、不发消息。
- 子 frame 代理无法跨源读取顶层 URL；它只被动监听。顶层被黑名单拦截时，frame 里的代理仍会加载，但不会收到任何消息，也不做任何事。
- v0.2 不做逐 frame 黑名单：顶层读不到跨源 frame URL；把黑名单发进 frame 会泄露给嵌入页脚本；frame 读 `GM` 存储会扩大注入面。现有黑名单本就是启动级而非过滤级，保持这一语义。
- `chrome://`、`about:` 等不在 `@match *://*/*` 内，不会注入。

## 安全与隐私

- 威胁模型：嵌入页脚本（与顶层同源）可以观察或伪造发给代理的消息，因此代理不把自己当安全边界；它只暴露倍速，不暴露页面数据、不联网、不写存储。兄弟 frame 无法伪造，因为 `event.source` 必须是 `window.top`。
- 顶层页面脚本也能直接调用代理、绕过面板；v0.2 接受，因为能力仅限倍速。新增任何命令都要重新做这一评估。
- 无 `eval`、无动态 `<script>`、无 `GM_xmlhttpRequest`、无新依赖。
- 顶层隐私承诺不变：无遥测、无外发、配置只在管理器存储；代理不读配置。

## 兼容与验收

真机验收仍由维护者运行 `scripts/qa-step4.py`，三种管理器全部通过才算通过。新增用例：

1. 同源 iframe 内的视频倍速生效。
2. 跨源 iframe（两个本地 origin）内的视频倍速生效。
3. iframe 内不出现控制台 UI；现有 `iframe` 用例保持通过。
4. 顶层命中黑名单时，iframe 内媒体不被修改。
5. 无响应或被沙箱禁止脚本的 frame 不阻塞顶层与其他媒体，结果显示部分成功。
6. 嵌套同源 iframe 生效；跨源 frame 内部的跨源子 frame 不在 v0.2 保证范围。

本地四步仍为 `pnpm build`、`pnpm check:dist`、`pnpm check:docs`、`node --test`；新增纯函数测试覆盖消息校验、速率 clamp、同源/跨源分类与超时聚合。

## 被否方案

- **保留 `@noframes`，只做同源**：不满足“跨源也要解决”。
- **站点适配（YouTube / Vimeo 官方 API）**：覆盖有限，仍需逐站维护；可作为后续增强，不作为通用层。
- **在顶层注入页面脚本去操作跨源 frame**：同源策略禁止。
- **常驻握手 + MutationObserver 监控动态 frame**：v0.2 不需要；按命令即时扫描更小、更少状态。
- **逐 frame 黑名单（v0.2）**：收益不足以抵消配置泄露与存储注入面；列为 v0.3 候选。
- **把代理做成第二个用户脚本**：分发与版本同步成本更高，收益不明显。

## 后果

- 正面：同源与跨源统一由一条最小协议覆盖；顶层 UI 与承诺不变；无新依赖，产物增量小。
- 负面：脚本在所有 http/https 子 frame 中执行（被动）；跨源嵌入页可观察倍速消息；三管理器与 `qa-step4.py` 需要新增回归项。
- 实现落地时同步更新 README 的“兼容与限制”段与 `docs/handoff-dsh.md` 第 5 节第 1 条；本 ADR 不预先改用户文档。

## 未决问题

- 是否在 v0.2 提供“媒体列表 / 选择目标”，还是继续“全部应用”？本 ADR 按“全部应用”写。
- 是否给代理加 `document.referrer` 黑名单提示？暂不加，避免把不可靠的 referrer 当安全边界。
- iframe 内原生全屏时的控制台可见性：沿用 ADR 0004 的“不列入 MVP 验收”。
