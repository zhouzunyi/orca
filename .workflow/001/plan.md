# DeskDive 可选接入 + 可扩展后端 计划

## 审阅摘要（先看这一页）
- **按形态1 一次性抽出通用 Computer Use provider 内核，并在 Windows 接入 DeskDive 可选 provider。**  
  保留现有 `orca computer` CLI、`computer.*` RPC 与 `orca-computer-use` 技能入口，默认仍走内置后端；  
  DeskDive 默认关闭，由用户在 Settings → Computer Use 提供便携版路径、检测后显式启用。
- **无新增需要 owner 拍板的问题，沿用已接受的 spec。**  
  提供方式按用户自备便携版路径执行，不捆绑、不分发、不自动下载；  
  首版仅支持已实测的 DeskDive v0.4.2，Confirm 闸门与能力差异按关注点 4 的实测结果执行。
- **改动集中在共享契约与设置、主进程 provider 内核、DeskDive MCP stdio 适配器、sidecar 配置传递、IPC/RPC/preload、设置 UI 与 i18n、测试和文档。**  
  现有 macOS native 与 Windows/Linux desktop-script 迁移为内置 provider，行为保持不变；  
  详细文件与步骤见正文。
- **验证分三层进行。**  
  受影响单元测试、`pnpm tc:node`/`pnpm tc:web`/`pnpm tc:cli`、改动文件 `oxlint`/`oxfmt` 与生成目录校验在本地迭代执行；  
  推送前运行一次 `pnpm check:changed`；  
  Windows 本地构建并后台启动，用 CDP 检查设置 UI，再以 DeskDive v0.4.2 完成只读观察、一次受控操作和停用回退验收。
- **最危险的一步是 DeskDive 工具 schema 与 Confirm 闸门无法满足现有能力契约。**  
  第一步先做只读实测并形成能力矩阵，只暴露已验证能力，不伪造元素树或动作结果；  
  若仍无法满足只读观察与一次受控操作，暂停实现并按关注点 4 请 owner 决定缩范围或放弃。
- **回退优先在设置中停用 DeskDive，立即恢复内置后端。**  
  代码级回退经 owner 批准后用新分支 revert，不对 fork main 做 force push。
- **最可能需要改计划的情况是实测发现 MCP 工具输出缺少必要字段、`computer-sidecar` 包体超过 1 MiB 预算或打包清单需要新增资源。**  
  出现时先更新计划并重新确认，再继续实现。

> 以下为正文细节，供查阅；不需要逐行读。

## 改动清单（文件/模块 + 为什么）
- **共享契约、状态类型与错误码。**  
  `src/shared/computer/computer-provider-types.ts`（新增）：定义 provider 标识、配置、探测结果、状态与平台能力元数据，供主进程、sidecar、preload 与渲染端共用；  
  `src/shared/computer/computer-use-runtime-types.ts`：补充 provider 状态与未配置、不可用、版本或工具不兼容、Confirm 等待或拒绝等规范错误码，保持现有 `ComputerSnapshotResult`、`ComputerActionResult`、`ComputerProviderCapabilities` 兼容；  
  `src/shared/computer/computer-use-error-recovery.ts`：为新增错误码补恢复建议，CLI 与技能指南可读；  
  `src/shared/rpc-contract/computer/computer-params.ts`：保留现有 `computer.capabilities`、`computer.permissionsStatus` 参数不变；  
  `src/shared/rpc-contract/computer/computer-provider-params.ts`（新增）：定义 `computer.providerStatus`、`computer.providerProbe`、`computer.providerConfigure` 参数 schema；  
  `src/shared/rpc-contract/rpc-params-catalog.generated.ts`：用 `pnpm generate:rpc-params-catalog` 同步生成目录。
- **设置数据模型与主机级持久化。**  
  `src/shared/settings/global-settings-types.ts` 或 `src/shared/settings/global-settings-base.ts`、`src/shared/settings/default-global-settings.ts`：新增 `computerUseProvider` 与 `deskdiveExecutablePath` 及默认值（`auto`、空路径）；  
  `src/shared/settings/host-owned-settings.ts`：把这两个字段纳入主机级设置、默认回退、`PAIRED_DESKTOP_ONLY_HOST_SETTING_KEYS` 与 `HOST_OWNED_SETTING_UPDATE_SHAPE`，让远程主机按目标主机保存且只有桌面用户可改；  
  `src/shared/rpc-contract/client-ui/client-settings-params.ts`：沿用 host-owned update schema 校验新字段并拒绝非法值；  
  `src/shared/settings/settings-file/portable-settings.ts`：不把路径或 provider 选择加入 `PORTABLE_SETTING_CHECKS`，保持路径不进入可携带 `settings.json`；  
  `src/shared/settings/host-owned-settings.test.ts`：补新字段权限边界、严格 schema 与不可携带设置的断言。
- **通用 provider 接口、静态注册表与解析器。**  
  `src/main/computer/computer-provider.ts`（新增）：抽出统一 `ComputerProvider` 接口，包含身份、平台、可用性、capabilities、listApps、launchApp、listWindows、snapshot、action、健康检查与 shutdown；  
  `src/main/computer/computer-provider-registry.ts`（新增）：注册内置 `macos-native`、`desktop-script` 与 Windows 可选 `deskdive` 描述符，按默认或显式选择、平台、可用性解析唯一 active provider；  
  `src/main/computer/computer-provider-lifecycle.ts`：把当前硬编码二选一改为调用注册表与解析器，保持未配置时现有自动优先级不变；  
  `src/main/computer/macos-native/macos-native-provider-client.ts` 与 `macos-native/macos-native-provider-availability.ts`：让现有原生客户端实现统一接口并由描述符调用现有可用性判断；  
  `src/main/computer/desktop-script/desktop-script-provider-client.ts` 与 `desktop-script/desktop-script-provider-layout.ts`：让现有 Win/Linux desktop-script 客户端实现统一接口并由描述符调用现有路径判断。
- **DeskDive MCP stdio 适配器、能力映射与探测。**  
  `src/main/computer/deskdive/deskdive-provider-client.ts`（新增）：Windows 专用 provider 实现，将 `desktop_observe`、`desktop_act`、`session_status`、`session_resume`、`session_stop` 映射到规范契约，`overlay_annotate` 不进入公开工具面；  
  `src/main/computer/deskdive/deskdive-mcp-client.ts`（新增）：用 `@orca/process-host` 直接启动用户选择的 exe，不经 shell，固定参数，JSON-RPC stdio 处理 initialize、tools/list、tools/call，按请求序号关联响应；  
  `deskdive-mcp-client.ts` 同时负责串行队列、请求超时、stderr 诊断、Confirm 等待或拒绝状态、`session_resume` 重连与 `session_stop` 清理，超时后终止 DeskDive 进程树；  
  `src/main/computer/deskdive/deskdive-mapping.ts`（新增）：按实测 schema 映射观察、动作与 session 工具结果，维护能力矩阵与规范错误码映射，不编造元素树、元素索引或动作结果；  
  `src/main/computer/deskdive/deskdive-probe.ts`（新增）：主进程无 shell 直接探测可执行文件 `--version`、`doctor --json` 与 MCP initialize/tools 清单，设置超时并限制日志不记录桌面内容、敏感输入或完整环境变量；  
  `src/main/computer/computer-provider-service.ts`（新增）：统一读取与校验主机 provider 配置、执行业务探测、写入设置、应用团队策略、在配置变化时重置 sidecar，并向 IPC/RPC 返回可展示状态。
- **sidecar 配置传递、主进程包装与安全边界。**  
  `src/main/computer/computer-sidecar.ts`：读取主进程传入的 provider 配置快照并通过注册表解析，保留现有方法分发、串行队列、tree diff 与 shutdown 行为，关闭时调用 provider shutdown；  
  `src/main/computer/sidecar-transport/computer-sidecar-launch.ts`：通过环境变量或初始化载荷传 provider 配置快照，不拼接命令字符串，不把任意参数暴露给渲染进程；  
  `src/main/computer/sidecar-transport/computer-sidecar-process.ts`：支持配置快照启动与配置变化时重建 sidecar，保留现有空闲回收、超时与 Bun 回退逻辑；  
  `src/main/computer/sidecar-transport/sidecar-client.ts`：新增 provider 配置同步、重置、状态与探测调用入口，保持 `assertTeamAllowsComputerUse`、粘贴校验、动作验证归一化在最外层执行；  
  `src/main/computer/computer-team-policy.ts`：沿用现有 `assertTeamAllowsComputerUse` 门禁并让 provider 状态、探测、启用与执行全部经过该门禁；  
  `src/main/computer/action-contracts/computer-provider-action-validation.ts` 与 `computer-blocked-key-combos.ts`：保持共享参数校验、快捷键拦截和粘贴校验在 provider 调用前执行，适配器不绕过任何检查；  
  `src/main/ipc/settings/settings-update-side-effects.ts`：当 provider 设置字段变化时通知 provider service 同步并重置 sidecar，覆盖本机设置 IPC 写入路径。
- **主进程 IPC、RPC、preload 与 Web/远程桥。**  
  `src/main/ipc/computer-provider.ts`（新增）：注册 provider 状态、探测、启用/停用配置 IPC 处理器，复用 provider service 与团队策略；  
  `src/main/ipc/register-core-handlers/lazy-account-and-diagnostic-ipc-handlers.ts`：把新 IPC 通道加入按需注册清单，保持启动轻量；  
  `src/main/runtime/rpc/methods/computer/computer.ts`：增加 `computer.providerStatus`（workspace 读权限）与 `computer.providerProbe`、`computer.providerConfigure`（`settings-write` 权限且仅桌面用户可写）；  
  `src/main/runtime/rpc/methods/client-state/client-ui.ts`：让 `settings.update` 对 provider 字段沿用仅桌面用户可改限制，防止 agent、插件、手机或浏览器直接改路径或启用；  
  `src/preload/api/desktop-permissions/computer-provider-bridge.ts`（新增）：暴露桌面端 provider 状态、探测、配置接口；  
  `src/preload/index.ts`、`src/preload/api-types.ts`、`src/renderer/src/web/web-preload-api.ts`、`src/renderer/src/web/preload-api/host-capabilities/web-host-capability-api.ts`：接入新 preload API，并让网页/远程客户端通过 RPC 读写目标主机 provider 状态与配置。
- **设置界面、状态展示、搜索与 i18n。**  
  `src/renderer/src/components/settings/computer-use/ComputerUseProviderSection.tsx`（新增）：在 Computer Use 面板呈现后端选择、Windows DeskDive 路径、检测或测试、版本与状态、启停、用户自备风险说明与错误提示，非 Windows 不显示可启用入口，团队策略禁用时复用既有禁用态；  
  `src/renderer/src/components/settings/computer-use/ComputerUsePane.tsx`：接入新分组与技能安装、权限区域并列显示，保持 `SettingsGroup`、`SettingsRow` 与 `docs/STYLEGUIDE.md` 规范；  
  `src/renderer/src/components/settings/computer-use/computer-use-search.ts`：增加后端与 DeskDive 相关搜索关键词；  
  `src/renderer/src/i18n/locales/en.json` 及同目录其余 10 个语言资源：补齐 provider 设置、检测、状态、错误与风险说明文案，不硬编码 UI 文案或新增设计 token。
- **CLI 展示、技能指南与用户文档。**  
  `src/cli/computer/computer-format.ts` 与 `src/cli/computer/computer.ts`：保持命令面不变，仅确保能力与错误输出能展示 active provider、版本及新增规范错误；  
  `src/cli/skills/guides/orca-computer-use.md`：补充按 capabilities 判断可用动作、Confirm 等待或拒绝与新增错误码的通用恢复说明，保持 provider 无关；  
  `src/cli/skills/bundled-skill-guides.ts` 与 `resources/skills/current-manifest.json`：通过 `pnpm generate:bundled-skill-guides` 与 `pnpm generate:skill-bundle-manifest` 同步生成产物；  
  `docs/site/content/docs/cli/computer-use.mdx`：新增 Windows DeskDive 可选后端章节，说明默认关闭、用户自备便携版路径、检测启用、能力差异、Confirm 闸门、故障排查与停用回退，不承诺未实测能力。
- **测试、构建与远程/打包核对。**  
  `src/main/computer/computer-provider-registry.test.ts`（新增）：验证默认解析保持现有 macOS/Linux/Windows 优先级、显式选择 DeskDive 仅 Windows 可用、不可用时返回规范错误且不静默切换；  
  `src/main/computer/deskdive/deskdive-mapping.test.ts`（新增）：验证工具结果与错误码映射、能力位降级、Confirm 等待或拒绝不自动批准以及不伪造元素树或索引；  
  `src/main/computer/sidecar-transport/computer-sidecar-process.test.ts`：补配置快照传递、配置变化重建与关闭回收的现有侧车测试；  
  `src/shared/settings/host-owned-settings.test.ts`：验证新设置字段的 host-only、仅桌面可写和 portable 排除约束；  
  `src/main/computer/sidecar-transport/computer-sidecar-launch.ts`、`config/build-plugins/main-chunk-budget-guard.ts`、`config/electron-builder.config.cjs`、`config/scripts/orcad-distribution/server-bundle/orcad-entry-build.mjs`、`src/shared/remote-runtime/orcad-distribution/orcad-artifacts.ts` 与 `orcad-standalone-artifacts.ts`：核对 adapter 代码进入现有 sidecar 打包，确认不新增 DeskDive 二进制或脚本到安装包、远程主机或 `orcad` 清单，并检查 `computer-sidecar` 1 MiB 包体预算。
- **主进程启动装配。**  
  `src/main/startup` 中现有主进程服务装配处：把设置 store 的读取器注册给 provider service，沿用已有 resolver 注入模式，使首次请求、设置变更与远程主机场景都能取得当前主机配置；  
  不修改 `AGENTS.md`、`intent.md`、`spec.md` 或任何与 provider 无关的功能模块。

## 实现步骤
1. **先实测 DeskDive v0.4.2 的实际 MCP 工具 schema、确认模式与会话行为，形成能力矩阵。**  
   只读探测 `desktop_observe`、`desktop_act` 与 session 工具的输入输出、Confirm 拒绝或等待时的返回、无界面启动参数与退出清理；  
   把已证实可映射的能力写入适配器计划依据，未证实项保持禁用能力并记录为关注点 4 的待决风险；  
   完成标志是能力矩阵与可映射方法清单确定，若无法满足只读观察与一次受控操作则停止并上报 owner。
2. **落地共享类型、错误码、RPC 参数 schema 与主机级设置字段。**  
   修改 `src/shared/computer`、`src/shared/rpc-contract/computer`、`src/shared/settings` 与生成目录；  
   补 host-owned 字段的默认、仅桌面可写、portable 排除和严格 schema 校验测试；  
   完成标志是 `pnpm tc:node`、`pnpm tc:web` 与相关 shared 测试通过。
3. **抽出 `ComputerProvider` 接口、静态注册表与解析器，并迁移两个现有 provider。**  
   先让 `macos-native` 与 `desktop-script` 实现接口并保持原有自动选择、能力和行为不变；  
   补解析器测试覆盖默认优先级、平台守卫、显式选择与不可用错误；  
   完成标志是现有 computer sidecar/provider 测试通过且无行为回归。
4. **实现 DeskDive MCP stdio 客户端、provider 适配器、映射与探测。**  
   完成直启 exe、initialize/tools 校验、串行调用、超时、Confirm 状态、session 生命周期与进程树清理；  
   只按步骤 1 实测能力开启 `supports`，实现规范错误映射与探测结果解析；  
   完成标志是映射与生命周期测试通过，且 Windows 以外的平台解析器不会注册或启动 DeskDive。
5. **接通主进程 provider service、sidecar 配置快照与设置变更重置。**  
   读取主机配置、校验路径与探测结果、写入批准配置、应用团队策略并在变化时重置 sidecar；  
   保持 `assertTeamAllowsComputerUse`、共享动作校验、粘贴校验与结果归一化在最外层；  
   完成标志是配置变化后新请求使用新 provider、停用后回到内置后端、空闲或退出时无残留子进程。
6. **新增 IPC/RPC/preload/Web 桥，并按权限分层限制调用者。**  
   状态读取走既有读权限，探测与配置写入走 `settings-write` 且仅桌面用户或本机宿主可写；  
   禁止 agent、插件、手机与浏览器修改路径或启用状态，远程客户端通过目标主机 RPC 获取状态；  
   完成标志是类型检查通过且权限边界测试覆盖新方法。
7. **实现 Settings → Computer Use 的 DeskDive 配置与状态界面并补齐 i18n。**  
   按 `docs/STYLEGUIDE.md` 使用现有 `SettingsGroup`、`SettingsRow` 与 shadcn 组件，按宿主平台守卫隐藏非 Windows 启用入口，团队策略禁用时显示既有禁用态；  
   加入路径输入或选择、检测或测试、版本与状态、启停、错误与风险说明，并补齐全部语言资源；  
   完成标志是设置面板在 Windows 可完成检测启用停用，非 Windows 不出现可启用入口。
8. **更新 CLI 说明、技能指南、文档与生成产物。**  
   更新 `orca-computer-use` 指南与 Computer Use 文档，说明 provider 无关能力判断、Confirm 闸门、新增错误码与 DeskDive 用户自备路径；  
   运行 `pnpm generate:bundled-skill-guides`、`pnpm generate:skill-bundle-manifest` 与 `pnpm generate:rpc-params-catalog` 并检查生成差异只包含预期变更；  
   完成标志是文档与生成校验通过。
9. **完成打包与跨平台核对，构建并运行本地 Windows 验收。**  
   检查 `computer-sidecar` 包体预算、`orcad`/远程清单与 Windows 安装包均不含 DeskDive 二进制，其他平台不注册 DeskDive 且默认行为不变；  
   执行 `pnpm build:win` 构建 Windows 安装包并后台启动，按 `ORCA_BACKGROUND_LAUNCH=1` 与 CDP 检查隐藏渲染器界面；  
   用 DeskDive v0.4.2 完成配置检测、只读观察、一次受控操作、停用回退、错误路径与无孤儿进程验收；  
   完成标志是本地 Windows 构建运行与验收记录齐全，未签名安装包可进入 G5 草稿或预发布流程。
10. **执行完整检查、独立复核与交付闸门。**  
    推送前运行 `pnpm check:changed`，并按检查结果修复失败原因；  
    请新鲜上下文只读 worker 对照 `intent.md`、`spec.md`、本计划与 `AGENTS.md` 做独立复核并处理发现；  
    完成标志是检查通过、复核意见已处理、只创建一个 PR 到 fork main，按 G4 合并后进入 G5 草稿/预发布打包，owner 确认后才公开。

## 验证方式
- **受影响检查在迭代时按改动范围运行，不运行无关全量测试。**  
  `pnpm test src/main/computer/computer-provider-registry.test.ts src/main/computer/deskdive/deskdive-mapping.test.ts src/main/computer/sidecar-transport/computer-sidecar-process.test.ts src/shared/settings/host-owned-settings.test.ts --maxWorkers=2`：验证解析器、能力映射、侧车生命周期与设置边界；  
  `pnpm tc:node`、`pnpm tc:web`、`pnpm tc:cli`：分别验证主进程/shared、渲染端与 CLI 类型；  
  `pnpm exec oxlint <改动文件列表>` 与 `pnpm exec oxfmt --write <改动文件列表>`：对改动文件执行 lint 与格式化；  
  `pnpm verify:rpc-params-catalog`、`pnpm verify:bundled-skill-guides`、`pnpm verify:skill-bundle-manifest`、`pnpm verify:localization-catalogs`：验证生成目录、技能指南、清单与 i18n 资源一致。
- **推送前运行仓库完整门禁。**  
  `pnpm check:changed` 只运行一次，且不使用 `--no-verify`；  
  若检查失败，先修复原因再重跑，同一失败出现两次则停止并上报。
- **界面验证遵守 Electron UI 规则，不抢焦点，不用 computer-use 验 Orca 界面。**  
  后台启动开发构建并在 Windows PowerShell 设置 `ORCA_BACKGROUND_LAUNCH=1`，使用 CDP 截图检查隐藏渲染器中的 Settings → Computer Use 在 Windows、非 Windows 模拟、团队策略禁用与错误状态下的呈现；  
  如需展示型组件截图，使用 `pnpm fixtures:shot <fixture-id>`，不截取真实用户数据或真实桌面；  
  渲染界面检查使用固定视口与可复现状态，不调用 `show()`、`showInactive()`、`bringToFront()` 或 `app.focus()`。
- **Windows 本地构建与实际验收按草稿流程执行。**  
  运行 `pnpm build:win` 生成未签名 Windows 安装包并在后台启动；  
  在设置中提供 DeskDive v0.4.2 便携版路径，确认 `--version`、`doctor --json` 与 MCP 握手检测状态正确；  
  启用 DeskDive 后执行一次只读观察并向用户展示结果与截图或摘要，再执行一次受控操作并在动作前经用户授权与 DeskDive Confirm 确认，核对结果可核验；  
  停用后确认恢复内置 provider 且 `orca computer capabilities --json` 显示默认 provider，检查没有残留 DeskDive 进程；  
  依次验证缺失路径、错误路径、检测失败、Confirm 拒绝与不可用状态返回清晰错误且默认后端不受影响。
- **跨平台、远程、移动端与 folder 工作区回归按变更面核对。**  
  默认 `auto` 解析在 macOS/Linux 仍命中现有 provider，Windows 未启用 DeskDive 仍命中 desktop-script；  
  远程主机配置保存在目标主机，移动端不新增配置入口，folder 工作区不引入路径或 git worktree 假设；  
  检查远程主机与 `orcad` 打包产物不包含 DeskDive 二进制，相关现有测试与类型检查通过。
- **独立复核使用新鲜上下文只读 worker。**  
  复核范围包括 intent/spec/plan 一致性、R1–R10 覆盖、安全权限边界、跨平台/远程/移动/folder 约束、AGENTS.md 规则与测试价值；  
  复核只报告问题，不修改代码；  
  实现 worker 处理发现并记录结果。

## 考虑过的其他方案 / 为什么没选
- **独立 MCP 工具临时方案被否决。**  
  它不替换现有 Computer Use，外部 MCP 调用也不经过 `computer.*` 的 `desktop-control` 权限与团队策略；  
  owner 已确认形态1 一次性做好，不做临时方案。
- **随 Orca 捆绑或自动下载 DeskDive 被否决。**  
  这会带来许可合规、包体、签名/公证、更新响应与供应链风险；  
  spec 按用户自备便携版路径处理并保留关注点 1，若 owner 改变决定需先重评范围。
- **不抽接口直接硬编码 DeskDive 被否决。**  
  这违反可扩展要求，后续新增后端仍需修改 CLI、RPC、sidecar 与策略路径；  
  通用注册表与能力协商的成本小于重复适配成本。
- **运行时加载第三方 provider 插件被否决。**  
  这会增加任意代码执行与签名分发风险；  
  首版采用代码内静态注册表，后续新后端按同一接口注册即可。
- **把完整适配逻辑放进 Electron 主进程被否决。**  
  长时间桌面操作应留在 `computer-sidecar` 执行面，保持主进程响应；  
  主进程只负责配置、探测编排、权限与状态展示。

## 风险与回退
- **DeskDive 工具 schema 与现有能力契约不匹配。**  
  可能在观察字段、元素树、元素索引、后台输入、动作验证或多窗口上缺失能力；  
  缓解方式是步骤 1 先实测并只声明已验证能力，缺失能力返回 `unsupported_capability`，不伪造结果；  
  若仍无法达到只读观察与一次受控操作，按关注点 4 请 owner 决定改范围或放弃。  
- **Confirm 闸门可能需要人工逐次确认或阻塞自动化。**  
  与自动验收存在冲突，不能绕过或自动批准；  
  缓解方式是把等待或拒绝映射为规范状态与错误，验收允许人工确认并显示等待态；  
  如 Confirm 模式无法满足验收，暂停实现并上报 owner。  
- **MCP stdio 进程挂起、超时或残留孤儿进程。**  
  可能导致 sidecar 卡住或用户桌面残留 DeskDive；  
  缓解方式是固定超时、串行队列、sidecar 空闲回收与退出时调用 `session_stop` 后终止进程树，并用侧车测试与 Windows 验收确认无残留。  
- **第三方未签名可执行文件带来安全与信任风险。**  
  DeskDive 拥有桌面观察与输入注入能力，Windows SmartScreen 或企业策略可能拦截；  
  缓解方式是仅宿主用户显式选择路径、直接启动且不经过 shell、保留外层权限与动作校验、诊断不采集桌面内容与敏感输入，并在设置页与文档明示风险。  
- **设置写入或远程调用绕过探测、权限或可携带边界。**  
  可能导致未验证路径被启动或路径进入可同步文件；  
  缓解方式是配置字段 host-owned 且仅桌面用户可写、provider 每次激活重新校验、路径不进入 `PORTABLE_SETTING_CHECKS`，并增加权限边界测试。  
- **新增代码使 `computer-sidecar` 超过 1 MiB 预算或需要修改打包清单。**  
  可能导致构建检查失败或远程主机缺少适配代码；  
  缓解方式是避免把大型 SDK 打入 sidecar、保持 JSON-RPC 客户端轻量、核对 `main-chunk-budget-guard.ts` 与 `orcad` 入口打包，必要时拆分而非盲目提高预算。  
- **跨平台回归或配置传播不一致。**  
  可能破坏 macOS/Linux 现有后端、远程主机或已运行会话；  
  缓解方式是默认 `auto` 路径保持原优先级、非 Windows 不注册 DeskDive、配置变化显式重置 sidecar 并有解析器与侧车测试覆盖。  
- **回退路径。**  
  用户可在 Settings → Computer Use 停用 DeskDive 即刻恢复内置后端；  
  代码级回退经 owner 批准后在新的分支或 PR 中 revert 相关提交，不对 fork main 使用 force push；  
  已发布版本如需撤回，按 G5 由 owner 决定重新打包发布或标记预发布不可用。

## 假设与默认
- **provider 标识与默认值采用 `auto`、`macos-native`、`desktop-script`、`deskdive`。**  
  配置字段暂按 `computerUseProvider` 与 `deskdiveExecutablePath` 命名，实现时如与仓库命名约定冲突可在不改变语义下调整；  
  默认 `auto` 与空路径，不改变已接受 spec 的“DeskDive 默认关闭、现有后端默认”决定。  
- **首版仅支持实测的 DeskDive v0.4.2 与 Windows。**  
  启动时校验版本与必需工具清单，不兼容返回 `provider_incompatible`；  
  不自动更新 DeskDive，其他平台不提供启用入口。  
- **探测与状态范围按低影响默认处理。**  
  `--version`、`doctor --json` 与 MCP initialize/tools 清单作为检测依据，Confirm 以真实工具调用结果为准；  
  状态只向设置界面与远程客户端暴露必要字段，不把完整路径或桌面内容写入诊断日志。  
- **不新增独立 CLI 命令、不新增独立 MCP 工具或技能、不改变现有 `computer.*` 参数。**  
  只在既有能力响应、错误码与设置界面补充 provider 状态与配置；  
  如实测发现必须新增字段，按向后兼容可选能力处理并记录计划变更。  
- **不升级 Orca 版本号，不在本阶段创建发布 tag。**  
  版本与发布由 G4/G5 按 fork 发布流程处理；  
  不把任何 DeskDive 二进制或许可证文件加入仓库。

## 交付与闸门
- **文档与产物位置。**  
  需求文档保存在 `.workflow/001/`，实现只通过一个 PR 提交到 fork main（`zhouzunyi/orca`）。  
- **闸门顺序。**  
  G3 本计划经 owner 确认后进入实现、检查与独立复核；  
  G4 通过检查与复核后合并到 fork main；  
  G5 在本地构建并实际运行后上传未签名 Windows 安装包草稿或预发布到 fork GitHub Releases，owner 确认后再公开。  
- **交付前核对。**  
  确认 R1–R10、6 个关注点与跨平台/远程/移动/folder 约束均有实现或验证对应；  
  确认未 push 到非 fork 仓库，未使用 `--no-verify`，未修改无关文件。
