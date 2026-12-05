# ADR 0007 · iframe 媒体控制：顶层承诺与无界面 frame 代理

2026-12-05 · 已采纳（v0.2 范围决策；实现与真机验收待排期）。本版按维护者组织的三路独立审查 + 三路交叉复核（28 条）修订。

> 本 ADR 修订 ADR 0004 的 `@noframes` 条款：移除 `@noframes`，iframe 媒体控制改由无界面 frame 代理实现。ADR 0004 末尾已追加修订行。

## 决策摘要

v0.2 同时支持同源与跨源 iframe 的媒体倍速。控制台仍只在顶层页面挂载；子 frame 只运行无界面代理，不读配置、不挂 UI、不写存储、不调 `GM.*`、不发网络请求。跨源消息优先用 `MessageChannel` 端口回复；端口不可用时才回退到 `event.source` 同一性，且必须先通过本文的探针。任何未验证的同一性都不当作已成立的认证边界。

## 背景

- ADR 0004 用 `@noframes` 把控制台限定在顶层，并把 iframe 内媒体控制留到 v0.2；首版没有跨 frame 消息协议。
- `scripts/header.txt:8` 是 `@noframes` 的实际位置；`:9-10` 是 `@sandbox DOM` 与 `@inject-into content`。只改 `src/` 不会让代理进入 frame。
- 当前 `src/main.js:8` 在 `window.top !== window.self` 时直接返回；`:12` 在加载配置之后才检查黑名单。`src/commands/builtin.js:15-20` 的 `media:rate` 只查询当前 `document` 的 `video,audio`。
- v0.2 的目标是两者都解决：同源 iframe 可直达 DOM；跨源 iframe 受同源策略限制，必须让代码进入子 frame，或依赖站点自有播放器 API。后者不通用，前者需要一条消息协议。
- README 现有措辞见 `README.md:5`、`:30`、`:49`、`:50`、`:52`；这些不是同义改写，而是语义修订，实现时必须逐行更新（见“接口与实现清单”）。

## 承诺的解释（关键决策）

“只在顶层页面启动”有两种读法：

| 读法 | 后果 |
|---|---|
| 严格：脚本代码永不在子 frame 执行 | 跨源 iframe 的 DOM 不可达，通用方案不存在；只能为提供官方播放器 API 的站点写适配，覆盖有限，与 v0.2 目标冲突。 |
| UI 层：控制台 / 主球 / 面板只在顶层挂载 | 子 frame 可以运行无界面代理；跨源通用控制可行；用户可见行为与承诺一致。 |

**本 ADR 采用 UI 层解释。** 理由：

1. 现有文字约束的是“控制台”“挂载”，不是脚本执行；ADR 0004 把 iframe 控制留到 v0.2，若同时禁止 frame 执行，该计划自相矛盾。
2. 代理能力压到最小：不挂 UI、不读写配置、不调用 `GM.*`、不发网络请求、不向页面暴露 API；只响应一条媒体倍速消息。
3. 承诺的用户价值是“不会在每个 iframe 里冒出第二个控制台”，而不是“脚本绝不进入 iframe”。

**代价**：脚本注入面扩大到所有 http/https 子 frame；README 必须从“只在顶层启动”改为“控制台只在顶层挂载，iframe 内只运行无界面代理”，并新增“黑名单不阻止已注入代理被页面脚本驱动”的说明。

## 执行世界与身份校验

`@sandbox DOM` + `@inject-into content` 意味着脚本运行在管理器提供的内容脚本侧执行世界，`window`、`top`、`event.source`、`contentWindow` 都可能是包装器，而不是页面里的原始 WindowProxy。三家管理器的 frame 上下文里，这些包装器的同一性没有实测证据；ADR 旧版把 `event.source === window.top` 直接当安全边界，这个前提不成立。

按管理器/版本的现状如下；这里的 world 指管理器实际注入的 JS 世界（页面主世界 vs 内容脚本隔离世界），默认隔离不等于包装器同一性已证。“实测 world”必须在实现第 0 步填写，未填前不得把任何同一性比较写成已成立。

| 管理器 | 版本 | 配置声明的执行世界 | 实测 world（第 0 步填） | ① frame 识别 top | ② frame 回复 top | ③ top 识别 frame |
|---|---|---|---|---|---|---|
| Tampermonkey | 5.5.0 | 内容脚本沙箱（`@sandbox DOM` + `@inject-into content`） | 待测 | 待测 | 待测 | 待测 |
| Violentmonkey | 2.50.0 | 内容脚本沙箱 | 待测 | 待测 | 待测 | 待测 |
| ScriptCat | 1.5.2 | 内容脚本沙箱（需先开两个可选权限） | 待测 | 待测 | 待测 | 待测 |

### 实现第 0 步：身份探针与端口探针

在本地双 origin 测试页上，对每个管理器/版本各跑一次，结果记入验收资产（建议 `artifacts/<日期>-iframe-probe/`）：

1. **frame 识别 top**：顶层向 frame 发探针，frame 检查 `event.source === window.top`，把布尔结果回传。
2. **frame 回复 top**：frame 用 `event.source.postMessage(reply, event.origin)` 回传；顶层确认收到，并记录 `event.origin`。
3. **top 识别 frame**：顶层保存 `contentWindow`，收到回复时检查 `event.source === savedContentWindow`。
4. **端口兜底探针**：顶层用 `MessageChannel` 把 `port1` 随 `postMessage` 转移给 frame，frame 用该端口回传，顶层在 `port2` 收到。此探针只用于决定是否启用端口路径，不替代前三项。

### 探针失败时的兜底与 fail-closed

- 四项全过：默认端口路径；只有端口转移失败时才启用 `event.source` 同一性兼容回退，顶层按保存的 `contentWindow` 关联回复。
- ③ 失败、①/② 通过：不把 `event.source` 当回复关联依据；改用端口路径，顶层按 `port2` 关联。
- ① 或 ② 失败、端口探针通过：frame 不依赖 `event.source` 识别 top，改为只接受带转移端口的请求；顶层按端口关联。端口路径的信任边界是“端口能力”，不是未验证的同一性。
- 端口转移失败且 ③ 失败：source 无法关联回复，标 `unsupported`；不启用 source 回退。
- 四项都失败：该管理器/该站点标记 `unsupported`，不发送、不计成功，也不把 timeout 说成“没脚本”。

**状态口径**（顶层必须能区分“代理拒收”与“没有回复”）：

| 状态 | 含义 | 是否算成功 |
|---|---|---|
| `ack` | 代理回复 `ok:true` 且 `count` 合法 | 是 |
| `rejected` | 代理回复 `ok:false` + `code`；证明代理在运行并拒收 | 否 |
| `no-agent` | **端口路径**：端口已转移，800ms 无回复；正常代理必须回复，故按“未注入/未运行”处理 | 否 |
| `timeout` | **source 回退路径**：800ms 无回复；只能写“未响应”，不能推断“没脚本” | 否 |
| `unsupported` | 探针/端口不可用，未建立通道 | 否 |
| `navigating` | 执行时 frame 正在导航或尚未注入 | 否；单列，不混入 timeout |

顶层默认每个请求都附带 `MessageChannel` 端口；端口路径是正常路径，也是验收路径。source 回退只在端口转移失败且三项探针全过时启用，仅作兼容诊断，不参与验收。`no-agent` 只在端口路径使用：端口已转移而正常代理必须回复，无回复按“未注入/未运行”处理；对抗性页面脚本可以吞掉端口，因此这不是安全结论。source 路径无回复一律记 `timeout`，不记 `no-agent`。`rejected` 证明代理在运行并拒收；`no-agent` 与 `timeout` 都不算成功。

## 架构

### 顶层（唯一控制台）

- 启动顺序：`window.top` 比较 → 加载配置 → 黑名单检查 → 创建顶层会话 → 挂载面板。`scripts/header.txt:8` 的 `@noframes` 移除后，子 frame 会进入代理分支，不再走这里。
- `src/main.js` 在 `isBlocked` 之后创建顶层会话对象（`createTopSession`），包含：
  - `nextNonce()`：**每个请求**一枚 16 字节随机值（32 hex），不是每页一枚；
  - `send(frame, request, options)`：负责 `postMessage` / 端口转移 / 超时；
  - `collect(sources, send, timeoutMs, schedule)`：超时聚合的纯函数入口。
- 顶层会话通过 `mountPanel(registry, store, session)` 注入；`execute` 增加可选 `context` 参数并传给 handler。handler 只读会话，不在 handler 内临时生成 nonce。
- `media:rate` 执行时：
  1. 设置顶层文档内所有 `video,audio` 的 `playbackRate`；
  2. 递归进入同源 iframe 的 `contentDocument`，设置其中的媒体（深度上限 8，`visited` 记录 `Document`，跳过自身 ShadowRoot）；
  3. 收集“经同源文档可达”的跨源 iframe 的 `contentWindow`，逐个建立请求；
  4. 聚合回复；没有跨源 source 时立即返回，不启动 800ms 计时器。
- 不向同源 frame 发消息，避免与直接 DOM 操作重复。
- **范围选择**：v0.2 只保证第一层跨源 frame。跨源 `WindowProxy` 的 `frames` / `length` / 索引访问技术上可枚举，但 origin/URL 不可读，且把第一层 frame 当转发代理会扩大信任链；因此不覆盖“跨源 frame 内部的跨源子 frame”，这是范围选择，不是平台不可能。
- **导航竞态**：命令执行时 frame 可能还是 `about:blank`（同源可达、0 个媒体），随后才导航到真实跨源文档；此时顶层会按同源扫描而漏掉它。v0.2 不保证“执行时正在导航或尚未注入”的 frame；不把 `about:blank` 的 0 个媒体计入成功数，结果中单列 `navigating`（可探测时）；不可探测时按路径记 `no-agent` 或 `timeout`。

### frame 代理（无界面）

- `window.top !== window.self` 时进入代理模式；不加载配置、不挂载面板、不写存储、不调用 `GM.*`、不联网。
- 引导先做特性检测：`typeof window.addEventListener === "function"` 与 `typeof window.postMessage === "function"` 是必需项，缺失时静默返回，不抛错；端口路径由顶层创建 `MessageChannel`，frame 只检查请求是否带 `event.ports[0]`，没有则按 source 回退处理（①/② 探针全过才行）。`tests/step1.test.js:53-67` 的 frame 桩只有 `{self, top}`，必须继续零存储读取、零 `console.error`。
- 只注册一个 `message` 监听；合法请求才处理，不合法静默丢弃，不抛错、不回错误详情。
- 请求带转移端口且通过格式校验时，无论接受还是拒绝都必须用端口回一条（`ok:true`，或 `ok:false` + `code`）；不回则顶层记 `no-agent`。只有端口转移失败且 ①/② 探针通过时，顶层才发送无端口请求；frame 收到无端口请求时仍要求 `event.source === window.top`，不一致就丢弃。端口路径不把未验证的 `event.source` 当认证边界。
- 只操作本 frame 文档及其同源子树中的 `video,audio`；不向跨源子 frame 转发。
- 回复只含 `ok`、`count` 和固定错误码；不含 URL、页面内容、堆栈、配置。
- 不做轮询，不观察 DOM 变化，不持久化任何状态。

### 消息协议

请求（顶层 → frame）：

```js
{
  ns: "domarchia", v: 1, type: "media:rate",
  nonce: "<32 hex>", rate: 2
}
```

成功回复（frame → 顶层）：

```js
{ ns: "domarchia", v: 1, type: "media:rate:result",
  nonce: "<同一个>", ok: true, count: 3 }
```

失败回复（frame → 顶层）：

```js
{ ns: "domarchia", v: 1, type: "media:rate:result",
  nonce: "<同一个>", ok: false, code: "unsupported" | "internal" | "identity",
  count: 0 }
```

规则：

- 每个请求一枚 `nonce`；顶层 pending 表键为 `(frame WindowProxy, nonce)`；同一键只接受首条合法回复，迟到/重复回复丢弃。
- 顶层发送用 `postMessage(request, "*")`：首条消息前不知道 frame origin；消息不含用户数据或配置。**默认**附带 `[port1]`；只有端口转移失败且三项探针全过时，才改走无端口的 source 回退。
- frame 校验 `ns`、`v`、`type`、`nonce` 为 32 hex、`rate` 为 0.25–4 的有限数；不合法 **静默丢弃**，不做 clamp，不回错误。
- 带端口：frame 用 `port.postMessage(reply)` 回复；顶层按 `port2` 关联，不依赖 `event.source`。端口路径下 800ms 无回复记 `no-agent`；source 路径无回复记 `timeout`，两者不混用。
- 不带端口：frame 只接受 `event.source === window.top`；用 `event.source.postMessage(reply, event.origin)` 回复。`event.origin === "null"` 或 `postMessage` 抛错时，标记 `unsupported`，不声称成功。
- 顶层校验回复的 `ns`、`v`、`type`、`nonce`、`ok`；`ok:true` 时 `count` 必须是 0–10000 的整数；`ok:false` 时 `code` 必须在固定枚举内、`count` 为 0；否则丢弃。
- **不变量**：控制台只在常规 http(s) 顶层挂载。若顶层 `location.origin === "null"`（例如响应头 CSP `sandbox`），不尝试跨源控制，只保留同源路径并报告 `unsupported`。
- `nonce` 是关联 ID，不是秘密；`count` 是诊断信息，不是可信计数。embedding page 的脚本可以观察、伪造回复；协议不把 `nonce` 或 `count` 当安全证明。
- 命令幂等：重复设置同一倍速无副作用。

### 命令语义

- 只改 `playbackRate`，范围 0.25–4；不新增播放、暂停或音量命令。
- `media:rate` 改为 async，结果一行中文：`已调整 N 个媒体元素；跨源 frame M 个已响应（A 成功 / E 错误），K 个未响应，U 个无法校验`。没有跨源 frame 时省略后半句。
- `N` 含顶层、同源子树与 `ack` frame 的计数；`rejected`、`no-agent`、`timeout`、`unsupported`、`navigating` 中的媒体不计入 `N`。
- `collect(sources, send, timeoutMs = 800, schedule = setTimeout)` 是纯函数：
  - `sources` 为空立即返回 `{ acked: [], rejected: [], noAgents: [], timeouts: [], unsupported: [], navigating: [], mediaCount: 0 }`，不排计时器；
  - `ok:false` 计入 `rejected`，不计入 `acked`；
  - `count` 非整数、负数或大于 10000 时计入 `rejected`，`code: "bad-count"`，`count: 0`；
  - 端口路径无回复进 `noAgents`；source 路径无回复进 `timeouts`；两者不合并；
  - 同一 source 的重复回复丢弃；
  - `schedule` 可注入，测试不依赖真实 800ms。
- 参数校验沿用现有 `number("倍速", 2, 0.25, 4)`；代理侧只做“合法或丢弃”，不做 clamp。

## 黑名单与启动

- 顶层黑名单语义不变：命中则不创建会话、不生成 nonce、不注册跨源监听、不挂载面板。这个顺序必须放在 `isBlocked` 之后（`src/main.js:12`），不能提前到配置加载之前。
- 子 frame 代理无法跨源读取顶层 URL；它只被动监听。**黑名单不阻止脚本在 frame 中加载**；黑名单页的页面脚本自己就是 top，可以发送合法请求驱动已注入的代理。黑名单只阻止控制台生成 nonce 与主动发送，不阻止页面脚本。
- v0.2 不做逐 frame 黑名单：顶层读不到跨源 frame URL；把黑名单发进 frame 会泄露给嵌入页脚本；frame 读 `GM` 存储会扩大注入面。列为 v0.3 候选。
- `chrome://`、`about:` 等不在 `@match *://*/*` 内，不会注入。

## 安全与隐私

- 威胁模型：嵌入页脚本（与顶层同源）可以观察、伪造发给代理的消息，因此代理不把自己当安全边界；它只暴露倍速，不暴露页面数据、不联网、不写存储。兄弟 frame 无法伪造：source 路径要求 `event.source === window.top`，端口路径需要顶层转移的端口。
- 顶层页面脚本也能直接调用代理、绕过面板；v0.2 接受，因为能力仅限倍速。新增任何命令都要重新做这一评估。
- 身份校验未通过时按上文 fail-closed：不发送/不计成功。只有端口路径的 `no-agent` 可以写成“未注入/未运行”；source 路径的 `timeout` 只能写“未响应”。
- **指纹面**：任意第三方站点可以把可嵌入页面当 iframe、自己当 top，发送倍速请求并根据是否收到 `ack` 探测用户是否安装 DOMARCHIA。能力仅限 `playbackRate`，回复不含稳定 ID；这是 v0.2 接受的风险，需在 README 的限制里写明。
- v0.2 不新增 `eval` 或动态 `<script>`；现有 `page` 域的高级 JS 本来就用它们（`src/core/execute.js:1-35`，README:51 已说明）。代理不新增 `GM_xmlhttpRequest`、不发网络请求、不引入新依赖。
- 顶层隐私承诺不变：无遥测、无外发、配置只在管理器存储；代理不读配置。

## 接口与实现清单

本清单只定义实现落点，本 ADR 不执行；实现时按此顺序，任何一项缺失都视为未完成。

**实现第 0 步**：在 Tampermonkey 5.5.0 / Violentmonkey 2.50.0 / ScriptCat 1.5.2 的 frame 上下文中，先跑 ①/②/③ 与端口探针，并把实测 world 与结果填入“执行世界与身份校验”的表。四项未测完前，不写跨源发送代码，也不把任何管理器标为已支持；任一项失败按该节的 fail-closed 矩阵处理。

| 位置 | 改动 |
|---|---|
| `scripts/header.txt:8` | 删除 `@noframes`；保留 `@match *://*/*`、`@sandbox DOM`、`@inject-into content`。改后重建 `dist/domarchia.user.js` 并跑 `pnpm check:dist`。 |
| `src/main.js:7-15` | 顶层分支不变；在 `isBlocked` 之后创建 `createTopSession(...)`；传给 `mountPanel`；黑名单命中时零 nonce、零监听。 |
| `src/core/execute.js:47-65` | 增加可选 `context` 参数（第 7 参），转交给 handler 第三参；现有 handler 不传/不读时行为不变。 |
| `src/ui/panel.js:5,54-56` | `mountPanel(registry, store, session)`；`run` 把 session 作为 `context` 传给 `execute`。 |
| `src/commands/builtin.js:15-20` | `media:rate` 改 async；有 `context` 时调用 `context.frames.rate(rate)`，无 `context` 时保持只查当前 document 的旧行为（便于旧测试/回退）。 |
| 新增 `src/core/frames.js` | 顶层会话、每请求 nonce 生成、同源扫描、跨源 source 收集、`MessageChannel` 端口、`collect` 纯函数、超时聚合。 |
| 新增 `src/core/frame-agent.js`（或等价模块） | 子 frame 引导、特性检测、单 message 监听、请求校验、同源子树应用、端口/回源回复。 |
| `tests/step1.test.js:53-67` | frame 桩补 `addEventListener`；继续断言 0 次存储读取、0 次 `console.error`；新增“黑名单页不生成 nonce、不注册监听”断言。 |
| `tests/step3.test.js` 或新测试文件 | 纯函数测试：请求校验、速率边界、`collect` 的 `ack/rejected/no-agent/timeout/unsupported` 分类、重复回复、非法 count、空 source 短路。 |
| `scripts/qa-step4.py:47-88` | 增加第二个本地 origin（如 `127.0.0.1:18765`）；增加同源/跨源/嵌套/无 `allow-scripts` 对照 frame。 |
| `scripts/qa-step4.py:1026-1030` | 保留“iframe 内无控制台 UI”断言；新增“跨源 frame 回 ack 或 `count>0`”正向断言，`no-agent` / `timeout` 单独失败，不能靠“部分成功”过。 |
| `README.md:5` | “控制台只在**顶层页面**启动”改为“控制台只在**顶层页面**挂载；iframe 内只运行无界面代理，不挂 UI”。 |
| `README.md:30` | “命令作用于顶层页面的音视频”改为“命令作用于顶层页及可达 iframe 内的音视频；跨源受代理可达性限制”。 |
| `README.md:49` | “只在顶层页面启动。iframe 内的页面不挂载控制台”改为“只在顶层挂载控制台；iframe 内不挂载 UI，但运行只响应媒体倍速的无界面代理”。 |
| `README.md:50` | 删除“iframe 内的媒体控制尚未实现”，改为已实现范围 + 限制（第一层跨源、正在导航的 frame 不保证、黑名单不阻止代理被页面脚本驱动）。 |
| `README.md:52` | 黑名单说明追加：“黑名单只阻止控制台启动与主动发送；已注入的 frame 代理仍可被页面脚本驱动，不阻止脚本在 frame 中加载。” |
| `README.md:83` | “当前 **8 项测试**”改为实际数量；`scripts/check-docs.mjs:148-161` 按 `tests/*.test.js` 的 `test(` 计数比对，新增测试不同步会让 `pnpm check:docs` 失败。 |
| `README.md:41-43` | 兼容表“实测 10 / 10”只有在维护者跑完新增用例并确认后才改；ADR 不预先改文案。 |
| `docs/handoff-dsh.md:62-67` | §5.1 “iframe 内的媒体控制未实现”在验收通过后移除或改为“已实现，限制见 ADR 0007”。 |
| `ADR/0004-fullscreen-iframe.md:13` | 末尾追加“2026-12-05 · 被 ADR 0007 修订：移除 `@noframes`，媒体控制延到 v0.2 由 frame 代理实现”。本 ADR 提交时已加。 |
| `scripts/header.txt:4`、`package.json`、`README.md:1` | 三处版本号只由维护者在发版时改；本变更不动。 |

## 兼容与验收

真机验收仍由维护者运行 `scripts/qa-step4.py`，三种管理器全部通过才算通过；ADR 已采纳不等于真机验收通过，也不等于发版。新增用例：

1. 同源 iframe 内的视频倍速生效（正向断言）。
2. 跨源 iframe（两个本地 origin）内的视频倍速生效；**必须收到 `ack` 或 `count>0`**。端口路径无回复记 `no-agent`，source 路径无回复记 `timeout`，两者都单独失败，不能靠“部分成功”过。
3. iframe 内不出现控制台 UI；现有 `iframe` 用例（`qa-step4.py:1026-1030`）保持通过。
4. 黑名单可证伪断言：顶层控制台未主动发包时，frame 代理保持被动，媒体 `playbackRate` 保持 1；顶层控制台不生成 nonce、不注册跨源监听。不要用“顶层被拦所以 frame 一定没被改”这种恒真推理。
5. 沙箱区分：`sandbox` **不带** `allow-scripts` 的 frame 作为“真没脚本”对照（无 ack、无回复）；`sandbox="allow-scripts"`（opaque origin）的 frame 能在端口路径运行代理并正常回复；source 路径不保证。两者结果分开记录。
6. 嵌套：同源嵌套 iframe 生效；跨源 frame 内部的跨源子 frame 不在 v0.2 保证范围（范围选择，不是平台不可能）。
7. 导航竞态：执行时正在导航/尚未注入的 frame 不保证控制；不把它的 0 个媒体计入成功，结果单列。
8. 每种管理器记录实际执行 world、三项探针结果、端口探针结果；验收摘要增加 `world` 列。`no-agent`、`timeout` 与 no-scripts 对照分开报告。

本地四步仍为 `pnpm build`、`pnpm check:dist`、`pnpm check:docs`、`node --test`；新增纯函数测试覆盖消息校验、`collect` 分类、空 source 短路与非法 count。

## 被否方案

- **保留 `@noframes`，只做同源**：不满足“跨源也要解决”。
- **站点适配（YouTube / Vimeo 官方 API）**：覆盖有限，仍需逐站维护；可作为后续增强，不作为通用层。
- **在顶层注入页面脚本去操作跨源 frame**：同源策略禁止。
- **把 `event.source` 同一性直接当已证实的认证边界，不做探针**：三家管理器的包装器同一性无实测证据；已改为探针 + 端口兜底 + fail-closed。
- **以 timeout / “部分成功”作为验收通过**：无法证明代理可达；已改为正向 ack/count 断言 + no-scripts 对照。
- **常驻握手 + MutationObserver 监控动态 frame**：v0.2 不需要；按命令即时扫描更小、更少状态。
- **逐 frame 黑名单（v0.2）**：收益不足以抵消配置泄露与存储注入面；列为 v0.3 候选。
- **把代理做成第二个用户脚本**：分发与版本同步成本更高，收益不明显。

## 后果

- 正面：同源与跨源统一由一条最小协议覆盖；顶层 UI 与承诺不变；无新依赖，产物增量小；身份校验有探针和端口兜底，不再依赖未验证的假设。
- 负面：脚本在所有 http/https 子 frame 中执行（被动）；跨源嵌入页可观察/伪造倍速消息；任意站点可做安装指纹探测；三管理器与 `qa-step4.py` 需要新增回归项；若某管理器四项探针都失败，跨源在该管理器上标记 `unsupported`。
- README 是实质修订而非措辞澄清；实现落地时按“接口与实现清单”逐行改 README 与 handoff，本 ADR 不预先改用户文档。

## 未决问题

- 是否在 v0.2 提供“媒体列表 / 选择目标”，还是继续“全部应用”？本 ADR 按“全部应用”写。
- 是否给代理加 `document.referrer` 黑名单提示？暂不加，避免把不可靠的 referrer 当安全边界。
- iframe 内原生全屏时的控制台可见性：沿用 ADR 0004 的“不列入 MVP 验收”。
- 端口路径与 source 路径的选择是否要暴露给用户（当前只写“无法校验”），还是仅记诊断日志？实现前可再定。
- 逐 frame 黑名单是否列入 v0.3，取决于 v0.2 验收中“黑名单页 iframe 代理被页面脚本驱动”的实际影响。
