# custom 分支修改备忘

本文件记录个人 `custom` 分支相对上游的源码改动，供日常维护和再次 rebase 时核对。

- 整理日期：2026-10-18。
- 最近同步：2026-12-20，Tavern 3.7.0+，基线 `5866bb3d1`。纳入 1080 个上游提交（含 PR #2218 / #2219）：
  - **拉取与同步流程提速**：`upstream` fetch 规则收窄为仅拉 `main`（`--no-tags`），避开 `runtime-archive-*` 归档大包；日常同步改用「少提交 + 合并法」（先一次性 `git merge upstream/main` 解决冲突并验证，再 `git reset --soft upstream/main` 按 4 个无文件重叠的模块重组提交，`client.js` 仅编一次）。
  - **改用上游实现**：独立建书核心链路改用上游原生 `createWorldbook` / `createLorebook` / `rebindCharWorldbooks` / `rebindChatWorldbook`（移除旧 `0eb01705b` 与 `helper-worldbook-creation.js`）；静态文本 `placement: 5` 世界书正则替换与缓存重投采用上游 `applyWorldbookRegex` / `replayWorldbookRegex`。
  - **精简为 4 个无重叠模块提交**：① 项目环境、pnpm 与同步单测门禁；② 后台任务、分叉、状态栏、MVU 路径纠错与静态资源下载；③ 世界书 `placement: 5` 动态正则求值、MVU 角色召回与会话内开局服务端；④ 预设词条增删、行内排版脚本层与卡片运行时兼容（含 `client.js`）。
  - 固定入口覆盖 36 份上游兼容单元和 6 份自定义最小单元，全部通过；主客户端、生图客户端和 `dsh-web-mobile` 构建一致性检查全部通过。
- 上一次同步：2026-12-01，Tavern 3.5.0+，基线 `cc28bddcc`。纳入 788 个上游提交（589 个非合并非清单提交），同步前备份为 `backup/custom-20261201`。经用户确认大规模瘦身并重新整理提交历史：
  - **移除**：QQ 私聊桥接（含 `bin/qq-bridge.mjs`、配置、文档、`tavern-plugin` 的 `ws` 依赖及 3 份测试）、每局统一「正文走工具调用」覆盖（沿用上游全局开关及新增的「清除历史正文工具调用痕迹」）、早期历史正文显示正则补修（`legacyFormattingRegexScripts`）、`/sys` 旁白写入原生历史与 `native-repair` / 压缩检查点历史兼容补丁。
  - **改用上游实现**：输入框回车换行改用上游「设置 - 高级 - 关闭回车键发送消息」（默认关闭，移除 `composer-enter.js` 与 `lexical` 测试依赖）、世界书变量宏展开与动态缓存隔离采用上游、开局合成种子消息移除采用上游、居中绝对定位开场页视口高度保护采用上游。
  - **保留并整理为 9 个独立提交**：项目环境与固定同步单元检查、分叉空闲清理与当前分支结算状态、首轮静态状态栏保留、MVU 变量路径纠错、多开场预览读取当前开场变量与缩进 HTML 开场识别、行内双语排版与开局脚本 `#chat .mes` 楼层定位、酒馆助手创建独立世界书、预设条目增删，以及本维护文档。
  - 固定入口覆盖 34 份上游兼容单元和 5 份自定义最小单元，215 项全部通过，无跳过；主客户端和配图客户端构建一致性检查通过。
- 上一次同步：2026-11-24，Tavern 3.4.0，基线 `e722e41a0`。纳入 95 个上游提交。备份为 `codex/backup-custom-20261124`。
- 上一次同步：2026-11-23，Tavern 3.4.0，基线 `f4dbb326e`。纳入 629 个上游提交。备份为 `codex/backup-custom-20261123`。
- 上一次同步：2026-11-18，Tavern 3.3.0，基线 `ac39191a78`。纳入 1082 个上游提交。备份为 `codex/backup-custom-20261118`。
- 提交标题和说明均使用中文；合并同一功能的初版及后续修补，按依赖关系排序。

## 同步上游的原则

1. 保留上游新增功能。
2. 上游已经覆盖的修复采用上游实现；核对行为后移除重复的本地补丁。
3. 上游尚未提供的个人新增功能继续保留。
4. 只有实际功能取舍无法同时满足时才需要确认；普通代码冲突按上述原则处理。
5. 后续新增或调整功能时，更新本文件，并将独立功能或修复单独提交。
6. 调研、实验与验证记录只留本地；同步时不重新纳入上游已移出仓库的此类文件。

## 当前保留的功能清单

### 01. 项目环境、Windows 测试适配与固定同步单元检查

- 固定根目录、[tavern-plugin/package.json](tavern-plugin/package.json) 及生成 Profile 的 `packageManager` 为 `pnpm@11.25.0`，忽略 `.kimix_cache`，`pnpm-workspace.yaml` 禁用 `koffi` 构建。
- 插件依赖安装改用 `--config.global-pnpmfile=<hook>`（[plugin-dependencies.mjs](bin/plugin-dependencies.mjs)），兼容全局安装了 pnpm v12 的环境。
- Windows 下宿主补丁专用测试按 `basename` 识别；固定单元入口在根项目锁定 `@deepseek-ai/*` 单元依赖并通过 `project-unit-preload.mjs` 禁止回退到项目外安装目录。
- 将 `card-opening-previews.test.mjs` 中的 3 个 Playwright 浏览器用例拆入 `card-opening-previews-browser.test.mjs`（全量测试仍运行，不删上游用例），确保固定同步入口无浏览器纯单元运行。
- 每次 rebase 后完整执行 `node bin/test-custom-unit.mjs`（等价 `pnpm test:sync:unit` / `pnpm test:custom:unit`）：
  - `upstreamUnits`：36 份上游兼容单元文件。
  - `customUnits`：6 份自定义最小单元文件（`persistent-status-view`、`preset-editor`、`inline-card-prose`、`script-display-layer`、`worldbook-regex`、`dynamic-import-script-identity`）。

入口：[package.json](package.json)、[test-custom-unit.mjs](bin/test-custom-unit.mjs)、[project-unit-preload.mjs](tests/fixtures/project-unit-preload.mjs)、[host-session-patch-preload.mjs](tests/fixtures/host-session-patch-preload.mjs)、[dsh-session-host.mjs](tests/fixtures/dsh-session-host.mjs)。

### 02. 分叉空闲清理、当前分支结算状态与旧中断任务回收

- 原生分叉绑定前校验目标会话处于空闲态并清空继承的待发输入队列，避免把来源对话的排队消息带进新分支。
- 结算状态只过滤当前时间线分支的后台任务记录，避免回退前的旧分支状态覆盖当前显示。
- 保留已退役的 `command` 成员映射，确保旧存档里中断的手动后台指令任务可被正常回收。

入口：[conversation-fork-runtime.js](tavern-plugin/lib/domain/conversation-fork-runtime.js)、[background-task-coordinator.js](tavern-plugin/lib/domain/background-task-coordinator.js)、[background-members.js](tavern-plugin/lib/domain/background-members.js)。

### 03. 首轮回复后保留静态状态栏

首轮正文（含重生成）没有输出新的状态栏片段时，继续沿用角色卡开场提供的静态面板，避免首轮回复后状态栏消失。

入口：[persistent-status-view.js](tavern-plugin/lib/domain/persistent-status-view.js)。

### 04. MVU 变量路径纠错

后台 MVU 结算提交前识别把现有字段错嵌到角色卡文字分组下的路径，返回当前快照中的实际路径提示模型重提，并强化系统提示词；新增字典键继续由原生 MVU 写闸门校验。

入口：[mvu-background-settlement.js](tavern-plugin/lib/domain/mvu-background-settlement.js)。

### 05. 多开场预览变量与缩进 HTML 开场识别

- 造人或多开场预览初始化时按所选 `openingId` 切换草稿 swipe 并同步最新上下文，隔离各备选开场的变量读写。
- 整体缩进的完整 `<html>...</html>` 开场文档在 Markdown 代码块遮罩前按 HTML 渲染。

入口：[opening-preparation.js](tavern-plugin/lib/domain/opening-preparation.js)、[frame-document.js](tavern-plugin/src/client/runtime/frame-document.js)、[helper-host.js](tavern-plugin/src/client/runtime/helper-host.js)、[helper-bootstrap.js](tavern-plugin/src/client/runtime/helper-bootstrap.js)、[display-source.js](tavern-plugin/lib/domain/display-source.js)。

### 06. 行内双语排版、角色脚本层与开局楼层定位

- 行内 HTML 标签（含 `<ruby>/<rt>/<rp>`）与同段 Markdown 合并渲染不拆块；宿主行内片段取消二次字体缩放，文本高亮跳过注音并保留带色人名/链接原色；行内片段挂载 `data-dsh-script-layer` 通知角色脚本。
- 待接管脚本层通过 `data-dsh-script-pending` + `inert` 保持可测且惰性；旧版开场文本包裹在隐藏 `[data-dsh-legacy-source]` 中，脚本挂载界面后不再露出角色卡原文。
- 开局脚本通过 `document.querySelectorAll('#chat .mes')` 查找楼层时纳入故事楼层里的 `.mes[mesid]` 节点（如天元录创角面板），卸下后恢复原查询。

入口：[display-source.js](tavern-plugin/lib/domain/display-source.js)、[inline-fragment.js](tavern-plugin/src/client/inline-fragment.js)、[text-colors.js](tavern-plugin/src/client/text-colors.js)、[message-frame.js](tavern-plugin/src/client/ui/message-frame.js)、[helper-host.js](tavern-plugin/src/client/runtime/helper-host.js)、[tavern.css](tavern-plugin/lib/client-assets/tavern.css)。

### 07. 会话内开场 `/sys` 管道命令、`createLorebookEntry` 别名与自建书自动绑定

- 会话内开场阶段支持 `/sys … [| /cut 0] | /trigger` 写入开局设定并阻断剧情开始后的重复覆盖。
- 基于上游原生 `createWorldbook` / `createLorebookEntries` 补充旧版单条写入别名 `createLorebookEntry(name, entry)`，并在准备页支持 `createTavernHelperWorldbook`。
- 角色卡脚本创建或写入非全局、非聊天专属（排除 `getOrCreateChatWorldbook`）的独立世界书时自动绑定到当前人物卡并保留原有内嵌书绑定。

入口：[session-opening.js](tavern-plugin/lib/domain/session-opening.js)、[opening-preparation.js](tavern-plugin/lib/domain/opening-preparation.js)、[tavern-script-host-adapter.js](tavern-plugin/lib/domain/tavern-script-host-adapter.js)、[helper-compat-api.js](tavern-plugin/src/client/runtime/helper-compat-api.js)、[assistant-renderer.js](tavern-plugin/src/client/features/assistant-renderer.js)。

### 08. 预设条目增删

酒馆预设详情的前、中、后三段各提供「＋ 添加条目」，创建后自动展开；普通词条可确认删除，系统占位保持只读。增删校验预设版本、串行保存，维护源条目、发送顺序和三段布局；删除重复标识时仅移除所选词条并保留其他词条未保存草稿。

入口：[preset-editor.js](tavern-plugin/lib/domain/preset-editor.js)、[preset-library.js](tavern-plugin/lib/domain/preset-library.js)、[preset-library.js（前端）](tavern-plugin/src/client/features/preset-library.js)。

### 09. 世界书 `placement: 5` 动态正则求值与 MVU 关联角色召回

- 在上游 `applyWorldbookRegex` 静态文本替换基础上，识别 `placement: 5` 正则引入 `<%= ... %>` 或 `{{random}}/{{roll}}` 的动态条目：将其排除出静态固定前缀，在独立 VM 沙箱内逐轮确定性求值，并将 `TavernHelper.injectPrompts(..., { should_scan: true })` 扫描词传回前台自动召回。
- 后台 MVU 结算规则同样执行 `placement: 5` 正则求值，并按注入扫描词召回对应的非静态常驻世界书角色资料附入结算上下文，避免后台结算编造已有角色。

入口：[worldbook-regex.js](tavern-plugin/lib/domain/worldbook-regex.js)、[worldbook-recall.js](tavern-plugin/lib/domain/worldbook-recall.js)、[foreground-worldbook.js](tavern-plugin/lib/domain/foreground-worldbook.js)、[play-world-book.js](tavern-plugin/lib/domain/play-world-book.js)、[host/worldbook.js](tavern-plugin/lib/host/worldbook.js)。

### 10. 动态 `import` 卡片脚本身份与按钮事件绑定

为动态 `import(...)` 与嵌套模块 URL 附带 `#dsh-tavern-script:<id>` 标识，使卡片异步加载脚本在后续脚本切换后仍能识别自身脚本 ID 与脚本变量作用域；无调用栈标识时仅在按钮归属唯一且启用时回退匹配。

入口：[host-artifacts.js](tavern-plugin/src/client/runtime/host-artifacts.js)、[helper-loader.js](tavern-plugin/src/client/runtime/helper-loader.js)、[helper-bootstrap.js](tavern-plugin/src/client/runtime/helper-bootstrap.js)。

## 已移除或已由上游接管的旧项

- **独立建书自研实现（`helper-worldbook-creation.js`）与静态文本 `placement: 5` 正则替换**（2026-12-20 改用上游原生 `createWorldbook` / `rebindCharWorldbooks` 与 `applyWorldbookRegex`）
- **QQ 私聊桥接**（2026-12-01 移除）
- **每局统一工具调用设置**（2026-12-01 移除，采用上游全局开关及「清除历史正文工具调用痕迹」）
- **输入框回车换行**（2026-12-01 改用上游「设置 - 高级 - 关闭回车键发送消息」，保持默认关闭）
- **世界书变量宏展开与动态缓存隔离**（2026-12-01 改用上游实现）
- **前台写作规则开局种子精简**（2026-12-01 上游已彻底移除合成种子消息）
- **开场页视口高度补丁、`/sys` 旁白写原生历史、历史修复编辑识别与历史正文显示正则补修**（2026-12-01 移除，改用上游统一开场与渲染流程）
- **手动后台指令、本局子代理管理、手动姿势编辑、局域网访问、历史恢复兼容、旧生图链路、自制手机前端**（历次同步已移除或由上游接管）

## 不随这些提交保存的数据

角色卡具体配置、预设、全局正则的实际规则、MVU 变量、聊天存档和本地立绘等属于用户数据，需要单独备份。Git 分支及本文件不能代替存档备份。

前端生成文件 `tavern-plugin/lib/client.js` 随对应功能提交；修改前端源码后通过 `node bin/build-tavern-client.mjs` 更新，避免源码与实际加载内容不一致。
