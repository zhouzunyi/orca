# 001 G2 spec 生成提示记录

## 官方提示词（原样保存）
请阅读附件的意图文档 `.workflow/001/intent.md`，为把它集成进现有代码库编写一份需求与设计规格。请应用可用的组织技能与仓库政策，让方案符合我们的设计/品牌规范、安全与权限政策、团队策略、i18n 以及跨平台/远程主机/移动端/folder 工作区要求。把规格完整写入 `spec.md`，使其可以直接交给工程团队做计划。明确写出所有关注点，特别是无法同时满足的冲突政策或约束。

## 实际给 worker 的上下文提示（简报记录）
- 需求：001 需求分支 `feat/001-deskdive-optional`，严格只在需求 worktree `D:/AI/orca-workspace/orca/001-deskdive-optional` 内操作；需求文档目录 `.workflow/001/`；背景资料只读参考 `D:\57779\orca\workspace\workflow-kit\pilot-orca\feature-001-computer-use-alternatives.md`（不修改）。
- 前置状态：G1 intent 已由 owner 接受（`.workflow/001/intent.md`，commit 93975f6d，状态草稿）；G2 先仅把 intent 状态改为已接受并提交，再生成 spec。
- owner 已确认的答案（spec 必须一致）：用户为 Orca 终端用户在本机桌面用代理操作电脑时可选 DeskDive；DeskDive 默认关闭、用户在设置中显式启用、不影响现有 computer use；接入形态为形态1（作为 Orca Computer Use 的 provider 后端，先抽通用 provider 接口/注册表，再接入 DeskDive；一次性做好，不做独立 MCP 临时方案）；首版范围 Windows + DeskDive 可选接入 + 预留后续新后端扩展接口；成功标准为只读观察 + 一次受控操作，合入 fork main（`zhouzunyi/orca`）且通过检查、本地构建并实际运行，未签名 Windows 安装包上传 fork GitHub Releases 先草稿/预发布；DeskDive 提供方式为 intent 开放问题（推荐用户自行提供便携版路径，不捆绑、不分发、不自动下载）。
- 允许写的文件：修改 `.workflow/001/intent.md`（仅状态一行）；新增 `.workflow/001/spec.md`、`.workflow/001/prompts/spec-prompt.md`、`.workflow/001/prompts/spec-skills.txt`；不改代码/配置，不创建其他文件，不写 plan.md，不跑构建/测试/格式化/安装，不 push、不开 PR、不用 `--no-verify`；可只读查阅仓库代码/文档以贴合现状。
- spec 结构严格按官方 Design 中文预填充模板：`# 规格：DeskDive 可选接入 + 可扩展后端`、来源行（intent.md 作者与第一步状态提交 sha，状态待产品负责人审阅）、应用的技能、`## 需求`（R1、R2… 可检查条目）、`## 设计`（集成入现有代码库的模块/接口/数据/配置/交互/平台守卫，不写逐文件实施步骤）、`## 意图中的每条约束如何满足`（表格逐条映射）、`## 意图中的开放问题`（逐条回答或转为关注点）、`## 关注点`（编号，建议处理与负责人，标出无法同时满足的冲突政策/约束）；不要添加模板外章节。
- 内容要求：需求覆盖保留现有 computer use 为默认且不回归、DeskDive 可选 provider 在 Windows 默认关闭/设置显式启停、通用 provider 接口/注册表/选择与能力协商/后续扩展、状态检测/健康/错误降级、安全/权限/团队策略统一在 provider 外层、验收深度（只读观察 + 一次受控操作）、文档更新、发布/上线要求及跨平台/远程/移动端/folder 工作区约定；设计基于现状并核对现有 `orca computer` CLI / `computer.*` RPC / sidecar / `ComputerProvider` 二选一生命周期、`src/shared/computer/computer-use-runtime-types.ts`、Settings → Computer Use、`orca-computer-use` 技能、团队策略 `desktop.computerUse`、RPC `desktop-control` 权限；DeskDive 的 6 个 MCP 工具仅工具名已实测（desktop_observe/desktop_act/overlay_annotate/session_status/session_resume/session_stop），具体 schema 未核对，需写入关注点/待实测，不得编造 API 细节；不能自行替 owner 拍板未回答问题，不与已接受的 intent 冲突，不虚构仓库中不存在的文件或接口。
- 提交约定：遵守 `AGENTS.md`；本地提交到 `feat/001-deskdive-optional`（intent 状态提交 + spec 文档提交，提交信息如 `docs(workflow): mark 001 intent accepted`、`docs(workflow): add 001 spec`、`docs(workflow): record 001 spec prompt and skills`）；不 push、不开 PR、不改代码。
- 汇报要求：worker_done 用 3–5 行摘要汇报 spec 核心、开放问题回应/关注点/待 owner 决定项、两个阶段 commit hash 与路径、确认未改代码/未 push/未开 PR。
