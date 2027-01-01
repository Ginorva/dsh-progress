// store.js — dsh-progress 数据契约、原子写、进度统计、子项目探测与幂等同步引擎。
//
// 存储约定：
//   <项目目录>/.dsh-progress/progress.json
//
// 安全与幂等不变量：
//   1. 所有写入走临时文件 + .bak 备份 + rename 原子替换。
//   2. 软删（deleted）/ 放弃（dropped）/ 完成（done）保留 sourceKey 墓碑，
//      sync-import 永远不会覆盖 userEdited=true 或复活已完成/已放弃/已删除条目。
//   3. 拒绝将常见密钥/私钥明文写入 progress.json。

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { randomBytes } from 'node:crypto'
import { basename, dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'

export const SCHEMA_VERSION = 1
export const PROGRESS_DIR = '.dsh-progress'
export const PROGRESS_FILE = 'progress.json'
export const DEFAULT_PROJECTS_FILE = join(homedir(), '.dsh', 'dsh-progress', 'projects.json')

export const GOAL_CATEGORIES = ['goal', 'asset', 'decision', 'todo']
export const GOAL_STATUSES = ['active', 'done', 'deleted']
export const ITEM_KINDS = ['bug', 'upgrade', 'idea']
export const ITEM_PRIORITIES = ['high', 'medium', 'low']
export const PROJECT_ITEM_STATUSES = ['open', 'doing', 'done', 'dropped', 'deleted']
export const SOURCES = ['manual', 'agent', 'automation']

const GOAL_PROTECTED_STATUSES = new Set(['done', 'deleted'])
const ITEM_PROTECTED_STATUSES = new Set(['done', 'dropped', 'deleted'])
const SECRET_PATTERNS = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\bglpat-[A-Za-z0-9_-]{16,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /(?:api[_-]?key|secret|password|token)\s*[:=]\s*\S{8,}/i,
]

export function formatIsoLocal(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  const tzMin = -date.getTimezoneOffset()
  const sign = tzMin >= 0 ? '+' : '-'
  const abs = Math.abs(tzMin)
  const hh = p(Math.floor(abs / 60))
  const mm = p(abs % 60)
  return (
    `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}` +
    `T${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}${sign}${hh}:${mm}`
  )
}

export function cleanStr(v, max = 2000) {
  return String(v ?? '').trim().slice(0, max)
}

export function isValidDateStr(v) {
  const s = cleanStr(v, 32)
  if (!s) return true
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!m) return false
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false
  const dt = new Date(Date.UTC(y, mo - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d
}

function cleanDate(v) {
  const s = cleanStr(v, 32)
  if (!s) return ''
  return isValidDateStr(s) ? s : ''
}

function validateDateInput(v, fieldName = 'eta') {
  const s = cleanStr(v, 32)
  if (!s) return ''
  if (!isValidDateStr(s)) {
    throw new Error(`字段 "${fieldName}" 日期格式无效，请使用 YYYY-MM-DD（收到：${s}）`)
  }
  return s
}

function round2(n) {
  return Math.round(n * 100) / 100
}

function round1(n) {
  return Math.round(n * 10) / 10
}

function nonNegNum(v, fallback = 0) {
  const n = Number(v)
  if (!Number.isFinite(n) || n < 0) return fallback
  return round2(n)
}

function posNum(v, fallback = 1) {
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return round2(n)
}

export function isSensitiveText(text) {
  const s = String(text ?? '')
  for (const re of SECRET_PATTERNS) {
    if (re.test(s)) return true
  }
  return false
}

export function assertNoSecret(text, fieldName) {
  if (isSensitiveText(text)) {
    throw new Error(`安全校验拒绝写入：字段 "${fieldName}" 疑似包含明文密钥或私钥`)
  }
}

export function assertGoalSafe(goal) {
  assertNoSecret(goal.title, 'title')
  assertNoSecret(goal.note, 'note')
  assertNoSecret(goal.sourceKey, 'sourceKey')
}

export function assertItemSafe(item) {
  assertNoSecret(item.title, 'title')
  assertNoSecret(item.summary, 'summary')
  assertNoSecret(item.promptText, 'promptText')
  assertNoSecret(item.sourceKey, 'sourceKey')
}

export function ensurePromptCompleteRule(promptText, itemId, projectName = '') {
  const custom = cleanStr(promptText, 8000)
  if (!custom) return ''
  if (/progress_complete\b/.test(custom)) return custom
  const idPart = cleanStr(itemId, 80)
  const projPart = cleanStr(projectName, 80)
  const rule = projPart
    ? `完成后请调用 progress_complete（id: "${idPart}", project: "${projPart}"）标记完成。`
    : `完成后请调用 progress_complete（id: "${idPart}"）标记完成。`
  const maxBase = Math.max(0, 8000 - rule.length - 2)
  return `${custom.slice(0, maxBase).trimEnd()}\n\n${rule}`
}

export function setProjectPhase(doc, { phase, phaseEta } = {}) {
  const now = formatIsoLocal()
  const next = normalizeDoc(doc, doc?.project || '')
  if (phase !== undefined) {
    if (typeof phase !== 'string') throw new Error('phase 必须是字符串')
    const cleaned = cleanStr(phase, 120)
    assertNoSecret(cleaned, 'phase')
    next.phase = cleaned
  }
  if (phaseEta !== undefined) {
    if (typeof phaseEta !== 'string') throw new Error('phaseEta 必须是字符串')
    const validated = validateDateInput(phaseEta, 'phaseEta')
    assertNoSecret(validated, 'phaseEta')
    next.phaseEta = validated
  }
  next.updatedAt = now
  return next
}

export function generateId(prefix = 'x') {
  return `${prefix}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`
}

export function progressFilePath(projectPath) {
  return join(resolve(projectPath), PROGRESS_DIR, PROGRESS_FILE)
}

export function emptyDoc(projectName, now = formatIsoLocal()) {
  return {
    schema: SCHEMA_VERSION,
    project: cleanStr(projectName, 80),
    phase: '',
    phaseEta: '',
    updatedAt: now,
    goals: [],
    items: [],
  }
}

export function normalizeGoal(raw, fallbackNow = formatIsoLocal()) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const category = GOAL_CATEGORIES.includes(src.category) ? src.category : 'goal'
  const status = GOAL_STATUSES.includes(src.status) ? src.status : 'active'
  const source = SOURCES.includes(src.source) ? src.source : 'manual'
  const doneAt = status === 'done' ? (cleanStr(src.doneAt, 64) || fallbackNow) : ''
  return {
    id: cleanStr(src.id, 80) || generateId('g'),
    category,
    title: cleanStr(src.title, 300),
    status,
    weight: posNum(src.weight, 1),
    eta: cleanDate(src.eta),
    note: cleanStr(src.note, 2000),
    source,
    sourceKey: cleanStr(src.sourceKey, 200),
    userEdited: Boolean(src.userEdited),
    createdAt: cleanStr(src.createdAt, 64) || '',
    doneAt,
  }
}

export function normalizeItem(raw, fallbackNow = formatIsoLocal()) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const kind = ITEM_KINDS.includes(src.kind) ? src.kind : 'upgrade'
  const priority = ITEM_PRIORITIES.includes(src.priority) ? src.priority : 'medium'
  const status = PROJECT_ITEM_STATUSES.includes(src.status) ? src.status : 'open'
  const source = SOURCES.includes(src.source) ? src.source : 'manual'
  const doneAt = status === 'done' ? (cleanStr(src.doneAt, 64) || fallbackNow) : ''
  return {
    id: cleanStr(src.id, 80) || generateId('i'),
    kind,
    priority,
    title: cleanStr(src.title, 300),
    summary: cleanStr(src.summary, 4000),
    status,
    weight: posNum(src.weight, 1),
    estimateH: nonNegNum(src.estimateH, 0),
    actualH: nonNegNum(src.actualH, 0),
    eta: cleanDate(src.eta),
    promptText: cleanStr(src.promptText, 8000),
    source,
    sourceKey: cleanStr(src.sourceKey, 200),
    userEdited: Boolean(src.userEdited),
    createdAt: cleanStr(src.createdAt, 64) || '',
    updatedAt: cleanStr(src.updatedAt, 64) || fallbackNow,
    doneAt,
  }
}

export function normalizeDoc(raw, fallbackProject = '') {
  const now = formatIsoLocal()
  if (!raw || typeof raw !== 'object') return emptyDoc(fallbackProject, now)
  return {
    schema: SCHEMA_VERSION,
    project: cleanStr(raw.project || fallbackProject, 80),
    phase: cleanStr(raw.phase, 120),
    phaseEta: cleanDate(raw.phaseEta),
    updatedAt: cleanStr(raw.updatedAt, 64) || now,
    goals: Array.isArray(raw.goals) ? raw.goals.map((g) => normalizeGoal(g, now)).filter((g) => g.title) : [],
    items: Array.isArray(raw.items) ? raw.items.map((i) => normalizeItem(i, now)).filter((i) => i.title) : [],
  }
}

export function normalizePathKey(p) {
  const r = resolve(String(p ?? '')).replace(/\\/g, '/').replace(/\/+$/, '')
  return process.platform === 'win32' ? r.toLowerCase() : r
}

export function findProjectByPath(projects, targetPath) {
  if (!targetPath || typeof targetPath !== 'string') return null
  const key = normalizePathKey(targetPath)
  if (!key) return null
  const exact = projects.find((p) => normalizePathKey(p.path) === key)
  if (exact) return exact
  const matches = projects
    .filter((p) => {
      const pk = normalizePathKey(p.path)
      return pk && key.startsWith(pk + '/')
    })
    .sort((a, b) => normalizePathKey(b.path).length - normalizePathKey(a.path).length)
  return matches[0] || null
}

export function loadRootsConfig(rootsFilePath) {
  if (!existsSync(rootsFilePath)) {
    return { projects: [], exists: false, error: '' }
  }
  try {
    const raw = JSON.parse(readFileSync(rootsFilePath, 'utf-8').replace(/^\uFEFF/, ''))
    const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.projects) ? raw.projects : null)
    if (!list) {
      return { projects: [], exists: true, error: 'projects.json 顶层格式无效（应为含 projects 数组的对象或数组）' }
    }
    const out = []
    const seen = new Set()
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue
      const name = cleanStr(entry.name, 80)
      const path = cleanStr(entry.path, 500)
      if (!name || !path) continue
      const key = name.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      out.push({
        name,
        path: resolve(path),
      })
    }
    return { projects: out, exists: true, error: '' }
  } catch (err) {
    return {
      projects: [],
      exists: true,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

export function readRootsConfig(rootsFilePath) {
  return loadRootsConfig(rootsFilePath).projects
}

function atomicWriteJson(filePath, data) {
  const dir = dirname(filePath)
  mkdirSync(dir, { recursive: true })
  const tmpPath = `${filePath}.tmp.${process.pid}.${randomBytes(3).toString('hex')}`
  const content = JSON.stringify(data, null, 2) + '\n'
  writeFileSync(tmpPath, content, 'utf-8')
  try {
    if (existsSync(filePath)) {
      try {
        copyFileSync(filePath, `${filePath}.bak`)
      } catch {
        // backup best-effort
      }
    }
    let lastErr = null
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        renameSync(tmpPath, filePath)
        lastErr = null
        break
      } catch (err) {
        lastErr = err
        const code = err && err.code
        if (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') {
          sleepSync(15 * (attempt + 1))
          continue
        }
        throw err
      }
    }
    if (lastErr) throw lastErr
  } catch (err) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath)
    } catch {
      // ignore cleanup error
    }
    throw err
  }
}

export function saveRootsConfig(rootsFilePath, projects) {
  const clean = (Array.isArray(projects) ? projects : []).map((p) => ({
    name: cleanStr(p.name, 80),
    path: resolve(cleanStr(p.path, 500)),
  })).filter((p) => p.name && p.path)
  atomicWriteJson(rootsFilePath, { projects: clean })
  return clean
}

export function readDshWorkspaceDirs(workspaceFilePath = join(homedir(), '.dsh', 'storages', 'workspace.json')) {
  try {
    if (!existsSync(workspaceFilePath)) return []
    const raw = JSON.parse(readFileSync(workspaceFilePath, 'utf-8').replace(/^\uFEFF/, ''))
    const workspaces = raw?.tables?.workspaces
    const environments = raw?.tables?.environments
    if (!workspaces || typeof workspaces !== 'object' || !environments || typeof environments !== 'object') {
      return []
    }
    const out = []
    const seen = new Set()
    for (const ws of Object.values(workspaces)) {
      if (!ws || typeof ws !== 'object') continue
      const env = environments[ws.defaultEnvironmentId]
      const resources = Array.isArray(env?.resources) ? env.resources : []
      for (const r of resources) {
        if (!r || r.kind !== 'dir' || typeof r.path !== 'string' || !r.path.trim()) continue
        const abs = resolve(r.path.trim())
        const key = normalizePathKey(abs)
        if (seen.has(key)) continue
        seen.add(key)
        out.push({
          name: cleanStr(ws.title || basename(abs), 80) || basename(abs),
          path: abs,
          source: 'workspace',
        })
      }
    }
    return out
  } catch {
    return []
  }
}

export function uniqueProjectName(projects, desiredName, projectPath) {
  const base = cleanStr(desiredName || basename(projectPath), 72) || 'project'
  const used = new Set(projects.map((p) => p.name.toLowerCase()))
  if (!used.has(base.toLowerCase())) return base
  for (let i = 2; i < 100; i += 1) {
    const candidate = `${base}-${i}`
    if (!used.has(candidate.toLowerCase())) return candidate
  }
  return `${base}-${randomBytes(2).toString('hex')}`
}

export function registerProjectEntry(projects, { path, name }) {
  const abs = resolve(cleanStr(path, 500))
  if (!abs) throw new Error('path 不能为空')
  const key = normalizePathKey(abs)
  const list = projects.map((p) => ({ ...p }))
  const idx = list.findIndex((p) => normalizePathKey(p.path) === key)
  if (idx >= 0) {
    const cur = list[idx]
    const updated = {
      ...cur,
      ...(typeof name === 'string' && name.trim() ? { name: cleanStr(name, 80) } : {}),
    }
    list[idx] = updated
    return { projects: list, entry: updated, created: false }
  }
  const entry = {
    name: uniqueProjectName(list, name, abs),
    path: abs,
  }
  list.push(entry)
  return { projects: list, entry, created: true }
}

export function removeProjectEntry(projects, path) {
  const key = normalizePathKey(path)
  const list = projects.filter((p) => normalizePathKey(p.path) !== key)
  return { projects: list, removed: list.length !== projects.length }
}

const SKIP_CHILD_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'out',
  'target',
  '__pycache__',
  '_archive',
  'docs',
  'scripts',
  'tmp',
  'temp',
  'logs',
  'coverage',
  'msedgedriver',
])

const PROJECT_MARKERS = [
  'package.json',
  'Cargo.toml',
  'pyproject.toml',
  'go.mod',
  'pom.xml',
  'build.gradle',
]

function looksLikeProjectDir(dirPath, configuredByKey) {
  if (configuredByKey.has(normalizePathKey(dirPath))) return true
  if (existsSync(progressFilePath(dirPath))) return true
  for (const m of PROJECT_MARKERS) {
    if (existsSync(join(dirPath, m))) return true
  }
  if (existsSync(join(dirPath, 'docs', '需求')) || existsSync(join(dirPath, 'docs', '变更台账.md'))) {
    return true
  }
  return false
}

function summarizeProgressEntry(name, path) {
  const existsDir = existsSync(path)
  const filePath = progressFilePath(path)
  const hasProgressJson = existsSync(filePath)
  let phase = ''
  let phaseEta = ''
  let loadError = ''
  let metrics = {
    percent: 0,
    doneCount: 0,
    totalCount: 0,
    doneWeight: 0,
    totalWeight: 0,
    goalsDone: 0,
    goalsTotal: 0,
    open: 0,
    doing: 0,
    done: 0,
    bugOpen: 0,
    ideaOpen: 0,
    remainingHours: 0,
    hasEstimate: false,
  }
  if (hasProgressJson) {
    try {
      const loaded = readProgressDoc({ name, path })
      phase = loaded.doc.phase
      phaseEta = loaded.doc.phaseEta
      metrics = computeMetrics(loaded.doc)
    } catch (err) {
      loadError = err instanceof Error ? err.message : String(err)
    }
  }
  return { existsDir, hasProgressJson, phase, phaseEta, loadError, metrics }
}

export function detectChildProjects(parentDir, configuredProjects = []) {
  if (!parentDir || !existsSync(parentDir)) return []
  const configuredByKey = new Map(configuredProjects.map((p) => [normalizePathKey(p.path), p]))
  let entries = []
  try {
    entries = readdirSync(parentDir, { withFileTypes: true })
  } catch {
    return []
  }
  const children = []
  for (const dirent of entries) {
    if (!dirent.isDirectory()) continue
    const dName = dirent.name
    if (dName.startsWith('.') || SKIP_CHILD_DIRS.has(dName)) continue
    const childPath = resolve(join(parentDir, dName))
    const key = normalizePathKey(childPath)
    if (!looksLikeProjectDir(childPath, configuredByKey)) continue
    const reg = configuredByKey.get(key) || null
    const displayName = reg ? reg.name : dName
    const s = summarizeProgressEntry(displayName, childPath)
    const metrics = s.metrics
    children.push({
      name: displayName,
      dirName: dName,
      path: childPath,
      configured: Boolean(reg),
      hasProgressJson: s.hasProgressJson,
      loadError: s.loadError,
      phase: s.phase,
      phaseEta: s.phaseEta,
      percent: metrics.percent,
      doneWeight: metrics.doneWeight,
      totalWeight: metrics.totalWeight,
      goalsDone: metrics.goalsDone,
      goalsTotal: metrics.goalsTotal,
      doneCount: (metrics.goalsDone ?? 0) + (metrics.done ?? 0),
      totalCount: (metrics.goalsTotal ?? 0) + (metrics.total ?? 0),
      open: metrics.open,
      doing: metrics.doing,
      done: metrics.done,
      bugOpen: metrics.bugOpen,
      ideaOpen: metrics.ideaOpen,
      remainingHours: metrics.remainingHours,
      hasEstimate: Boolean(metrics.hasEstimate),
    })
  }
  return children.sort((a, b) => {
    if (a.hasProgressJson !== b.hasProgressJson) return a.hasProgressJson ? -1 : 1
    if (a.configured !== b.configured) return a.configured ? -1 : 1
    return a.name.localeCompare(b.name, 'zh-CN')
  })
}

export function aggregateChildMetrics(children) {
  let doneWeight = 0
  let totalWeight = 0
  let goalsDone = 0
  let goalsTotal = 0
  let open = 0
  let doing = 0
  let done = 0
  let bugOpen = 0
  let ideaOpen = 0
  let remainingHours = 0
  let hasEstimate = false
  let initializedCount = 0
  for (const c of Array.isArray(children) ? children : []) {
    if (!c.hasProgressJson) continue
    initializedCount += 1
    doneWeight += Number(c.doneWeight || 0)
    totalWeight += Number(c.totalWeight || 0)
    goalsDone += Number(c.goalsDone || 0)
    goalsTotal += Number(c.goalsTotal || 0)
    open += Number(c.open || 0)
    doing += Number(c.doing || 0)
    done += Number(c.done || 0)
    bugOpen += Number(c.bugOpen || 0)
    ideaOpen += Number(c.ideaOpen || 0)
    if (c.hasEstimate || Number(c.remainingHours || 0) > 0) {
      hasEstimate = true
      remainingHours += Number(c.remainingHours || 0)
    }
  }
  return {
    childCount: Array.isArray(children) ? children.length : 0,
    initializedCount,
    percent: (goalsTotal + open + doing + done) > 0
      ? round1(((goalsDone + done) / (goalsTotal + open + doing + done)) * 100)
      : 0,
    doneWeight: round2(doneWeight),
    totalWeight: round2(totalWeight),
    goalsDone,
    goalsTotal,
    open,
    doing,
    done,
    bugOpen,
    ideaOpen,
    remainingHours: round2(remainingHours),
    hasEstimate,
  }
}

export function buildCatalog(configuredProjects, discoveredDirs = [], currentCwd = '') {
  const curKey = currentCwd ? normalizePathKey(currentCwd) : ''
  const matchedCur = currentCwd ? findProjectByPath(configuredProjects, currentCwd) : null
  const matchedCurKey = matchedCur ? normalizePathKey(matchedCur.path) : ''
  const byKey = new Map()

  for (const p of configuredProjects) {
    const key = normalizePathKey(p.path)
    const s = summarizeProgressEntry(p.name, p.path)
    const m = s.metrics
    byKey.set(key, {
      name: p.name,
      path: p.path,
      source: 'configured',
      configured: true,
      existsDir: s.existsDir,
      hasProgressJson: s.hasProgressJson,
      loadError: s.loadError,
      isCurrent: Boolean((curKey && key === curKey) || (matchedCurKey && key === matchedCurKey)),
      phase: s.phase,
      phaseEta: s.phaseEta,
      percent: m.percent,
      bugOpen: m.bugOpen,
      ideaOpen: m.ideaOpen,
      remainingHours: m.remainingHours,
      hasEstimate: Boolean(m.hasEstimate),
      goalsDone: m.goalsDone,
      goalsTotal: m.goalsTotal,
      doneCount: m.doneCount,
      totalCount: m.totalCount,
    })
  }

  const extras = [...discoveredDirs]
  if (currentCwd && !matchedCur) {
    extras.push({ name: basename(resolve(currentCwd)), path: resolve(currentCwd), source: 'session' })
  }

  for (const d of extras) {
    if (!d || !d.path) continue
    const abs = resolve(d.path)
    const key = normalizePathKey(abs)
    if (byKey.has(key)) continue
    const displayName = cleanStr(d.name || basename(abs), 80) || basename(abs)
    const s = summarizeProgressEntry(displayName, abs)
    const m = s.metrics
    byKey.set(key, {
      name: displayName,
      path: abs,
      source: d.source || 'workspace',
      configured: false,
      existsDir: s.existsDir,
      hasProgressJson: s.hasProgressJson,
      loadError: s.loadError,
      isCurrent: Boolean(curKey && key === curKey),
      phase: s.phase,
      phaseEta: s.phaseEta,
      percent: m.percent,
      bugOpen: m.bugOpen,
      ideaOpen: m.ideaOpen,
      remainingHours: m.remainingHours,
      hasEstimate: Boolean(m.hasEstimate),
      goalsDone: m.goalsDone,
      goalsTotal: m.goalsTotal,
      doneCount: m.doneCount,
      totalCount: m.totalCount,
    })
  }

  return [...byKey.values()].sort((a, b) => {
    if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1
    if (a.configured !== b.configured) return a.configured ? -1 : 1
    return a.name.localeCompare(b.name, 'zh-CN')
  })
}

export function readProgressDoc(projectEntry) {
  const filePath = progressFilePath(projectEntry.path)
  if (!existsSync(filePath)) {
    return {
      exists: false,
      filePath,
      doc: emptyDoc(projectEntry.name),
    }
  }
  const text = readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '')
  const parsed = JSON.parse(text)
  return {
    exists: true,
    filePath,
    doc: normalizeDoc(parsed, projectEntry.name),
  }
}

function sleepSync(ms) {
  try {
    const sab = new SharedArrayBuffer(4)
    Atomics.wait(new Int32Array(sab), 0, 0, ms)
  } catch {
    // ignore environments without SharedArrayBuffer
  }
}

export function writeProgressFile(filePath, doc) {
  const normalized = normalizeDoc(doc, doc?.project || '')
  normalized.updatedAt = formatIsoLocal()
  atomicWriteJson(filePath, normalized)
  return normalized
}

export function saveProgressDoc(projectEntry, doc) {
  const filePath = progressFilePath(projectEntry.path)
  const saved = writeProgressFile(filePath, { ...doc, project: projectEntry.name })
  return { filePath, doc: saved }
}

export function computeMetrics(doc) {
  const goals = Array.isArray(doc?.goals) ? doc.goals : []
  const items = Array.isArray(doc?.items) ? doc.items : []

  let goalsActive = 0
  let goalsDone = 0
  let goalDoneWeight = 0
  let goalTotalWeight = 0
  for (const g of goals) {
    if (g.status === 'deleted') continue
    const w = posNum(g.weight, 1)
    goalTotalWeight += w
    if (g.status === 'done') {
      goalsDone += 1
      goalDoneWeight += w
    } else {
      goalsActive += 1
    }
  }

  let open = 0
  let doing = 0
  let done = 0
  let dropped = 0
  let bugOpen = 0
  let upgradeOpen = 0
  let ideaOpen = 0
  let itemDoneWeight = 0
  let itemTotalWeight = 0
  let remainingHours = 0
  let estimateHours = 0
  let actualHours = 0
  let estimatedItemCount = 0

  for (const it of items) {
    if (it.status === 'deleted') continue
    const est = nonNegNum(it.estimateH, 0)
    const act = nonNegNum(it.actualH, 0)
    actualHours += act
    if (it.status === 'dropped') {
      dropped += 1
      continue
    }
    // 待评估灵感（idea）不计入承诺任务完成率分母、权重与工时，避免挖掘报告稀释进度条；
    // 拍板实施后改为 upgrade / bug 即可自动纳入完成率。
    if (it.kind === 'idea') {
      if (it.status !== 'done') ideaOpen += 1
      continue
    }
    const w = posNum(it.weight, 1)
    itemTotalWeight += w
    estimateHours += est
    if (est > 0) estimatedItemCount += 1
    if (it.status === 'done') {
      done += 1
      itemDoneWeight += w
    } else {
      if (it.status === 'doing') doing += 1
      else open += 1
      if (it.kind === 'bug') bugOpen += 1
      else if (it.kind === 'upgrade') upgradeOpen += 1
      if (est > 0) remainingHours += Math.max(0, est - act)
    }
  }

  const goalsTotal = goalsActive + goalsDone
  const total = open + doing + done
  const doneCount = goalsDone + done
  const totalCount = goalsTotal + total
  const doneWeight = round2(goalDoneWeight + itemDoneWeight)
  const totalWeight = round2(goalTotalWeight + itemTotalWeight)
  const goalPercent = goalsTotal > 0 ? round1((goalsDone / goalsTotal) * 100) : 0
  const itemPercent = total > 0 ? round1((done / total) * 100) : 0
  const percent = totalCount > 0 ? round1((doneCount / totalCount) * 100) : 0

  return {
    percent,
    doneCount,
    totalCount,
    doneWeight,
    totalWeight,
    goalPercent,
    goalDoneWeight: round2(goalDoneWeight),
    goalTotalWeight: round2(goalTotalWeight),
    itemPercent,
    itemDoneWeight: round2(itemDoneWeight),
    itemTotalWeight: round2(itemTotalWeight),
    goalsActive,
    goalsDone,
    goalsTotal,
    open,
    doing,
    done,
    dropped,
    total,
    bugOpen,
    upgradeOpen,
    ideaOpen,
    remainingHours: round2(remainingHours),
    estimateHours: round2(estimateHours),
    actualHours: round2(actualHours),
    estimatedItemCount,
    hasEstimate: estimatedItemCount > 0,
  }
}

export function createOrUpdateGoal(doc, input, { fromAutomation = false } = {}) {
  const now = formatIsoLocal()
  const next = normalizeDoc(doc, doc?.project || '')
  const sourceKey = cleanStr(input.sourceKey, 200)
  const reqId = cleanStr(input.id, 80)

  let idx = -1
  if (reqId) idx = next.goals.findIndex((g) => g.id === reqId)
  if (idx < 0 && sourceKey) idx = next.goals.findIndex((g) => g.sourceKey && g.sourceKey === sourceKey)

  if (idx >= 0) {
    const existing = next.goals[idx]
    if (fromAutomation && (existing.userEdited || GOAL_PROTECTED_STATUSES.has(existing.status))) {
      return { doc: next, goal: existing, action: 'skipped' }
    }
    let status = existing.status
    if (input.status !== undefined) {
      if (!GOAL_STATUSES.includes(input.status)) {
        if (fromAutomation) status = existing.status
        else throw new Error(`不支持的目标状态 "${input.status}"（可选：${GOAL_STATUSES.join(' / ')}）`)
      } else {
        status = input.status
      }
    }
    const eta = input.eta !== undefined
      ? (fromAutomation ? cleanDate(input.eta) : validateDateInput(input.eta, 'eta'))
      : existing.eta
    const updated = normalizeGoal({
      ...existing,
      ...(input.category !== undefined ? { category: input.category } : {}),
      ...(input.title !== undefined && cleanStr(input.title, 300) ? { title: input.title } : {}),
      ...(input.weight !== undefined ? { weight: input.weight } : {}),
      eta,
      ...(input.note !== undefined ? { note: input.note } : {}),
      ...(sourceKey ? { sourceKey } : {}),
      ...(fromAutomation ? {} : {
        source: SOURCES.includes(input.source) ? input.source : existing.source,
        userEdited: input.userEdited !== undefined ? Boolean(input.userEdited) : true,
      }),
      status,
      doneAt: status === 'done' ? (existing.doneAt || now) : '',
    }, now)
    assertGoalSafe(updated)
    if (fromAutomation) {
      const same =
        existing.category === updated.category &&
        existing.title === updated.title &&
        existing.weight === updated.weight &&
        existing.eta === updated.eta &&
        existing.note === updated.note &&
        existing.sourceKey === updated.sourceKey
      if (same) return { doc: next, goal: existing, action: 'skipped' }
    }
    next.goals[idx] = updated
    next.updatedAt = now
    return { doc: next, goal: updated, action: 'updated' }
  }

  const title = cleanStr(input.title, 300)
  if (!title) throw new Error('goal title 不能为空')
  if (input.status !== undefined && !GOAL_STATUSES.includes(input.status)) {
    if (!fromAutomation) throw new Error(`不支持的目标状态 "${input.status}"（可选：${GOAL_STATUSES.join(' / ')}）`)
  }
  const eta = input.eta !== undefined
    ? (fromAutomation ? cleanDate(input.eta) : validateDateInput(input.eta, 'eta'))
    : ''
  const created = normalizeGoal({
    id: reqId || generateId('g'),
    category: input.category || 'goal',
    title,
    status: GOAL_STATUSES.includes(input.status) ? input.status : 'active',
    weight: input.weight ?? 1,
    eta,
    note: input.note || '',
    source: fromAutomation ? (SOURCES.includes(input.source) ? input.source : 'automation') : (SOURCES.includes(input.source) ? input.source : 'manual'),
    sourceKey,
    userEdited: fromAutomation ? false : (input.userEdited !== undefined ? Boolean(input.userEdited) : true),
    createdAt: now,
    doneAt: input.status === 'done' ? now : '',
  }, now)
  assertGoalSafe(created)
  next.goals.push(created)
  next.updatedAt = now
  return { doc: next, goal: created, action: 'created' }
}

export function patchGoalById(doc, goalId, patch) {
  const now = formatIsoLocal()
  const next = normalizeDoc(doc, doc?.project || '')
  const idx = next.goals.findIndex((g) => g.id === goalId)
  if (idx < 0) return null
  const existing = next.goals[idx]
  let status = existing.status
  if (patch.status !== undefined) {
    if (!GOAL_STATUSES.includes(patch.status)) {
      throw new Error(`不支持的目标状态 "${patch.status}"（可选：${GOAL_STATUSES.join(' / ')}）`)
    }
    status = patch.status
  }
  let title = existing.title
  if (patch.title !== undefined) {
    const cleaned = cleanStr(patch.title, 300)
    if (!cleaned) throw new Error('goal title 不能为空')
    title = cleaned
  }
  const eta = patch.eta !== undefined ? validateDateInput(patch.eta, 'eta') : existing.eta
  const updated = normalizeGoal({
    ...existing,
    ...(patch.category !== undefined ? { category: patch.category } : {}),
    title,
    ...(patch.weight !== undefined ? { weight: patch.weight } : {}),
    eta,
    ...(patch.note !== undefined ? { note: patch.note } : {}),
    status,
    userEdited: patch.userEdited !== undefined ? Boolean(patch.userEdited) : true,
    doneAt: status === 'done' ? (existing.doneAt || now) : '',
  }, now)
  assertGoalSafe(updated)
  next.goals[idx] = updated
  next.updatedAt = now
  return { doc: next, goal: updated }
}

export function createOrUpdateItem(doc, input, { fromAutomation = false } = {}) {
  const now = formatIsoLocal()
  const next = normalizeDoc(doc, doc?.project || '')
  const sourceKey = cleanStr(input.sourceKey, 200)
  const reqId = cleanStr(input.id, 80)

  let idx = -1
  if (reqId) idx = next.items.findIndex((i) => i.id === reqId)
  if (idx < 0 && sourceKey) idx = next.items.findIndex((i) => i.sourceKey && i.sourceKey === sourceKey)

  if (idx >= 0) {
    const existing = next.items[idx]
    if (fromAutomation && (existing.userEdited || ITEM_PROTECTED_STATUSES.has(existing.status))) {
      return { doc: next, item: existing, action: 'skipped' }
    }
    const status = (!fromAutomation && input.status !== undefined && PROJECT_ITEM_STATUSES.includes(input.status))
      ? input.status
      : existing.status
    if (!fromAutomation && input.status !== undefined && !PROJECT_ITEM_STATUSES.includes(input.status)) {
      throw new Error(`不支持的任务状态 "${input.status}"（可选：${PROJECT_ITEM_STATUSES.join(' / ')}）`)
    }
    const eta = input.eta !== undefined
      ? (fromAutomation ? cleanDate(input.eta) : validateDateInput(input.eta, 'eta'))
      : existing.eta
    const nextPrompt = ensurePromptCompleteRule(
      input.promptText !== undefined ? input.promptText : existing.promptText,
      existing.id,
      next.project,
    )
    const updated = normalizeItem({
      ...existing,
      ...(input.kind !== undefined && ITEM_KINDS.includes(input.kind) ? { kind: input.kind } : {}),
      ...(input.priority !== undefined && ITEM_PRIORITIES.includes(input.priority) ? { priority: input.priority } : {}),
      ...(input.title !== undefined && cleanStr(input.title, 300) ? { title: input.title } : {}),
      ...(input.summary !== undefined ? { summary: input.summary } : {}),
      ...(input.weight !== undefined ? { weight: input.weight } : {}),
      ...(input.estimateH !== undefined ? { estimateH: input.estimateH } : {}),
      ...(!fromAutomation && input.actualH !== undefined ? { actualH: input.actualH } : {}),
      eta,
      promptText: nextPrompt,
      ...(sourceKey ? { sourceKey } : {}),
      ...(fromAutomation ? {} : {
        source: SOURCES.includes(input.source) ? input.source : existing.source,
        userEdited: input.userEdited !== undefined ? Boolean(input.userEdited) : true,
      }),
      status,
      updatedAt: now,
      doneAt: status === 'done' ? (existing.doneAt || now) : '',
    }, now)
    assertItemSafe(updated)
    if (fromAutomation) {
      const same =
        existing.kind === updated.kind &&
        existing.priority === updated.priority &&
        existing.title === updated.title &&
        existing.summary === updated.summary &&
        existing.weight === updated.weight &&
        existing.estimateH === updated.estimateH &&
        existing.eta === updated.eta &&
        existing.promptText === updated.promptText &&
        existing.sourceKey === updated.sourceKey
      if (same) return { doc: next, item: existing, action: 'skipped' }
    }
    next.items[idx] = updated
    next.updatedAt = now
    return { doc: next, item: updated, action: 'updated' }
  }

  const title = cleanStr(input.title, 300)
  if (!title) throw new Error('item title 不能为空')
  if (!fromAutomation && input.status !== undefined && !PROJECT_ITEM_STATUSES.includes(input.status)) {
    throw new Error(`不支持的任务状态 "${input.status}"（可选：${PROJECT_ITEM_STATUSES.join(' / ')}）`)
  }
  const eta = input.eta !== undefined
    ? (fromAutomation ? cleanDate(input.eta) : validateDateInput(input.eta, 'eta'))
    : ''
  const status = PROJECT_ITEM_STATUSES.includes(input.status) ? input.status : 'open'
  const newId = reqId || generateId('i')
  const created = normalizeItem({
    id: newId,
    kind: input.kind || 'upgrade',
    priority: input.priority || 'medium',
    title,
    summary: input.summary || '',
    status,
    weight: input.weight ?? 1,
    estimateH: input.estimateH ?? 0,
    actualH: input.actualH ?? 0,
    eta,
    promptText: ensurePromptCompleteRule(input.promptText || '', newId, next.project),
    source: fromAutomation ? (SOURCES.includes(input.source) ? input.source : 'automation') : (SOURCES.includes(input.source) ? input.source : 'manual'),
    sourceKey,
    userEdited: fromAutomation ? false : (input.userEdited !== undefined ? Boolean(input.userEdited) : true),
    createdAt: now,
    updatedAt: now,
    doneAt: status === 'done' ? now : '',
  }, now)
  assertItemSafe(created)
  next.items.push(created)
  next.updatedAt = now
  return { doc: next, item: created, action: 'created' }
}

export function patchItemById(doc, itemId, patch) {
  const now = formatIsoLocal()
  const next = normalizeDoc(doc, doc?.project || '')
  const idx = next.items.findIndex((i) => i.id === itemId)
  if (idx < 0) return null
  const existing = next.items[idx]
  let status = existing.status
  if (patch.status !== undefined) {
    if (!PROJECT_ITEM_STATUSES.includes(patch.status)) {
      throw new Error(`不支持的状态 "${patch.status}"`)
    }
    status = patch.status
  }
  let title = existing.title
  if (patch.title !== undefined) {
    const cleaned = cleanStr(patch.title, 300)
    if (!cleaned) throw new Error('item title 不能为空')
    title = cleaned
  }
  const eta = patch.eta !== undefined ? validateDateInput(patch.eta, 'eta') : existing.eta
  const nextPrompt = patch.promptText !== undefined
    ? ensurePromptCompleteRule(patch.promptText, existing.id, next.project)
    : existing.promptText
  const updated = normalizeItem({
    ...existing,
    ...(patch.kind !== undefined && ITEM_KINDS.includes(patch.kind) ? { kind: patch.kind } : {}),
    ...(patch.priority !== undefined && ITEM_PRIORITIES.includes(patch.priority) ? { priority: patch.priority } : {}),
    title,
    ...(patch.summary !== undefined ? { summary: patch.summary } : {}),
    ...(patch.weight !== undefined ? { weight: patch.weight } : {}),
    ...(patch.estimateH !== undefined ? { estimateH: patch.estimateH } : {}),
    ...(patch.actualH !== undefined ? { actualH: patch.actualH } : {}),
    eta,
    promptText: nextPrompt,
    status,
    userEdited: patch.userEdited !== undefined ? Boolean(patch.userEdited) : true,
    updatedAt: now,
    doneAt: status === 'done' ? (existing.doneAt || now) : '',
  }, now)
  assertItemSafe(updated)
  next.items[idx] = updated
  next.updatedAt = now
  return { doc: next, item: updated }
}

export function applySyncImport(doc, payload, { skipInvalid = false } = {}) {
  let next = normalizeDoc(doc, doc?.project || '')
  const stats = {
    goalsCreated: 0,
    goalsUpdated: 0,
    goalsSkipped: 0,
    itemsCreated: 0,
    itemsUpdated: 0,
    itemsSkipped: 0,
  }
  const skippedDetails = []
  let changed = false
  if (payload && typeof payload.phase === 'string' && payload.phase.trim() && !next.phase) {
    const p = cleanStr(payload.phase, 120)
    assertNoSecret(p, 'phase')
    next.phase = p
    changed = true
  }
  if (payload && typeof payload.phaseEta === 'string' && payload.phaseEta.trim() && !next.phaseEta) {
    const eta = cleanDate(payload.phaseEta)
    assertNoSecret(eta, 'phaseEta')
    if (eta) {
      next.phaseEta = eta
      changed = true
    }
  }
  const goals = Array.isArray(payload?.goals) ? payload.goals : []
  for (const g of goals) {
    if (!g || typeof g !== 'object') {
      stats.goalsSkipped += 1
      if (skipInvalid) skippedDetails.push({ entity: 'goal', reason: 'invalid_object' })
      continue
    }
    let res
    try {
      res = createOrUpdateGoal(next, { ...g, source: g?.source || 'automation' }, { fromAutomation: true })
    } catch (err) {
      if (skipInvalid && !(err instanceof Error && err.message.includes('安全校验拒绝'))) {
        stats.goalsSkipped += 1
        skippedDetails.push({ entity: 'goal', sourceKey: cleanStr(g.sourceKey, 120), reason: err instanceof Error ? err.message : String(err) })
        continue
      }
      throw err
    }
    next = res.doc
    if (res.action === 'created') { stats.goalsCreated += 1; changed = true }
    else if (res.action === 'updated') { stats.goalsUpdated += 1; changed = true }
    else {
      stats.goalsSkipped += 1
      skippedDetails.push({ entity: 'goal', id: res.goal?.id || '', sourceKey: res.goal?.sourceKey || '', reason: 'protected_or_unchanged' })
    }
  }
  const items = Array.isArray(payload?.items) ? payload.items : []
  for (const it of items) {
    if (!it || typeof it !== 'object') {
      stats.itemsSkipped += 1
      if (skipInvalid) skippedDetails.push({ entity: 'item', reason: 'invalid_object' })
      continue
    }
    let res
    try {
      res = createOrUpdateItem(next, { ...it, source: it?.source || 'automation' }, { fromAutomation: true })
    } catch (err) {
      if (skipInvalid && !(err instanceof Error && err.message.includes('安全校验拒绝'))) {
        stats.itemsSkipped += 1
        skippedDetails.push({ entity: 'item', sourceKey: cleanStr(it.sourceKey, 120), reason: err instanceof Error ? err.message : String(err) })
        continue
      }
      throw err
    }
    next = res.doc
    if (res.action === 'created') { stats.itemsCreated += 1; changed = true }
    else if (res.action === 'updated') { stats.itemsUpdated += 1; changed = true }
    else {
      stats.itemsSkipped += 1
      skippedDetails.push({ entity: 'item', id: res.item?.id || '', sourceKey: res.item?.sourceKey || '', reason: 'protected_or_unchanged' })
    }
  }
  return { doc: next, stats, changed, skippedDetails }
}

export function findProjectEntry(projects, name) {
  const needle = cleanStr(name, 80).toLowerCase()
  if (!needle) return null
  return projects.find((p) => p.name.toLowerCase() === needle) || null
}

export function buildOverview(projects) {
  const now = formatIsoLocal()
  const projectSummaries = []
  const boardGoals = []
  const boardItems = []

  let totalGoalsActive = 0
  let totalGoalsDone = 0
  let totalOpen = 0
  let totalDoing = 0
  let totalDone = 0
  let totalBugOpen = 0
  let totalIdeaOpen = 0
  let totalRemainingHours = 0
  let totalHasEstimate = false
  let totalDoneWeight = 0
  let totalWeight = 0

  for (const entry of projects) {
    let loaded
    let loadError = ''
    try {
      loaded = readProgressDoc(entry)
    } catch (err) {
      loaded = { exists: false, filePath: progressFilePath(entry.path), doc: emptyDoc(entry.name, now) }
      loadError = err instanceof Error ? err.message : String(err)
    }
    const doc = loaded.doc
    const metrics = computeMetrics(doc)
    const visibleGoals = doc.goals.filter((g) => g.status !== 'deleted')
    const visibleItems = doc.items.filter((i) => i.status !== 'deleted')

    for (const g of visibleGoals) {
      boardGoals.push({
        id: g.id,
        project: entry.name,
        category: g.category,
        title: g.title,
        status: g.status,
        weight: g.weight,
        eta: g.eta,
        note: g.note,
        doneAt: g.doneAt,
      })
    }
    for (const it of visibleItems) {
      boardItems.push({
        id: it.id,
        project: entry.name,
        kind: it.kind,
        priority: it.priority,
        title: it.title,
        summary: it.summary,
        status: it.status,
        weight: it.weight,
        estimateH: it.estimateH,
        actualH: it.actualH,
        eta: it.eta,
        promptText: it.promptText,
        source: it.source,
        sourceKey: it.sourceKey,
        updatedAt: it.updatedAt,
        doneAt: it.doneAt,
      })
    }

    totalGoalsActive += metrics.goalsActive
    totalGoalsDone += metrics.goalsDone
    totalOpen += metrics.open
    totalDoing += metrics.doing
    totalDone += metrics.done
    totalBugOpen += metrics.bugOpen
    totalIdeaOpen += metrics.ideaOpen
    if (metrics.hasEstimate) {
      totalHasEstimate = true
      totalRemainingHours += metrics.remainingHours
    }
    totalDoneWeight += metrics.doneWeight
    totalWeight += metrics.totalWeight

    projectSummaries.push({
      name: entry.name,
      path: entry.path,
      filePath: loaded.filePath,
      exists: loaded.exists,
      loadError,
      phase: doc.phase,
      phaseEta: doc.phaseEta,
      updatedAt: doc.updatedAt,
      metrics,
      goals: visibleGoals,
      items: visibleItems,
    })
  }

  const doneCount = totalGoalsDone + totalDone
  const totalCount = totalGoalsActive + totalGoalsDone + totalOpen + totalDoing + totalDone
  const overallPercent = totalCount > 0 ? round1((doneCount / totalCount) * 100) : 0

  return {
    ok: true,
    schema: SCHEMA_VERSION,
    generatedAt: now,
    totals: {
      projectCount: projectSummaries.length,
      percent: overallPercent,
      doneCount,
      totalCount,
      doneWeight: round2(totalDoneWeight),
      totalWeight: round2(totalWeight),
      goalsActive: totalGoalsActive,
      goalsDone: totalGoalsDone,
      open: totalOpen,
      doing: totalDoing,
      done: totalDone,
      bugOpen: totalBugOpen,
      ideaOpen: totalIdeaOpen,
      remainingHours: round2(totalRemainingHours),
      hasEstimate: totalHasEstimate,
    },
    projects: projectSummaries,
    board: {
      goals: boardGoals,
      items: boardItems,
    },
  }
}
