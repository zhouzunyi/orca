# 计划：DeskDive 可选接入 + 可扩展后端（源自 intent.md 与 spec.md）

来源：intent.md（提交 853e93165bf921ccda7ede68b14916565456cc15）、spec.md（提交 f7a8f1d329af4af80a5e45da0bf95e23d8c09620）
作者：起草：开发流程 worker；批准：owner
状态：已批准

## 改动文件

- **`src/shared/computer/computer-provider-types.ts`（新增）：** 定义 provider 标识、配置、探测结果、下载安装状态、能力矩阵与平台能力元数据。
- **`src/shared/computer/computer-use-runtime-types.ts`：** 补充未配置、不可用、版本或工具不兼容、下载失败、校验失败、未验证版本、Confirm 等待或拒绝等规范错误码并保持现有能力、快照与动作结果类型兼容。
- **`src/shared/computer/computer-use-error-recovery.ts`：** 为新增错误码补充 CLI 与技能可读的恢复建议。
- **`src/shared/computer/computer-provider-settings.ts`（新增）：** 定义 provider 选择与安装路径的共享校验 schema，供 host-owned 设置复用并控制文件行数。
- **`src/shared/rpc-contract/computer/computer-params.ts`：** 保留现有 `computer.capabilities` 与 `computer.permissionsStatus` 参数不变。
- **`src/shared/rpc-contract/computer/computer-provider-params.ts`（新增）：** 定义 `computer.providerStatus`、`computer.providerProbe`、`computer.providerConfigure`、`computer.providerInstall`、`computer.providerUpdateCheck` 参数 schema。
- **`src/shared/rpc-contract/rpc-params-catalog.generated.ts`：** 由 `pnpm generate:rpc-params-catalog` 同步新 RPC 参数目录。
- **`src/shared/settings/global-settings-types.ts` 或 `src/shared/settings/global-settings-base.ts`、`src/shared/settings/default-global-settings.ts`：** 新增 `computerUseProvider` 与 `deskdiveExecutablePath` 及默认值 `auto` 与空路径。
- **`src/shared/settings/host-owned-settings.ts`：** 将两个 provider 字段纳入主机级设置、默认回退、`PAIRED_DESKTOP_ONLY_HOST_SETTING_KEYS` 与 `HOST_OWNED_SETTING_UPDATE_SHAPE`，使远程主机按目标主机保存且只有桌面用户可改。
- **`src/shared/settings/host-owned-settings-fallbacks.ts`（新增）：** 拆出 host-owned 设置默认值表，保持 `host-owned-settings.ts` 在仓库行数上限内。
- **`src/shared/rpc-contract/client-ui/client-settings-params.ts`：** 沿用 host-owned 更新 schema 校验新字段并拒绝非法值。
- **`src/shared/settings/settings-file/portable-settings.ts`：** 不把 provider 选择或 DeskDive 安装路径加入 `PORTABLE_SETTING_CHECKS`，保持路径不进入可携带 `settings.json`。
- **`src/shared/settings/host-owned-settings.test.ts`：** 补充 host-only、仅桌面可写、严格 schema 与不可携带设置的断言。
- **`src/main/computer/computer-provider.ts`（新增）：** 抽出统一 `ComputerProvider` 接口，覆盖身份、平台、可用性、capabilities、listApps、launchApp、listWindows、snapshot、action、健康检查与 shutdown。
- **`src/main/computer/computer-provider-registry.ts`（新增）：** 注册内置 `macos-native`、`desktop-script` 与 Windows 可选 `deskdive` 描述符并按默认或显式选择、平台、可用性解析唯一 active provider。
- **`src/main/computer/computer-provider-lifecycle.ts`：** 将硬编码二选一改为调用注册表与解析器，保持现有未配置时的自动优先级。
- **`src/main/computer/macos-native/macos-native-provider-client.ts` 与 `macos-native-provider-availability.ts`：** 让现有原生客户端实现统一接口并由描述符调用现有可用性判断。
- **`src/main/computer/desktop-script/desktop-script-provider-client.ts` 与 `desktop-script-provider-layout.ts`：** 让现有 Win/Linux desktop-script 客户端实现统一接口并由描述符调用现有路径判断。
- **`src/main/computer/deskdive/deskdive-release.ts`（新增）：** 发现 DeskDive 官方 GitHub Release 的 Windows 便携包资产 `deskdive-x86_64-pc-windows-msvc.zip`，解析 `SHA256SUMS`，锁定已验证的 v0.4.2 并实现只检查提示的更新查询。
- **`src/main/computer/deskdive/deskdive-installer.ts`（新增）：** 实现一键下载、校验 `SHA256SUMS` 与 SHA-256、受限安全解压到宿主用户确认的本地路径并受控 staging/备份替换登记（不递归删除未管理目录），拒绝未验证版本且不捆绑进 Orca 安装包（仓库没有现成 zip 依赖，内置受限 zip 解析并拒绝路径穿越与超限解压）。
- **`src/main/computer/deskdive/deskdive-provider-client.ts`（新增）：** 实现 Windows 专用 provider，将 `desktop_observe`、`desktop_act`、`session_status`、`session_resume`、`session_stop` 映射到规范契约且不公开 `overlay_annotate`。
- **`src/main/computer/deskdive/deskdive-mcp-client.ts`（新增）：** 用 `@orca/process-host` 直接启动已登记路径的 exe，不经 shell，处理 JSON-RPC stdio initialize、tools/list、tools/call、串行队列、请求超时、stderr 诊断、Confirm 状态、会话恢复与进程树清理。
- **`src/main/computer/deskdive/deskdive-mapping.ts`（新增）：** 按只读实测 schema 映射动作与 session 工具结果，维护规范错误码映射且不编造元素树、元素索引或动作结果。
- **`src/main/computer/deskdive/deskdive-observation.ts`（新增）：** 拆出静态能力矩阵、观察结果解析、截图提取与标准快照构造，避免单文件超过仓库 max-lines 限制。
- **`src/main/computer/deskdive/deskdive-mcp-types.ts`（新增）：** 拆出 MCP 类型、类型守卫、工具错误映射与 JSON-RPC 错误映射，保持 MCP 客户端文件在行数上限内。
- **`src/main/computer/deskdive/deskdive-probe.ts`（新增）：** 主进程无 shell 直接探测版本是否为 v0.4.2、`doctor --json` 与 MCP initialize/tools 清单，设置超时并限制日志不记录桌面内容、敏感输入或完整环境变量。
- **`src/main/computer/computer-provider-service.ts`（新增）：** 统一编排主机 provider 配置读取与校验、一键下载安装、检测更新、探测、设置写入、团队策略与 sidecar 重置，并向 IPC/RPC 返回状态。
- **`src/main/computer/computer-sidecar.ts`：** 读取主进程传入的 provider 配置快照并通过注册表解析，保留现有方法分发、串行队列、tree diff 与 shutdown 行为。
- **`src/main/computer/sidecar-transport/computer-sidecar-launch.ts`：** 通过环境变量或初始化载荷传 provider 配置快照，不拼接命令字符串，不向渲染进程暴露任意参数。
- **`src/main/computer/sidecar-transport/computer-sidecar-process.ts`：** 支持按配置快照启动与配置变化时重建 sidecar，保留空闲回收、超时与 Bun 回退逻辑。
- **`src/main/computer/sidecar-transport/computer-sidecar-process-types.ts`（新增）：** 拆出侧车方法、请求、响应与缺失提示类型，保持 `computer-sidecar-process.ts` 在仓库行数上限内。
- **`src/main/computer/sidecar-transport/sidecar-client.ts`：** 新增配置同步、重置、状态与探测入口，保持 `assertTeamAllowsComputerUse`、粘贴校验与动作验证归一化在最外层。
- **`src/main/computer/computer-team-policy.ts`：** 沿用 `assertTeamAllowsComputerUse` 门禁并覆盖 provider 状态、探测、下载安装、启用与执行。
- **`src/main/computer/action-contracts/computer-provider-action-validation.ts` 与 `computer-blocked-key-combos.ts`：** 保持共享参数校验、快捷键拦截与粘贴校验在 provider 调用前执行。
- **`src/main/ipc/settings/settings-update-side-effects.ts`：** 在 provider 字段变化时通知 provider service 同步并重置 sidecar，覆盖本机设置 IPC 写入路径。
- **`src/main/startup` 现有主进程服务装配处：** 按现有 resolver 注入模式把设置 store 读取器注册给 provider service，使首次请求、设置变更与远程主机都取得当前主机配置。
- **`src/main/ipc/computer-provider.ts`（新增）：** 注册 provider 状态、探测、启用或停用配置、下载安装与检测更新 IPC 处理器并复用 provider service 与团队策略。
- **`src/main/ipc/register-core-handlers/lazy-account-and-diagnostic-ipc-handlers.ts`：** 把新 IPC 通道加入按需注册清单，保持启动轻量。
- **`src/main/runtime/rpc/methods/computer/computer.ts`：** 增加 `computer.providerStatus`（workspace 读权限）与 `computer.providerProbe`、`computer.providerConfigure`、`computer.providerInstall`、`computer.providerUpdateCheck`（`settings-write` 权限且仅桌面用户可写）。
- **`src/main/runtime/rpc/methods/client-state/client-ui.ts`：** 让 `settings.update` 对 provider 字段沿用仅桌面用户可改限制，阻止 agent、插件、手机与浏览器直接改路径或启用。
- **`src/preload/api/desktop-permissions/computer-provider-api.ts`（新增）：** 定义桌面与网页 preload API 的 provider 类型契约。
- **`src/preload/api/desktop-permissions/computer-provider-bridge.ts`（新增）：** 暴露桌面端 provider 状态、探测、配置、下载安装与更新检测接口。
- **`src/preload/index.ts`、`src/preload/api-types.ts`、`src/renderer/src/web/web-preload-api.ts`、`src/renderer/src/web/preload-api/host-capabilities/web-host-capability-api.ts`：** 接入新 preload API 并让网页或远程客户端通过 RPC 读写目标主机 provider 状态与配置。
- **`src/renderer/src/components/settings/computer-use/ComputerUseProviderSection.tsx`（新增）：** 在 Computer Use 面板呈现后端选择、一键下载或安装、安装路径确认、版本与检测更新提示、检测或测试、启用或停用、未签名第三方风险说明与错误提示。
- **`src/renderer/src/components/settings/computer-use/ComputerUsePane.tsx`：** 接入新分组与技能安装、权限区域并列显示，保持 `SettingsGroup`、`SettingsRow` 与 `docs/STYLEGUIDE.md` 规范。
- **`src/renderer/src/components/settings/computer-use/computer-use-search.ts`：** 增加后端、DeskDive、下载、更新与版本相关搜索关键词。
- **`src/renderer/src/i18n/locales/en.json` 及同目录其余 10 个语言资源：** 补齐下载安装、路径确认、校验失败、版本未验证、更新提示、状态与风险说明文案，不硬编码 UI 文案或新增设计 token。
- **`src/cli/computer/computer-format.ts` 与 `src/cli/computer/computer.ts`：** 核对后无需改代码，现有 `capabilities` 输出与错误恢复映射已覆盖 active provider、版本及新增规范错误，命令面保持不变。
- **`src/cli/skills/guides/orca-computer-use.md`：** 补充按 capabilities 判断可用动作、Confirm 等待或拒绝、版本未验证与新增错误码的通用恢复说明，保持 provider 无关。
- **`src/cli/skills/bundled-skill-guides.ts` 与 `resources/skills/current-manifest.json`：** 通过 `pnpm generate:bundled-skill-guides` 与 `pnpm generate:skill-bundle-manifest` 同步生成产物。
- **`docs/site/content/docs/cli/computer-use.mdx`：** 新增 Windows DeskDive 可选后端章节，说明一键下载、官方 Release 与 SHA-256 校验、不捆绑进安装包、首版仅支持 v0.4.2、检测更新但不自动升级、确认路径、风险告知、能力差异、Confirm 闸门、故障排查与停用或一键切回默认。
- **`src/main/computer/computer-provider-registry.test.ts`（新增）：** 验证默认解析保持现有优先级、显式选择 DeskDive 仅 Windows 可用、不可用时返回规范错误且不静默切换。
- **`src/main/computer/deskdive/deskdive-release.test.ts`（新增）：** 验证官方 Release 资产选择、`SHA256SUMS` 与 SHA-256 校验、v0.4.2 版本锁定、更新检查仅提示与解压路径安全。
- **`src/main/computer/deskdive/deskdive-mapping.test.ts`（新增）：** 验证工具结果与错误码映射、能力位降级、Confirm 等待或拒绝不自动批准以及不伪造元素树或索引。
- **`src/main/computer/sidecar-transport/computer-sidecar-process.test.ts`：** 补充配置快照传递、配置变化重建、在途结束后回收与关闭清理的侧车测试。
- **`config/build-plugins/main-chunk-budget-guard.ts`、`config/electron-builder.config.cjs`、`config/scripts/orcad-distribution/server-bundle/orcad-entry-build.mjs`、`src/shared/remote-runtime/orcad-distribution/orcad-artifacts.ts` 与 `orcad-standalone-artifacts.ts`：** 核对 adapter 代码进入现有 sidecar 打包、`computer-sidecar` 1 MiB 包体预算与 Orca 安装包或远程清单不新增 DeskDive 二进制或脚本。
- **独立复核后返修范围说明：** 在不改变 intent/spec 范围的前提下，按复核 FAIL 补齐：provider 管理 RPC 与 relay 的调用者拒绝测试；MCP/sidecar/provider 可等待优雅关闭、`session_stop`、超时进程树兜底与 drain/孤儿清理测试；`settings.update`/本地 IPC 的 provider 校验与 sidecar 同步；结构化 Confirm/通知映射、真实 `session_status`/`session_resume` 调用与能力矩阵文档；文档/技能指南补齐全部新错误码、SmartScreen/企业策略与故障排查；以及切换期间新请求等待旧 sidecar drain、显式内置 provider 的 `isAvailable` 守卫、`requireTools` 失败关闭客户端、zip `maxOutputLength` 与受控目录替换、UI 目录或 exe 路径解析、非英文 locale 翻译、`en-runtime-required.json` 的 `upNext` 恢复与相应高价值测试。原计划中的「仅按实测能力启用」与「不自动批准 Confirm」保持不变，不新增独立 MCP 工具或技能。
- **第三轮复核后返修范围说明：** 修正 `deskdive-tool-errors.ts` 的非错误成功结果判定：`review_id`/等价 review id 非终态即映射 `confirmation_required` 且消息带 review id，`REQUIRED_TOKEN` 覆盖单独 `pending`/`awaiting`/`required` 与 `review_active`，终态与 resolved 通知统一抑制等待；`deskdive-mcp-client.ts` 对通知提前拒绝后的迟到响应标记 discarded 并丢弃/记录诊断；`ComputerSidecarProcess.shutdown` 共享关闭 promise，`drainQueueThenShutdown` 捕获 shutdown 拒绝；`settings-update-side-effects.ts` 使用本地 IPC 校验结果避免重复 probe；`SidecarDescendantTracker` 注明 PID 复用边界，更新文档/能力矩阵的 Confirm 假设与未实测限制。
- **第二轮复核后返修范围说明（新增文件与安全/生命周期收紧）：** 新增 `src/main/computer/deskdive/deskdive-install-directory.ts`，将安装限制为不存在的新目录或带 Orca 管理标记的目录，拒绝已有非空/无标记目录与同名文件，使用唯一备份名并清理成功备份，文档改为准确描述「staging 后带备份的两步替换」而非原子目录交换；`deskdive-tool-errors.ts` 拆出 Confirm/通知分类与非错误成功结果检查；`computer-sidecar-process-messages.ts` 拆出响应处理、待处理请求清理与子进程 PID 跟踪。移除 sidecar 内部 `SHUTDOWN_TIMEOUT_MS` race，默认父进程关闭宽限改为 15 秒并保证 `forceKillChildTree`/跟踪子进程 PID 清理完成；`reconcileComputerProviderSettingsAfterWrite` 统一校验外部设置写入并在失败时回滚 provider 字段；`resolveDeskDiveExecutableInput`/`classifyDeskDivePathInput` 避免把带点目录误判为 exe 且 Install 按钮复用解析；`sidecar-client` 增加关闭/切换代次与调用重试避免旧 sidecar 重新启动；更新对应测试与能力矩阵假设记录。
- **`.oxfmtrc.json`：** 将 `.workflow/**` 加入格式器忽略项，保留工作流文档自定义展示体与行尾两空格硬换行（格式器会改写这些规则）。
- **`.workflow/001/deskdive-capability-matrix.md`（新增，独立复核后返修）：** 记录 2026-12-26 对 DeskDive v0.4.2 的只读实测：6 工具 schema、会话状态/恢复/停止结果、Confirm 行为边界、能力矩阵与验收限制。
- **`src/main/runtime/rpc/methods/computer/computer-provider-admin.ts`（新增，独立复核后返修）：** 抽出 provider 管理 RPC 调用者策略，仅允许本机桌面与通过 person 校验的非浏览器配对桌面，拒绝 browser/mobile/agent/plugin/bot-share/无身份远程调用；relay admission 同步拦截浏览器对 provider 管理方法的转发。
- **`src/main/computer/computer-provider-settings-policy.ts`（新增，独立复核后返修）：** 统一校验 provider 设置的团队策略、schema、路径探测与版本要求，供 `configureComputerProvider`、RPC `settings.update` 与本地 `settings:set` 共用，写入后同步 sidecar 配置。
- **`src/main/computer/child-process-shutdown.ts` 与 `src/main/computer/sidecar-transport/computer-sidecar-shutdown.ts`（新增，独立复核后返修）：** 提供可等待的子进程退出等待、超时强制终止进程树与 sidecar IPC 优雅关闭请求，覆盖 DeskDive MCP、sidecar 与 provider 切换/退出路径。
- **不修改 `AGENTS.md`、`.workflow/001/intent.md` 或无关功能模块。**

## 工作顺序

1. **先只读实测 DeskDive v0.4.2 的 MCP 工具 schema、Confirm 行为与会话生命周期，并形成能力矩阵（R4、R5，spec 关注点 2、4）。**  
   覆盖 `desktop_observe`、`desktop_act`、`session_status`、`session_resume`、`session_stop` 的输入输出、无界面启动参数、Confirm 拒绝或等待返回与退出清理；  
   只把已证实能力写入适配器依据，未证实项保持禁用；  
   若实测无法满足只读观察与一次受控操作，则停止并上报 owner 决定缩范围或放弃。
2. **落地共享类型、错误码、RPC 参数 schema 与主机级设置字段（R2、R3、R4、R6、R7、R10，spec 关注点 1、2、5）。**  
   修改 `src/shared/computer`、`src/shared/rpc-contract/computer`、`src/shared/settings` 与生成目录；  
   补 host-owned 字段默认、仅桌面可写、portable 排除与严格 schema 校验测试；  
   完成标志是 shared 测试与 `pnpm tc:node`、`pnpm tc:web` 通过。
3. **抽出 `ComputerProvider` 接口、静态注册表与解析器，并把现有两个 provider 迁移为内置实现（R1、R2、R10，spec 关注点 3、6）。**  
   先让 `macos-native` 与 `desktop-script` 实现接口并保持原有自动选择、能力和行为不变；  
   补解析器测试覆盖默认优先级、平台守卫、显式选择、不可用错误与无静默回退；  
   完成标志是现有 computer sidecar 与 provider 测试通过。
4. **实现 DeskDive 一键下载安装、校验与更新检测服务（R3、R5、R6、R8、R10，spec 关注点 1、2、5）。**  
   从官方 GitHub Release 获取 `deskdive-x86_64-pc-windows-msvc.zip`，必须校验 `SHA256SUMS` 与 SHA-256 后安全解压到宿主用户确认路径并受控 staging/备份替换登记，不捆绑进 Orca 安装包；  
   锁定首版仅支持 v0.4.2，其他版本提示未验证，更新检查只查询并提示，不自动升级或启用未验证版本，校验失败、网络失败或路径非法返回规范错误且保持安装前状态；  
   完成标志是 Release 资产、校验、解压安全、版本锁定与更新提示测试通过。
5. **实现 DeskDive MCP stdio 客户端、provider 适配器、映射与探测（R4、R5、R8，spec 关注点 2、4、5）。**  
   完成从已登记路径直启 exe、initialize、tools 校验、串行调用、超时、Confirm 状态、session 生命周期与进程树清理；  
   只按步骤 1 实测能力开启 `supports`，实现规范错误映射与探测结果解析；  
   完成标志是映射与生命周期测试通过，且非 Windows 平台不注册、不启动 DeskDive。
6. **接通主进程 provider service、sidecar 配置快照与启停切换规则（R1、R3、R5、R6、R8，spec 关注点 3、4、6）。**  
   校验路径与探测结果、写入批准配置、应用团队策略、处理一键切回默认，并在配置变化时重置 sidecar；  
   停用或切换阻止新请求，等待在途请求结束或超时后调用 `session_stop` 并回收，新请求使用新选择，故障不静默回退；  
   保持 `assertTeamAllowsComputerUse`、共享动作校验、粘贴校验与结果归一化在最外层；  
   完成标志是配置变化后无孤儿进程、停用立即回默认且现有默认 provider 行为不回归。
7. **新增 IPC/RPC/preload/Web 桥并按权限分层限制调用者（R3、R6、R7、R10，spec 关注点 5）。**  
   状态读取走既有读权限，探测、下载安装、检测更新与配置写入走 `settings-write` 且仅桌面用户或本机宿主可写；  
   禁止 agent、插件、手机与浏览器下载、修改路径或启用状态，远程客户端通过目标主机 RPC 获取状态；  
   完成标志是类型检查通过且权限边界测试覆盖新方法。
8. **实现 Settings → Computer Use 的 DeskDive 下载安装、版本更新与状态界面并补齐 i18n（R3、R7、R10，spec 关注点 1、2、5）。**  
   按 `docs/STYLEGUIDE.md` 使用现有 `SettingsGroup`、`SettingsRow` 与 shadcn 组件，按宿主平台守卫隐藏非 Windows 启用入口，团队策略禁用时显示既有禁用态；  
   加入一键下载或安装按钮、安装路径确认、版本与检测更新提示、检测或测试、启停、错误与未签名第三方风险说明，并补齐全部语言资源；  
   完成标志是 Windows 可完成下载安装检测启用停用，未验证版本只提示不启用，非 Windows 不出现可启用入口。
9. **更新 CLI 展示、技能指南、用户文档与生成产物（R9、R10，spec 关注点 1、2、6）。**  
   更新 `orca-computer-use` 指南与 Computer Use 文档，说明 provider 无关能力判断、Confirm 闸门、新增错误码、下载校验流程与版本策略；  
   运行 `pnpm generate:bundled-skill-guides`、`pnpm generate:skill-bundle-manifest` 与 `pnpm generate:rpc-params-catalog`，确认生成差异只包含预期变更；  
   完成标志是文档与生成校验通过。
10. **完成打包与跨平台核对，构建并运行本地 Windows 验收（R8、R10，spec 关注点 1、5、6）。**  
    检查 `computer-sidecar` 包体预算、`orcad` 或远程清单与 Windows 安装包均不含 DeskDive 二进制，其他平台不注册 DeskDive 且默认行为不变；  
    执行 `pnpm build:win` 并后台启动，按 `ORCA_BACKGROUND_LAUNCH=1` 与 CDP 检查隐藏渲染器界面；  
    在 Windows 用 DeskDive v0.4.2 完成下载校验安装、检测更新只提示、配置检测、只读观察、一次受控操作、停用或一键切回默认、错误路径与无孤儿进程验收；  
    完成标志是本地 Windows 构建运行与验收记录齐全，未签名安装包可进入 G5 草稿或预发布流程。
11. **执行完整检查、独立复核与交付闸门（R1–R10，spec 关注点 1–6）。**  
    推送前运行 `pnpm check:changed` 且不使用 `--no-verify`，失败先修复原因再重跑；  
    请新鲜上下文只读 worker 对照 `intent.md`、`spec.md`、本计划与最终 diff 报告相符或偏离并处理发现；  
    完成标志是只创建一个 PR 到 fork main，按 G4 合并后进入 G5 草稿或预发布打包并由 owner 确认后公开。

## 风险

- **最危险的一步是 DeskDive 工具 schema 与 Confirm 闸门可能不满足现有能力契约（spec 关注点 4）。**  
  工具输出可能缺少应用、窗口、元素树、元素索引、后台输入或动作验证；  
  Confirm 若要求用户逐次手动确认或无法无界面运行，会与自动化验收冲突且不能绕过；  
  缓解方式是步骤 1 先只读实测并只暴露已验证能力，缺失能力返回 `unsupported_capability`，不伪造元素树、索引或结果，验收允许人工确认；  
  若仍无法达到只读观察与一次受控操作，按关注点 4 暂停实现并请 owner 决定改范围或放弃。
- **自动下载、校验与更新检查引入供应链、路径安全与版本漂移风险（spec 关注点 1、2、5）。**  
  下载文件若来自非官方来源、校验缺失、zip 路径穿越或自动升级到未验证版本，会破坏信任模型并带来桌面控制风险；  
  缓解方式是仅从 DeskDive 官方 GitHub Release 获取 `deskdive-x86_64-pc-windows-msvc.zip`，必须校验 `SHA256SUMS` 与 SHA-256，使用无 shell 的受控 staging/备份替换解压到宿主用户确认路径，不捆绑进 Orca 安装包；  
  首版仅支持 v0.4.2，其他版本提示未验证，检测更新只提示不自动升级，下载或校验失败保持原状态并清晰报错。
- **启停、切换与故障回退可能留下在途动作或孤儿进程（spec 关注点 3、6）。**  
  DeskDive 与内置后端并存时，切换时机、在途请求与超时回收处理不当会造成状态不一致；  
  缓解方式是停用或切换时阻止新请求，等待在途请求结束或超时后调用 `session_stop` 并回收子进程树，新请求使用新选择；  
  故障不静默回退并提供一键切回默认后端，默认 `auto` 保持原优先级、非 Windows 不注册 DeskDive，并用解析器、侧车与 Windows 验收覆盖。
- **第三方未签名桌面程序带来安全、隐私与信任风险（spec 关注点 5）。**  
  DeskDive 拥有桌面观察与输入注入能力，Windows SmartScreen 或企业策略可能拦截；  
  缓解方式是设置页明示未签名第三方程序风险，仅宿主用户显式选择或确认安装路径，诊断不采集桌面内容、截图或敏感文本，保留团队策略、`desktop-control` 权限、共享动作校验与 DeskDive Confirm 闸门，并在发布前完成安全评审。
- **MCP stdio 通信、侧车包体与远程或跨平台打包可能超出边界（spec 关注点 6）。**  
  新增代码可能使 `computer-sidecar` 超过 1 MiB 预算，或让远程主机、非 Windows 与 `orcad` 打包产生未预期依赖；  
  缓解方式是避免把大型 SDK 打入 sidecar、保持 JSON-RPC 客户端轻量、核对 `main-chunk-budget-guard.ts` 与 `orcad` 入口打包，确认安装包与远程清单不新增 DeskDive 二进制或脚本；  
  远程或非 Windows 无 DeskDive 时显示不可用且不影响默认后端，未签名 Windows 安装包先草稿或预发布且公开前由 owner 确认。
- **考虑过但未采用的其他方案及原因需要保留为决策依据。**  
  独立 MCP 临时方案被否决，因为它不替换现有 Computer Use 且外部 MCP 不经过 `computer.*` 的 `desktop-control` 权限与团队策略；  
  把 DeskDive 捆绑进 Orca 安装包被否决，因为会带来包体、签名或公证、更新与供应链风险，owner 已决定不捆绑且从官方 Release 一键下载校验；  
  只允许用户手动自备路径且不做下载校验被否决，因为 owner 已决定由 Orca 一键下载安装并校验 `SHA256SUMS` 与 SHA-256，同时提供更新检测；  
  不抽接口直接硬编码 DeskDive 被否决，因为违反可扩展要求并让后续后端继续修改 CLI、RPC、sidecar 与策略路径；  
  运行时加载第三方 provider 插件被否决，因为增加任意代码执行与签名分发风险，首版采用代码内静态注册表；  
  把完整适配逻辑放进 Electron 主进程被否决，因为长时间桌面操作应留在 `computer-sidecar` 执行面。
- **回退路径明确且不破坏主分支历史。**  
  用户可在 Settings → Computer Use 停用 DeskDive 或一键切回默认后端，即刻恢复内置后端，无需代码回退；  
  代码级回退经 owner 批准后在新的分支或 PR 中 revert 相关提交，不对 fork main 使用 force push；  
  已发布版本如需撤回，按 G5 由 owner 决定重新打包发布或标记预发布不可用。

## 证明

- **解析器、下载校验、映射、侧车生命周期与设置边界的测试证明核心逻辑与安全边界（R1、R2、R3、R4、R5、R6、R10，spec 关注点 1、2、4、5）。**  
  运行 `pnpm test src/main/computer/computer-provider-registry.test.ts src/main/computer/deskdive/deskdive-release.test.ts src/main/computer/deskdive/deskdive-mapping.test.ts src/main/computer/sidecar-transport/computer-sidecar-process.test.ts src/shared/settings/host-owned-settings.test.ts --maxWorkers=2`；  
  测试覆盖默认解析优先级、显式选择仅 Windows、不可用不静默切换、官方 Release 资产选择与 SHA-256 校验、v0.4.2 版本锁定、更新检查只提示、解压路径安全、能力位降级、Confirm 等待或拒绝不自动批准、不伪造元素树或索引、配置快照传递与回收、host-only 与仅桌面可写与 portable 排除。
- **类型检查、lint、格式化与生成目录校验证明接口与文档一致（R2、R4、R7、R9、R10）。**  
  运行 `pnpm tc:node`、`pnpm tc:web`、`pnpm tc:cli`；  
  对改动文件运行 `pnpm exec oxlint <改动文件列表>` 与 `pnpm exec oxfmt --write <改动文件列表>`；  
  运行 `pnpm verify:rpc-params-catalog`、`pnpm verify:bundled-skill-guides`、`pnpm verify:skill-bundle-manifest`、`pnpm verify:localization-catalogs`。
- **推送前完整门禁与失败处理证明仓库规则得到遵守（R1–R10）。**  
  推送前只运行一次 `pnpm check:changed`，不使用 `--no-verify`；  
  若检查失败，先修复原因再重跑，同一失败出现两次则停止并上报。
- **界面验证提供可复现的本地渲染证据且不抢焦点（R3、R7、R10）。**  
  后台启动开发构建并在 Windows PowerShell 设置 `ORCA_BACKGROUND_LAUNCH=1`，用 CDP 截图检查隐藏渲染器中的 Settings → Computer Use 在 Windows 下载安装、路径确认、更新提示、非 Windows 模拟、团队策略禁用与错误状态下的呈现；  
  如需展示型组件截图，使用 `pnpm fixtures:shot <fixture-id>`，不截取真实用户数据或真实桌面；  
  渲染检查使用固定视口与可复现状态，不调用 `show()`、`showInactive()`、`bringToFront()` 或 `app.focus()`，不用 computer-use 验证 Orca 界面。
- **Windows 本地构建运行与 DeskDive 验收证明用户流程可用（R3、R4、R5、R6、R8、R10，spec 关注点 1、2、4、5、6）。**  
  运行 `pnpm build:win` 生成未签名 Windows 安装包并在后台启动，在设置中完成一键下载安装与 `SHA256SUMS`/SHA-256 校验，确认安装不捆绑进 Orca 安装包且仅登记 v0.4.2；  
  核对 `--version`、`doctor --json`、MCP 握手与检测更新提示，确认新版本只提示未验证且不自动升级或启用；  
  启用后执行一次只读观察并向用户展示结果与截图或摘要，再执行一次受控操作并在动作前经用户授权与 DeskDive Confirm 确认且核对结果可核验，验收允许人工确认；  
  停用或一键切回默认后确认恢复内置 provider 且 `orca computer capabilities --json` 显示默认 provider，并确认没有残留 DeskDive 进程；  
  依次验证下载失败、校验不匹配、缺失或错误路径、未验证版本、检测失败、Confirm 拒绝与不可用状态返回清晰错误且不影响默认后端。
- **跨平台、远程、移动端、folder 工作区与打包核对证明兼容边界满足要求（R1、R10，spec 关注点 6）。**  
  默认 `auto` 解析在 macOS/Linux 仍命中现有 provider，Windows 未启用 DeskDive 仍命中 desktop-script；  
  远程或非 Windows 无 DeskDive 时显示不可用且不影响默认后端，远程主机配置保存在目标主机，移动端不新增配置入口，folder 工作区不引入路径或 git worktree 假设；  
  检查 `config/electron-builder.config.cjs`、`config/scripts/orcad-distribution/server-bundle/orcad-entry-build.mjs`、`orcad-artifacts.ts`、`orcad-standalone-artifacts.ts` 与 `main-chunk-budget-guard.ts`，确认不新增 DeskDive 二进制或脚本且包体预算通过。
- **独立只读复核与交付闸门证明需求覆盖与流程合规（R1–R10，spec 关注点 1–6）。**  
  新鲜上下文只读 worker 对照 `intent.md`、`spec.md`、本计划与最终 diff 检查 R1–R10 覆盖、安全权限、跨平台、远程、移动端、folder 约束与测试价值，并报告相符或偏离；  
  复核只报告问题，不修改代码，实现 worker 处理发现并记录结果；  
  最终只创建一个 PR 到 fork main，按 G4 合并后进入 G5 草稿或预发布打包，owner 确认后再公开，不升级 Orca 版本号也不在本阶段创建发布 tag。
