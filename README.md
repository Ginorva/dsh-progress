# dsh-progress (v0.5.0)

DSH 通用跨项目进度与任务插件（零外部私有系统耦合，可独立开源发布）。

挂载于会话顶部 `conversation.view` 页签栏（独立「项目进度」视图），每个项目保存一份本地 `.dsh-progress/progress.json`（临时文件 + `.bak` + `rename` 原子写，`schema: 1`），项目列表默认存于用户目录 `~/.dsh/dsh-progress/projects.json`（可用环境变量 `DSH_PROGRESS_CONFIG` 覆盖）。

## 核心特性

- **当前项目（默认视图）**：直观 `已完成 / 总数` 百分比进度条（无繁琐权重概念），支持点击整行展开、就地勾选完成、一键复制提示词（目标与任务均可复制）、按需填写可选预估工时；遇到多子项目总目录时自动识别并展示子项目进度汇总。
- **全部项目**：自动列出已纳管项目与本机 DSH 工作区目录，支持点击整行展开、就地新增目标/任务、一键纳管/补收集/移除（不删本地 `progress.json`）。
- **首次自动收集，后续自由编辑**：首次对无 `progress.json` 的目录初始化时自动只读扫描一次 `package.json` / `docs/需求/RQ-*.md` / `TODO.md` / `ROADMAP.md`（不抓 `docs/变更台账.md` 历史决策，不编造工时），之后完全由人/Agent 自由编辑。
- **对话自动积累（无需手动喊记）**：通过 `dsh-progress.rules` 引导 Agent 在用户提出新功能、反馈真实 Bug、拍板阶段目标或拆解多步计划时自动调用 `progress_upsert` 沉淀，做完后自动 `progress_complete` 核销；纯问答与琐碎微改动不入板。
- **说明弹窗**：面板右上角「说明」可查看自动积累规则，并一键复制外部脚本/CI 幂等写入示例与只读 API 地址。

## 如何让 Agent 和自动任务写入任务

### 方式 1：正常对话，Agent 自动积累
插件自动注册了 3 个原生工具与主动记录规则（`dsh-progress.rules`）：
- `progress_status`：查看全部或单项目进度
- `progress_upsert`：在用户提出新功能/优化、真实 Bug 或阶段目标时主动写入（支持 `sourceKey` 幂等键）
- `progress_complete`：完成目标或任务后自动核销（可选记录 `actualH`）

不需要每次专门说「帮我记进进度面板」，正常提开发想法或报 Bug 即可（纯问答与一次性小改动不会打扰清单）。

### 方式 2：外部脚本 / 自动巡检 / CI 幂等写入
调用 `POST http://127.0.0.1:<DSH端口>/api/progress/sync-import`（带 `sourceKey` 自动去重，绝不覆盖 `userEdited: true`，绝不复活 `done / dropped / deleted` 条目）：

```bash
curl -X POST "http://127.0.0.1:<DSH端口>/api/progress/sync-import" \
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

PowerShell 示例：

```powershell
$body = @{
  project = "MyProject"
  items = @(
    @{
      kind = "bug"
      priority = "high"
      title = "修复某个具体问题"
      sourceKey = "patrol:unique-id-001"
    }
  )
} | ConvertTo-Json -Depth 5
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:<DSH端口>/api/progress/sync-import" -ContentType "application/json" -Body $body
```

### 方式 3：只读消费汇总输出
- **HTTP**：`GET /api/progress/overview`
- **离线直读**：读取 `~/.dsh/dsh-progress/projects.json` 及每个项目下的 `<path>/.dsh-progress/progress.json`

## HTTP API

| 路由 | 方法 | 说明 |
|---|---|---|
| `/api/progress/overview` | `GET` | 全项目汇总进度、阶段目标与扁平只读 `board` 视图 |
| `/api/progress/current?session=<id>` | `GET` | 当前会话所在项目详情（或子项目工作区汇总 / 未建档预览） |
| `/api/progress/catalog?session=<id>` | `GET` | 已纳管项目 + 本机 DSH 工作区目录清单 |
| `/api/progress/projects` | `POST` | 纳管或移除项目（`{ action: "add" \| "remove", path, name? }`） |
| `/api/progress/project?name=<name>` | `GET` / `PATCH` | 单项目详情 / 更新 `phase` 与 `phaseEta` |
| `/api/progress/goal` | `POST` | 新建阶段目标 |
| `/api/progress/goal/:id` | `PATCH` | 修改 / 完成 / 软删目标 |
| `/api/progress/item` | `POST` | 新建任务 / Bug / 升级 / 想法 |
| `/api/progress/item/:id` | `PATCH` | 修改 / 完成 / 放弃 / 软删条目 |
| `/api/progress/sync-import` | `POST` | 外部自动化批量幂等补录 |
| `/api/progress/bootstrap` | `POST` | 只读扫描目录内 RQ/TODO 并幂等补录 |

## 测试

```powershell
node test/progress-smoke.mjs
```
