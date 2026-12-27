# ADR 0007 · iframe 媒体控制：顶层承诺与无界面 frame 代理

2026-12-05 · 已采纳（v0.2 范围决策）。本版按维护者组织的三路独立审查 + 三路交叉复核（28 条）修订。2026-12-28 补充定向请求在导航后的失效规则，交接与验收授权见 [维护交接](../docs/handoff-dsh.md)。

> 本 ADR 修订 ADR 0004 的 `@noframes` 条款：移除 `@noframes`，iframe 媒体控制改由无界面 frame 代理实现。ADR 0004 末尾已追加修订行。

> 2026-12-28 · v0.2.0 已实现。冻结的三种管理器均通过 22 项检查。[验收记录](../artifacts/20261228-v02/验收记录.md)列出了实测范围与平台差异。下文的旧版代码行号、实现清单和第 0 步测量描述保留为决策时的基线。

## 决策摘要

v0.2 同时支持同源与跨源 iframe 的媒体倍速，并提供媒体列表与按目标选择。控制台仍只在顶层页面挂载；子 frame 只运行无界面代理，不读配置、不挂 UI、不写存储、不调 `GM.*`、不发网络请求。跨源消息优先用 `MessageChannel` 端口回复；端口不可用时才回退到 `event.source` 同一性，且必须先通过本文的探针。任何未验证的同一性都不当作已成立的认证边界。媒体列表只返回最小元数据（类型、时长、暂停状态），不返回 URL、标题或 `src`；frame 可附带 `referrerOrigin` 供顶层做黑名单提示，提示不拦截。诊断区显示每个 frame 实际使用的 port/source 路径。逐 frame 黑名单列入 v0.3，v0.2 不做。

## 背景

- ADR 0004 用 `@noframes` 把控制台限定在顶层，并把 iframe 内媒体控制留到 v0.2；首版没有跨 frame 消息协议。
- `scripts/header.txt:8` 是 `@noframes` 的实际位置；`:9-10` 是 `@sandbox DOM` 与 `@inject-into content`。只改 `src/` 不会让代理进入 frame。
- 当前 `src/main.js:8` 在 `window.top !== window.self` 时直接返回；`:12` 在加载配置之后才检查黑名单。`src/commands/builtin.js:15-20` 的 `media:rate` 只查询当前 `document` 的 `video,audio`。
- v0.2 的目标是两者都解决：同源 iframe 可直达 DOM；跨源 iframe 受同源策略限制，必须让代码进入子 frame，或依赖站点自有播放器 API。后者不通用，前者需要一条消息协议。
- README 现有措辞见 `README.md:5`、`:30`、`:49`、`:50`、`:52`；这些不是同义改写，而是语义修订，实现时必须逐行更新（见“接口与实现清单”）。
- 现有 `media:rate` 只作用于当前 document，且没有目标选择；复审决定 v0.2 增加 `media:list` 与按 ID 选择目标，选择状态不持久化。
- `document.referrer` 可读，但可能为空、被 referrer policy 裁剪或被页面伪造；只用作黑名单提示，不作拦截或安全边界。

## 承诺的解释（关键决策）

“只在顶层页面启动”有两种读法：

| 读法 | 后果 |
|---|---|
| 严格：脚本代码永不在子 frame 执行 | 跨源 iframe 的 DOM 不可达，通用方案不存在；只能为提供官方播放器 API 的站点写适配，覆盖有限，与 v0.2 目标冲突。 |
| UI 层：控制台 / 主球 / 面板只在顶层挂载 | 子 frame 可以运行无界面代理；跨源通用控制可行；用户可见行为与承诺一致。 |

**本 ADR 采用 UI 层解释。** 理由：

1. 现有文字约束的是“控制台”“挂载”，不是脚本执行；ADR 0004 把 iframe 控制留到 v0.2，若同时禁止 frame 执行，该计划自相矛盾。
2. 代理能力压到最小：不挂 UI、不读写配置、不调用 `GM.*`、不发网络请求、不向页面暴露 API；只响应媒体列表与倍速两类消息，列表只读最小元数据。
3. 承诺的用户价值是“不会在每个 iframe 里冒出第二个控制台”，而不是“脚本绝不进入 iframe”。

**代价**：脚本注入面扩大到所有 http/https 子 frame；README 必须从“只在顶层启动”改为“控制台只在顶层挂载，iframe 内只运行无界面代理”，并新增“黑名单不阻止已注入代理被页面脚本驱动”的说明。

## 执行世界与身份校验

`@sandbox DOM` + `@inject-into content` 意味着脚本运行在管理器提供的内容脚本侧执行世界，`window`、`top`、`event.source`、`contentWindow` 都可能是包装器，而不是页面里的原始 WindowProxy。三家管理器的 frame 上下文里，这些包装器的同一性在旧版没有实测证据；第 0 步已用本地双 origin 探针实测，结果见下表。ADR 旧版把 `event.source === window.top` 直接当安全边界，这个前提不成立。

下表记录第 0 步的身份与端口路径。world 指管理器实际注入的 JS 世界（页面主世界或内容脚本隔离世界）。产品行为以独立的版本验收为准。

| 管理器 | 版本 | 配置声明的执行世界 | 实测 world（2026-12-05，第 0 步） | ① frame 识别 top | ② frame 回复 top | ③ top 识别 frame | ④ 端口探针 |
|---|---|---|---|---|---|---|---|
| Tampermonkey | 5.5.0 | 内容脚本沙箱（`@sandbox DOM`；`@inject-into` 是 Violentmonkey 专有，TM 忽略） | `content-sandbox`（`unsafeWindow`/`exportFunction`/`cloneInto` 可见；`wrappedJSObject` 不可见） | true | true | true | true |
| Violentmonkey | 2.50.0 | 内容脚本沙箱 | `content-sandbox`（`wrappedJSObject`/`unsafeWindow`/`exportFunction` 可见） | true | true | true | true |
| ScriptCat | 1.5.2 | 内容脚本沙箱（需先开两个可选权限） | `content-sandbox`（`unsafeWindow`/`exportFunction`/`cloneInto` 可见；`wrappedJSObject` 不可见） | true | true | true | true |

> 第 0 步原始报告在 `artifacts/20261205-iframe-probe/results/`：Firefox 163.0a1（BuildID 20261202095609）、geckodriver 0.36.0，本地双 origin `127.0.0.1:18764` / `127.0.0.1:18765`。三家四项均通过，只说明该探针路径可用；在实现和真机验收完成前，不把任何管理器标为已支持。

> `@inject-into` 是 Violentmonkey 专有键；Tampermonkey 不识别并忽略，不能把两者当同等配置。ScriptCat 是否识别以实测为准。

### 实现第 0 步：身份探针与端口探针

在本地双 origin 测试页上，对每个管理器/版本各跑一次，结果记入验收资产（建议 `artifacts/<日期>-iframe-probe/`）：

1. **frame 识别 top**：顶层向 frame 发探针，frame 检查 `event.source === window.top`，把布尔结果回传。
2. **frame 回复 top**：frame 用 `event.source.postMessage(reply, event.origin)` 回传；顶层确认收到，并记录 `event.origin`。
3. **top 识别 frame**：顶层保存 `contentWindow`，收到回复时检查 `event.source === savedContentWindow`。
4. **端口兜底探针**：顶层用 `MessageChannel` 把 `port1` 随 `postMessage` 转移给 frame，frame 用该端口回传，顶层在 `port2` 收到。此探针只用于决定是否启用端口路径，不替代前三项。

### 探针失败时的兜底与 fail-closed

- 四项全过：默认端口路径；frame 仍检查 `event.source === window.top`，不一致丢弃；只有实际发送时端口转移失败才启用 source 回退，顶层按保存的 `contentWindow` 关联回复。
- ③ 失败、①/② 通过：不把 `event.source` 当回复关联依据；改用端口路径，顶层按 `port2` 关联；① 通过，frame 仍检查 `event.source === window.top`。
- ② 失败、① 通过、端口探针通过：端口路径；frame 仍检查 `event.source === window.top`，顶层按 `port2` 关联；不启用 source 回退。
- ① 失败、② 通过、端口探针通过：端口路径，但 frame 无法验证 top。端口由发送方自建并转移，任何能向该 frame `postMessage` 的窗口都可自带端口、设置倍速并读取最小媒体元数据；该路径标“不可认证”，结果单列，不当作安全成功。
- ①、② 都失败、端口探针通过：没有关联或校验依据，标 `unsupported`，不发送；不把“端口转移成功”当作可用路径。
- ① 或 ② 失败且端口转移失败（③ 即使通过）：`unsupported`；不启用 source 回退。
- 四项都失败：该管理器/该站点标记 `unsupported`，不发送、不计成功，也不把 timeout 说成“没脚本”。
- **任一路径前提不成立即 `unsupported`**：source 回退需 ①/②/③ 全过且端口转移失败；端口路径需端口转移成功，且 ①/② 至少一个可用于关联或校验。

**状态口径**（顶层必须能区分“代理拒收”与“没有回复”）：

| 状态 | 含义 | 是否算成功 |
|---|---|---|
| `ack` | 代理回复 `ok:true`；`media:rate` 还需 `count`/`stale` 合法，`media:list` 还需 `items`/`referrerOrigin` 合法 | 是 |
| `rejected` | 代理回复 `ok:false` + `code`；证明代理在运行并拒收 | 否 |
| `no-agent` | **端口路径**：端口已转移，800ms 无回复；正常代理必须回复，故按“未注入/未运行”处理 | 否 |
| `timeout` | **source 回退路径**：800ms 无回复；只能写“未响应”，不能推断“没脚本” | 否 |
| `unsupported` | 探针/端口不可用，未建立通道 | 否 |
| `navigating` | 执行时 frame 正在导航或尚未注入 | 否；单列，不混入 timeout |
| `unauthenticated` | ① 失败、端口路径可用；frame 无法验证 top，任何能发消息的窗口都可驱动 | 否；单列，不计入 `N`，不当作安全成功 |

顶层默认每个请求都附带 `MessageChannel` 端口；端口路径是正常路径，也是验收路径。source 回退只在端口转移失败且三项探针全过时启用，仅作兼容诊断，不参与验收。`no-agent` 只在端口路径使用：端口已转移而正常代理必须回复，无回复按“未注入/未运行”处理；对抗性页面脚本可以吞掉端口，因此这不是安全结论。source 路径无回复一律记 `timeout`，不记 `no-agent`。`rejected` 证明代理在运行并拒收；`no-agent` 与 `timeout` 都不算成功。`unauthenticated` 由顶层按探针结果标注，不是 frame 回复的 `code`；即使 frame 回 `ok:true` 也不计入 `N`，单独显示。

## 架构

### 顶层（唯一控制台）

- 启动顺序：`window.top` 比较 → 加载配置 → 黑名单检查 → 创建顶层会话 → 挂载面板。`scripts/header.txt:8` 的 `@noframes` 移除后，子 frame 会进入代理分支，不再走这里。
- `src/main.js` 在 `isBlocked` 之后创建顶层会话对象（`createTopSession`），包含：
  - `nextNonce()`：**每个请求**一枚 16 字节随机值（32 hex），不是每页一枚；
  - `send(frame, request, options)`：负责 `postMessage` / 端口转移 / 超时；
  - `collect(sources, send, timeoutMs, schedule)`：超时聚合的纯函数入口。
- 顶层会话通过 `mountPanel(registry, store, session)` 注入；`execute` 增加可选 `context` 参数并传给 handler。handler 只读会话，不在 handler 内临时生成 nonce。
- `media:list` 执行时：
  1. 枚举顶层文档与同源子树的 `video,audio`，为每个元素分配当前文档生命周期内的 `m<n>` ID（WeakMap，不写 DOM），记录 `kind`、`durationSec`（取整）、`paused`；
  2. 递归进入同源 iframe 的 `contentDocument`（深度上限 8，`visited` 记录 `Document`，跳过自身 ShadowRoot）；同源子树不再重复发消息；
  3. 收集“经同源文档可达”的跨源 iframe 的 `contentWindow`，逐个发 `media:list`，收集最小元数据与 `referrerOrigin`；
  4. 汇总为面板列表；跨源条目只显示“iframe N / 类型 / 时长 / 暂停”，不显示 URL、标题或 `src`。
- `media:rate` 执行时：
  1. 没有 `targets` 时维持“全部应用”：顶层与同源子树直接设置 `playbackRate`，跨源 frame 发不带 `targets` 的请求；
  2. 有 `targets` 时按 `(frame, id)` 分组：顶层/同源直接用 WeakMap 解析，跨源 frame 只收到本 frame 的 `targets` 数组；
  3. 目标元素已移除或文档已导航时返回 `stale`，不把新元素当成旧目标；
  4. 聚合回复；没有跨源 source 时立即返回，不启动 800ms 计时器。
- 选择状态只存在顶层会话内，导航/刷新后清空，不写存储；列表本身也不持久化。
- 不向同源 frame 发消息，避免与直接 DOM 操作重复。
- **范围选择**：v0.2 只保证第一层跨源 frame。跨源 `WindowProxy` 的 `frames` / `length` / 索引访问技术上可枚举，但 origin/URL 不可读，且把第一层 frame 当转发代理会扩大信任链；因此不覆盖“跨源 frame 内部的跨源子 frame”，这是范围选择，不是平台不可能。
- **导航竞态**：命令执行时 frame 可能还是 `about:blank`（同源可达、0 个媒体），随后才导航到真实跨源文档；此时顶层会按同源扫描而漏掉它。v0.2 不保证“执行时正在导航或尚未注入”的 frame；不把 `about:blank` 的 0 个媒体计入成功数，结果中单列 `navigating`（可探测时）；不可探测时按路径记 `no-agent` 或 `timeout`。

### frame 代理（无界面）

- `window.top !== window.self` 时进入代理模式；不加载配置、不挂载面板、不写存储、不调用 `GM.*`、不联网。
- 引导先做特性检测：`typeof window.addEventListener === "function"` 与 `typeof window.postMessage === "function"` 是必需项，缺失时静默返回，不抛错；端口路径由顶层创建 `MessageChannel`，frame 只检查请求是否带 `event.ports[0]`，没有则按 source 回退处理（①/② 探针全过才行）。`tests/step1.test.js:53-67` 的 frame 桩只有 `{self, top}`，必须继续零存储读取、零 `console.error`。
- 只注册一个 `message` 监听；合法请求才处理，不合法静默丢弃，不抛错、不回错误详情。
- 请求带转移端口且通过格式校验时，无论接受还是拒绝都必须用端口回一条（`ok:true`，或 `ok:false` + `code`）；不回则顶层记 `no-agent`。只有端口转移失败且 ①/② 探针通过时，顶层才发送无端口请求；frame 收到无端口请求时仍要求 `event.source === window.top`，不一致就丢弃。端口路径在 ① 通过时仍检查 `event.source === window.top`；① 失败时按“不可认证”记录，不声称安全。
- 只操作本 frame 文档及其同源子树中的 `video,audio`；不向跨源子 frame 转发。
- `media:list` 返回最小列表与 `referrerOrigin`（只到 origin，不含 path/query）；`media:rate` 带 `targets` 时只操作 WeakMap 命中的元素，未知/已移除的 ID 计入 `stale`。
- 回复只含 `ok`、`count`、`items`、`stale`、`referrerOrigin` 和固定错误码；不含 URL、标题、`src`、页面内容、堆栈、配置。
- 不做轮询，不观察 DOM 变化；不写存储、不跨导航持久化。仅在本 frame 文档生命周期内保留 target id→元素映射（WeakMap），导航即失效。

### 消息协议

请求（顶层 → frame）：

```js
{ ns: "domarchia", v: 1, type: "media:list", nonce: "<32 hex>" }
{ ns: "domarchia", v: 1, type: "media:rate", nonce: "<32 hex>", rate: 2,
  targets: ["m1", "m2"], listNonce: "<列出这些目标时使用的 nonce>" }
```

`targets` 可省略，省略表示本 frame 的全部媒体。顶层发送定向请求时附带上次列表的 `listNonce`，代理只在当前文档的最近一次列表仍匹配时应用。代理重建或列表被替换后，旧选择计入 `stale`。窗口引用可跨导航保留，新文档也可能从 m1 开始编号，仅检查这两者会误调新元素。列表关联值随文档销毁，不写入存储，不增加持久标识。原始无 `listNonce` 请求只解析本页已列出的 ID。

2026-12-28 的实现约束如下。代理在所有环境都严格检查发送方是否为顶层，无法确认便丢弃请求。端口无回复时不再次发送。无端口回退只对已通过三项探针的管理器版本开放。定向请求每个跨源 frame 最多 100 项，超限时在任何写入前提示缩小选择。页面脚本仍可自行驱动代理，列表关联值仅用于避免误操作。

列表成功回复（frame → 顶层）：

```js
{ ns: "domarchia", v: 1, type: "media:list:result",
  nonce: "<同一个>", ok: true,
  items: [{ id: "m1", kind: "video", durationSec: 93, paused: false }],
  referrerOrigin: "https://example.com" }
```

速率成功回复（frame → 顶层）：

```js
{ ns: "domarchia", v: 1, type: "media:rate:result",
  nonce: "<同一个>", ok: true, count: 3, stale: 0 }
```

列表失败回复：

```js
{ ns: "domarchia", v: 1, type: "media:list:result",
  nonce: "<同一个>", ok: false, code: "unsupported" | "internal" | "identity",
  items: [], referrerOrigin: "" }
```

速率失败回复：

```js
{ ns: "domarchia", v: 1, type: "media:rate:result",
  nonce: "<同一个>", ok: false,
  code: "unsupported" | "internal" | "identity" | "stale" | "bad-targets",
  count: 0 }
```

`code` 是 frame 协议内的固定枚举；`bad-count` 是顶层聚合时生成的诊断码，不出现在 frame 回复中，也不参与 frame 回复校验。

规则：

- 每个请求一枚 `nonce`；顶层 pending 表键为 `(frame WindowProxy, nonce)`；同一键只接受首条合法回复，迟到/重复回复丢弃。
- 顶层发送用 `postMessage(request, "*")`：首条消息前不知道 frame origin；消息不含用户数据或配置。**默认**附带 `[port1]`；只有端口转移失败且三项探针全过时，才改走无端口的 source 回退。
- frame 校验分两层：信封/格式错误（`ns`/`v`/`type`/`nonce` 不符、`rate` 非 0.25–4 的有限数、`media:list` 带 `rate`/`targets` 等）**静默丢弃**，不操作、不回错误；语义错误（`targets` 出现但非数组、超过 100 项或含非法 id）回 `bad-targets`，不操作。合法 `targets` 必须是最多 100 个 `/^m\d{1,6}$/` 的字符串；其余不合法静默丢弃，不做 clamp。
- 带端口：frame 用 `port.postMessage(reply)` 回复；顶层按 `port2` 关联。① 通过时 frame 仍检查 `event.source === window.top`，不一致丢弃；① 失败时该路径按 `unauthenticated` 记录，不声称安全。端口路径下 800ms 无回复记 `no-agent`；source 路径无回复记 `timeout`，两者不混用。
- 不带端口：frame 只接受 `event.source === window.top`；用 `event.source.postMessage(reply, event.origin)` 回复。`event.origin === "null"` 或 `postMessage` 抛错时，标记 `unsupported`，不声称成功。
- 顶层校验回复的 `ns`、`v`、`type`、`nonce`、`ok`：
  - `media:list:result`：`items` 结构非法（非数组或超过 1000 项）时整条回复 `rejected`；结构合法时逐项校验：`id` 匹配 `/^m\d{1,6}$/`、`kind` 为 `video|audio`、`durationSec` 为 0–86400 的整数、`paused` 为布尔；非法项只丢该项，不整条拒绝。`referrerOrigin` 必须是 `""` 或合法 origin（`new URL` 可解析且无 path/query），否则置 `""`。`ok:false` 时 `items` 必须为空。
  - `media:rate:result`：`ok:true` 时 `count`/`stale` 为 0–10000 的整数且 `count + stale <= 10000`；`ok:false` 时 `code` 在固定枚举内、`count` 为 0。否则丢弃。
- **不变量**：控制台只在常规 http(s) 顶层挂载。若顶层 `location.origin === "null"`（例如响应头 CSP `sandbox`），不尝试跨源控制，只保留同源路径并报告 `unsupported`。
- `nonce` 是关联 ID，不是秘密；`count`、`items`、`stale`、`referrerOrigin` 都是展示/诊断数据，不是可信计数或安全证明。embedding page 的脚本可以观察、伪造回复；协议不把其中任何一项当安全证明。
- 命令幂等：重复设置同一倍速无副作用。

### 命令语义

- 只改 `playbackRate`，范围 0.25–4；不新增播放、暂停或音量命令。
- `media:list` 改为 async：返回顶层、同源子树与跨源 frame 的最小媒体列表；面板按 frame 分组，显示类型、时长、暂停状态。跨源条目不显示 URL、标题或 `src`，只显示“iframe N”。
- `media:rate` 改为 async：接受可选 `targets`；无 `targets` 时全部应用，有 `targets` 时只改选中项。目标已移除或文档已导航记为 `stale`，不算成功。
- 结果一行中文：`已调整 N 个媒体元素；跨源 frame M 个已响应（A 成功 / E 错误），K 个未响应，U 个无法校验；路径：端口 X / 回退 Y / 不可用 Z`。没有跨源 frame 时省略跨源与路径段。
- `N` 只计顶层、同源子树与 `ack` frame 中实际设置成功的选中媒体；`stale`、`rejected`、`no-agent`、`timeout`、`unsupported`、`navigating`、`unauthenticated` 不计入。
- `collect(sources, send, timeoutMs = 800, schedule = setTimeout)` 是纯函数：
  - `sources` 为空立即返回 `{ acked: [], rejected: [], noAgents: [], timeouts: [], unsupported: [], navigating: [], mediaCount: 0, stale: 0 }`，不排计时器；
  - `ok:false` 且 `code:"stale"` 计入 `stale`，不增加 `mediaCount`；其余 `ok:false` 计入 `rejected`，不计入 `acked`；
  - `count`/`stale` 非整数、负数、大于 10000，或两者之和大于 10000 时计入 `rejected`，诊断码 `bad-count`（仅顶层聚合生成，不是 frame 协议 code，也不参与 frame 回复校验），`count: 0`；
  - 端口路径无回复进 `noAgents`；source 路径无回复进 `timeouts`；两者不合并；
  - 同一 source 的重复回复丢弃；
  - `schedule` 可注入，测试不依赖真实 800ms。
- `collectList(sources, send, timeoutMs = 800, schedule = setTimeout)` 是纯函数：
  - 空 `sources` 立即返回 `{ items: [], rejected: [], noAgents: [], timeouts: [], unsupported: [], navigating: [] }`；
  - 拼接各 frame 的 `items` 并保留 source 引用；`items` 结构非法（非数组或超过 1000 项）时整条计入 `rejected`；结构合法时逐项拼接，单项非法只丢该项；
  - `ok:false` 计入 `rejected`；端口路径无回复进 `noAgents`，source 路径无回复进 `timeouts`，不合并；
  - 同一 source 的重复回复丢弃；`schedule` 可注入。
- referrer 提示：顶层把每个 `referrerOrigin` 与黑名单的 origin 集合比对；命中时在列表项加 `hint:"blacklist-referrer"` 徽标，只提示，不阻止选择或执行。路径 glob 不参与；`""` 或不可解析的 origin 不提示。
- 参数校验沿用现有 `number("倍速", 2, 0.25, 4)`；`targets` 由面板选择产生，不进入通用参数输入；代理侧只做“合法或丢弃”，不做 clamp。

## 黑名单与启动

- 顶层黑名单语义不变：命中则不创建会话、不生成 nonce、不注册跨源监听、不挂载面板。这个顺序必须放在 `isBlocked` 之后（`src/main.js:12`），不能提前到配置加载之前。
- 子 frame 代理无法跨源读取顶层 URL；它只被动监听。**黑名单不阻止脚本在 frame 中加载**；黑名单页的页面脚本自己就是 top，可以发送合法请求驱动已注入的代理。黑名单只阻止控制台生成 nonce 与主动发送，不阻止页面脚本。
- v0.2 提供 `referrerOrigin` 提示：frame 从 `document.referrer` 解析 origin，不可读/为空/opaque 时发 `""`；顶层只按黑名单的 origin 精确匹配，不应用路径 glob。命中只显示“该 frame 的 referrer 命中黑名单”徽标，不阻止选择或执行。referrer 可被页面伪造、裁剪或清空，提示不是安全边界。
- 逐 frame 黑名单列入 v0.3：v0.2 只有提示；v0.3 再评估是否拦截，以及如何在不把配置发进 frame 的前提下取得 URL。
- `chrome://`、`about:` 等不在 `@match *://*/*` 内，不会注入。

## 安全与隐私

- 威胁模型：嵌入页脚本（与顶层同源）可以观察、伪造发给代理的消息，因此代理不把自己当安全边界；它只暴露倍速与最小媒体元数据（类型/时长/暂停），不暴露 URL、标题或页面内容，不联网、不写存储。兄弟 frame 不能凭 `event.source` 冒充 top：source 路径要求 `event.source === window.top`；端口路径的端口由发送方自建并转移，任何能向该 frame `postMessage` 的窗口都可自带端口；① 通过时 frame 仍检查 `event.source === window.top`，① 失败时只能按“任何能发消息的窗口都可设置倍速并读取最小媒体元数据”记录，不能声称兄弟 frame 无法伪造。
- 媒体列表只含 `id/kind/durationSec/paused` 与 `referrerOrigin`；不含 URL、标题、`src`、页面内容。目标 ID 只在当前文档生命周期内有效，不跨导航复用。顶层与跨源代理可以返回伪造列表，嵌入页可以诱导用户选错目标，但能力仍只到 `playbackRate` 与最小媒体元数据，不能借此读取页面数据或提权。
- `referrerOrigin` 是页面可影响的诊断值：可能为空、被 referrer policy 裁剪或被伪造。它只用于黑名单提示，不参与准入、鉴权或计费。
- 顶层页面脚本也能直接调用代理、绕过面板；v0.2 接受，因为能力仅限倍速与最小媒体元数据。新增任何命令都要重新做这一评估。
- 身份校验未通过时按上文 fail-closed：不发送/不计成功。只有端口路径的 `no-agent` 可以写成“未注入/未运行”；source 路径的 `timeout` 只能写“未响应”。
- **指纹面**：任意第三方站点可以把可嵌入页面当 iframe、自己当 top，发送倍速请求并根据是否收到 `ack` 探测用户是否安装 DOMARCHIA；`media:list` 还会向任何能发消息的窗口暴露 `durationSec/paused`，可用于内容指纹。能力仅限 `playbackRate` 与最小媒体元数据，回复不含 URL/标题/src、不含稳定 ID；v0.2 接受这一风险，限制为只返回最小元数据，并在 README 的限制里写明；若需更强隐私，v0.3 可评估只返回数量/类型、不返回时长。
- v0.2 不新增 `eval` 或动态 `<script>`；现有 `page` 域的高级 JS 本来就用它们（`src/core/execute.js:1-35`，README:51 已说明）。代理不新增 `GM_xmlhttpRequest`、不发网络请求、不引入新依赖。
- 顶层隐私承诺不变：无遥测、无外发、配置只在管理器存储；代理不读配置。

## 接口与实现清单

本清单只定义实现落点，本 ADR 不执行；实现时按此顺序，任何一项缺失都视为未完成。

**实现第 0 步**：在 Tampermonkey 5.5.0 / Violentmonkey 2.50.0 / ScriptCat 1.5.2 的 frame 上下文中，先跑 ①/②/③ 与端口探针，并把实测 world 与结果填入“执行世界与身份校验”的表。四项未测完前，不写跨源发送代码，也不把任何管理器标为已支持；任一项失败按该节的 fail-closed 矩阵处理。

| 位置 | 改动 |
|---|---|
| `scripts/header.txt:8` | 删除 `@noframes`；保留 `@match *://*/*`、`@sandbox DOM`、`@inject-into content`（`@inject-into` 仅 Violentmonkey 生效，TM 忽略；配置表意以 §执行世界与身份校验 的表为准）。改后重建 `dist/domarchia.user.js` 并跑 `pnpm check:dist`。 |
| `src/main.js:7-15` | 顶层分支不变；在 `isBlocked` 之后创建 `createTopSession(...)`；传给 `mountPanel`；黑名单命中时零 nonce、零监听。 |
| `src/core/execute.js:47-65` | 增加可选 `context` 参数（第 7 参），转交给 handler 第三参；现有 handler 不传/不读时行为不变。 |
| `src/ui/panel.js:5,54-56` | `mountPanel(registry, store, session)`；`run` 把 session 作为 `context` 传给 `execute`。 |
| `src/commands/builtin.js:15-20` | `media:rate` 改 async，接受可选 `targets`；有 `context` 时调用 `context.frames.rate(rate, targets)`，无 `context` 时保持只查当前 document 的旧行为（便于旧测试/回退）。 |
| `src/commands/builtin.js` | 新增 `media:list` async：有 `context` 时调用 `context.frames.list()`；无 `context` 时返回当前 document 的最小列表。 |
| `src/ui/panel.js:68-120` | 新增媒体列表区：按 frame 分组、类型/时长/暂停、单选/多选、referrer 徽标、port/source 诊断；选择只存当前会话。 |
| 新增 `src/core/frames.js` | 顶层会话、每请求 nonce 生成、同源扫描、跨源 source 收集、`MessageChannel` 端口、`collect`/`collectList` 纯函数、`list`/`rate(targets)`、`stale` 汇总、超时聚合。 |
| 新增 `src/core/frame-agent.js`（或等价模块） | 子 frame 引导、特性检测、单 message 监听、请求校验、同源子树应用、`media:list`/`media:rate` targets、`referrerOrigin`、端口/回源回复。 |
| `tests/step1.test.js:53-67` | frame 桩补 `addEventListener`；继续断言 0 次存储读取、0 次 `console.error`；新增“黑名单页不生成 nonce、不注册监听”断言。 |
| `tests/step3.test.js` 或新测试文件 | 纯函数测试：请求校验、速率边界、`targets`/`stale`、`collect`/`collectList` 的 `ack/rejected/no-agent/timeout/unsupported` 分类、重复回复、非法 count、空 source 短路、referrer 校验。 |
| `scripts/qa-step4.py:47-88` | 增加第二个本地 origin（如 `127.0.0.1:18765`）；增加同源/跨源/嵌套/无 `allow-scripts` 对照 frame；增加媒体列表、选择、参考页 referrer 提示与 port/source 诊断断言。 |
| `scripts/qa-step4.py:1026-1030` | 保留“iframe 内无控制台 UI”断言；新增“跨源 frame 回 ack 或 `count>0`”正向断言，`no-agent` / `timeout` 单独失败，不能靠“部分成功”过。 |
| `README.md:5` | “控制台只在**顶层页面**启动”改为“控制台只在**顶层页面**挂载；iframe 内只运行无界面代理，不挂 UI”。 |
| `README.md:30` | “命令作用于顶层页面的音视频”改为“命令作用于顶层页及可达 iframe 内的音视频；提供媒体列表与目标选择，跨源受代理可达性限制”。 |
| `README.md:49` | “只在顶层页面启动。iframe 内的页面不挂载控制台”改为“只在顶层挂载控制台；iframe 内不挂载 UI，但运行只响应媒体倍速的无界面代理”。 |
| `README.md:50` | 删除“iframe 内的媒体控制尚未实现”，改为已实现范围 + 限制（媒体列表/目标选择、第一层跨源、正在导航的 frame 不保证、referrer 提示只作参考、黑名单不阻止代理被页面脚本驱动）。 |
| `README.md:52` | 黑名单说明追加：“黑名单只阻止控制台启动与主动发送；已注入的 frame 代理仍可被页面脚本驱动，不阻止脚本在 frame 中加载。referrer 黑名单提示只作参考，可被伪造或裁剪，不是拦截。” |
| `README.md:83` | “当前 **8 项测试**”改为实际数量；`scripts/check-docs.mjs:148-161` 按 `tests/*.test.js` 的 `test(` 计数比对，新增测试不同步会让 `pnpm check:docs` 失败。 |
| `README.md:41-43` | 兼容表“实测 10 / 10”只有在维护者跑完新增用例并确认后才改；ADR 不预先改文案。 |
| `docs/handoff-dsh.md:62-67` | §5.1 “iframe 内的媒体控制未实现”在验收通过后移除或改为“已实现，限制见 ADR 0007”。 |
| `ADR/0004-fullscreen-iframe.md:13` | 末尾追加“2026-12-05 · 被 ADR 0007 修订：移除 `@noframes`，媒体控制延到 v0.2 由 frame 代理实现”。本 ADR 提交时已加。 |
| `scripts/header.txt:4`、`package.json`、`README.md:1` | 三处版本号只由维护者在发版时改；本变更不动。 |

## 兼容与验收

由维护者或其明确授权的验收者运行 `scripts/qa-step4.py`，三种管理器全部通过才算通过。v0.2 的新增用例如下。

1. 同源 iframe 内的视频倍速生效（正向断言）。
2. 跨源 iframe（两个本地 origin）内的视频倍速生效；**必须收到 `ack` 或 `count>0`**。端口路径无回复记 `no-agent`，source 路径无回复记 `timeout`，两者都单独失败，不能靠“部分成功”过。
3. iframe 内不出现控制台 UI；现有 `iframe` 用例（`qa-step4.py:1026-1030`）保持通过。
4. 黑名单可证伪断言：顶层控制台未主动发包时，frame 代理保持被动，媒体 `playbackRate` 保持 1；顶层控制台不生成 nonce、不注册跨源监听。不要用“顶层被拦所以 frame 一定没被改”这种恒真推理。
5. 沙箱对照分开记录。2026-12-28 首轮 Violentmonkey 在没有 `allow-scripts` 的 HTTP 沙箱中仍通过端口返回了两项媒体。仅凭页面脚本禁用不能推断扩展未注入。控制台扫描时显式跳过禁止脚本的 iframe，不发包、不调整、不计成功，记为 `unsupported`。用页面自行发送的只读列表请求另记该环境的实际注入情况。`sandbox="allow-scripts"` 的 opaque frame 按实际结果记录 `ack`、`rejected` 或 `no-agent`。另设不匹配脚本的 data 文档，必须走端口且实际无回复，单独验证 `no-agent`。不将主动跳过当作超时。
6. 嵌套：同源嵌套 iframe 生效；跨源 frame 内部的跨源子 frame 不在 v0.2 保证范围（范围选择，不是平台不可能）。
7. 导航竞态：执行时正在导航/尚未注入的 frame 不保证控制；不把它的 0 个媒体计入成功，结果单列。
8. 每种管理器记录实际执行 world、三项探针结果、端口探针结果；验收摘要增加 `world` 列。`no-agent`、`timeout` 与 no-scripts 对照分开报告。
9. 媒体列表：顶层、同源 iframe、跨源 iframe 的条目都出现；每项只含 `kind`/`durationSec`/`paused`，不含 URL、标题或 `src`；跨源条目只显示“iframe N”。
10. 目标选择：不选时全部应用；只选一项时只改该项；跨源按 ID 选择同样生效；重复执行同一选择幂等。
11. 导航后的 `stale`：选中后移除元素或导航 frame，再执行返回 `stale`，不修改新出现的元素，也不计为成功。
12. referrer 提示与路径诊断：跨源 frame 的 `referrerOrigin` 命中黑名单 origin 时显示提示徽标，但不阻止选择或执行；诊断列显示每个 frame 实际使用的 port/source 路径，`unsupported` 单独报告。

本地四步仍为 `pnpm build`、`pnpm check:dist`、`pnpm check:docs`、`node --test`；新增纯函数测试覆盖消息校验、`collect`/`collectList` 分类、空 source 短路、`targets`/`stale`、referrer 校验与非法 count。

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

- 正面：同源与跨源统一由一条最小协议覆盖；顶层 UI 与承诺不变；无新依赖，产物增量小；身份校验有探针和端口兜底，不再依赖未验证的假设；媒体列表/目标选择让“全部应用”不再是唯一手段；referrer 提示与 port/source 诊断增加了可解释性。
- 负面：脚本在所有 http/https 子 frame 中执行（被动）；跨源嵌入页可观察/伪造倍速消息与列表；任意站点可做安装指纹探测；媒体列表增加面板状态与选择逻辑；referrer 提示可被伪造或裁剪，可能误导用户；三管理器与 `qa-step4.py` 需要新增回归项；若某管理器四项探针都失败，跨源在该管理器上标记 `unsupported`。
- README 是实质修订而非措辞澄清；实现落地时按“接口与实现清单”逐行改 README 与 handoff，本 ADR 不预先改用户文档。

## 未决问题

- v0.3 逐 frame 黑名单如何实现：顶层读不到跨源 frame URL；把黑名单发进 frame 会泄露给嵌入页；frame 读 `GM` 存储会扩大注入面。是否值得拦截、如何取得 URL，留给 v0.3 评估。
- v0.3 是否把 referrer 提示升级为拦截：当前只提示，因为 `document.referrer` 可被伪造、裁剪或清空，不能当安全边界。
- 是否提供手动 port/source 切换：v0.2 只显示诊断，不提供切换；若实测中需要排障切换，再评估。
- iframe 内原生全屏时的控制台可见性：暂时沿用 ADR 0004 的“不列入 MVP 验收”，何时重新评估未定。
