# iframe 身份/端口探针（ADR 0007 第 0 步）

2026-12-05 · Firefox 163.0a1（BuildID 20261202095609）· geckodriver 0.36.0

## 结论

三家管理器在本地双 origin 页面上都通过 ①/②/③/④；实测 world 都是内容脚本隔离世界（`content-sandbox`），没有一个是页面主世界。四项通过只证明探针路径可用，**不等于 v0.2 已支持**：跨源发送代码尚未实现，真机验收尚未开始。

| 管理器 | 版本 | 实测 world | ① frame 识别 top | ② frame 回复 top | ③ top 识别 frame | ④ 端口探针 |
|---|---|---|---|---|---|---|
| Tampermonkey | 5.5.0 | `content-sandbox` | true | true | true | true |
| Violentmonkey | 2.50.0 | `content-sandbox` | true | true | true | true |
| ScriptCat | 1.5.2 | `content-sandbox` | true | true | true | true |

失败项：无。ScriptCat 的 `userScripts`/`<all_urls>` 由 `about:addons` 权限页自动打开；这不是跳过探针，探针仍在该权限状态下运行。

## 方法

- 顶层：`http://127.0.0.1:18764/?run=<id>`，页面内嵌跨源 frame `http://127.0.0.1:18765/frame?run=<id>`。
- 探针脚本同时匹配两个 origin，`@run-at document-end`，带 `@sandbox DOM` / `@inject-into content` / GM grant；它只测量，不改页面。
- frame 收到探针后：
  - ① 记录 `event.source === window.top`；
  - ② 用 `event.source.postMessage(reply, event.origin)` 回传；
  - ④ 若收到 `MessageChannel` 端口，用该端口回传。
- 顶层记录：
  - ② 是否收到 source 回传；
  - ③ `event.source === savedContentWindow`；
  - ④ 是否在 `port2` 收到端口回复；
  - 以及 `event.origin`（frame→top 应为 `18764`，top→frame 应为 `18765`）。
- 每个角色把 JSON 报告 POST 到顶层 origin 的 `/report`；runner 汇总 `results/<manager>.json`。

## 环境/资产

- 浏览器与扩展来自 `tmp/20261203-step4/`，已用 `python scripts/fetch-qa-assets.py --verify` 校验。
- 三家 profile 从 `tmp/20261203-step4/profile-{manager}` 复制后各跑一次；原 profile 未修改。
- 三家均无头运行；每家的 `results/*.json` 记录 `started_at`/`finished_at`、`addon_id`、`install_confirm_clicked` 和原始报告。

## 复现

```bash
python artifacts/20261205-iframe-probe/run_probe.py --manager tampermonkey
python artifacts/20261205-iframe-probe/run_probe.py --manager violentmonkey
python artifacts/20261205-iframe-probe/run_probe.py --manager scriptcat
```

单次运行会重写对应 `results/<manager>.json`；`results/all.json` 是本次三份结果的汇总。runner 依赖本机既有 Selenium、`tmp/20261203-step4/` 的 Firefox/geckodriver/XPI 和三家 profile，不是 CI 脚本。

## 证据细节

- Tampermonkey：`unsafeWindow`/`exportFunction`/`cloneInto` 可见，`wrappedJSObject` 不可见；top 与 frame 的 world 都是 `content-sandbox`；`source_origin=http://127.0.0.1:18765`，frame 看到的 `event.origin=http://127.0.0.1:18764`。
- Violentmonkey：`wrappedJSObject`/`unsafeWindow`/`exportFunction` 可见；top 与 frame 的 world 都是 `content-sandbox`；origin 结果同上。
- ScriptCat：`unsafeWindow`/`exportFunction`/`cloneInto` 可见，`wrappedJSObject` 不可见；top 与 frame 的 world 都是 `content-sandbox`；origin 结果同上。

原始字段见 `results/*.json` 的 `frame_world_detail`、`top_world_detail`、`one_frame_sees_top`、`two_frame_replies_top`、`three_top_sees_frame`、`four_port_reply`。

## 边界

- 只测身份/端口；没有写跨源发送代码，没有改 `src/` 或 README。
- 探针页面不是生产页面；CSP、sandbox iframe、`allow-scripts`、导航竞态、黑名单页等验收项不在本探针范围。
- 页面脚本仍可伪造消息；本次只证明管理器包装器下的三条同一性 + 端口路径在这个本地环境成立。
