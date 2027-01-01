// tools.js — 将 dsh-progress 暴露为 DSH 原生 Agent 工具 + tool guidance。
//
// 仅保留 3 个纯粹的项目进度工具：
//   - progress_status    查看全部或单个项目的进度、阶段目标、未修 Bug 与剩余工时预估
//   - progress_upsert    新建或更新阶段信息、目标、任务/Bug/升级（支持 sourceKey 幂等键，可供外部自动化直接补全任务列表）
//   - progress_complete  标记某目标或任务完成（可选记录实际工时 actualH）

import {
  GOAL_CATEGORIES,
  GOAL_STATUSES,
  ITEM_KINDS,
  ITEM_PRIORITIES,
  PROJECT_ITEM_STATUSES,
  buildOverview,
  cleanStr,
  computeMetrics,
  createOrUpdateGoal,
  createOrUpdateItem,
  findProjectEntry,
  patchGoalById,
  patchItemById,
  readProgressDoc,
  saveProgressDoc,
  setProjectPhase,
} from './store.js'

const GUIDANCE_SECTION = 'dsh-progress.rules'
const GUIDANCE_TEXT = [
  '项目进度清单（dsh-progress）：',
  '1. **主动沉淀需求与问题（严格按两把尺子分类）**：当用户提出新需求、反馈故障、拍板阶段目标或拆解多步开发计划时，无需等用户专门说「记进面板」，主动调用 `progress_upsert` 记入当前项目（`entity: "goal"` 记阶段目标/里程碑；`entity: "item"` 记具体事项，尽量带稳定 `sourceKey` 防重复）：\n   - `bug`（缺陷）：现有功能报错、异常或回归问题（计入进度）；\n   - `upgrade`（开发任务）：用户已明确拍板要做的新功能、改进、重构或测试（计入进度）；\n   - `idea`（候选想法）：用户还在探讨/未拍板（如「以后可以考虑」「先记个点子」）的备选方向（**不计入完成率分母**）；拿不准是否已立项时先放 `idea`。纯问答、闲聊或一次性微改动不要记。',
  '2. **不编造时间**：除非用户明确提到截止日期或预估工时（如「周五前」「大概两小时」），否则留空不填 `eta` 和 `estimateH`。',
  '3. **查进度与做完核销**：不确定项目名或用户询问进度、待办时先调 `progress_status`；若提示项目尚未纳管，先告知用户在「项目进度 → 全部项目」点击纳管。完成已有目标或任务后顺手调 `progress_complete` 打勾核销；写入自定义 `promptText` 时须包含处理完自动调用 `progress_complete` 更新进度的收尾规则（系统也会为非空 `promptText` 自动补齐带 `id`/`project` 的规则）。',
  '4. **安全边界**：严禁把密钥、私钥、令牌或其他敏感凭据写入 `progress.json`。',
].join('\n')

function textBlock(text) {
  return [{ type: 'text', text }]
}

function resolveProjectOrThrow(projects, projectName) {
  const entry = findProjectEntry(projects, projectName)
  if (!entry) {
    const names = projects.map((p) => p.name).join(', ')
    const hint = names
      ? `当前已纳管项目：${names}`
      : '当前尚无已纳管项目，请先在「项目进度 → 全部项目」中纳管项目目录'
    throw new Error(`未找到已纳管项目 "${projectName}"。${hint}`)
  }
  return entry
}

function locateRecordById(projects, kind, targetId, hintProject = '') {
  const ordered = []
  if (hintProject) {
    const h = findProjectEntry(projects, hintProject)
    if (h) ordered.push(h)
  }
  for (const p of projects) {
    if (!ordered.includes(p)) ordered.push(p)
  }
  for (const entry of ordered) {
    let loaded
    try {
      loaded = readProgressDoc(entry)
    } catch {
      continue
    }
    const list = kind === 'goal' ? loaded.doc.goals : loaded.doc.items
    const found = list.find((x) => x.id === targetId)
    if (found) return { entry, doc: loaded.doc, record: found }
  }
  return null
}

export function buildProgressToolSpecs({ configuredProjects }) {
  const statusSpec = {
    name: 'progress_status',
    description: '查看全部或某个已纳管项目的当前进度（完成数/总数、百分比、阶段目标、未完成 Bug/升级数量与可选预估工时）。',
    parameters: {
      type: 'object',
      properties: {
        project: { type: 'string', description: '可选：项目名称（省略则汇总全部已纳管项目）' },
        includeDone: { type: 'boolean', description: '可选：是否包含已完成条目详情，默认 false' },
      },
      additionalProperties: false,
    },
    guidance: {
      section: GUIDANCE_SECTION,
      order: 'TEAM_POLICY',
      text: GUIDANCE_TEXT,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          generatedAt: { type: 'string' },
          scope: { type: 'string' },
          totals: { type: 'object' },
          projects: { type: 'array', items: { type: 'object' } },
        },
        required: ['ok', 'generatedAt', 'scope', 'totals', 'projects'],
        additionalProperties: false,
      },
      render(_args, value) {
        if (!value || !Array.isArray(value.projects) || value.projects.length === 0) {
          return textBlock('当前没有已纳管项目进度数据。')
        }
        const t = value.totals || {}
        const doneTotal = t.doneCount ?? ((t.goalsDone ?? 0) + (t.done ?? 0))
        const allTotal = t.totalCount ?? ((t.goalsActive ?? 0) + (t.goalsDone ?? 0) + (t.open ?? 0) + (t.doing ?? 0) + (t.done ?? 0))
        const ideaPart = (t.ideaOpen ?? 0) > 0 ? ` · 待评估想法 ${t.ideaOpen}` : ''
        const remPart = t.hasEstimate && t.remainingHours > 0 ? ` · 剩余预估 ${t.remainingHours}h` : ''
        const lines = [
          `项目进度汇总（${value.scope}）：${t.percent ?? 0}%（${doneTotal}/${allTotal}） · 待做 ${t.open ?? 0} · 进行中 ${t.doing ?? 0} · 未修 Bug ${t.bugOpen ?? 0}${ideaPart}${remPart}`,
        ]
        for (const p of value.projects) {
          const m = p.metrics || {}
          const phase = p.phase ? ` · ${p.phase}` : ''
          const eta = p.phaseEta ? ` (ETA ${p.phaseEta})` : ''
          const pIdea = (m.ideaOpen ?? 0) > 0 ? ` · 想法 ${m.ideaOpen}` : ''
          const pRem = m.hasEstimate && m.remainingHours > 0 ? ` · 剩余 ${m.remainingHours}h` : ''
          lines.push(
            `- **${p.name}**${phase}${eta}：${m.percent ?? 0}%（${(m.goalsDone ?? 0) + (m.done ?? 0)}/${(m.goalsTotal ?? 0) + (m.total ?? 0)}） · 目标 ${m.goalsDone ?? 0}/${m.goalsTotal ?? 0} · 任务 ${m.done ?? 0}/${m.total ?? 0} · Bug ${m.bugOpen ?? 0}${pIdea}${pRem}`,
          )
          for (const g of p.goals || []) {
            lines.push(`  - [目标:${g.status}] \`${g.id}\` ${g.title}${g.eta ? ` (${g.eta})` : ''}`)
          }
          for (const it of p.items || []) {
            const hStr = it.estimateH > 0 ? ` (${it.actualH > 0 ? it.actualH + '/' : ''}${it.estimateH}h)` : ''
            const eStr = it.eta ? ` [ETA ${it.eta}]` : ''
            lines.push(`  - [${it.kind}:${it.status}] \`${it.id}\` ${it.title}${eStr}${hStr}`)
          }
        }
        return textBlock(lines.join('\n'))
      },
    },
    isConcurrencySafe: () => true,
    async execute(args) {
      const a = args && typeof args === 'object' ? args : {}
      const projects = configuredProjects()
      const includeDone = Boolean(a.includeDone)
      const projectName = cleanStr(a.project, 80)
      const overview = buildOverview(projects)
      const selected = projectName
        ? overview.projects.filter((p) => p.name.toLowerCase() === projectName.toLowerCase())
        : overview.projects
      if (projectName && selected.length === 0) {
        throw new Error(`未找到已纳管项目 "${projectName}"`)
      }
      const trimmed = selected.map((p) => ({
        name: p.name,
        phase: p.phase,
        phaseEta: p.phaseEta,
        updatedAt: p.updatedAt,
        metrics: p.metrics,
        goals: includeDone ? p.goals : p.goals.filter((g) => g.status !== 'done'),
        items: includeDone ? p.items : p.items.filter((i) => i.status !== 'done' && i.status !== 'dropped'),
      }))
      const totals = projectName && selected[0]
        ? {
          projectCount: 1,
          percent: selected[0].metrics.percent,
          doneCount: selected[0].metrics.doneCount,
          totalCount: selected[0].metrics.totalCount,
          doneWeight: selected[0].metrics.doneWeight,
          totalWeight: selected[0].metrics.totalWeight,
          goalsActive: selected[0].metrics.goalsActive,
          goalsDone: selected[0].metrics.goalsDone,
          open: selected[0].metrics.open,
          doing: selected[0].metrics.doing,
          done: selected[0].metrics.done,
          bugOpen: selected[0].metrics.bugOpen,
          ideaOpen: selected[0].metrics.ideaOpen,
          remainingHours: selected[0].metrics.remainingHours,
          hasEstimate: selected[0].metrics.hasEstimate,
        }
        : overview.totals
      return {
        ok: true,
        generatedAt: overview.generatedAt,
        scope: projectName || '全部项目',
        totals,
        projects: trimmed,
      }
    },
  }

  const upsertSpec = {
    name: 'progress_upsert',
    description: '在指定项目的 .dsh-progress/progress.json 中新建或更新阶段信息（phase）、阶段目标（goal）或具体事项（item），支持 sourceKey 幂等键、eta（YYYY-MM-DD）与可选预估工时 estimateH；kind="idea" 为未立项候选想法，不计入完成率分母。',
    parameters: {
      type: 'object',
      properties: {
        project: { type: 'string', description: '目标项目名称' },
        entity: { type: 'string', enum: ['goal', 'item', 'phase'], description: '写入对象类型：goal=阶段目标，item=任务/Bug/升级，phase=更新项目阶段名/ETA' },
        id: { type: 'string', description: '可选：更新既有条目时传入 id' },
        sourceKey: { type: 'string', description: '可选：幂等键，防止重复创建' },
        title: { type: 'string', description: '目标或任务标题（entity=goal/item 新建时必填）' },
        category: { type: 'string', enum: GOAL_CATEGORIES, description: 'goal 分类：goal | asset | decision | todo' },
        kind: { type: 'string', enum: ITEM_KINDS, description: 'item 分类：bug=故障修复（计入进度） | upgrade=已拍板开发任务/功能改进（计入进度） | idea=未拍板候选想法（不计入完成率分母）' },
        priority: { type: 'string', enum: ITEM_PRIORITIES, description: 'item 优先级：high | medium | low' },
        status: { type: 'string', description: 'goal: active|done|deleted；item: open|doing|done|dropped|deleted' },
        summary: { type: 'string', description: 'item 说明或 goal 备注' },
        weight: { type: 'number', description: '权重（默认 1，用于计算完成度百分比）' },
        estimateH: { type: 'number', description: '预估工时（小时）' },
        actualH: { type: 'number', description: '已投入实际工时（小时）' },
        eta: { type: 'string', description: '预计完成日期 YYYY-MM-DD（goal 与 item 均支持；未明确提及请留空）' },
        promptText: { type: 'string', description: '可选：给执行 Agent 的提示词模板（非空时会自动补齐完成后调用 progress_complete 的收尾规则）' },
        phase: { type: 'string', description: 'entity=phase 时：阶段名称' },
        phaseEta: { type: 'string', description: 'entity=phase 时：阶段预计日期 YYYY-MM-DD' },
        automation: { type: 'boolean', description: '是否为自动任务写入（true 时绝不覆盖 userEdited 或复活已完成/已放弃/已删除条目）' },
      },
      required: ['project', 'entity'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          project: { type: 'string' },
          entity: { type: 'string' },
          action: { type: 'string' },
          id: { type: 'string' },
          percent: { type: 'number' },
          remainingHours: { type: 'number' },
          filePath: { type: 'string' },
        },
        required: ['ok', 'project', 'entity', 'action', 'id', 'percent', 'remainingHours', 'filePath'],
        additionalProperties: false,
      },
      render(_args, value) {
        return textBlock(
          `已${value.action === 'created' ? '新建' : value.action === 'skipped' ? '跳过（已受保护）' : '更新'} ` +
          `**${value.project}** ${value.entity}${value.id ? ` \`${value.id}\`` : ''} · 当前完成度 ${value.percent}% · 剩余 ${value.remainingHours}h`,
        )
      },
    },
    async execute(args) {
      const a = args && typeof args === 'object' ? args : {}
      const projects = configuredProjects()
      const entry = resolveProjectOrThrow(projects, a.project)
      const loaded = readProgressDoc(entry)
      const fromAutomation = Boolean(a.automation)
      let doc = loaded.doc
      let action = 'updated'
      let resultId = ''

      if (a.entity === 'phase') {
        doc = setProjectPhase(doc, {
          ...(a.phase !== undefined ? { phase: a.phase } : {}),
          ...(a.phaseEta !== undefined ? { phaseEta: a.phaseEta } : {}),
        })
        const saved = saveProgressDoc(entry, doc)
        const metrics = computeMetrics(saved.doc)
        return {
          ok: true,
          project: entry.name,
          entity: 'phase',
          action: 'updated',
          id: '',
          percent: metrics.percent,
          remainingHours: metrics.remainingHours,
          filePath: saved.filePath,
        }
      }

      if (a.entity === 'goal') {
        if (a.status !== undefined && !GOAL_STATUSES.includes(a.status)) {
          throw new Error(`非法 goal status: ${a.status}`)
        }
        const res = createOrUpdateGoal(doc, {
          id: a.id,
          sourceKey: a.sourceKey,
          title: a.title,
          category: a.category,
          status: a.status,
          weight: a.weight,
          eta: a.eta,
          note: a.summary,
          source: fromAutomation ? 'automation' : 'agent',
        }, { fromAutomation })
        doc = res.doc
        action = res.action
        resultId = res.goal.id
      } else if (a.entity === 'item') {
        if (a.status !== undefined && !PROJECT_ITEM_STATUSES.includes(a.status)) {
          throw new Error(`非法 item status: ${a.status}`)
        }
        const res = createOrUpdateItem(doc, {
          id: a.id,
          sourceKey: a.sourceKey,
          title: a.title,
          kind: a.kind,
          priority: a.priority,
          status: a.status,
          summary: a.summary,
          weight: a.weight,
          estimateH: a.estimateH,
          actualH: a.actualH,
          eta: a.eta,
          promptText: a.promptText,
          source: fromAutomation ? 'automation' : 'agent',
        }, { fromAutomation })
        doc = res.doc
        action = res.action
        resultId = res.item.id
      } else {
        throw new Error(`不支持的 entity: ${a.entity}`)
      }

      const saved = action === 'skipped' ? { filePath: loaded.filePath, doc } : saveProgressDoc(entry, doc)
      const metrics = computeMetrics(saved.doc)
      return {
        ok: true,
        project: entry.name,
        entity: a.entity,
        action,
        id: resultId,
        percent: metrics.percent,
        remainingHours: metrics.remainingHours,
        filePath: saved.filePath,
      }
    },
  }

  const completeSpec = {
    name: 'progress_complete',
    description: '标记某个项目的目标或任务/Bug/升级为已完成（done），可选记录实际耗时 actualH。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '要标记完成的目标或任务 ID' },
        project: { type: 'string', description: '可选：所在项目名（加速定位）' },
        entity: { type: 'string', enum: ['goal', 'item'], description: '可选：指定 goal 或 item（省略则自动查找）' },
        actualH: { type: 'number', description: '可选：实际花费工时（仅 item 生效）' },
        note: { type: 'string', description: '可选：完成备注' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          project: { type: 'string' },
          entity: { type: 'string' },
          id: { type: 'string' },
          title: { type: 'string' },
          percent: { type: 'number' },
          remainingHours: { type: 'number' },
        },
        required: ['ok', 'project', 'entity', 'id', 'title', 'percent', 'remainingHours'],
        additionalProperties: false,
      },
      render(_args, value) {
        return textBlock(
          `已完成 **${value.project}** ${value.entity} \`${value.id}\`：${value.title} · 项目完成度 ${value.percent}% · 剩余 ${value.remainingHours}h`,
        )
      },
    },
    async execute(args) {
      const a = args && typeof args === 'object' ? args : {}
      const targetId = cleanStr(a.id, 80)
      if (!targetId) throw new Error('id 不能为空')
      const projects = configuredProjects()
      const hint = cleanStr(a.project, 80)
      const tryKinds = a.entity === 'goal' ? ['goal'] : a.entity === 'item' ? ['item'] : ['item', 'goal']
      let found = null
      let foundKind = ''
      for (const k of tryKinds) {
        const hit = locateRecordById(projects, k, targetId, hint)
        if (hit) {
          found = hit
          foundKind = k
          break
        }
      }
      if (!found) {
        throw new Error(`未找到 ID 为 "${targetId}" 的目标或任务`)
      }
      let nextDoc
      let title = ''
      if (foundKind === 'goal') {
        const res = patchGoalById(found.doc, targetId, {
          status: 'done',
          ...(typeof a.note === 'string' && a.note.trim() ? { note: a.note.trim() } : {}),
        })
        nextDoc = res.doc
        title = res.goal.title
      } else {
        const res = patchItemById(found.doc, targetId, {
          status: 'done',
          ...(a.actualH !== undefined ? { actualH: a.actualH } : {}),
          ...(typeof a.note === 'string' && a.note.trim() ? { summary: a.note.trim() } : {}),
        })
        nextDoc = res.doc
        title = res.item.title
      }
      const saved = saveProgressDoc(found.entry, nextDoc)
      const metrics = computeMetrics(saved.doc)
      return {
        ok: true,
        project: found.entry.name,
        entity: foundKind,
        id: targetId,
        title,
        percent: metrics.percent,
        remainingHours: metrics.remainingHours,
      }
    },
  }

  return [statusSpec, upsertSpec, completeSpec]
}

export function registerProgressTools(ctx, deps = {}) {
  let tools
  try {
    tools = ctx.get?.('tools', false)
  } catch {
    tools = undefined
  }
  const log = typeof deps.log === 'function' ? deps.log : () => {}
  if (!tools || typeof tools.register !== 'function') {
    log('tools service not available; dsh-progress tools skipped')
    return { ok: false, registered: 0 }
  }
  if (typeof ctx.effect !== 'function') {
    log('effect service absent; skipping dsh-progress tool registration')
    return { ok: false, registered: 0 }
  }
  const specs = buildProgressToolSpecs(deps)
  let registered = 0
  for (const spec of specs) {
    try {
      ctx.effect(() => tools.register(spec), `dsh-progress: ${spec.name}`)
      registered += 1
    } catch (cause) {
      log(`failed to register tool ${spec.name}: ${cause instanceof Error ? cause.message : String(cause)}`)
    }
  }
  return { ok: registered === specs.length, registered }
}
