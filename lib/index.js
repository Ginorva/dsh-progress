// dsh-progress — host half.
//
// 1. 通用 HTTP API（供 conversation.view 顶部页签、外部自动化补录及只读消费方使用）：
//    GET    /api/progress/overview              → 全项目汇总进度 + 阶段目标 + 扁平只读 board 视图
//    GET    /api/progress/current?session=<id>  → 当前会话所在项目详情（或子项目工作区汇总 / 未建档预览）
//    GET    /api/progress/catalog?session=<id>  → 全部目录清单（已纳管列表 + DSH 工作区 + 当前会话 cwd）
//    POST   /api/progress/projects              → 纳管或移除项目（action: add | remove；不删除本地 progress.json）
//    GET    /api/progress/project?name=<name>   → 单项目详情
//    PATCH  /api/progress/project               → 更新项目阶段名 / phaseEta
//    POST   /api/progress/goal                  → 新建阶段目标
//    PATCH  /api/progress/goal/:id              → 修改/完成/软删阶段目标
//    POST   /api/progress/item                  → 新建任务/Bug/升级/想法
//    PATCH  /api/progress/item/:id              → 修改/完成/软删任务
//    POST   /api/progress/sync-import           → 外部系统/自动任务批量幂等补录（不覆盖 userEdited、不复活 done/dropped/deleted）
//    POST   /api/progress/bootstrap             → 只读扫描目录内 RQ/TODO 并幂等补录（不覆盖已编辑/已完成/已删除）
//
// 2. DSH 原生 Agent 工具 + guidance：
//    progress_status / progress_upsert / progress_complete
//
// 项目列表默认存放于 ~/.dsh/dsh-progress/projects.json（可用 DSH_PROGRESS_CONFIG 覆盖）。
// 优雅降级：缺少 webServer 或 tools 时跳过对应半边，不拖挂宿主。

import { existsSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_PROJECTS_FILE,
  aggregateChildMetrics,
  applySyncImport,
  buildCatalog,
  buildOverview,
  cleanStr,
  computeMetrics,
  createOrUpdateGoal,
  createOrUpdateItem,
  detectChildProjects,
  findProjectByPath,
  findProjectEntry,
  loadRootsConfig,
  patchGoalById,
  patchItemById,
  progressFilePath,
  readDshWorkspaceDirs,
  readProgressDoc,
  registerProjectEntry,
  removeProjectEntry,
  saveProgressDoc,
  saveRootsConfig,
  setProjectPhase,
} from './store.js'
import { bootstrapAllMissing, bootstrapProject, scanProjectBootstrap } from './bootstrap.js'
import { registerProgressTools } from './tools.js'

export const name = 'dsh-progress'

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FALLBACK_ROOTS_FILE = join(PACKAGE_DIR, 'roots.json')
const MAX_BODY_BYTES = 256 * 1024

const OVERVIEW_PATH = '/api/progress/overview'
const CURRENT_PATH = '/api/progress/current'
const CATALOG_PATH = '/api/progress/catalog'
const PROJECTS_PATH = '/api/progress/projects'
const PROJECT_PATH = '/api/progress/project'
const GOAL_PATH = '/api/progress/goal'
const GOAL_PREFIX = '/api/progress/goal'
const ITEM_PATH = '/api/progress/item'
const ITEM_PREFIX = '/api/progress/item'
const SYNC_IMPORT_PATH = '/api/progress/sync-import'
const BOOTSTRAP_PATH = '/api/progress/bootstrap'

function resolveProjectsFile() {
  const envFile = process.env.DSH_PROGRESS_CONFIG
  if (typeof envFile === 'string' && envFile.trim().length > 0) {
    return resolve(envFile.trim())
  }
  return DEFAULT_PROJECTS_FILE
}

function loadConfiguredProjects(projectsFile) {
  if (existsSync(projectsFile)) {
    return loadRootsConfig(projectsFile)
  }
  return loadRootsConfig(FALLBACK_ROOTS_FILE)
}

function isDirectoryPath(p) {
  try {
    return Boolean(p && existsSync(p) && statSync(p).isDirectory())
  } catch {
    return false
  }
}

function headerCwd(sessionObj) {
  const cwd = sessionObj?.header?.cwd
  return typeof cwd === 'string' && cwd.trim().length > 0 ? resolve(cwd.trim()) : undefined
}

function liveSessionCwd(ctx, sessionId) {
  if (typeof sessionId !== 'string' || sessionId.length === 0) return undefined
  try {
    const sessions = ctx.get?.('sessions', false)
    if (!sessions || typeof sessions.get !== 'function') return undefined
    return headerCwd(sessions.get(sessionId))
  } catch {
    return undefined
  }
}

async function restoredSessionCwd(ctx, sessionId) {
  if (typeof sessionId !== 'string' || sessionId.length === 0) return undefined
  try {
    const query = ctx.get?.('sessionQuery', false)
    if (query && typeof query.readSession === 'function') {
      const cwd = headerCwd(await query.readSession(sessionId))
      if (cwd !== undefined) return cwd
    }
  } catch {
    // ignore
  }
  return undefined
}

async function resolveSessionCwd(ctx, url, deps) {
  const explicitPath = url.searchParams.get('path')
  if (typeof explicitPath === 'string' && explicitPath.trim().length > 0 && !explicitPath.includes('\0')) {
    return resolve(explicitPath.trim())
  }
  const sessionId = url.searchParams.get('session') || ''
  if (typeof deps.resolveSessionCwd === 'function') {
    const custom = await deps.resolveSessionCwd(sessionId)
    if (custom) return resolve(custom)
  }
  return liveSessionCwd(ctx, sessionId) ?? (await restoredSessionCwd(ctx, sessionId)) ?? undefined
}

function readJsonBody(request) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = []
    let bytes = 0
    request.on('data', (chunk) => {
      bytes += chunk.length
      if (bytes > MAX_BODY_BYTES) {
        rejectBody(new Error('request body too large'))
        try { request.destroy() } catch { /* ignore */ }
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf-8')
        resolveBody(text.length > 0 ? JSON.parse(text) : {})
      } catch {
        rejectBody(new Error('invalid JSON body'))
      }
    })
    request.on('error', rejectBody)
  })
}

function sendJson(response, status, payload) {
  const text = JSON.stringify(payload)
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': Buffer.byteLength(text),
  })
  response.end(text)
}

function findEntryWithRecord(projects, kind, id, hintName = '') {
  const ordered = []
  if (hintName) {
    const hinted = findProjectEntry(projects, hintName)
    if (hinted) ordered.push(hinted)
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
    if (list.some((x) => x.id === id)) return { entry, loaded }
  }
  return null
}

function decodeSegment(seg) {
  try {
    return decodeURIComponent(seg)
  } catch {
    return seg
  }
}

export function registerRoutes(ctx, deps = {}) {
  const log = typeof deps.log === 'function' ? deps.log : () => {}
  const projectsFile = deps.projectsFile || resolveProjectsFile()
  const getProjectsState = () => {
    if (typeof deps.configuredProjects === 'function') {
      const list = deps.configuredProjects()
      return { projects: Array.isArray(list) ? list : [], exists: true, error: '' }
    }
    return loadConfiguredProjects(projectsFile)
  }
  const getProjects = () => getProjectsState().projects
  const saveProjects = typeof deps.saveProjects === 'function'
    ? deps.saveProjects
    : (list) => saveRootsConfig(projectsFile, list)
  const getDiscoveredDirs = typeof deps.discoveredDirs === 'function'
    ? deps.discoveredDirs
    : () => readDshWorkspaceDirs()

  let webServer
  try {
    webServer = ctx.get('webServer', false)
  } catch {
    webServer = undefined
  }
  if (webServer === undefined || typeof webServer.register !== 'function') {
    log('webServer not available; dsh-progress routes skipped')
    return false
  }
  if (typeof ctx.effect !== 'function') {
    log('effect service absent; skipping dsh-progress route registration')
    return false
  }

  ctx.effect(
    () =>
      webServer.register({
        kind: 'exact',
        path: OVERVIEW_PATH,
        handler: async (request, response) => {
          try {
            if (String(request.method || 'GET').toUpperCase() !== 'GET') {
              sendJson(response, 405, { ok: false, error: 'method not allowed' })
              return
            }
            const state = getProjectsState()
            const overview = buildOverview(state.projects)
            if (state.error) overview.configError = state.error
            sendJson(response, 200, overview)
          } catch (cause) {
            sendJson(response, 500, { ok: false, error: cause instanceof Error ? cause.message : String(cause) })
          }
        },
      }),
    'dsh-progress: overview route',
  )

  ctx.effect(
    () =>
      webServer.register({
        kind: 'exact',
        path: CURRENT_PATH,
        handler: async (request, response) => {
          try {
            if (String(request.method || 'GET').toUpperCase() !== 'GET') {
              sendJson(response, 405, { ok: false, error: 'method not allowed' })
              return
            }
            const url = new URL(request.url ?? CURRENT_PATH, 'http://localhost')
            const projects = getProjects()
            const cwd = await resolveSessionCwd(ctx, url, deps)
            if (!cwd) {
              sendJson(response, 200, { ok: true, found: false, cwd: '', registered: false, mode: 'empty', project: null, preview: null })
              return
            }
            const matched = findProjectByPath(projects, cwd)
            if (matched) {
              const loaded = readProgressDoc(matched)
              const metrics = computeMetrics(loaded.doc)
              sendJson(response, 200, {
                ok: true,
                found: true,
                registered: true,
                mode: 'project',
                cwd,
                project: {
                  name: matched.name,
                  path: matched.path,
                  filePath: loaded.filePath,
                  exists: loaded.exists,
                  phase: loaded.doc.phase,
                  phaseEta: loaded.doc.phaseEta,
                  updatedAt: loaded.doc.updatedAt,
                  metrics,
                  goals: loaded.doc.goals.filter((g) => g.status !== 'deleted'),
                  items: loaded.doc.items.filter((i) => i.status !== 'deleted'),
                },
                preview: null,
              })
              return
            }
            const filePath = progressFilePath(cwd)
            const hasFile = existsSync(filePath)
            const fallbackName = basename(cwd)
            if (hasFile) {
              const loaded = readProgressDoc({ name: fallbackName, path: cwd })
              sendJson(response, 200, {
                ok: true,
                found: true,
                registered: false,
                mode: 'project',
                cwd,
                project: {
                  name: loaded.doc.project || fallbackName,
                  path: cwd,
                  filePath: loaded.filePath,
                  exists: true,
                  phase: loaded.doc.phase,
                  phaseEta: loaded.doc.phaseEta,
                  updatedAt: loaded.doc.updatedAt,
                  metrics: computeMetrics(loaded.doc),
                  goals: loaded.doc.goals.filter((g) => g.status !== 'deleted'),
                  items: loaded.doc.items.filter((i) => i.status !== 'deleted'),
                },
                preview: null,
              })
              return
            }
            const preview = scanProjectBootstrap({ name: fallbackName, path: cwd })
            const children = detectChildProjects(cwd, projects)
            if (children.length > 0) {
              sendJson(response, 200, {
                ok: true,
                found: true,
                registered: false,
                mode: 'workspace',
                cwd,
                workspaceName: fallbackName,
                workspaceTotals: aggregateChildMetrics(children),
                children,
                project: null,
                preview: {
                  name: fallbackName,
                  path: cwd,
                  phase: preview.phase,
                  goalCount: preview.goals.length,
                  itemCount: preview.items.length,
                  sources: preview.sources,
                },
              })
              return
            }
            sendJson(response, 200, {
              ok: true,
              found: true,
              registered: false,
              mode: 'empty',
              cwd,
              project: null,
              preview: {
                name: fallbackName,
                path: cwd,
                phase: preview.phase,
                goalCount: preview.goals.length,
                itemCount: preview.items.length,
                sources: preview.sources,
              },
            })
          } catch (cause) {
            sendJson(response, 500, { ok: false, error: cause instanceof Error ? cause.message : String(cause) })
          }
        },
      }),
    'dsh-progress: current route',
  )

  ctx.effect(
    () =>
      webServer.register({
        kind: 'exact',
        path: CATALOG_PATH,
        handler: async (request, response) => {
          try {
            if (String(request.method || 'GET').toUpperCase() !== 'GET') {
              sendJson(response, 405, { ok: false, error: 'method not allowed' })
              return
            }
            const url = new URL(request.url ?? CATALOG_PATH, 'http://localhost')
            const state = getProjectsState()
            const cwd = (await resolveSessionCwd(ctx, url, deps)) || ''
            const discovered = getDiscoveredDirs()
            const entries = buildCatalog(state.projects, discovered, cwd)
            sendJson(response, 200, {
              ok: true,
              cwd,
              configuredCount: entries.filter((e) => e.configured).length,
              total: entries.length,
              ...(state.error ? { configError: state.error } : {}),
              entries,
            })
          } catch (cause) {
            sendJson(response, 500, { ok: false, error: cause instanceof Error ? cause.message : String(cause) })
          }
        },
      }),
    'dsh-progress: catalog route',
  )

  ctx.effect(
    () =>
      webServer.register({
        kind: 'exact',
        path: PROJECTS_PATH,
        handler: async (request, response) => {
          try {
            if (String(request.method || 'GET').toUpperCase() !== 'POST') {
              sendJson(response, 405, { ok: false, error: 'method not allowed' })
              return
            }
            const body = await readJsonBody(request)
            const action = body.action === 'remove' ? 'remove' : 'add'
            const rawPath = typeof body.path === 'string' ? body.path.trim() : ''
            if (!rawPath || rawPath.includes('\0')) {
              sendJson(response, 400, { ok: false, error: 'invalid path' })
              return
            }
            const state = getProjectsState()
            if (state.error) {
              sendJson(response, 500, { ok: false, code: 'config_corrupted', error: `配置文件损坏，已拒绝覆写以防丢失数据：${state.error}` })
              return
            }
            const projects = state.projects
            if (action === 'remove') {
              const res = removeProjectEntry(projects, rawPath)
              saveProjects(res.projects)
              sendJson(response, 200, { ok: true, action: 'remove', removed: res.removed })
              return
            }
            const resolvedAddPath = resolve(rawPath)
            if (!isDirectoryPath(resolvedAddPath)) {
              sendJson(response, 400, { ok: false, error: `directory does not exist: ${resolvedAddPath}` })
              return
            }
            const added = registerProjectEntry(projects, {
              path: resolvedAddPath,
              name: body.name,
            })
            saveProjects(added.projects)
            let bootstrapResult = null
            if (body.autoBootstrap !== false) {
              bootstrapResult = bootstrapProject(added.entry, { onlyIfMissing: true })
            }
            sendJson(response, 200, {
              ok: true,
              action: 'add',
              entry: added.entry,
              created: added.created,
              bootstrap: bootstrapResult,
            })
          } catch (cause) {
            sendJson(response, 400, { ok: false, error: cause instanceof Error ? cause.message : String(cause) })
          }
        },
      }),
    'dsh-progress: projects registry route',
  )

  ctx.effect(
    () =>
      webServer.register({
        kind: 'exact',
        path: PROJECT_PATH,
        handler: async (request, response) => {
          try {
            const method = String(request.method || 'GET').toUpperCase()
            const url = new URL(request.url ?? PROJECT_PATH, 'http://localhost')
            const projects = getProjects()
            if (method === 'GET') {
              const pName = url.searchParams.get('name') ?? ''
              const rawPath = url.searchParams.get('path') ?? ''
              let entry = pName ? findProjectEntry(projects, pName) : null
              let registered = Boolean(entry)
              if (!entry && rawPath && !rawPath.includes('\0')) {
                const abs = resolve(rawPath.trim())
                const matched = findProjectByPath(projects, abs)
                if (matched) {
                  entry = matched
                  registered = true
                } else if (existsSync(progressFilePath(abs))) {
                  entry = { name: basename(abs), path: abs }
                  registered = false
                }
              }
              if (!entry) {
                sendJson(response, 404, { ok: false, error: `unknown project: ${pName || rawPath}` })
                return
              }
              const loaded = readProgressDoc(entry)
              const metrics = computeMetrics(loaded.doc)
              sendJson(response, 200, {
                ok: true,
                registered,
                name: entry.name,
                path: entry.path,
                filePath: loaded.filePath,
                exists: loaded.exists,
                phase: loaded.doc.phase,
                phaseEta: loaded.doc.phaseEta,
                updatedAt: loaded.doc.updatedAt,
                metrics,
                goals: loaded.doc.goals.filter((g) => g.status !== 'deleted'),
                items: loaded.doc.items.filter((i) => i.status !== 'deleted'),
              })
              return
            }
            if (method === 'PATCH') {
              const body = await readJsonBody(request)
              const pName = body.project || body.name || url.searchParams.get('name') || ''
              const entry = findProjectEntry(projects, pName)
              if (!entry) {
                sendJson(response, 404, { ok: false, error: `unknown project: ${pName}` })
                return
              }
              const loaded = readProgressDoc(entry)
              const nextDoc = setProjectPhase(loaded.doc, {
                ...(body.phase !== undefined ? { phase: body.phase } : {}),
                ...(body.phaseEta !== undefined ? { phaseEta: body.phaseEta } : {}),
              })
              const saved = saveProgressDoc(entry, nextDoc)
              sendJson(response, 200, {
                ok: true,
                project: entry.name,
                phase: saved.doc.phase,
                phaseEta: saved.doc.phaseEta,
                updatedAt: saved.doc.updatedAt,
                metrics: computeMetrics(saved.doc),
              })
              return
            }
            sendJson(response, 405, { ok: false, error: 'method not allowed' })
          } catch (cause) {
            const msg = cause instanceof Error ? cause.message : String(cause)
            sendJson(response, 400, { ok: false, ...(msg.includes('安全校验拒绝') ? { code: 'secret_rejected' } : {}), error: msg })
          }
        },
      }),
    'dsh-progress: project route',
  )

  ctx.effect(
    () =>
      webServer.register({
        kind: 'exact',
        path: GOAL_PATH,
        handler: async (request, response) => {
          try {
            if (String(request.method || 'GET').toUpperCase() !== 'POST') {
              sendJson(response, 405, { ok: false, error: 'method not allowed' })
              return
            }
            const body = await readJsonBody(request)
            const projects = getProjects()
            const entry = findProjectEntry(projects, body.project || '')
            if (!entry) {
              sendJson(response, 404, { ok: false, error: `unknown project: ${body.project || ''}` })
              return
            }
            const loaded = readProgressDoc(entry)
            const res = createOrUpdateGoal(loaded.doc, { ...body, source: body.source || 'manual' }, { fromAutomation: false })
            const saved = saveProgressDoc(entry, res.doc)
            sendJson(response, 200, {
              ok: true,
              action: res.action,
              project: entry.name,
              goal: res.goal,
              metrics: computeMetrics(saved.doc),
            })
          } catch (cause) {
            sendJson(response, 400, { ok: false, error: cause instanceof Error ? cause.message : String(cause) })
          }
        },
      }),
    'dsh-progress: goal create route',
  )

  ctx.effect(
    () =>
      webServer.register({
        kind: 'prefix',
        path: GOAL_PREFIX,
        handler: async (request, response) => {
          try {
            const method = String(request.method || 'GET').toUpperCase()
            if (method !== 'PATCH') {
              sendJson(response, 405, { ok: false, error: 'method not allowed' })
              return
            }
            const url = new URL(request.url ?? GOAL_PREFIX, 'http://localhost')
            const goalId = decodeSegment(url.pathname.slice(`${GOAL_PREFIX}/`.length).replace(/\/+$/, ''))
            if (!url.pathname.startsWith(`${GOAL_PREFIX}/`) || !goalId || goalId.includes('/')) {
              sendJson(response, 400, { ok: false, error: 'invalid goal id' })
              return
            }
            const body = await readJsonBody(request)
            const projects = getProjects()
            const hit = findEntryWithRecord(projects, 'goal', goalId, body.project || url.searchParams.get('name') || '')
            if (!hit) {
              sendJson(response, 404, { ok: false, error: `goal not found: ${goalId}` })
              return
            }
            const patched = patchGoalById(hit.loaded.doc, goalId, body)
            const saved = saveProgressDoc(hit.entry, patched.doc)
            sendJson(response, 200, {
              ok: true,
              project: hit.entry.name,
              goal: patched.goal,
              metrics: computeMetrics(saved.doc),
            })
          } catch (cause) {
            sendJson(response, 400, { ok: false, error: cause instanceof Error ? cause.message : String(cause) })
          }
        },
      }),
    'dsh-progress: goal patch route',
  )

  ctx.effect(
    () =>
      webServer.register({
        kind: 'exact',
        path: ITEM_PATH,
        handler: async (request, response) => {
          try {
            if (String(request.method || 'GET').toUpperCase() !== 'POST') {
              sendJson(response, 405, { ok: false, error: 'method not allowed' })
              return
            }
            const body = await readJsonBody(request)
            const projects = getProjects()
            const entry = findProjectEntry(projects, body.project || '')
            if (!entry) {
              sendJson(response, 404, { ok: false, error: `unknown project: ${body.project || ''}` })
              return
            }
            const loaded = readProgressDoc(entry)
            const res = createOrUpdateItem(loaded.doc, { ...body, source: body.source || 'manual' }, { fromAutomation: false })
            const saved = saveProgressDoc(entry, res.doc)
            sendJson(response, 200, {
              ok: true,
              action: res.action,
              project: entry.name,
              item: res.item,
              metrics: computeMetrics(saved.doc),
            })
          } catch (cause) {
            sendJson(response, 400, { ok: false, error: cause instanceof Error ? cause.message : String(cause) })
          }
        },
      }),
    'dsh-progress: item create route',
  )

  ctx.effect(
    () =>
      webServer.register({
        kind: 'prefix',
        path: ITEM_PREFIX,
        handler: async (request, response) => {
          try {
            const method = String(request.method || 'GET').toUpperCase()
            if (method !== 'PATCH') {
              sendJson(response, 405, { ok: false, error: 'method not allowed' })
              return
            }
            const url = new URL(request.url ?? ITEM_PREFIX, 'http://localhost')
            const itemId = decodeSegment(url.pathname.slice(`${ITEM_PREFIX}/`.length).replace(/\/+$/, ''))
            if (!url.pathname.startsWith(`${ITEM_PREFIX}/`) || !itemId || itemId.includes('/')) {
              sendJson(response, 400, { ok: false, error: 'invalid item id' })
              return
            }
            const body = await readJsonBody(request)
            const projects = getProjects()
            const hit = findEntryWithRecord(projects, 'item', itemId, body.project || url.searchParams.get('name') || '')
            if (!hit) {
              sendJson(response, 404, { ok: false, error: `item not found: ${itemId}` })
              return
            }
            const patched = patchItemById(hit.loaded.doc, itemId, body)
            const saved = saveProgressDoc(hit.entry, patched.doc)
            sendJson(response, 200, {
              ok: true,
              project: hit.entry.name,
              item: patched.item,
              metrics: computeMetrics(saved.doc),
            })
          } catch (cause) {
            sendJson(response, 400, { ok: false, error: cause instanceof Error ? cause.message : String(cause) })
          }
        },
      }),
    'dsh-progress: item patch route',
  )

  ctx.effect(
    () =>
      webServer.register({
        kind: 'exact',
        path: SYNC_IMPORT_PATH,
        handler: async (request, response) => {
          try {
            if (String(request.method || 'GET').toUpperCase() !== 'POST') {
              sendJson(response, 405, { ok: false, error: 'method not allowed' })
              return
            }
            const body = await readJsonBody(request)
            const projects = getProjects()
            const targetName = body.project || ''
            const rawPath = typeof body.path === 'string' && body.path.trim() && !body.path.includes('\0')
              ? resolve(body.path.trim())
              : ''
            let entry = targetName ? findProjectEntry(projects, targetName) : null
            if (!entry && rawPath) {
              entry = findProjectByPath(projects, rawPath)
            }
            if (!entry) {
              sendJson(response, 404, { ok: false, error: `unknown project: ${targetName || rawPath}` })
              return
            }
            const loaded = readProgressDoc(entry)
            const res = applySyncImport(loaded.doc, body, { skipInvalid: true })
            const saved = res.changed ? saveProgressDoc(entry, res.doc) : { filePath: loaded.filePath, doc: res.doc }
            sendJson(response, 200, {
              ok: true,
              project: entry.name,
              changed: res.changed,
              stats: res.stats,
              skippedDetails: res.skippedDetails,
              filePath: saved.filePath,
              metrics: computeMetrics(saved.doc),
            })
          } catch (cause) {
            const msg = cause instanceof Error ? cause.message : String(cause)
            sendJson(response, 400, { ok: false, ...(msg.includes('安全校验拒绝') ? { code: 'secret_rejected' } : {}), error: msg })
          }
        },
      }),
    'dsh-progress: sync-import route',
  )

  ctx.effect(
    () =>
      webServer.register({
        kind: 'exact',
        path: BOOTSTRAP_PATH,
        handler: async (request, response) => {
          try {
            if (String(request.method || 'GET').toUpperCase() !== 'POST') {
              sendJson(response, 405, { ok: false, error: 'method not allowed' })
              return
            }
            const body = await readJsonBody(request)
            const state = getProjectsState()
            const projects = state.projects
            const onlyIfMissing = Boolean(body.onlyIfMissing)
            const rawPath = typeof body.path === 'string' ? body.path.trim() : ''
            if (rawPath) {
              if (state.error) {
                sendJson(response, 500, { ok: false, code: 'config_corrupted', error: `配置文件损坏，已拒绝覆写以防丢失数据：${state.error}` })
                return
              }
              if (rawPath.includes('\0')) {
                sendJson(response, 400, { ok: false, error: 'invalid path' })
                return
              }
              const resolvedPath = resolve(rawPath)
              if (!isDirectoryPath(resolvedPath)) {
                sendJson(response, 400, { ok: false, error: `directory does not exist: ${resolvedPath}` })
                return
              }
              const added = registerProjectEntry(projects, {
                path: resolvedPath,
                name: body.name,
              })
              saveProjects(added.projects)
              const r = bootstrapProject(added.entry, { onlyIfMissing })
              sendJson(response, 200, { ok: true, results: [r], entry: added.entry })
              return
            }
            const targetName = typeof body.project === 'string' ? body.project.trim() : ''
            let targets = projects
            if (targetName) {
              const entry = findProjectEntry(projects, targetName)
              if (!entry) {
                sendJson(response, 404, { ok: false, error: `unknown project: ${targetName}` })
                return
              }
              targets = [entry]
            }
            const results = targets.map((entry) => bootstrapProject(entry, { onlyIfMissing }))
            sendJson(response, 200, { ok: true, results })
          } catch (cause) {
            sendJson(response, 400, { ok: false, error: cause instanceof Error ? cause.message : String(cause) })
          }
        },
      }),
    'dsh-progress: bootstrap route',
  )

  return true
}

export function apply(ctx) {
  const log = (message) => {
    try {
      ctx.logger?.('dsh-progress')?.warn?.(message)
    } catch {
      // ignore logging error
    }
  }
  const projectsFile = resolveProjectsFile()
  const deps = {
    projectsFile,
    configuredProjects: () => loadConfiguredProjects(projectsFile).projects,
    saveProjects: (list) => saveRootsConfig(projectsFile, list),
    discoveredDirs: () => readDshWorkspaceDirs(),
    log,
  }

  // 首次安装/新增项目且尚无 .dsh-progress/progress.json 时，自动只读收集一次目录内现有进度；
  // 一旦 progress.json 已存在，绝不主动改动，完全交由人/Agent 自由编辑。
  try {
    const state = loadConfiguredProjects(projectsFile)
    if (state.error) {
      log(`projects config corrupted (${projectsFile}): ${state.error}`)
    } else {
      const initialized = bootstrapAllMissing(state.projects)
      if (initialized.length > 0) {
        log(`bootstrapped initial progress.json for ${initialized.map((r) => r.project).join(', ')}`)
      }
    }
  } catch (cause) {
    log('bootstrap failed: ' + (cause instanceof Error ? cause.message : String(cause)))
  }

  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], () => registerRoutes(ctx, deps))
    } else {
      registerRoutes(ctx, deps)
    }
  } catch (cause) {
    log('routes failed to mount: ' + (cause instanceof Error ? cause.message : String(cause)))
  }

  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['tools'], () => registerProgressTools(ctx, deps))
    } else {
      registerProgressTools(ctx, deps)
    }
  } catch (cause) {
    log('tools failed to mount: ' + (cause instanceof Error ? cause.message : String(cause)))
  }
}

export {
  DEFAULT_PROJECTS_FILE,
  aggregateChildMetrics,
  buildCatalog,
  buildOverview,
  computeMetrics,
  createOrUpdateGoal,
  createOrUpdateItem,
  applySyncImport,
  detectChildProjects,
  findProjectByPath,
  isSensitiveText,
  isValidDateStr,
  loadRootsConfig,
  readDshWorkspaceDirs,
  readProgressDoc,
  registerProjectEntry,
  removeProjectEntry,
  saveProgressDoc,
  saveRootsConfig,
  setProjectPhase,
  readRootsConfig,
} from './store.js'
export { buildProgressToolSpecs, registerProgressTools } from './tools.js'
export { scanProjectBootstrap, bootstrapProject, bootstrapAllMissing } from './bootstrap.js'
