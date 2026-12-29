// bootstrap.js — 首次无档案时的只读进度收集器（collect once → free human editing）。
//
// 仅从项目目录内明确的「目标 / 待办」文档只读提取候选（绝不修改源文件）：
//   1. package.json            → 提取版本号作为初始 phase 提示（仅在 phase 为空时生效）
//   2. docs/需求/RQ-*.md       → 提取近期需求标题与状态（已交付→done，进行中→active）
//   3. TODO.md / ROADMAP.md    → 提取 - [ ] / - [x] 清单（最多 10 条，兼容 root 与 docs/）
//
// 说明：刻意不从 docs/变更台账.md 抓条目——变更台账是工程决策与历史记录（多为已落地/决策），
// 放进任务清单会产生大量「明明做完了却没打勾」的噪音。
//
// 幂等与自由编辑原则：
//   - 自动收集只在 <project>/.dsh-progress/progress.json **不存在** 时触发一次；
//     生成后后续完全由人/Agent 自由编辑，启动时绝不回扫覆盖。
//   - 手动触发（POST /api/progress/bootstrap）走 applySyncImport(fromAutomation=true)，
//     严格不覆盖 userEdited=true，不复活 done/rejected/dropped/deleted 条目。

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  applySyncImport,
  cleanStr,
  emptyDoc,
  readProgressDoc,
  saveProgressDoc,
} from './store.js'

const MAX_RQS = 6
const MAX_TODOS = 10

function readTextSafe(filePath, maxBytes = 256 * 1024) {
  try {
    if (!existsSync(filePath)) return ''
    const st = statSync(filePath)
    if (!st.isFile() || st.size === 0) return ''
    const buf = readFileSync(filePath)
    const slice = buf.length > maxBytes ? buf.subarray(0, maxBytes) : buf
    return slice.toString('utf-8').replace(/^\uFEFF/, '')
  } catch {
    return ''
  }
}

function isSensitiveLine(text) {
  const s = String(text ?? '')
  return (
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(s) ||
    /\bsk-[A-Za-z0-9_-]{20,}\b/.test(s) ||
    /\bgh[pousr]_[A-Za-z0-9]{20,}\b/.test(s) ||
    /\bglpat-[A-Za-z0-9_-]{16,}\b/.test(s) ||
    /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/.test(s) ||
    /\bAKIA[0-9A-Z]{16}\b/.test(s) ||
    /(?:api[_-]?key|secret|password|token)\s*[:=]\s*\S{8,}/i.test(s)
  )
}

function stripMdInline(text) {
  return String(text ?? '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .trim()
}

function collectPackagePhase(projectPath) {
  const pkgPath = join(projectPath, 'package.json')
  const raw = readTextSafe(pkgPath, 32 * 1024)
  if (!raw) return ''
  try {
    const pkg = JSON.parse(raw)
    if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
      return `v${pkg.version.trim()}（初始导入）`
    }
  } catch {
    // ignore malformed package.json
  }
  return ''
}

function collectRequirements(projectPath) {
  const rqDirs = [
    join(projectPath, 'docs', '需求'),
    join(projectPath, '需求'),
  ]
  const found = []
  for (const dir of rqDirs) {
    if (!existsSync(dir)) continue
    let files = []
    try {
      files = readdirSync(dir)
        .filter((f) => /^RQ-\d{8}-\d+\.md$/i.test(f))
        .sort()
        .reverse()
    } catch {
      continue
    }
    for (const file of files) {
      if (found.length >= MAX_RQS) break
      const full = join(dir, file)
      const text = readTextSafe(full, 32 * 1024)
      if (!text) continue
      const rqId = file.replace(/\.md$/i, '')
      const h1 = text.match(/^#\s+(.+)$/m)
      let title = h1 ? stripMdInline(h1[1]) : rqId
      title = title.replace(new RegExp(`^${rqId}\\s*[·\\-:]\\s*`, 'i'), '').trim() || rqId
      if (isSensitiveLine(title)) continue

      const statusMatch = text.match(/^\s*[-*]\s*\*\*状态\*\*\s*[:：]\s*([^\r\n]+)/m)
      const rawStatus = statusMatch ? statusMatch[1].trim() : ''
      if (/已废弃|废弃|作废/.test(rawStatus)) continue
      const isDone = /已交付|已完成|已收口|done/i.test(rawStatus)
      const isPaused = /搁置/.test(rawStatus)

      found.push({
        category: 'goal',
        title: cleanStr(`${rqId} · ${title}`, 240),
        status: isDone ? 'done' : 'active',
        weight: isPaused ? 0.5 : 2,
        eta: '',
        note: cleanStr(rawStatus ? `自动收集自 docs/需求/${file}（原状态：${rawStatus}）` : `自动收集自 docs/需求/${file}`, 400),
        source: 'automation',
        sourceKey: `bootstrap:rq:${rqId}`,
      })
    }
  }
  return found
}

function collectChecklistFiles(projectPath) {
  const candidates = [
    'TODO.md',
    'ROADMAP.md',
    join('docs', 'TODO.md'),
    join('docs', 'ROADMAP.md'),
  ]
  const items = []
  for (const rel of candidates) {
    if (items.length >= MAX_TODOS) break
    const full = join(projectPath, rel)
    const text = readTextSafe(full, 64 * 1024)
    if (!text) continue
    const lines = text.split(/\r?\n/)
    let inCode = false
    for (const line of lines) {
      if (items.length >= MAX_TODOS) break
      if (/^\s*```/.test(line)) { inCode = !inCode; continue }
      if (inCode) continue
      const m = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.+)$/)
      if (!m) continue
      const done = m[1].toLowerCase() === 'x'
      const title = stripMdInline(m[2])
      if (!title || title.length < 3 || isSensitiveLine(title)) continue
      const slug = title.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
      if (!slug) continue
      items.push({
        stage: 'project',
        kind: /fix|bug|修复|报错|异常/i.test(title) ? 'bug' : 'upgrade',
        priority: 'medium',
        title: cleanStr(title, 240),
        summary: `自动收集自 ${rel.replace(/\\/g, '/')}`,
        status: done ? 'done' : 'open',
        weight: 1,
        estimateH: 0,
        actualH: 0,
        source: 'automation',
        sourceKey: `bootstrap:todo:${rel.replace(/\\/g, '/')}:${slug}`,
      })
    }
  }
  return items
}

export function scanProjectBootstrap(projectEntry) {
  const p = projectEntry.path
  if (!existsSync(p)) {
    return { phase: '', phaseEta: '', goals: [], items: [], sources: [] }
  }
  const phase = collectPackagePhase(p)
  const goals = collectRequirements(p)
  const todoItems = collectChecklistFiles(p)
  const items = [...todoItems]
  const sources = []
  if (phase) sources.push('package.json')
  if (goals.length > 0) sources.push('docs/需求/RQ-*.md')
  if (todoItems.length > 0) sources.push('TODO/ROADMAP.md')
  return { phase, phaseEta: '', goals, items, sources }
}

/**
 * 对单个项目执行幂等收集。
 * - onlyIfMissing=true（默认用于首次自动初始化）：已存在 progress.json 时直接跳过，绝不打扰人工编辑。
 * - onlyIfMissing=false（用于人工点「收集目录进度」）：走 applySyncImport，绝不覆盖 userEdited 或复活 done/deleted/rejected/dropped。
 */
export function bootstrapProject(projectEntry, { onlyIfMissing = true } = {}) {
  const loaded = readProgressDoc(projectEntry)
  if (onlyIfMissing && loaded.exists) {
    return {
      project: projectEntry.name,
      skippedExisting: true,
      changed: false,
      sources: [],
      stats: { goalsCreated: 0, goalsUpdated: 0, goalsSkipped: 0, itemsCreated: 0, itemsUpdated: 0, itemsSkipped: 0 },
      filePath: loaded.filePath,
    }
  }
  const candidate = scanProjectBootstrap(projectEntry)
  const baseDoc = loaded.exists ? loaded.doc : emptyDoc(projectEntry.name)
  const res = applySyncImport(baseDoc, candidate)
  const shouldWrite = res.changed || !loaded.exists
  if (shouldWrite) {
    saveProgressDoc(projectEntry, res.doc)
  }
  return {
    project: projectEntry.name,
    skippedExisting: false,
    changed: shouldWrite,
    sources: candidate.sources,
    stats: res.stats,
    filePath: loaded.filePath,
  }
}

export function bootstrapAllMissing(projects) {
  const results = []
  for (const entry of projects) {
    try {
      if (!existsSync(entry.path)) continue
      const r = bootstrapProject(entry, { onlyIfMissing: true })
      if (!r.skippedExisting) results.push(r)
    } catch {
      // 单个目录扫描失败绝不影响插件启动
    }
  }
  return results
}
