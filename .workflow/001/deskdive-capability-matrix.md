# DeskDive v0.4.2 只读实测能力矩阵

- 实测日期：2026-12-26（本地 Windows 环境）
- 实测对象：DeskDive v0.4.2 官方 Windows 便携包解压出的 `deskdive.exe`（临时只读副本，未安装系统服务，未执行桌面动作）
- 只读实测范围：`deskdive --version`、`deskdive --help`、`deskdive mcp --help`、`deskdive doctor --json`、MCP `initialize`、`tools/list`、`session_status`、`session_resume`、`session_stop`
- 未执行：桌面截图 `desktop_observe`、`desktop_act` 动作、Confirm 交互、Windows GUI 构建与 CDP 截图验收

## 基础探活结果

- `--version` 返回 `deskdive 0.4.2`。
- `doctor --json` 返回 `status: "ok"`，6 项检查均 `ok: true`：Physical input monitoring、Input injection、Monitor `\\.\DISPLAY1` 1920x1080、HUD scale、Capture exclusion、Media Foundation H.264。
- `mcp --headless` 提供行分隔 JSON-RPC stdio MCP 服务；`initialize` 返回 `protocolVersion: "2025-06-18"`、`serverInfo: { name: "deskdive", version: "0.4.2" }`、`capabilities: { tools: { listChanged: false } }`。
- `tools/list` 返回 6 个工具：`desktop_observe`、`desktop_act`、`overlay_annotate`、`session_status`、`session_resume`、`session_stop`。

## 6 个工具 schema 摘要（实测）

| 工具 | 输入 schema 摘要 | 输出/行为摘要 |
| --- | --- | --- |
| `desktop_observe` | 可选参数：`max_size`（2 个 >=1 整数）、`monitor_id`（非空字符串）、`roi`（整数 `x`,`y`,`width`,`height`）、`since_observation_id`（>=0 整数）。`additionalProperties: false`。 | 描述为“Capture a HUD-free JPEG”。返回 JPEG 图像与观察数据/信封；不提供应用列表、窗口列表、元素树、元素索引、app/window 标识或 OCR 结构。 |
| `desktop_act` | `action`（恰好一个动作键：`click`,`drag`,`key`,`text`,`scroll`,`move`,`wait`,`inspect`,`arrow`,`box`,`circle`,`label`）、`envelope`（`session_id`,`generation_id`,`seq`,`command_id`,`scene_revision`，可选 `observation_id`）、`update`、`post_action`（`automatic`/`client_managed`）、`return_observation`（boolean）。`additionalProperties: false`。 | 描述声明提交单个动作或 update，带观测信封；Guide 模式阻止桌面输入；StepConfirm 与破坏性动作需要本地确认。点击/拖拽/滚动目标为归一化点位（0..1）或 `query`；`text` 为 Unicode 文本注入；`key` 为真实按键 chord。 |
| `overlay_annotate` | 标注图形输入（shape 集合等）。 | Orca 不将其暴露为公开 Computer Use 工具或技能。 |
| `session_status` | 无参数（`properties: {}`）。 | 实测返回 `structuredContent`：`session_id`、`state`、`generation_id`、`execution_epoch`、`observation_id`、`review_id`、`next_seq`、`scene_revision`；新会话 `state: "ready"`。 |
| `session_resume` | 无参数。 | 描述为只读检查本地控制是否已恢复，不能清除暂停、停止、编辑或待处理 review。实测返回与 `session_status` 相同的结构化字段，`state: "ready"`。 |
| `session_stop` | 无参数。 | 停止自动化、释放按住的输入并刷新音频。实测返回 `state: "terminated"`，`generation_id`/`execution_epoch` 递增。 |

## Confirm / 等待态实测边界

- 本次只读实测没有执行 `desktop_act`，因此未实际触发 StepConfirm 桌面确认弹窗，也没有拿到 Confirm 等待或拒绝的真实 JSON-RPC 响应样本。
- schema/工具描述明确声明：`Guide blocks desktop input`；`StepConfirm and destructive actions require local confirmation`。因此适配器绝不自动批准，并把等待、拒绝、过期、取消、超时分别映射为规范错误码。
- 映射实现优先读取结构化字段（`structuredContent` 或 JSON 文本中的 `status`/`state`/`code`/`reason`/`decision`/`verdict`/`message`、确认布尔标志、`review_id`），同时也检查非错误成功结果中的等待/拒绝字段，处理 MCP 通知中的确认/评审/继续状态变化，最后才回退到文本模式匹配。已覆盖的等待/拒绝语义：`confirmation_required`（等待本地确认/review）、`confirmation_denied`（拒绝、取消、过期、撤回）、`action_timeout`（请求或动作超时）、`permission_denied`（Guide 模式、暂停/受保护会话）、`unsupported_capability`、`invalid_argument`、`accessibility_error`。
- 假设（未在无桌面只读实测中触发真实 Confirm 响应，也没有真实 Confirm JSON 样本）：非错误成功结果和错误结果都按结构化字段判定。出现 `review_id`（或等价 review id 字段）且状态不是 `ready`/`completed`/`applied`/`applied_unverified`/`terminated`/`stopped`/`done`/`success`/`succeeded`/`confirmed`/`approved`/`resolved` 等终态（或已明确 denied/cancelled）时按等待处理并返回 `confirmation_required`，错误消息附带 `review_id`。单独的结构化 `pending`/`awaiting`/`required` 或 `review_active`/等待确认 token 也映射为等待；终态 token 不误判为等待；resolved/confirmed 通知会统一抑制显式等待 token。若后续有真实 Confirm 样本，应以实测 schema 校正该假设。
- v0.4.2 的 `initialize` 只声明 `tools.listChanged: false`，没有声明日志/确认通知能力；实现会解析请求期间收到的任意 MCP 通知：等待/拒绝通知会提前结束当前待处理调用并映射为 `confirmation_required`/`confirmation_denied`，confirmed/resolved/continued 通知允许调用继续等待其真实结果。提前拒绝后该请求被标记为 discarded，服务端迟到响应会被丢弃并记录诊断（不产生第二次结果）；Orca 不会自动发送 `session_stop` 取消该服务端待确认调用，可能需用户拒绝/确认或下一次切换/停用/关闭时清理。若未来版本不发送结构化等待态且不发送通知，适配器会退化为文本映射，不会自动批准或继续执行。

## 会话与生命周期行为

- `session_status` 在 `ensureConnected` 后实际调用，用于读取会话状态、generation/epoch、review 与 revision 计数。
- `session_resume` 在连接后实际调用，作为只读的本地控制检查；`review*` 等待态映射为 `confirmation_required`，暂停/受保护/权限等待态映射为 `permission_denied`，`stopping`/`terminated` 映射为 `provider_unavailable`。
- 停用、切换、sidecar 回收/退出时：先等待在途请求结束或超时，再调用 `session_stop`（3 秒超时），随后关闭 MCP 进程 stdin 并等待退出（1.5 秒）；超时后使用进程树终止工具终止整棵进程树（Windows `taskkill /T /F` 等）。sidecar 自身通过 IPC shutdown 请求优雅停止，内部不再提前 race 退出，等待 provider shutdown（含进程树强杀）完成后再退出；父进程默认等待 15 秒后对 sidecar 进程树执行 `forceKillChildTree` 兜底。DeskDive MCP 子进程 PID 通过 IPC 上报父进程，reset、sidecar 意外退出和父进程超时清理都会再次清理跟踪的子进程树，避免遗留孤儿进程。PID 复用风险说明：父子进程在线时以 `taskkill /T /F` 根进程树为主，只有在 sidecar 意外消失且清理前 PID 被系统复用的短窗口存在误伤风险；spawn/exit 消息会及时移除已退出 PID，清理紧随 sidecar 退出/重置执行。`shutdown` 并发调用共享同一 promise，drain 后关闭失败也会结算清理避免 transition 挂起。
- MCP 进程启动失败、握手失败或 `tools/list` 缺少必需工具（`desktop_observe`、`desktop_act`、`session_status`、`session_resume`、`session_stop`）时会关闭客户端并返回 `provider_unavailable`/`provider_incompatible`，不留下已启动子进程。
- 安装目录安全：新下载只写入不存在的目录或带 `.orca-deskdive-install.json` 标记的 Orca 管理目录；已有非空目录、无标记目录或同名文件一律拒绝且不递归删除；已管理目录升级使用唯一备份名并在成功后清理，崩溃遗留的备份不会阻塞后续安装。输入已有 `deskdive.exe` 路径时只读探测并登记，不修改或删除其所在目录文件。

## 暴露给 Computer Use 契约的能力矩阵

| 能力 | 支持 | 说明 |
| --- | --- | --- |
| `observation.screenshot` | 是 | `desktop_observe` 返回无 HUD JPEG（作为窗口/桌面坐标基准）。 |
| `observation.annotatedScreenshot` / `elementFrames` / `ocr` / `treeDiff` / `disabledState` | 否 | 实测 schema 无元素/标注/树/OCR 能力。 |
| `apps.list`/`bundleIds`/`pids`/`launch` | 否 | 无非 Windows 桌面应用枚举/启动接口，返回 `unsupported_capability`。 |
| `windows.list`/`targetById`/`targetByIndex`/`focus`/`moveResize` | 否 | 无窗口枚举或窗口级定位，返回 `unsupported_capability`。 |
| `actions.click`/`drag`/`scroll` | 是 | 归一化桌面坐标点位，需要最新观察信封与尺寸。 |
| `actions.pressKey`/`hotkey`/`typeText`/`pasteText` | 是 | 映射为 `key.chord` 与 `text`（Unicode 注入）。 |
| `actions.typeTextElement`/`setValue`/`performAction` | 否 | 无元素索引/元素语义动作，返回 `unsupported_capability`。 |
| `surfaces`（menus/dialogs/dock/menubar） | 否 | 无 surface 专项模型。 |
| `input.background` | 否 | DeskDive 通过桌面输入注入，前台执行。 |

## 验收限制与后续人工验证项

- 本次环境未完成 `pnpm build:win`、Windows GUI 启动、CDP 截图或 Settings → Computer Use 界面实际交互验收。
- 未实际执行桌面只读观察（避免截取当前用户桌面内容）与受控动作/Confirm 人工确认；真实观察结果、截图尺寸、桌面确认弹窗等待态与受控操作核验需在有交互桌面环境时按计划补充验收。
- 未验证企业策略/SmartScreen 拦截下的实际表现；相关限制与故障排查已写入文档与技能指南。
