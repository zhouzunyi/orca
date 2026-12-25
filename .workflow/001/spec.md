# 规格：DeskDive 可选接入 + 可扩展后端
来源：intent.md（owner（提出），提交 853e93165bf921ccda7ede68b14916565456cc15）。状态：待产品负责人审阅。
应用的技能：AGENTS.md、docs/STYLEGUIDE.md、cross-platform-support.md。安全/权限/团队策略与 Computer Use 参考（computer-team-policy、rpc-method-permission、action-contracts、portable-settings、computer-use 文档/技能指南、现有 i18n）。无额外组织技能。

## 需求
- R1：**现有 Computer Use 必须保持默认且不回归。**  
  未启用 DeskDive 时，macOS 原生 helper、Windows/Linux desktop-script、`orca-computer-use` 技能、`orca computer` CLI 与 `computer.*` RPC 的参数和能力不变，现有平台权限流程也不受影响。  
- R2：**Computer Use 需要通用 provider 接口、静态注册表与解析器。**  
  每个后端声明身份、平台、可用性、能力和生命周期，解析器按“默认或显式选择、平台、可用性”选出唯一 active provider；  
  新增后端只实现接口并注册，不改 CLI、RPC、技能与安全策略，首版不加载运行时第三方插件。  
- R3：**DeskDive 作为形态1 可选 provider 接入，首版仅支持 Windows 且默认关闭。**  
  Orca 提供一键下载与安装：从 DeskDive 官方 GitHub Release 下载 Windows 便携包 `deskdive-x86_64-pc-windows-msvc.zip`，校验 `SHA256SUMS` 与 SHA-256 后解压并登记到宿主用户确认的本地路径，不捆绑进 Orca 安装包；  
  用户在 Settings → Computer Use 显式启用或停用，启用后 DeskDive 成为当前主机 active provider，停用后恢复默认；  
  启停或切换时阻止新请求，等待在途请求结束或超时后回收，新请求使用新选择，故障不静默回退并提供一键切回默认后端；  
  首版仅支持已验证的 v0.4.2，其他版本提示未验证，支持检测更新并提示用户，但不自动升级或启用未验证版本。  
- R4：**DeskDive 适配器必须通过 stdio MCP 映射到现有 `computer.*` 契约。**  
  先只读实测工具输入输出 schema、确认模式与会话行为，形成能力矩阵，只暴露已支持的能力；  
  `desktop_observe` 支撑观察及实测可行的应用或窗口信息，`desktop_act` 支撑动作，`session_status`、`session_resume`、`session_stop` 支撑健康与生命周期，`overlay_annotate` 不新增公开工具；  
  未支持方法返回规范错误（如 `unsupported_capability`），不得编造元素树、索引或动作结果；  
  验收允许人工确认，仍不满足只读观察与受控操作时由 owner 决定改范围或放弃。  
- R5：**状态检测、健康与生命周期必须可观测且可清理。**  
  路径、版本、`doctor --json`、MCP 握手与工具清单可查询；  
  sidecar 回收或退出、应用退出、停用或切换时必须停止 DeskDive 会话并回收子进程，不得留下孤儿进程；  
  超时、进程退出、版本不兼容与 Confirm 等待或拒绝都映射为规范错误码与恢复提示。  
- R6：**安全、权限与团队策略统一保留在 provider 外层。**  
  `desktop.computerUse=false` 禁用整个 Computer Use（含 DeskDive 启停与执行），`computer.*` 仍受 `desktop-control` 与配对授权约束；  
  参数校验、快捷键拦截、粘贴校验、动作验证与团队检查先于 provider 执行，不得绕过 Orca 权限、系统权限或 DeskDive Confirm；  
  不捆绑进 Orca 安装包，DeskDive 仅通过官方 Release 下载并校验 `SHA256SUMS` 与 SHA-256；  
  接受未签名信任模型，设置页明示风险，仅宿主用户显式选择或确认路径，诊断不采集桌面内容，发布前完成安全评审。  
- R7：**Settings → Computer Use 必须提供符合 STYLEGUIDE 与 i18n 的 DeskDive 配置和状态界面。**  
  Windows 显示后端选择、一键下载或安装按钮、安装路径确认、版本与更新提示、检测或测试、启停、说明与错误；  
  非 Windows 或远程主机无 DeskDive 时显示不可用且不影响默认后端，不提供启用入口，团队策略禁用时显示既有禁用态；  
  设置页明示未签名第三方程序风险，新增文案全部进入 i18n，不硬编码文案或新增设计 token。  
- R8：**Windows 验收必须完成配置检测、显式启用、一次只读观察和一次受控操作。**  
  只读观察返回结果与截图或摘要，受控操作在动作前经用户授权与 DeskDive 确认且结果可核验，验收允许人工确认；  
  停用或一键切回默认后恢复内置后端，下载或校验失败、缺失或错误路径、版本未验证、检测失败、Confirm 拒绝或不可用都应清晰报错且不影响默认后端。  
- R9：**文档与 `orca-computer-use` 技能指南必须同步更新。**  
  文档需要说明一键下载与校验流程、不捆绑进安装包、首版仅支持 v0.4.2、检测更新但不自动启用未验证版本、Windows 限定、能力差异、Confirm 闸门、新错误码与故障排查；  
  内容保持 provider 无关，不新增独立 MCP 或 DeskDive 工具与技能，不破坏现有 CLI 和技能用法。  
- R10：**发布与兼容边界必须满足上线标准。**  
  合入 fork main（`zhouzunyi/orca`）且通过检查、本地构建并实际运行；  
  未签名 Windows 安装包先草稿或预发布到 fork GitHub Releases，owner 确认后公开；  
  远程或非 Windows 无 DeskDive 时显示不可用且不影响默认后端，不破坏其他平台、远程主机（按主机配置运行）、移动端白名单与 folder 工作区；  
  provider 选择按主机保存且不进入可携带设置文件。  

## 设计
- **Computer Use 需要抽出通用 provider 接口、静态注册表与解析器。**  
  在 `src/main/computer` 抽出 `ComputerProvider` 接口，保留现有 sidecar 方法与 `computer.*` 契约，把 `computer-provider-lifecycle.ts` 的二选一改为静态注册表与解析器；  
  内置 `macos-native` 与 `desktop-script` 保持现有自动优先级，`deskdive` 只在 Windows 注册。  
- **Agent 契约继续以现有 `computer.*` RPC 与规范类型为边界，不增加 DeskDive 专有字段或 RPC。**  
  provider 用 `capabilities` 声明实际支持项，能力位来自只读实测形成的能力矩阵，未支持能力返回规范错误，必要时只做向后兼容的可选能力扩展；  
  边界为 `computer-use-runtime-types.ts`、`rpc-contract/computer` 与 `computer.*` RPC。  
- **DeskDive 适配器在现有 sidecar 执行面内经 stdio MCP 调用，并由主进程直接启动用户确认路径下已登记的 exe。**  
  该启动不经 shell 也不拼接命令；  
  适配器做 initialize、tools 校验与调用，按实测 schema 映射 observe、act 与 session 工具；  
  命令参数与 6 工具 schema 仍待实测（关注点 4），Confirm 等待或拒绝如实映射且绝不自动批准。  
- **单主机任一时刻只有一个 active provider，生命周期变化时统一切换、回退与回收 DeskDive 会话和子进程树。**  
  一键下载安装从官方 Release 获取 `deskdive-x86_64-pc-windows-msvc.zip` 并校验 `SHA256SUMS` 与 SHA-256，解压登记到宿主用户确认路径，不捆绑进 Orca 安装包；  
  首版仅支持 v0.4.2，检测更新只检查并提示，不自动升级或启用未验证版本；  
  启停或切换时阻止新请求，等待在途请求结束或超时后调用 `session_stop` 并回收，新请求使用新选择，故障不静默回退且可一键切回默认；  
  按主机保存选择与路径，路径不进入可携带 `settings.json`；  
  主进程无 shell 探测 `--version`、`doctor --json` 与 MCP 握手，未通过不得启用，诊断不记录截图、敏感输入或完整环境变量。  
- **Settings → Computer Use 提供配置、下载、版本更新提示与状态展示，状态读取与配置写入按既有权限分层。**  
  在 `ComputerUsePane` 增加“Computer Use 后端”分组，沿用 Settings 组件、STYLEGUIDE token 与全部 i18n 语言，按宿主平台守卫并处理团队禁用态；  
  界面包含一键下载或安装、安装路径确认、检测或测试、版本与检测更新提示、启停、错误与未签名第三方风险说明；  
  读状态走既有读权限，配置写入与下载安装走 `settings-write` 或本机宿主权限，动作仍受 `desktop-control` 与外层门禁、校验、验证保护；  
  移动端不新增配置入口，远程或非 Windows 无 DeskDive 时显示不可用且不影响默认后端。  
- **文档、技能指南与跨平台打包保持 provider 无关，不新增 DeskDive 二进制或脚本到 Orca 安装包。**  
  文档和技能指南保持 provider 无关，适配代码跨平台编入但非 Windows 不注册、不启动 DeskDive 进程；  
  安装包与 `orcad`、远程清单不新增 DeskDive 二进制或脚本，DeskDive 下载安装文件独立于 Orca 安装包；  
  远程主机按目标主机配置生效，无 DeskDive 或非 Windows 时显示不可用且不影响其默认后端。  

## 意图中的每条约束如何满足
| 约束 | 如何满足 |
| --- | --- |
| 平台范围：首版仅面向 Windows + DeskDive 可选接入，并预留后续新后端的扩展接口。不要求首版支持其他平台，但不得破坏现有平台。 | 由 R2、R3、R7、R10 与设计 1、5、6 共同满足：通用注册表只允许 Windows 启用 DeskDive，设置按平台守卫，非 Windows 不注册且默认后端不受影响。 |
| 接入形态：采用形态1，作为 Orca Computer Use 的可选 provider 后端一次性做好。不采用独立 MCP 工具作为临时接入方案。 | 由 R2、R3、R4、R9 与设计 1、3、6 共同满足：DeskDive 作为 provider 接入，CLI、RPC 与技能继续统一走 Computer Use，不新增独立 MCP 工具或技能。 |
| 默认行为：DeskDive 默认关闭，由用户在设置中显式启用。现有 computer use 始终保留为默认，不破坏现有技能、CLI/RPC 与既有用户流程。 | 由 R1、R3、R7 与设计 4、5 共同满足：默认配置保持 `auto` 且 DeskDive 关闭，未启用或停用时沿用内置 provider，故障时不静默回退并提供一键切回默认，CLI/RPC 契约不变。 |
| 可扩展性：后续新后端按统一后端边界接入，不需要改动现有用户入口与安全策略。 | 由 R2 与设计 1、2、5 共同满足：新后端只需实现并注册 `ComputerProvider` 接口与能力声明。契约适配风险与能力矩阵记录在关注点 4。 |
| 安全与合规：沿用现有权限、系统权限与团队策略，不绕过任何授权。尊重 DeskDive 自身的确认闸门与桌面隐私边界，不执行未获用户授权的桌面操作。 | 由 R4、R5、R6、R7 与设计 3、5 共同满足：团队策略、`desktop-control` 权限与共享动作校验统一在 provider 外层执行，Confirm 不自动批准，设置页明示未签名风险并在发布前安全评审。 |
| 提供方式（owner 已决定）：Orca 从 DeskDive 官方 GitHub Release 一键下载/安装 Windows 便携包并校验 SHA256SUMS 与 SHA-256，不捆绑进 Orca 安装包，支持检测更新但不自动升级未验证版本。 | 由 R3、R6、R7、R9、R10 与设计 3、4、5、6 共同满足：下载安装只使用官方 Release 与 SHA-256 校验，解压登记到宿主用户确认路径，DeskDive 文件独立于 Orca 安装包与远程清单。 |
| 验收标准：在 Windows 上实际完成只读观察与一次受控操作，可作为后端启停与回退的验收依据。 | 由 R4、R8、R5 与设计 2、3、4 共同满足：先只读实测形成能力矩阵，验收允许人工确认，能力矩阵、进程清理与可核验结果支撑只读观察、一次受控操作及启停回退验收。 |
| 发布约束：合入 fork main（`zhouzunyi/orca`）且通过检查、本地构建并实际运行。未签名 Windows 安装包先以草稿/预发布上传 fork GitHub Releases，owner 确认后再公开。 | 由 R10 与设计 6 共同满足：按现有检查、本地构建运行与草稿发布流程验收，G3 与发布检查覆盖远程或非 Windows 无 DeskDive 显示不可用且不影响默认后端，不向 Orca 安装包新增未签名依赖。 |

## 意图中的开放问题
- **DeskDive 由谁提供与是否自动安装**：已回答：Orca 从 DeskDive 官方 GitHub Release 一键下载 Windows 便携包并校验 `SHA256SUMS` / SHA-256 后解压登记，不捆绑进 Orca 安装包，并支持检测更新与提示。详见关注点 1。
- **首版对 DeskDive 版本的兼容承诺（仅支持已验证的 v0.4.2 还是兼容后续版本，以及版本升级由谁负责与如何提示）**：已回答：首版仅支持已验证的 v0.4.2，其他版本提示未验证，更新时单独评估，可检测更新并提示但不自动升级或启用未验证版本。详见关注点 2。
- **启用、停用或切换后端时的生效范围与回退预期（是否需要重启应用或仅对新会话生效，以及是否要求一键回退到现有 computer use）**：已回答：停用或切换时阻止新请求，在途请求结束或超时后回收，新请求使用新选择，故障不静默回退且可一键切回默认后端。详见关注点 3。

## 关注点
1. **DeskDive 提供方式已确定：Orca 一键下载安装并校验，不捆绑进安装包。**  
   已解决：Orca 从 DeskDive 官方 GitHub Release 下载 Windows 便携包 `deskdive-x86_64-pc-windows-msvc.zip`，校验 `SHA256SUMS` 与 SHA-256 后解压并登记到宿主用户确认的本地路径；  
       下载安装仅使用官方 Release 与 SHA-256 校验，不捆绑进 Orca 安装包；  
       支持检测更新并提示用户，不自动升级或启用未验证版本；  
   负责人：owner。  
2. **DeskDive 版本兼容已确定：首版仅支持已验证的 v0.4.2。**  
   已解决：首版仅支持并校验 v0.4.2 与必需工具清单，其他版本提示未验证，版本升级或兼容性变化在后续单独评估；  
       支持检测更新并提示用户，但不自动升级或启用未验证版本；  
   负责人：owner。  
3. **启停、切换与回退规则已确定。**  
   已解决：停用或切换时阻止新请求，等待在途请求结束或超时后调用 `session_stop` 并回收，新请求使用新选择；  
       停用后恢复默认，故障时不静默回退并提供一键切回默认后端；  
   负责人：owner。  
4. **工具 schema 与 Confirm 闸门处理路径已确定：先实测再决定能力范围。**  
   带入计划的条件：后续实现或计划阶段先只读实测工具 schema、确认模式与会话行为，不在 G2 阶段运行或下载 DeskDive，形成能力矩阵并只暴露已支持能力；  
       验收允许人工确认并显示等待态，不绕过 Confirm，不伪造元素树、索引或结果；  
       仍不满足只读观察与受控操作时由 owner 决定改范围或放弃 DeskDive；  
   负责人：owner（工程提供实测结论）。  
5. **第三方未签名信任模型已接受，需落实风险告知与边界约束。**  
   已解决：设置页明示未签名第三方程序风险，仅宿主用户显式选择或确认安装路径，诊断不采集桌面内容、截图或敏感文本；  
       保留现有权限、团队策略与 DeskDive Confirm 闸门，发布前完成安全评审；  
       Windows SmartScreen 或企业策略可能拦截的情况需在文档与故障排查中说明；  
   负责人：owner。  
6. **未签名草稿发布与跨平台/远程验证门禁已接受并纳入检查。**  
   已解决：远程或非 Windows 无 DeskDive 时显示不可用且不影响默认后端，不破坏 macOS/Linux、移动端与 folder 工作区回归；  
       未签名 Windows 安装包先草稿或预发布到 fork GitHub Releases，公开前由 owner 再确认；  
       G3 与发布检查覆盖默认后端回归、跨平台打包核对与远程验证；  
   负责人：owner。  
