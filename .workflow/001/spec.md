# 规格：DeskDive 可选接入 + 可扩展后端
来源：intent.md（owner（提出），提交 853e93165bf921ccda7ede68b14916565456cc15）。状态：待产品负责人审阅。
应用的技能：AGENTS.md、docs/STYLEGUIDE.md、docs/agents-md-refs/cross-platform-support.md；安全/权限/团队策略与既有行为参考（src/main/computer/computer-team-policy.ts、src/main/runtime/rpc/callers/rpc-method-permission.ts、src/main/computer/action-contracts/computer-provider-action-validation.ts、src/shared/settings/settings-file/portable-settings.ts、docs/site/content/docs/cli/computer-use.mdx、skills/orca-computer-use/SKILL.md、src/renderer/src/i18n/locales/）；规格模板来自 workflow-kit/stages/02-spec.md。仓库内没有专门的品牌/安全/UX 组织技能，按上述仓库政策与文档执行。

## 需求
- R1：现有 Computer Use 行为必须保持为默认且不回归：未启用 DeskDive 时，macOS 使用现有原生 helper、Windows/Linux 使用现有 desktop-script provider，`orca-computer-use` 技能、`orca computer` CLI、`computer.*` RPC 的参数与现有能力保持不变；macOS/Linux 现有后端与权限流程不受影响。
- R2：Computer Use 必须提供通用的 provider 接口、静态注册表和解析器：每个后端声明身份、适用平台、可用性探测、能力（capabilities）与生命周期；解析器按“自动默认/用户显式选择 + 平台 + 可用性”选出单一 active provider；后续新增后端只需实现同一接口并注册，不修改 CLI/RPC/技能入口与统一安全策略；首版不要求运行时加载第三方插件。
- R3：DeskDive 作为形态1 的可选 provider 后端接入，首版仅支持 Windows：默认关闭；用户可在 Settings → Computer Use 中提供 DeskDive 便携版可执行文件路径、检测并显式启用/停用；启用后 DeskDive 成为当前主机的 active provider，停用后恢复现有默认后端；未配置、路径无效、检测失败或运行时不可用时应给出明确状态与错误，不静默切换或静默吞错。
- R4：DeskDive 适配器通过标准输入输出 MCP 与 DeskDive 通信并映射到现有 `computer.*` 契约：以 `desktop_observe` 支撑观察（以及实测可行的应用/窗口枚举），以 `desktop_act` 支撑受控动作，以 `session_status`、`session_resume`、`session_stop` 支撑健康与生命周期；`overlay_annotate` 不新增独立的 Orca CLI/RPC 工具面，除非后续规格另行确认；所有能力位必须来自实测验证，未支持的方法返回 `unsupported_capability` 等明确错误，不得编造元素树、元素索引或动作结果。
- R5：DeskDive 的启动、检测、健康、诊断与进程生命周期可观测且可清理：路径/版本/`doctor --json`/MCP 握手与工具清单状态可查询；sidecar 退出、空闲回收、应用退出、停用或切换 provider 时必须停止 DeskDive 会话并回收子进程，不留下孤儿进程；MCP 超时、进程退出、版本/工具不兼容、Confirm 闸门等待或拒绝必须映射为规范错误码并给出可操作恢复提示。
- R6：所有安全、权限与团队策略统一保留在 provider 外层并对所有后端一致生效：团队策略 `desktop.computerUse=false` 禁用整个 Computer Use（包含 DeskDive 的启用与执行）；`computer.*` 桌面方法继续受 `desktop-control` 权限/配对授权约束；参数校验、受保护快捷键拦截、粘贴校验、动作验证归一化与团队策略检查在 provider 外层或共享包装层执行；不得绕过 Orca 权限、系统权限或 DeskDive 自身 Confirm 闸门；不得自动下载、安装、更新或捆绑分发 DeskDive（待关注点 1 确认）。
- R7：Settings → Computer Use 提供符合设计规范、完整 i18n、按平台守卫的 DeskDive 配置与状态界面：Windows 显示后端选择、路径、检测/测试、版本与状态、启用/停用、说明与错误；非 Windows 不显示可启用的 DeskDive 选项；团队策略禁用时显示既有禁用状态；所有新增文案进入 i18n 资源并覆盖现有语言文件，不硬编码文案或新颜色/字号/阴影。
- R8：验收可在 Windows 上实际完成：配置 DeskDive 便携版并通过检测后，显式启用可完成一次只读观察（返回桌面观察结果与截图/可用摘要）和一次受控操作（动作前经用户授权/DeskDive 闸门确认，动作结果可核验）；停用后恢复现有默认后端；缺失路径、错误路径、检测失败、Confirm 拒绝或不可用时均返回清晰错误且不影响默认后端。
- R9：文档与 agent 指引同步更新且保持 provider 无关：更新 Computer Use 文档（可选 DeskDive 后端的用户提供路径、默认关闭、Windows 限定、能力差异、Confirm 闸门与故障排查）及 `orca-computer-use` 技能指南对 capabilities 与新错误码的通用说明；不新增独立 MCP/DeskDive 技能或工具，不破坏现有技能与 CLI 用法。
- R10：发布与兼容边界满足上线标准：改动合入 fork main（`zhouzunyi/orca`）且通过仓库检查、本地构建并实际运行；未签名 Windows 安装包先作为草稿/预发布上传 fork GitHub Releases，owner 确认后再公开；不破坏其他平台、远程主机（按主机配置与运行）、移动端方法白名单与 folder 工作区行为；桌面 provider 选择为按主机配置，不能通过可携带设置文件注入路径或命令。

## 设计
- Provider 内核与注册表：在 `src/main/computer` 中从现有 macOS native 与 desktop-script 两个客户端抽出显式 `ComputerProvider` 接口，保留现有 `ComputerSidecarMethod` 调用面（capabilities、listApps、launchApp、listWindows、snapshot/getAppState、各 action 方法与 shutdown），并增加 provider 身份、平台、探测、健康与生命周期描述；`computer-provider-lifecycle.ts` 由按平台写死的二选一改为“描述符注册表 + 解析器”。内置 `macos-native`、`desktop-script` 作为注册项且保持现有自动选择优先级；`deskdive` 作为 Windows 可选项注册；首版注册表为代码内静态注册，避免运行时加载第三方插件带来的安全与发布风险。
- 规范契约与能力协商：继续以 `src/shared/computer/computer-use-runtime-types.ts`、`src/shared/rpc-contract/computer` 和 `computer.*` RPC 为 agent 可见边界，不为 DeskDive 增加专有字段或专有 RPC；provider 通过 `capabilities` 声明 supports（应用、窗口、观察、各动作、后台输入等），CLI/技能按能力选择路径，不支持的能力返回既有或新增的规范错误码；如 DeskDive 观察结果需要补充通用可选字段，必须做成向后兼容的可选能力并单独评估，不能伪造现有字段含义。
- DeskDive 适配器与执行位置：新增仅 Windows 可用的 DeskDive provider 实现，运行在既有 computer sidecar 执行面内，由主进程通过既有 IPC 调用；使用现有进程封装直接启动用户选择的可执行文件（不经 shell、不拼接命令字符串），以 MCP stdio 完成 initialize/tools 清单校验/工具调用并按请求序号关联响应。适配器只使用经过验证的 MCP 交互方式与参数；命令参数（`mcp`/无界面模式等）和 6 个工具的精确输入输出 schema 属于待实测项（见关注点 4）。保持现有侧车串行队列与超时策略，避免并发动作交错。
- DeskDive 工具到 Computer Use 的适配边界：`desktop_observe` 映射到观察/截图与能力允许的应用/窗口信息；`desktop_act` 映射到现有动作方法（元素动作、坐标动作、键盘、文本、滚动、拖拽、设值，按实测逐项开启能力）；`session_status` 用于健康探测，`session_resume` 用于可恢复会话错误后的重连/恢复，`session_stop` 用于停用、空闲回收、应用退出与切换时的清理；`overlay_annotate` 不进入 Orca 公开工具面。DeskDive 返回的等待确认、拒绝、权限不足、超时、进程退出、协议不兼容分别映射到规范错误码与恢复建议；绝不自动替用户确认或绕过 Confirm 闸门。若 DeskDive 只能提供视觉观察而没有元素树/元素索引，适配器应只声明实际支持的能力并让元素类动作明确失败或由用户使用坐标动作，且须在关注点 4 确认既有技能验收是否可接受。
- 生命周期与清理：单个主机任一时刻只有一个 active provider；主进程/侧车在配置变化、停用、provider 不可用或进程异常退出时使旧 provider 失效并按需重建；sidecar 的空闲回收、IPC 断开、信号退出与显式 shutdown 都调用 provider 的停止流程，先尝试 `session_stop`，超时后终止 DeskDive 进程及其子进程树；状态查询与诊断日志记录 provider id/版本/错误码/进程退出信息，不记录桌面截图内容、敏感输入或完整环境变量。
- 配置与持久化：新增按主机保存的 Computer Use provider 配置（默认 `auto`，DeskDive 默认关闭；首版包含启用/选择状态与 DeskDive 可执行文件路径）；路径属于主机相关可执行配置，遵循 `portable-settings.ts` 政策不进入可同步/可携带的 `settings.json` 白名单，也不随仓库或配对复制到其他主机；保存前在主进程规范化路径、确认文件存在且为 Windows 可执行文件、通过无 shell 的直接探测收集版本/`doctor --json`/MCP 握手结果，检测失败不得启用；配置变化通过受控的主进程/侧车通道传递，不把任意命令或参数暴露给渲染进程。
- 设置与交互：在既有 `ComputerUsePane`/技能安装区域增加“Computer Use 后端”分组，沿用 `SettingsGroup`/`SettingsRow`、shadcn 基础组件与 `docs/STYLEGUIDE.md` 的色值/间距/排版 token；Windows 上显示默认内置后端与 DeskDive 可选项、路径输入/选择、检测/测试按钮、状态徽标（未配置/检测中/可用/不兼容/运行中/已停用）、启用/停用操作与用户自备桌面程序的风险/授权说明；非 Windows 或宿主平台不匹配时隐藏可启用入口并说明仅 Windows 支持 DeskDive；团队策略禁用时复用既有禁用提示且不显示可操作控件；检测中/执行中提供忙碌与错误状态，键盘可达、标签清晰，新增文案全部走 i18n 并补齐现有语言资源。
- 状态、健康与错误处理：扩展 computer 读状态/探测接口（或既有 capabilities 响应）返回 active provider id/版本、可靠性状态与最近检测结果，权限沿用 `workspace` 读或现有设置读权限；写入配置/路径走既有 `settings-write`/本机宿主权限，远程配对客户端没有配置写入权限；桌面动作仍要求 `desktop-control`。为“未配置路径/检测失败/版本或工具不兼容/启动失败/Confirm 等待或拒绝/会话中断”补充规范错误码及 `computer-use-error-recovery.ts`、CLI 与技能指南对应说明；运行时错误返回给 agent 时只含恢复所需信息，不泄露路径以外的本机敏感信息。
- 安全、权限与策略边界：保留 `assertTeamAllowsComputerUse` 作为外层门禁并覆盖能力探测/执行/设置启用；保留 `validateComputerProviderActionParams`、快捷键拦截、粘贴校验、动作验证归一化与错误归一化在 provider 调用之前执行，确保 DeskDive 不获得比现有 provider 更宽的动作面；DeskDive 可执行文件只能由宿主用户显式选择并在主进程校验后启动，不接受 agent 传入路径/任意参数，不自动提权、不规避系统权限/团队策略/配对授权；DeskDive 自身 Confirm 作为额外用户确认层，Orca 不会自动批准，状态与超时事件向 agent 如实报告；移动端方法白名单不新增修改 provider 配置的入口，folder 工作区不引入额外假设。
- 文档与技能：保持 `skills/orca-computer-use` 与 CLI 文档的 provider 无关描述，补充可选后端配置、Windows 限制、DeskDive 用户自备路径、Confirm 交互、能力差异与新增错误码的故障排查；文档与 `src/cli/skills/guides/orca-computer-use.md`（及其内嵌/生成指南）保持一致；不新增 `deskdive` 独立 MCP 工具或技能，符合形态1 一次性接入的约束。
- 跨平台、远程与打包：provider 适配代码参与所有平台构建但在非 Windows 不注册为可用项且不启动任何 DeskDive 进程；不新增 DeskDive 二进制、脚本或许可证文件到安装包、`orcad`/远程主机打包清单；远程主机的 provider 配置与执行在目标主机生效，客户端仅通过现有主机目标读写状态；发布流程按仓库现有检查、构建与实际运行验收执行，Windows 未签名安装包先草稿/预发布。

## 意图中的每条约束如何满足
| 约束 | 如何满足 |
| --- | --- |
| 平台范围：首版仅面向 Windows + DeskDive 可选接入，并预留后续新后端的扩展接口；不要求首版支持其他平台，但不得破坏现有平台。 | R2 的通用接口/注册表与 R10 跨平台边界；R3/R7 的 Windows 平台守卫与 R1 的既有平台不回归。 |
| 接入形态：采用形态1，作为 Orca Computer Use 的可选 provider 后端一次性做好；不采用独立 MCP 工具作为临时接入方案。 | R2/R3/R4/R9 与设计的 DeskDive provider 适配器；明确不新增独立 MCP 工具或 deskdive 技能，CLI/RPC/技能继续统一走 Computer Use。 |
| 默认行为：DeskDive 默认关闭，由用户在设置中显式启用；现有 computer use 始终保留为默认，不破坏现有技能、CLI/RPC 与既有用户流程。 | R1、R3、R7 与配置默认值设计（`auto` 默认、DeskDive 默认关闭）；未启用/停用/不可用时沿用既有内置 provider，CLI/RPC 契约不变。 |
| 可扩展性：后续新后端按统一后端边界接入，不需要改动现有用户入口与安全策略。 | R2 与 design 的 provider 接口、描述符注册表、解析器、能力协商；R6 外层统一策略；关注点中记录契约适配风险。 |
| 安全与合规：沿用现有权限、系统权限与团队策略，不绕过任何授权；尊重 DeskDive 自身的确认闸门与桌面隐私边界，不执行未获用户授权的桌面操作。 | R6 与安全策略设计；外层门禁/动作校验/权限分层；R5 的 Confirm 等待/拒绝映射与不自动批准；R7 风险说明；关注点 4/5 记录闸门与自动化可能的冲突。 |
| 提供方式（推荐假设，待确认）：首版不捆绑、不分发、不自动下载 DeskDive，由用户自行提供便携版路径。 | R3/R7/R10 的用户自备路径与不打包设计；配置仅保存本机路径；该项仍是开放问题，转为关注点 1，若 owner 改变假设需重新评估范围。 |
| 验收标准：在 Windows 上实际完成只读观察与一次受控操作，可作为后端启停与回退的验收依据。 | R8 的可验证验收要求与 R5 启停/清理；设计中的能力矩阵与错误处理支撑可复现验收。 |
| 发布约束：合入 fork main（`zhouzunyi/orca`）且通过检查、本地构建并实际运行；未签名 Windows 安装包先以草稿/预发布上传 fork GitHub Releases，owner 确认后再公开。 | R10 与跨平台/远程/打包设计；不新增未签名依赖到安装包，按该发布门禁验收。 |

## 意图中的开放问题
- DeskDive 由谁提供与是否自动安装：未回答，转为关注点 1。
- 首版对 DeskDive 版本的兼容承诺：仅支持已验证的 v0.4.2，还是兼容后续版本；版本升级由谁负责与如何提示？未回答，转为关注点 2。
- 启用、停用或切换后端时的生效范围与回退预期：是否需要重启应用或仅对新会话生效，以及是否要求一键回退到现有 computer use？未回答，转为关注点 3。

## 关注点
1. DeskDive 的提供方式与“开箱即用”预期存在冲突：意图推荐用户自行提供便携版路径，不捆绑、不分发、不自动下载，但 owner 尚未确认；若要求随 Orca 安装包分发或自动下载，会带来许可合规、二进制体积、签名/公证、更新响应和供应链风险，需变更 R3/R10 范围。建议处理：按推荐假设执行首版，明确安装包不包含 DeskDive，并在设置/文档提示用户自行下载与校验；若 owner 要求捆绑或自动安装，在 G2 决定前重新评估范围。负责人：owner。
2. DeskDive 版本兼容与升级责任未定：实测仅覆盖 v0.4.2 Windows 便携版，MCP 工具名已确认但 schema/行为未验证；承诺兼容后续版本可能引入不可控回归。建议处理：首版仅支持并提示已验证版本（v0.4.2），启动时校验版本与必需工具清单，不兼容时返回 `provider_incompatible`；升级由用户自行替换并重新检测，Orca 不自动更新；是否接受仅支持该版本由 owner 确认。负责人：owner。
3. 启用/停用/切换的生效范围与回退预期未定：立即中断进行中的动作可能改变外部状态，等待下次会话才生效又可能让用户误以为已停用；同时“自动回退默认后端”与“清晰暴露 DeskDive 不可用”存在取舍。建议处理：停用/切换时阻止新请求、等在途请求结束或超时后停止 DeskDive 会话并回收进程，新请求立即使用新选择；停用后回到默认，故障时不静默回退而是明确报错并提供一键切回默认；是否需要重启应用由 owner 确认。负责人：owner。
4. DeskDive 能力语义与现有 `computer.*`/技能契约可能不匹配，且 Confirm 闸门与自动化验收可能冲突：当前只确认了 6 个工具名，未验证 `desktop_observe`/`desktop_act` 的输入输出是否能提供 Orca 既有快照所需的应用/窗口/元素树/元素索引/后台输入/动作验证；若缺少元素树，现有 `orca-computer-use` 依赖元素索引的路径会退化到坐标/视觉方式；若 Confirm 要求用户逐次手动确认或无法无界面运行，则“受控操作”需要人工参与、不能自动批准，擅自绕过又违反约束。建议处理：先以只读方式实测 DeskDive 工具 schema、确认模式与会话行为，形成能力矩阵并只暴露已支持能力；必要时以向后兼容的可选字段/错误码记录差异，不伪造元素索引；若必须人工确认，则明确验收允许人工确认且界面显示等待状态；若实测仍无法满足只读观察 + 一次受控操作，由 owner 决定改范围或放弃该后端。负责人：owner（工程提供实测结论）。
5. 第三方未签名桌面程序的安全与隐私风险：DeskDive 是用户自备的第三方可执行文件（v0.4.2 为未签名便携包场景），一旦启用就拥有桌面观察/输入注入能力；与 Orca 自研已签名/固定打包 helper 的信任模型不同，且 Windows SmartScreen/企业策略可能拦截，需避免用户误以为 Orca 已审查或背书该程序。建议处理：设置页明确“第三方程序、用户自备、自行承担风险”，只由宿主用户显式选择路径且仅启动验证过的参数，诊断不采集桌面内容/截图/敏感文本，沿用 Orca 权限/团队策略与 DeskDive Confirm 双重约束，发布前完成安全评审与风险告知；如 owner 不接受第三方未签名程序的信任模型，需调整提供方式。负责人：owner。
6. 发布门禁与跨平台/远程验证成本：首版 Windows 安装包未签名且先以草稿/预发布发布，Windows 用户可能遇到 SmartScreen 警告；provider 适配器在远程主机/orcad 打包中不捆绑 DeskDive，但需确认远程主机上 provider 代码、状态探测与不启动默认后端的行为一致；同时需保证 macOS/Linux、移动端和 folder 工作区回归检查不被破坏。建议处理：把 Windows 便携版 DeskDive 验收、默认后端回归、跨平台打包检查与未签名草稿发布纳入 G3/发布检查；远程主机若无法安装/运行 DeskDive 则显示不可用且不影响其默认后端；owner 在公开前确认接受未签名安装包与第三方依赖提示。负责人：owner。
