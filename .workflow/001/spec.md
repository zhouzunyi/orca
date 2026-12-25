# 规格：DeskDive 可选接入 + 可扩展后端
来源：intent.md（owner（提出），提交 853e93165bf921ccda7ede68b14916565456cc15）。状态：待产品负责人审阅。
应用的技能：AGENTS.md、docs/STYLEGUIDE.md、cross-platform-support.md；安全/权限/团队策略与 Computer Use 参考（computer-team-policy、rpc-method-permission、action-contracts、portable-settings、computer-use 文档/技能指南、现有 i18n）；无额外组织技能。

## 需求
- R1：现有 Computer Use 保持默认且不回归：未启用 DeskDive 时，macOS 原生 helper、Windows/Linux desktop-script、`orca-computer-use` 技能、`orca computer` CLI 与 `computer.*` RPC 的参数/能力不变，现有平台权限流程不受影响。
- R2：抽通用 provider 接口、静态注册表与解析器：后端声明身份、平台、可用性、能力与生命周期，按“默认/显式选择 + 平台 + 可用性”选唯一 active provider；新增后端只实现接口并注册，不改 CLI/RPC/技能与安全策略，首版不加载运行时第三方插件。
- R3：DeskDive 作为形态1 可选 provider，首版仅 Windows、默认关闭；用户在 Settings → Computer Use 提供便携版 exe 路径、检测并显式启用/停用；启用后为当前主机 active provider，停用恢复默认；未配置/路径无效/检测失败/不可用须明确报错，不静默切换。
- R4：DeskDive 适配器经 stdio MCP 映射 `computer.*`：`desktop_observe` 支撑观察及实测可行的应用/窗口信息，`desktop_act` 支撑动作，`session_status`/`session_resume`/`session_stop` 支撑健康与生命周期，`overlay_annotate` 不新增公开工具；能力位只来自实测，未支持返回规范错误（如 `unsupported_capability`），不编造元素树/索引/结果。
- R5：状态检测、健康与生命周期可观测可清理：路径、版本、`doctor --json`、MCP 握手与工具清单可查询；sidecar 回收/退出、应用退出、停用/切换须停止 DeskDive 会话并回收子进程无孤儿；超时、进程退出、不兼容、Confirm 等待/拒绝映射规范错误码与恢复提示。
- R6：安全、权限与团队策略统一在 provider 外层：`desktop.computerUse=false` 禁用整个 Computer Use（含 DeskDive 启停执行），`computer.*` 仍受 `desktop-control`/配对授权约束；参数校验、快捷键拦截、粘贴校验、动作验证与团队检查先于 provider 执行；不绕过 Orca/系统权限或 DeskDive Confirm，不自动下载/安装/更新/捆绑分发（待关注点1）。
- R7：Settings → Computer Use 增加符合 STYLEGUIDE 与 i18n 的 DeskDive 配置/状态界面：Windows 显示后端选择、路径、检测/测试、版本状态、启停、说明与错误；非 Windows 无可启用入口，团队策略禁用时显示既有禁用态；文案全部进 i18n，不硬编码或新增设计 token。
- R8：Windows 验收可完成配置检测后启用、一次只读观察（结果与截图/摘要）及一次受控操作（动作前经用户授权/DeskDive 确认且结果可核验）；停用恢复默认，缺失/错误路径、检测失败、Confirm 拒绝或不可用均清晰报错且不影响默认后端。
- R9：同步更新 Computer Use 文档与 `orca-computer-use` 技能指南（用户自备路径、默认关闭、Windows 限定、能力差异、Confirm 闸门、新错误码与故障排查）；保持 provider 无关，不新增独立 MCP/DeskDive 工具或技能，不破坏现有 CLI/技能用法。
- R10：发布与兼容边界：合入 fork main（`zhouzunyi/orca`）且通过检查、本地构建并实际运行；未签名 Windows 安装包先草稿/预发布到 fork GitHub Releases，owner 确认后公开；不破坏其他平台、远程主机（按主机配置运行）、移动端白名单与 folder 工作区；provider 选择按主机保存且不入可携带设置文件。

## 设计
- Provider 内核：在 `src/main/computer` 抽出 `ComputerProvider` 接口，保留 sidecar 方法与 `computer.*` 契约，把 `computer-provider-lifecycle.ts` 二选一改为静态注册表 + 解析器；内置 `macos-native`/`desktop-script` 保持自动优先级，`deskdive` 仅 Windows 注册。
- 契约与能力：以 `computer-use-runtime-types.ts`、`rpc-contract/computer` 与 `computer.*` RPC 为 agent 边界，不加 DeskDive 专有字段/RPC；provider 用 `capabilities` 声明实际支持项，不支持返回规范错误，必要时仅做向后兼容的可选能力扩展。
- DeskDive 适配器：运行在现有 sidecar 执行面，由主进程直启用户选择的 exe（不经 shell、不拼接命令）；stdio MCP 做 initialize/tools 校验/调用并按实测 schema 映射 observe/act/session；保持串行队列与超时，命令参数与 6 工具 schema 待实测（关注点4），Confirm 等待/拒绝如实映射且绝不自动批准。
- 生命周期与配置：单主机单 active provider；配置变化、停用、异常、sidecar 空闲回收/退出/切换调用 `session_stop` 并回收子进程树；按主机保存选择与路径，路径不入可携带 `settings.json`；主进程无 shell 探测 `--version`/`doctor --json`/MCP 握手，未通过不得启用；诊断不记录截图、敏感输入或完整环境变量。
- 设置、状态与权限：在 `ComputerUsePane` 增加“Computer Use 后端”分组（沿用 Settings 组件、STYLEGUIDE token、i18n 全语言），按宿主平台守卫并处理团队禁用态；读状态走既有读权限，配置写入走 `settings-write`/本机宿主权限，动作仍受 `desktop-control` 与外层门禁/校验/验证保护；移动端不新增配置入口。
- 文档与打包：文档与技能指南保持 provider 无关；适配代码跨平台编入但非 Windows 不注册、不启动 DeskDive 进程，不新增 DeskDive 二进制/脚本到安装包或 `orcad`/远程清单，远程主机按目标主机配置生效。

## 意图中的每条约束如何满足
| 约束 | 如何满足 |
| --- | --- |
| 平台范围：首版仅 Windows + DeskDive 可选接入，预留扩展接口，不破坏其他平台。 | R2/R3/R7/R10；设计 1/5/6。 |
| 接入形态：形态1 作为可选 provider 一次性做好，不做独立 MCP 临时方案。 | R2–R4/R9；设计 1/3/6；不新增独立 MCP 工具或技能。 |
| 默认行为：DeskDive 默认关闭、设置显式启用；现有 computer use 始终默认、不破坏技能/CLI/RPC。 | R1/R3/R7；设计 4/5 默认 `auto`/关闭且默认后端不回归。 |
| 可扩展性：后续新后端按统一边界接入，不改用户入口与安全策略。 | R2；设计 1/2/5；关注点 4 记录契约适配风险。 |
| 安全与合规：沿用权限/系统权限/团队策略，不绕过授权；尊重 DeskDive Confirm 与隐私，不做未授权操作。 | R6/R5/R7；设计 3/5；关注点 4/5 记录闸门与自动化冲突。 |
| 提供方式（推荐假设，待确认）：不捆绑、不分发、不自动下载，用户自备便携版路径。 | R3/R7/R10；设计 4/6；仍为关注点 1，变更需重评范围。 |
| 验收标准：Windows 完成只读观察 + 一次受控操作，验证启停与回退。 | R8/R5；设计 3/4 能力矩阵、清理与可核验结果。 |
| 发布约束：合入 fork main 且检查/本地构建运行；未签名 Windows 安装包先草稿/预发布，owner 确认后公开。 | R10；设计 6；不新增未签名依赖到安装包。 |

## 意图中的开放问题
- DeskDive 由谁提供与是否自动安装：未回答，转为关注点 1。
- 首版对 DeskDive 版本的兼容承诺：仅支持已验证的 v0.4.2，还是兼容后续版本；版本升级由谁负责与如何提示？未回答，转为关注点 2。
- 启用、停用或切换后端时的生效范围与回退预期：是否需要重启应用或仅对新会话生效，以及是否要求一键回退到现有 computer use？未回答，转为关注点 3。

## 关注点
1. DeskDive 提供方式与“开箱即用”冲突：owner 未确认推荐假设；若要求安装包捆绑、分发或自动下载，会带来许可、体积、签名/公证、更新与供应链风险，需改 R3/R10 范围。建议处理：首版按用户自备便携版路径，安装包不含 DeskDive，设置/文档提示自行下载校验；若 owner 要求捆绑或自动安装，G2 前重评范围。负责人：owner。
2. 版本兼容与升级责任未定：仅实测 v0.4.2，MCP 仅工具名已确认、schema/行为未验证；承诺兼容后续版本有回归风险。建议处理：首版仅支持 v0.4.2，启动校验版本与必需工具，不兼容返回 `provider_incompatible`，用户自行升级并重检，Orca 不自动更新；owner 确认是否接受。负责人：owner。
3. 启停/切换生效范围与回退预期未定：立即中断在途动作 vs 等下次会话生效，以及自动回退 vs 清晰报错存在取舍。建议处理：停用/切换阻止新请求，等在途结束或超时后 `session_stop` 并回收，新请求用新选择；停用回默认，故障不静默回退并提供一键切回默认；是否需重启应用由 owner 确认。负责人：owner。
4. schema 与能力/Confirm 冲突：6 个工具输入输出未验证，可能缺应用/窗口/元素树/元素索引/后台输入/动作验证，元素动作会退化到坐标/视觉；Confirm 若需逐次人工确认或无法无界面，“受控操作”需人工参与且不能绕过，与自动化验收潜在冲突。建议处理：先只读实测工具 schema、确认模式与会话行为形成能力矩阵，只暴露已支持能力，必要时加向后兼容可选字段/错误码，不伪造索引；验收允许人工确认并显示等待态；仍不满足只读观察+受控操作则 owner 决定改范围或放弃。负责人：owner（工程提供实测结论）。
5. 第三方未签名程序的安全/隐私信任模型：DeskDive 是用户自备未签名便携包，启用后拥有桌面观察与输入注入能力，与 Orca 自研签名 helper 的信任模型不同，Windows SmartScreen/企业策略也可能拦截。建议处理：设置页明示“第三方程序、用户自备、自担风险”，仅宿主用户显式选路径并启动验证过的参数，诊断不采桌面内容/截图/敏感文本，保留 Orca 权限/团队策略与 DeskDive Confirm 双重约束并做安全评审与风险告知；不接受则调整提供方式。负责人：owner。
6. 发布门禁与跨平台/远程验证：首版未签名 Windows 安装包先草稿/预发布会有 SmartScreen 警告；适配代码不捆绑 DeskDive 进入远程主机/orcad，但需确认远程主机探测与不启动默认后端行为一致，并保 macOS/Linux、移动端、folder 工作区回归。建议处理：把 Windows DeskDive 验收、默认后端回归、跨平台打包检查纳入 G3/发布检查；远程无 DeskDive 时显示不可用且不影响默认后端；owner 公开前确认接受未签名安装包与第三方依赖提示。负责人：owner。
