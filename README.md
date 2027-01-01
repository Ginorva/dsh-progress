# dsh-progress-panel (v0.7.2)

DeepSeek Harness（DSH）本地优先跨项目进度与任务追踪插件（零外部私有依赖，独立开源）。[English README](./README.en.md)

挂载于会话顶部 `conversation.view` 页签栏（页签标签：「项目进度」），每个项目在本地保存 `<项目目录>/.dsh-progress/progress.json`（临时文件 + `.bak` + `rename` 原子写，`schema: 1`），项目列表默认存于 `~/.dsh/dsh-progress/projects.json`（可用环境变量 `DSH_PROGRESS_CONFIG` 覆盖）。

## 界面预览

![当前项目分层任务视图](assets/screenshot-current.png)

![全部项目目录与展开视图](assets/screenshot-catalog.png)

![对话框 + 菜单快速选任务浮层](assets/screenshot-picker.png)

## 核心特性

- **对话框 `+` 菜单 / `/progress` 快速选任务（快捷入口）**：
  - 点击输入框左下角 **`+` → 项目任务**，或直接输入 **`/progress`**，即可弹出毛玻璃任务选择浮层（基于官方 `conversation.input.overlay` 插槽，不改宿主）；
  - **只列未完成项**（`open` / `doing` 条目与 `active` 目标），单项目按 Bug / 任务 / 目标 / 想法分组，多子项目工作区按子项目自动分组；
  - 支持多词搜索（标题、摘要、项目名、类型、日期）、带计数的类型筛选胶囊、生成日期展示（当年 `MM-DD`，跨年自动显示 `YYYY-MM-DD`）与键盘上下键 / Enter / Tab / Esc 操作；
  - **点选即填入草稿、不自动发送**：空草稿直接写入，已有文字换行追加，含 `@` 引用标签时自动保留芯片，提交中拒绝覆写；默认提示词自带 `id` 与 `progress_complete` 收尾指令。
- **当前项目（默认视图）**：
  - 直观 `已完成 / 总数` 百分比进度条，**待评估想法（`idea`）不计入完成率分母**，避免灵感池稀释真实进度条；
  - 顶部内置**项目快速切换器**，可从任意会话临时查看其他已纳管项目并一键回到当前会话；
  - 汇总卡片里的 `Bug N`、`想法 N` 徽章支持**点击直达对应筛选**；
  - 任务清单采用**两级分层**（无论当前项目还是全部项目展开区）：第一层按 **Bug 修复**（`bug`：故障缺陷，计入进度）/ **开发任务**（`upgrade`：已立项需求与改进，计入进度）/ **候选想法**（`idea`：未拍板备选池，不计入进度）分组（可折叠、可按类型快捷新增），第二层在每个类型下细分为 **未完成（含进行中）**、**已完成（默认可折叠收起）**、**已放弃**；顶栏支持「类型页签 × 状态细分」正交筛选与自动优先级排序；
  - 支持 `候选想法` 一键 **「采纳」** 转为 `开发任务`，也支持 `开发任务` 一键 **「转想法」** 暂缓回池（底层保持 `schema: 1` 的 `bug`/`upgrade`/`idea` 不变，完全兼容现有对接脚本）；
  - **删除支持 5 秒撤销 Toast**，防止手滑丢数据；
  - 全部新建/编辑表单支持 `eta` 日期、`Enter` / `Ctrl+Enter` 提交与 `Esc` 取消（自动避让中文输入法 `isComposing`）；
  - 切换会话时自动清空表单草稿，杜绝跨项目误保存。
- **全部项目**：
  - 自动列出已纳管项目与本机 DSH 工作区目录，并支持**手动输入任意本地绝对路径纳管**；
  - 展开项目即可就地勾选、复制指令、采纳想法、删除、新增目标/任务或点击「打开」进入完整视图；
  - 遇到多子项目总目录时自动识别并展示子项目汇总，未纳管但已有 `progress.json` 的子项目也可按需只读预览。
- **首次自动收集，后续自由编辑**：
  - 启动时（或首次纳管项目时）仅对**尚不存在** `.dsh-progress/progress.json` 的目录只读扫描一次 `package.json`、`docs/需求/RQ-*.md`（及 `需求/`、`docs/requirements/`、`docs/specs/`）、`TODO.md` / `ROADMAP.md`（不抓 `docs/变更台账.md`，不编造工时）；
  - `GET /api/progress/overview` 为严格只读接口，绝不在查询时写磁盘；
  - `projects.json` 损坏时拒绝覆写并顶部告警，防止配置意外清零。
- **对话自动积累 + 外部幂等写入**：
  - 注册 `progress_status`、`progress_upsert`、`progress_complete` 三个原生 Agent 工具与 `dsh-progress.rules` 主动记录规则；
  - 面板右上角「说明」弹窗内置 **curl / PowerShell / JSON** 三档可切换示例与一键复制。

## 安装

启用后，会话顶部 `conversation.view` 页签栏会出现「**项目进度**」，输入框 **`+` 菜单**里也会新增「**项目任务**」（`/progress`）快捷入口。

- **DSH 桌面端（推荐）**：打开 **插件 → 添加插件**，输入 `dsh-progress-panel`（或本地目录路径）点击安装并启用；
- **命令行（`dsh web`）**：

```bash
# 从 npm 安装（推荐）
dsh plugin --profile web add dsh-progress-panel

# 或从 GitHub 安装
dsh plugin --profile web add github:Ginorva/dsh-progress

# 或安装预构建 Release 包（免构建审批）
dsh plugin --profile web add https://github.com/Ginorva/dsh-progress/releases/download/v0.7.2/dsh-progress-panel-0.7.2.tgz
```

> **兼容性**：需要 `Node.js >= 20` 与 DeepSeek Harness `^0.3.0-rc.5 || >=0.4.0-alpha.1 <0.5.0-0`（已实测 `0.4.0-rc.2`）。

## 隐私、安全与停用影响

- **权限与访问范围**：仅读写 `~/.dsh/dsh-progress/projects.json`、只读扫描用户工作区目录及在已纳管项目下读写 `.dsh-progress/progress.json`；**零外部网络请求、零遥测上报**。
- **接口鉴权**：所有 `/api/progress/*` 路由均挂载于 DSH 宿主 `webServer` 下，遵循宿主的鉴权与同源策略。
- **密钥防泄漏**：写入层统一拦截 PEM 私钥、`sk-`、`ghp_/gho_/ghu_/ghs_/ghr_`、`glpat-`、`xox*-`、`AKIA` 以及 `api_key/secret/password/token[:=]...` 明文，覆盖 `title`、`summary`、`note`、`promptText`、`sourceKey`、`phase`、`phaseEta`。
- **停用插件**：仅卸载页签与 Agent 工具，所有项目中的 `.dsh-progress/progress.json` 与 `~/.dsh/dsh-progress/projects.json` 均完整保留。

更多安全细节见 [SECURITY.md](./SECURITY.md)，完整更新记录见 [CHANGELOG.md](./CHANGELOG.md)。

## 外部脚本 / CI 幂等写入

调用 `POST http://localhost:<DSH端口>/api/progress/sync-import`（支持按 `project` 名称或 `path` 目录定位；按 `sourceKey` 去重；绝不覆盖 `userEdited: true`；绝不复活 `done / dropped / deleted`；单条空标题跳过并在 `skippedDetails` 返回原因）：

```bash
curl -X POST "http://localhost:<DSH端口>/api/progress/sync-import" \
  -H "Content-Type: application/json" \
  -d '{
    "project": "MyProject",
    "items": [
      {
        "kind": "bug",
        "priority": "high",
        "title": "修复某个具体问题",
        "summary": "来源：自动巡检 / CI",
        "sourceKey": "patrol:unique-id-001"
      }
    ]
  }'
```

PowerShell：

```powershell
$body = @{
  project = "MyProject"
  items = @(@{
    kind = "bug"
    priority = "high"
    title = "修复某个具体问题"
    sourceKey = "patrol:unique-id-001"
  })
} | ConvertTo-Json -Depth 5
Invoke-RestMethod -Method Post -Uri "http://localhost:<DSH端口>/api/progress/sync-import" -ContentType "application/json" -Body $body
```

## HTTP API

| 路由 | 方法 | 说明 |
|---|---|---|
| `/api/progress/overview` | `GET` | 严格只读：全项目汇总进度、阶段目标与扁平 `board` 视图 |
| `/api/progress/current?session=<id>` | `GET` | 当前会话所在项目详情（或子项目工作区汇总 / 未建档预览） |
| `/api/progress/catalog?session=<id>` | `GET` | 已纳管项目 + DSH 工作区目录清单（含 `ideaOpen`、`phaseEta`、`loadError`） |
| `/api/progress/projects` | `POST` | 纳管（校验真实目录）或移除项目（`action: "add" \| "remove"`，不删本地文件） |
| `/api/progress/project?name=<n>` 或 `?path=<dir>` | `GET` / `PATCH` | 单项目详情（含未纳管目录只读预览）/ 更新 `phase` 与 `phaseEta`（校验日期格式） |
| `/api/progress/goal` | `POST` | 新建阶段目标 |
| `/api/progress/goal/:id` | `PATCH` | 修改 / 完成 / 软删目标（严格校验 `title`、`status`、`eta`） |
| `/api/progress/item` | `POST` | 新建任务 / Bug / 升级 / 想法（支持 `eta` 与初始 `status`） |
| `/api/progress/item/:id` | `PATCH` | 修改 / 完成 / 放弃 / 软删条目 |
| `/api/progress/sync-import` | `POST` | 外部自动化批量幂等补录（支持 `project` 或 `path`，返回 `skippedDetails`） |
| `/api/progress/bootstrap` | `POST` | 只读扫描目录内 RQ/TODO 并幂等补录（校验目录存在） |

## `schema: 1` 契约

- `goal`：`id`、`category`（`goal|asset|decision|todo`）、`title`、`status`（`active|done|deleted`）、`weight`、`eta`（`YYYY-MM-DD`）、`note`、`source`、`sourceKey`、`userEdited`、`createdAt`、`doneAt`
- `item`：`id`、`kind`（`bug|upgrade|idea`）、`priority`（`high|medium|low`）、`title`、`summary`、`status`（`open|doing|done|dropped|deleted`）、`weight`、`estimateH`、`actualH`、`eta`（`YYYY-MM-DD`）、`promptText`、`source`、`sourceKey`、`userEdited`、`createdAt`、`updatedAt`、`doneAt`

## 开发与测试

```bash
npm run check
npm test
```

## 更新日志

### v0.7.2
- 非空自定义 `promptText` 统一自动补齐 `progress_complete（id, project）` 收尾规则（覆盖写入层 `store.js`、展示/复制与 `/progress` 快捷选取 `client.js` 及 `tools.js` 引导；空值保持动态生成，已有规则不重复追加）；
- 修复 `test/progress-smoke.mjs` 中写死年份导致的跨年测试失败。

### v0.7.1
- `/progress` 升级为自绘毛玻璃 `conversation.input.overlay` 任务选择器（类型筛选胶囊、双行卡片、无冗余角落标签与快捷键文案）；
- 新增 `createdAt` 记录（兼容 `schema: 1` 老数据），浮层右侧改为对齐展示生成日期（当年 `MM-DD`，跨年 `YYYY-MM-DD`）。

### v0.7.0
- 新增对话框 **`+` → 项目任务**（`/progress`）快捷选任务填入提示词；
- 面板与 Toast 底部动态跟随 `--dsh-composer-height` 避让对话框，修复底部遮挡。

### v0.6.0
- 修复切会话未清空编辑草稿、只读 `GET /overview` 误写磁盘、`POST /bootstrap` 未校验目录存在、`projects.json` 损坏时被覆写清零、`item.eta` 静默丢失、密钥拦截范围不一致等 12 处问题；
- 面板新增顶部项目切换器、「全部项目」手动添加目录路径、承诺待办与 `idea` 分离筛选、可点击 Hero 徽章、一键采纳 `idea`、智能优先级排序、5 秒撤销删除 Toast、快捷键、`curl/PowerShell/JSON` 三档说明弹窗；
- 补齐 `locale/en.json`、`locale/zh.json`、`docs/DETAIL*.md`、`docs/preview.svg` 与规范透明背景 `icon.svg`。
