// progress-smoke.mjs — 不依赖 DSH 运行时，验证数据契约、权重/工时计算、幂等防复活、原子写、
// 3 个原生工具契约、11 条 HTTP 路由、多子项目工作区探测、首次收集与前端模块加载。

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import {
  PROGRESS_DIR,
  applySyncImport,
  computeMetrics,
  createOrUpdateGoal,
  createOrUpdateItem,
  emptyDoc,
  isValidDateStr,
  loadRootsConfig,
  patchGoalById,
  patchItemById,
  readProgressDoc,
  saveProgressDoc,
  saveRootsConfig,
  setProjectPhase,
} from '../lib/store.js'
import { buildProgressToolSpecs } from '../lib/tools.js'
import { bootstrapAllMissing, bootstrapProject, scanProjectBootstrap } from '../lib/bootstrap.js'
import { registerRoutes } from '../lib/index.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLIENT_JS = join(HERE, '..', 'lib', 'client.js')

let passed = 0
function ok(msg) {
  passed += 1
  console.log('  ✓ ' + msg)
}

function makeFakeReq(method, url, bodyObj) {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  req.destroy = () => {}
  queueMicrotask(() => {
    if (bodyObj !== undefined) {
      req.emit('data', Buffer.from(JSON.stringify(bodyObj), 'utf-8'))
    }
    req.emit('end')
  })
  return req
}

async function callRoute(routes, method, url, bodyObj) {
  const u = new URL(url, 'http://127.0.0.1')
  let route = routes.find((r) => r.kind === 'exact' && r.path === u.pathname)
  if (!route) {
    // 严格对齐 dsh-host-webserver/src/index.ts::match 语义（不含尾斜杠，按 prefix + '/' 匹配）
    const prefixes = routes
      .filter((r) => r.kind === 'prefix' && (u.pathname === r.path || u.pathname.startsWith(`${r.path}/`)))
      .sort((a, b) => b.path.length - a.path.length)
    route = prefixes[0]
  }
  for (const r of routes) {
    if (r.kind === 'prefix' && r.path.endsWith('/')) {
      throw new Error(`prefix 路由禁止以 "/" 结尾（dsh-host-webserver 会按 prefix + "/" 双斜杠匹配失败）: ${r.path}`)
    }
  }
  assert.ok(route, `未匹配到路由: ${method} ${url}`)
  const req = makeFakeReq(method, url, bodyObj)
  let captured = null
  const res = {
    status: 0,
    headers: {},
    body: '',
    writeHead(status, headers) {
      this.status = status
      this.headers = headers || {}
    },
    end(chunk) {
      if (chunk) this.body += chunk.toString('utf-8')
      let json = null
      try { json = JSON.parse(this.body) } catch { json = null }
      captured = { status: this.status, headers: this.headers, body: this.body, json }
    },
  }
  await route.handler(req, res)
  assert.ok(captured, `路由未结束响应: ${method} ${url}`)
  return captured
}

console.log('== 1. 权重进度与工时统计 ==')
{
  let doc = emptyDoc('AppAlpha')
  doc = createOrUpdateGoal(doc, { id: 'g1', title: '目标1', weight: 2, status: 'done' }).doc
  doc = createOrUpdateGoal(doc, { id: 'g2', title: '目标2', weight: 2, status: 'active' }).doc
  doc = createOrUpdateGoal(doc, { id: 'g3', title: '已删目标', weight: 10, status: 'deleted' }).doc
  doc = createOrUpdateItem(doc, { id: 'i1', kind: 'bug', status: 'open', title: 'Bug1', weight: 1, estimateH: 3, actualH: 1 }).doc
  doc = createOrUpdateItem(doc, { id: 'i2', kind: 'upgrade', status: 'doing', title: 'Upgrade1', weight: 1, estimateH: 2, actualH: 3.5 }).doc
  doc = createOrUpdateItem(doc, { id: 'i3', kind: 'upgrade', status: 'done', title: 'Done1', weight: 2, estimateH: 4, actualH: 4 }).doc
  doc = createOrUpdateItem(doc, { id: 'i4', kind: 'bug', status: 'dropped', title: 'DroppedBug', weight: 5, estimateH: 10 }).doc
  doc = createOrUpdateItem(doc, { id: 'i5', kind: 'idea', status: 'open', title: 'IdeaOpen', weight: 3, estimateH: 5 }).doc
  doc = createOrUpdateItem(doc, { id: 'i6', kind: 'idea', status: 'done', title: 'IdeaDone', weight: 3, estimateH: 2 }).doc

  const m = computeMetrics(doc)
  // 直观计数口径：goals 1/2 (50%), items 1/3 (33.3%), 合计 2/5 (40%)
  // idea 不计入完成率分母/权重/工时，仅未完成 idea 计入 ideaOpen
  assert.equal(m.goalPercent, 50)
  assert.equal(m.itemPercent, 33.3)
  assert.equal(m.doneCount, 2)
  assert.equal(m.totalCount, 5)
  assert.equal(m.percent, 40)
  assert.equal(m.bugOpen, 1)
  assert.equal(m.ideaOpen, 1)
  assert.equal(m.open, 1)
  assert.equal(m.doing, 1)
  assert.equal(m.done, 1)
  assert.equal(m.dropped, 1)
  assert.equal(m.remainingHours, 2)
  assert.equal(m.estimateHours, 9)
  assert.equal(m.actualHours, 8.5)
  ok('直观完成度（done/total）、idea 不计入分母、工时剩余（负值归零）、Bug 计数、软删/放弃剔除准确')
}

console.log('== 2. 幂等同步（不覆盖 userEdited / 不复活 done/dropped/deleted） ==')
{
  let doc = emptyDoc('AppAlpha')
  doc = createOrUpdateItem(doc, { title: '自动 Bug', kind: 'bug', source: 'automation', sourceKey: 'patrol:1', estimateH: 1 }, { fromAutomation: true }).doc
  let res = applySyncImport(doc, {
    items: [{ title: '自动 Bug（更新）', kind: 'bug', sourceKey: 'patrol:1', estimateH: 2.5 }],
  })
  assert.equal(res.stats.itemsUpdated, 1)
  assert.equal(res.doc.items[0].estimateH, 2.5)
  assert.equal(res.doc.items[0].userEdited, false)

  const patched = patchItemById(res.doc, res.doc.items[0].id, { title: '人改后的标题', estimateH: 4 })
  res = applySyncImport(patched.doc, {
    items: [{ title: '不该覆盖', sourceKey: 'patrol:1', estimateH: 99 }],
  })
  assert.equal(res.stats.itemsSkipped, 1)
  assert.equal(res.changed, false)
  assert.equal(res.doc.items[0].title, '人改后的标题')
  assert.equal(res.doc.items[0].estimateH, 4)

  doc = createOrUpdateItem(res.doc, { title: '已完成项', kind: 'upgrade', sourceKey: 'patrol:done', status: 'done' }).doc
  doc = createOrUpdateItem(doc, { title: '已删项', kind: 'bug', sourceKey: 'patrol:del', status: 'deleted' }).doc
  doc = createOrUpdateItem(doc, { title: '已放弃项', kind: 'idea', sourceKey: 'patrol:drop', status: 'dropped' }).doc
  doc = createOrUpdateGoal(doc, { title: '已删目标', sourceKey: 'goal:del', status: 'deleted' }).doc
  const afterRescan = applySyncImport(doc, {
    goals: [{ title: '复活目标', sourceKey: 'goal:del' }],
    items: [
      { title: '复活完成', sourceKey: 'patrol:done', status: 'open' },
      { title: '复活删除', sourceKey: 'patrol:del', status: 'open' },
      { title: '复活放弃', sourceKey: 'patrol:drop', status: 'open' },
      { title: '全新项', kind: 'bug', sourceKey: 'patrol:new' },
    ],
  })
  assert.equal(afterRescan.stats.goalsSkipped, 1)
  assert.equal(afterRescan.stats.itemsSkipped, 3)
  assert.equal(afterRescan.stats.itemsCreated, 1)
  assert.equal(afterRescan.doc.items.find((i) => i.sourceKey === 'patrol:del').status, 'deleted')
  assert.equal(afterRescan.doc.items.find((i) => i.sourceKey === 'patrol:done').status, 'done')
  assert.equal(afterRescan.doc.items.find((i) => i.sourceKey === 'patrol:drop').status, 'dropped')
  assert.equal(afterRescan.doc.goals.find((g) => g.sourceKey === 'goal:del').status, 'deleted')
  ok('幂等 sync-import 保护 userEdited 并防止 done/dropped/deleted 复活')
}

console.log('== 3. 密钥防泄漏守卫 ==')
{
  assert.throws(() => createOrUpdateItem(emptyDoc('X'), { title: 'leak', summary: 'token sk-1234567890abcdefghijklmnop' }), /密钥/)
  assert.throws(() => createOrUpdateGoal(emptyDoc('X'), { title: '-----BEGIN RSA PRIVATE KEY-----' }), /密钥/)
  ok('明文密钥与私钥写入被拒绝')
}

console.log('== 4. 原子写 + 3 个原生工具 + 11 条 HTTP 路由 + 多子项目探测 ==')
const tmpRoot = mkdtempSync(join(tmpdir(), 'dp-test-'))
try {
  const projects = [
    { name: 'AppAlpha', path: join(tmpRoot, 'AppAlpha') },
    { name: 'MemLedger', path: join(tmpRoot, 'mem-ledger') },
  ]

  const s1 = saveProgressDoc(projects[0], emptyDoc('AppAlpha'))
  assert.equal(existsSync(s1.filePath), true)
  const s2 = saveProgressDoc(projects[0], { ...s1.doc, phase: 'S2 市场通电', phaseEta: '2027-01-10' })
  assert.equal(existsSync(`${s2.filePath}.bak`), true)
  const files = readdirSync(join(projects[0].path, PROGRESS_DIR))
  assert.equal(files.some((f) => f.includes('.tmp.')), false, '不应遗留 tmp 文件')
  assert.equal(JSON.parse(readFileSync(s2.filePath, 'utf-8')).schema, 1)
  ok('原子写无残留 tmp 文件且覆盖时生成 .bak 备份')

  const specs = buildProgressToolSpecs({ configuredProjects: () => projects })
  assert.equal(specs.length, 3, '仅暴露 3 个纯净项目进度工具')
  const [statusTool, upsertTool, completeTool] = specs
  assert.equal(statusTool.guidance.section, 'dsh-progress.rules')

  const checkSchemaKeys = (spec, value) => {
    const allowed = new Set(Object.keys(spec.output.schema.properties || {}))
    for (const k of Object.keys(value)) assert.ok(allowed.has(k), `${spec.name} 返回未声明字段: ${k}`)
    for (const req of spec.output.schema.required || []) assert.ok(req in value, `${spec.name} 缺失必填字段: ${req}`)
  }

  const upGoal = await upsertTool.execute({ project: 'AppAlpha', entity: 'goal', title: '插件市场闭环', weight: 2, eta: '2027-01-05' })
  checkSchemaKeys(upsertTool, upGoal)
  const upItem = await upsertTool.execute({ project: 'AppAlpha', entity: 'item', kind: 'bug', priority: 'high', title: '按钮点击无响应', estimateH: 1.5, sourceKey: 'alpha:1' })
  checkSchemaKeys(upsertTool, upItem)
  const doneRes = await completeTool.execute({ id: upItem.id, actualH: 1.0 })
  checkSchemaKeys(completeTool, doneRes)
  assert.equal(doneRes.remainingHours, 0)

  const stRes = await statusTool.execute({})
  checkSchemaKeys(statusTool, stRes)
  assert.equal(stRes.totals.projectCount, 2)
  ok('3 个原生 Agent 工具端到端契约与 guidance 通过')

  let savedProjectsList = null
  const routes = []
  const discoveredDir = join(tmpRoot, 'ExtraWorkspace')
  mkdirSync(discoveredDir, { recursive: true })
  const fakeCtx = {
    get(key) {
      if (key === 'webServer') return { register(r) { routes.push(r); return () => {} } }
      return undefined
    },
    effect(fn) { return fn() },
  }
  const routeDeps = {
    configuredProjects: () => savedProjectsList || projects,
    saveProjects: (list) => { savedProjectsList = list; return list },
    discoveredDirs: () => [{ name: 'ExtraWS', path: discoveredDir, source: 'workspace' }],
    resolveSessionCwd: async (sid) => (sid === 's-alpha' ? join(projects[0].path, 'subdir') : (sid === 's-extra' ? discoveredDir : undefined)),
  }
  assert.equal(registerRoutes(fakeCtx, routeDeps), true)
  assert.equal(routes.length, 11)

  const ov = await callRoute(routes, 'GET', '/api/progress/overview')
  assert.equal(ov.status, 200)
  assert.equal(ov.json.schema, 1)
  assert.ok(Array.isArray(ov.json.board.goals) && Array.isArray(ov.json.board.items))
  assert.equal('intake' in ov.json, false, 'overview 不应暴露任何需求池字段')

  const curAlpha = await callRoute(routes, 'GET', '/api/progress/current?session=s-alpha')
  assert.equal(curAlpha.status, 200)
  assert.equal(curAlpha.json.registered, true)
  assert.equal(curAlpha.json.project.name, 'AppAlpha')

  const curExtra = await callRoute(routes, 'GET', '/api/progress/current?session=s-extra')
  assert.equal(curExtra.status, 200)
  assert.equal(curExtra.json.registered, false)
  assert.equal(curExtra.json.mode, 'empty')
  assert.equal(curExtra.json.preview.name, 'ExtraWorkspace')

  const multiRoot = join(tmpRoot, 'MonoRepo')
  const subA = join(multiRoot, 'sub-a')
  const subB = join(multiRoot, 'sub-b')
  mkdirSync(subA, { recursive: true })
  mkdirSync(subB, { recursive: true })
  writeFileSync(join(subB, 'package.json'), JSON.stringify({ name: 'sub-b', version: '0.1.0' }), 'utf-8')
  const subDoc = createOrUpdateGoal(emptyDoc('sub-a'), { title: '子项目A目标', status: 'done', weight: 2 }).doc
  saveProgressDoc({ name: 'sub-a', path: subA }, subDoc)
  const curMono = await callRoute(routes, 'GET', `/api/progress/current?path=${encodeURIComponent(multiRoot)}`)
  assert.equal(curMono.status, 200)
  assert.equal(curMono.json.mode, 'workspace')
  assert.equal(curMono.json.children.length, 2)
  assert.equal(curMono.json.workspaceTotals.initializedCount, 1)
  assert.equal(curMono.json.workspaceTotals.percent, 100)

  const catBefore = await callRoute(routes, 'GET', '/api/progress/catalog?session=s-alpha')
  assert.equal(catBefore.status, 200)
  assert.equal(catBefore.json.total, 3)
  assert.equal(catBefore.json.entries[0].isCurrent, true)
  assert.equal(catBefore.json.entries[0].name, 'AppAlpha')

  const addExtra = await callRoute(routes, 'POST', '/api/progress/projects', { action: 'add', path: discoveredDir, name: 'ExtraWS' })
  assert.equal(addExtra.status, 200)
  assert.equal(addExtra.json.entry.name, 'ExtraWS')
  assert.equal(existsSync(join(discoveredDir, PROGRESS_DIR, 'progress.json')), true)

  const ovAfterAdd = await callRoute(routes, 'GET', '/api/progress/overview')
  assert.equal(ovAfterAdd.status, 200)
  assert.equal(ovAfterAdd.json.projects.some((p) => p.name === 'ExtraWS'), true)

  const rmExtra = await callRoute(routes, 'POST', '/api/progress/projects', { action: 'remove', path: discoveredDir })
  assert.equal(rmExtra.status, 200)
  assert.equal(rmExtra.json.removed, true)
  assert.equal(existsSync(join(discoveredDir, PROGRESS_DIR, 'progress.json')), true, '移除列表不应删除本地 progress.json')

  const pj = await callRoute(routes, 'GET', '/api/progress/project?name=AppAlpha')
  assert.equal(pj.status, 200)
  assert.equal(pj.json.phase, 'S2 市场通电')

  const badPj = await callRoute(routes, 'GET', '/api/progress/project?name=Nope')
  assert.equal(badPj.status, 404)

  const patchPj = await callRoute(routes, 'PATCH', '/api/progress/project', { project: 'AppAlpha', phase: 'S3 商业化', phaseEta: '2027-02-01' })
  assert.equal(patchPj.status, 200)
  assert.equal(patchPj.json.phase, 'S3 商业化')

  const postGoal = await callRoute(routes, 'POST', '/api/progress/goal', { project: 'AppAlpha', title: '新目标', weight: 1 })
  assert.equal(postGoal.status, 200)
  const patchGoal = await callRoute(routes, 'PATCH', `/api/progress/goal/${postGoal.json.goal.id}`, { status: 'done' })
  assert.equal(patchGoal.status, 200)
  assert.equal(patchGoal.json.goal.status, 'done')

  const postItem = await callRoute(routes, 'POST', '/api/progress/item', { project: 'AppAlpha', title: '新建任务', kind: 'upgrade', estimateH: 2 })
  assert.equal(postItem.status, 200)
  const patchItem = await callRoute(routes, 'PATCH', `/api/progress/item/${postItem.json.item.id}`, { status: 'doing', actualH: 0.5 })
  assert.equal(patchItem.status, 200)
  assert.equal(patchItem.json.item.status, 'doing')

  const syncRes = await callRoute(routes, 'POST', '/api/progress/sync-import', {
    project: 'AppAlpha',
    items: [{ title: '外部自动补录任务', kind: 'bug', sourceKey: 'auto:ext:1', estimateH: 1 }],
  })
  assert.equal(syncRes.status, 200)
  assert.equal(syncRes.json.stats.itemsCreated, 1)

  const syncAgain = await callRoute(routes, 'POST', '/api/progress/sync-import', {
    project: 'AppAlpha',
    items: [{ title: '外部自动补录任务', kind: 'bug', sourceKey: 'auto:ext:1', estimateH: 1 }],
  })
  assert.equal(syncAgain.status, 200)
  assert.equal(syncAgain.json.changed, false)
  assert.equal(syncAgain.json.stats.itemsSkipped, 1)

  const badMethod = await callRoute(routes, 'POST', '/api/progress/overview')
  assert.equal(badMethod.status, 405)

  const bootRes = await callRoute(routes, 'POST', '/api/progress/bootstrap', { project: 'AppAlpha', onlyIfMissing: true })
  assert.equal(bootRes.status, 200)
  assert.equal(bootRes.json.results[0].skippedExisting, true)
  ok('全部 11 条 HTTP 路由与多子项目工作区探测验证通过')
} finally {
  rmSync(tmpRoot, { recursive: true, force: true })
}

console.log('== 5. 前端 client.js 模块加载与插槽注册验证 ==')
{
  const src = readFileSync(CLIENT_JS, 'utf-8')
  let loaded = null
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(spec) { loaded = spec },
      },
    },
    clearTimeout,
    setTimeout,
    setInterval,
    clearInterval,
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true }) }),
    navigator: {},
  }
  vm.runInNewContext(src, sandbox, { filename: CLIENT_JS })
  assert.ok(loaded && loaded.id === 'dsh-progress-panel', 'client.js 必须通过 __ModuleLoader__.load 注册 dsh-progress-panel')
  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    Fragment: 'Fragment',
    useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
    useRef: (v) => ({ current: v }),
    useEffect: () => {},
    useCallback: (fn) => fn,
  }
  const mod = loaded.factory(() => fakeReact)
  assert.deepEqual(Array.from(mod.inject), ['slots'])
  const registered = []
  const fakeCtx = {
    get(k) {
      if (k !== 'slots') return undefined
      return {
        inject(_slot, fn) { return fn() },
        register(meta, comp) { registered.push({ meta, comp }); return () => {} },
      }
    },
    effect() {},
  }
  mod.apply(fakeCtx)
  assert.equal(registered.length, 2, '应向 conversation.view 与 conversation.input.overlay 注册')
  assert.equal(registered[1].meta.name, 'conversation.input.overlay')
  assert.equal(registered[1].meta.id, 'dsh-progress-task-picker')
  assert.equal(registered[0].meta.name, 'conversation.view')
  assert.equal(registered[0].meta.id, 'dsh-progress')
  assert.equal(registered[0].meta.order, 125)
  assert.equal(registered[0].meta.label(), '项目进度')
  assert.equal(registered[0].meta.inject('sess-123').sessionId, 'sess-123')
  const tree = registered[0].comp({ sessionId: 'sess-123' })
  assert.equal(tree.props.className, 'dp-page')

  // 带任务数据渲染一次，验证「类型 -> 状态（未完成/已完成/已放弃）」两级分层节点存在
  let stateIdx = 0
  const mockProject = {
    name: 'AppAlpha',
    path: '/tmp/AppAlpha',
    phase: 'v0.6',
    phaseEta: '',
    metrics: { percent: 50, doneCount: 1, totalCount: 2, goalsDone: 0, goalsTotal: 0, open: 1, doing: 1, done: 1, bugOpen: 1, ideaOpen: 1 },
    goals: [],
    items: [
      { id: 'b1', kind: 'bug', priority: 'high', status: 'open', title: 'OpenBug', estimateH: 0, actualH: 0 },
      { id: 'b2', kind: 'bug', priority: 'medium', status: 'done', title: 'DoneBug', estimateH: 0, actualH: 0 },
      { id: 'u1', kind: 'upgrade', priority: 'medium', status: 'doing', title: 'DoingUpg', estimateH: 0, actualH: 0 },
      { id: 'n1', kind: 'idea', priority: 'low', status: 'dropped', title: 'DropIdea', estimateH: 0, actualH: 0 },
    ],
  }
  const fakeReactWithData = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    Fragment: 'Fragment',
    useState: (v) => {
      const idx = stateIdx++
      const val = idx === 3 ? { ok: true, registered: true, mode: 'project', project: mockProject } : (typeof v === 'function' ? v() : v)
      return [val, () => {}]
    },
    useRef: (v) => ({ current: v }),
    useEffect: () => {},
    useCallback: (fn) => fn,
  }
  const modWithData = loaded.factory(() => fakeReactWithData)
  const regWithData = []
  modWithData.apply({
    get(k) { return k === 'slots' ? { inject(_s, fn) { return fn() }, register(meta, comp) { regWithData.push({ meta, comp }); return () => {} } } : undefined },
    effect() {},
  })
  const layeredTree = regWithData[0].comp({ sessionId: 'sess-123' })
  const collectClasses = (node, out = []) => {
    if (!node || typeof node !== 'object') return out
    if (node.props && typeof node.props.className === 'string') out.push(node.props.className)
    if (Array.isArray(node.children)) {
      for (const c of node.children) {
        if (Array.isArray(c)) c.forEach((cc) => collectClasses(cc, out))
        else collectClasses(c, out)
      }
    }
    return out
  }
  const classes = collectClasses(layeredTree)
  assert.ok(classes.includes('dp-kind-group'), '应渲染按类型分层的 dp-kind-group')
  assert.ok(classes.includes('dp-status-sub'), '应渲染类型下按状态细分的 dp-status-sub')
  ok('client.js 语法、ModuleLoader 注册、conversation.view 插槽与首帧渲染验证通过')
}

console.log('== 5b. + 菜单 /progress 自绘浮层任务选择器回归 ==')
{
  const clientSrc = readFileSync(CLIENT_JS, 'utf-8')
  let loaded = null
  const fetchResponses = new Map()

  function makeStatefulReact() {
    const states = []
    const refs = []
    const effects = []
    let sIdx = 0
    let rIdx = 0
    let eIdx = 0
    let cleanups = []
    const React = {
      createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
      Fragment: 'Fragment',
      useState(init) {
        const i = sIdx++
        if (!(i in states)) states[i] = typeof init === 'function' ? init() : init
        const set = (next) => {
          states[i] = typeof next === 'function' ? next(states[i]) : next
        }
        return [states[i], set]
      },
      useRef(init) {
        const i = rIdx++
        if (!(i in refs)) refs[i] = { current: init }
        return refs[i]
      },
      useEffect(fn, deps) {
        const i = eIdx++
        const prev = effects[i]
        const changed = !prev || !deps || deps.length !== prev.deps.length || deps.some((d, k) => d !== prev.deps[k])
        if (changed) {
          effects[i] = { fn, deps, dirty: true, cleanup: prev ? prev.cleanup : undefined }
        }
      },
      useCallback: (fn) => fn,
    }
    return {
      React,
      render(Comp, props) {
        sIdx = 0; rIdx = 0; eIdx = 0
        const tree = Comp(props)
        for (const e of effects) {
          if (e && e.dirty) {
            e.dirty = false
            if (typeof e.cleanup === 'function') e.cleanup()
            const ret = e.fn()
            e.cleanup = typeof ret === 'function' ? ret : undefined
            if (typeof ret === 'function') cleanups.push(ret)
          }
        }
        return tree
      },
      unmount() {
        for (const e of effects) {
          if (e && typeof e.cleanup === 'function') e.cleanup()
        }
        cleanups = []
      },
    }
  }

  const flattenNodes = (node, out = []) => {
    if (!node || typeof node !== 'object') return out
    out.push(node)
    if (Array.isArray(node.children)) {
      for (const c of node.children) {
        if (Array.isArray(c)) c.forEach((cc) => flattenNodes(cc, out))
        else flattenNodes(c, out)
      }
    }
    return out
  }

  const stateHost = makeStatefulReact()
  const fakeReact = {
    ...stateHost.React,
  }
  const otherHost = makeStatefulReact()
  const sandbox = {
    window: { __ModuleLoader__: { load(spec) { loaded = spec } } },
    document: {
      getElementById: () => null,
      querySelector: () => null,
      createElement: () => ({ id: '', textContent: '', dataset: {}, setAttribute() {}, remove() {} }),
      head: { appendChild() {} },
      body: { appendChild() {} },
      addEventListener() {},
      removeEventListener() {},
    },
    navigator: {},
    console,
    setTimeout,
    clearTimeout,
    URL,
    encodeURIComponent,
    AbortController,
    fetch: async (url) => {
      const payload = fetchResponses.get(url)
      if (!payload) return { ok: false, status: 404, async json() { return { ok: false, error: 'not found: ' + url } } }
      return { ok: true, status: 200, async json() { return payload } }
    },
  }
  vm.runInNewContext(clientSrc, sandbox, { filename: 'client.js' })
  const mod = loaded.factory(() => fakeReact)

  const registeredCmds = []
  const registeredSlots = []
  let cmdDisposed = false
  const effects = []
  let inputState = { draft: '', draftRev: 1, phase: 'plain', occurrences: [] }
  const setDraftCalls = []
  const notifyCalls = []
  const bailCalls = []
  let focusCalls = 0
  let bailResult = true

  const fakeActx = {
    get(k) {
      if (k !== 'conversation') return undefined
      return {
        input: {
          for() {
            return {
              state: { getSnapshot: () => inputState },
              setDraft(text) { setDraftCalls.push(text); inputState = { ...inputState, draft: text, draftRev: inputState.draftRev + 1 } },
              notify(level, text) { notifyCalls.push({ level, text }) },
              focus() { focusCalls += 1 },
            }
          },
        },
      }
    },
    bail(_c, event, req) {
      bailCalls.push({ event, req })
      return bailResult
    },
  }
  const fakeSessions = { scope: (id) => (id === 'sess-cmd' ? fakeActx : undefined) }
  const fakeCommandUi = {
    register(spec) {
      registeredCmds.push(spec)
      return () => { cmdDisposed = true }
    },
  }
  mod.apply({
    get(k) {
      if (k === 'slots') {
        return {
          inject(_s, fn) { return fn() },
          register(meta, comp) { registeredSlots.push({ meta, comp }); return () => {} },
        }
      }
      return undefined
    },
    effect(fn) { effects.push(fn()) },
    inject(deps, fn) {
      assert.deepEqual(Array.from(deps), ['commandUi', 'sessions'])
      fn({
        get(k) { return k === 'commandUi' ? fakeCommandUi : (k === 'sessions' ? fakeSessions : undefined) },
        effect(eff) { effects.push(eff()) },
      })
    },
  })

  assert.equal(registeredCmds.length, 1, '应向 commandUi 注册 /progress 命令')
  const cmd = registeredCmds[0]
  assert.equal(cmd.name, 'progress')
  assert.equal(cmd.label(), '项目任务')
  assert.equal(cmd.ui.kind, 'action', '应切换为 action 以打开自绘任务选择器浮层')
  assert.equal(cmd.available({ sessionId: 'sess-cmd' }), true)
  assert.equal(cmd.available({}), false)
  const iconVnode = cmd.icon({ size: 16 })
  assert.equal(iconVnode.type, 'svg')

  const overlayEntry = registeredSlots.find((s) => s.meta.name === 'conversation.input.overlay' && s.meta.id === 'dsh-progress-task-picker')
  assert.ok(overlayEntry, '应注册 conversation.input.overlay 自绘任务选择器')
  const OverlayComp = overlayEntry.comp
  assert.equal(stateHost.render(OverlayComp, { sessionId: 'sess-cmd' }), null, '未打开时应渲染 null')

  // 单项目模式：过滤 done/dropped/deleted，顺序 bug -> upgrade -> goal -> idea
  const currentYear = new Date().getFullYear()
  fetchResponses.set('/api/progress/current?session=sess-cmd', {
    ok: true,
    found: true,
    mode: 'project',
    project: {
      name: 'Alpha',
      goals: [
        { id: 'g1', title: '冲刺目标', category: 'goal', status: 'active', eta: '2027-01-20', note: '按期验收' },
        { id: 'g2', title: '已完成目标', category: 'goal', status: 'done' },
      ],
      items: [
        { id: 'i-idea', kind: 'idea', priority: 'low', status: 'open', title: '候选点子' },
        { id: 'i-upg', kind: 'upgrade', priority: 'medium', status: 'open', title: '优化菜单', promptText: '自定义提示词' },
        { id: 'i-bug', kind: 'bug', priority: 'high', status: 'doing', title: '修崩溃', estimateH: 1.5, summary: '启动偶发', createdAt: `${currentYear}-12-29T10:20:00+08:00` },
        { id: 'i-done', kind: 'bug', priority: 'high', status: 'done', title: '已修好' },
        { id: 'i-drop', kind: 'upgrade', priority: 'low', status: 'dropped', title: '已放弃' },
      ],
    },
  })

  // 打开选择器，验证会话隔离 + 过滤胶囊 + 双行卡片
  cmd.ui.run({ sessionId: 'sess-cmd' })
  const modOther = loaded.factory(() => otherHost.React)
  assert.ok(modOther)
  stateHost.render(OverlayComp, { sessionId: 'sess-cmd' })
  await new Promise((r) => setTimeout(r, 15))
  const openTree = stateHost.render(OverlayComp, { sessionId: 'sess-cmd' })
  assert.ok(openTree, '打开后应渲染浮层')
  const openNodes = flattenNodes(openTree)
  const filterPills = openNodes.filter((n) => n.props && n.props.className === 'dp-pk-pill')
  assert.deepEqual(filterPills.map((p) => p.props['data-k']), ['all', 'bug', 'upgrade', 'goal', 'idea'])
  const taskCards = openNodes.filter((n) => n.props && n.props.className === 'dp-pk-item')
  assert.equal(taskCards.length, 4, '应只展示 4 条未完成项（过滤 done/dropped）')
  assert.deepEqual(taskCards.map((c) => c.props['data-k']), ['bug', 'upgrade', 'goal', 'idea'])
  const titles = openNodes.filter((n) => n.props && n.props.className === 'dp-pk-title').map((n) => n.children[0])
  assert.deepEqual(titles, ['修崩溃', '优化菜单', '冲刺目标', '候选点子'])
  assert.ok(openNodes.some((n) => n.props && n.props.className === 'dp-pk-item-sub'), '有摘要/ETA/工时的任务应渲染第二行')
  assert.ok(openNodes.some((n) => n.props && n.props.className === 'dp-pk-tag dp-pk-tag-doing'), '进行中任务应显示进行中标签')
  const dateNode = openNodes.find((n) => n.props && n.props.className === 'dp-pk-date')
  assert.ok(dateNode, '有创建时间的任务应显示生成日期')
  assert.equal(dateNode.children[0], '12-29', '同年生成日期应显示 MM-DD')
  assert.equal(dateNode.props.title, `创建于 ${currentYear}-12-29`)
  assert.equal(openNodes.some((n) => n.props && n.props.className === 'dp-pk-meta'), false, '不应再显示预估工时/ETA')
  assert.equal(openNodes.some((n) => n.props && n.props.className === 'dp-pk-scope'), false, '不应显示右上角项目/聚合胶囊')
  assert.equal(openNodes.some((n) => n.props && n.props.className === 'dp-pk-hints'), false, '不应明示快捷键提示')
  assert.equal(openNodes.some((n) => n.props && n.props.className === 'dp-pk-count'), true, '应保留未完成条数显示')

  // 点击自定义提示词任务 -> 写入并关闭浮层
  inputState = { draft: '', draftRev: 2, phase: 'plain', occurrences: [] }
  taskCards[1].props.onClick()
  assert.equal(
    setDraftCalls.at(-1),
    '自定义提示词\n\n完成后请调用 progress_complete（id: "i-upg", project: "Alpha"）标记完成。',
    '自定义 promptText 也应自动补齐 progress_complete 收尾规则',
  )
  assert.equal(focusCalls, 1)
  assert.equal(stateHost.render(OverlayComp, { sessionId: 'sess-cmd' }), null, '选中后应自动关闭浮层')

  // 已有普通草稿时换行追加，不覆盖原文
  cmd.ui.run({ sessionId: 'sess-cmd' })
  stateHost.render(OverlayComp, { sessionId: 'sess-cmd' })
  await new Promise((r) => setTimeout(r, 15))
  const cards2 = flattenNodes(stateHost.render(OverlayComp, { sessionId: 'sess-cmd' })).filter((n) => n.props && n.props.className === 'dp-pk-item')
  inputState = { draft: '先看下日志', draftRev: 3, phase: 'plain', occurrences: [] }
  cards2[0].props.onClick()
  assert.ok(setDraftCalls.at(-1).startsWith('先看下日志\n\n请处理项目「Alpha」中的'), '非空草稿应换行追加')
  assert.ok(setDraftCalls.at(-1).includes('progress_complete（id: "i-bug", project: "Alpha"）'))

  // 已有 @引用 标签时优先走 slash/input-insert-text 保留芯片
  cmd.ui.run({ sessionId: 'sess-cmd' })
  stateHost.render(OverlayComp, { sessionId: 'sess-cmd' })
  await new Promise((r) => setTimeout(r, 15))
  const cards3 = flattenNodes(stateHost.render(OverlayComp, { sessionId: 'sess-cmd' })).filter((n) => n.props && n.props.className === 'dp-pk-item')
  inputState = { draft: '@a.js ', draftRev: 4, phase: 'plain', occurrences: [{ source: 'file', ref: 'a.js' }] }
  cards3[2].props.onClick()
  assert.equal(bailCalls.length, 1)
  assert.equal(bailCalls[0].event, 'slash/input-insert-text')
  assert.ok(bailCalls[0].req.text.includes('entity: "goal"'))

  // 提交中状态拒绝覆写并提示错误
  cmd.ui.run({ sessionId: 'sess-cmd' })
  stateHost.render(OverlayComp, { sessionId: 'sess-cmd' })
  await new Promise((r) => setTimeout(r, 15))
  const cards4 = flattenNodes(stateHost.render(OverlayComp, { sessionId: 'sess-cmd' })).filter((n) => n.props && n.props.className === 'dp-pk-item')
  inputState = { draft: '正在发送', draftRev: 5, phase: 'sending', occurrences: [] }
  const prevLen = setDraftCalls.length
  cards4[0].props.onClick()
  assert.equal(setDraftCalls.length, prevLen)
  assert.equal(notifyCalls.at(-1)?.level, 'error')

  // 工作区聚合模式：仅拉取 hasProgressJson=true 子项目并按项目分组
  fetchResponses.set('/api/progress/current?session=sess-cmd', {
    ok: true,
    found: true,
    mode: 'workspace',
    workspaceName: 'AllApps',
    children: [
      { name: 'SubA', path: '/ws/SubA', hasProgressJson: true },
      { name: 'NoJson', path: '/ws/NoJson', hasProgressJson: false },
      { name: 'EmptySub', path: '/ws/EmptySub', hasProgressJson: true },
    ],
  })
  fetchResponses.set('/api/progress/project?path=' + encodeURIComponent('/ws/SubA'), {
    ok: true,
    name: 'SubA',
    goals: [],
    items: [{ id: 'sa1', kind: 'bug', priority: 'high', status: 'open', title: '子项目Bug' }],
  })
  fetchResponses.set('/api/progress/project?path=' + encodeURIComponent('/ws/EmptySub'), {
    ok: true,
    name: 'EmptySub',
    goals: [],
    items: [{ id: 'e1', kind: 'upgrade', status: 'done', title: '已完成不展示' }],
  })
  cmd.ui.run({ sessionId: 'sess-cmd' })
  stateHost.render(OverlayComp, { sessionId: 'sess-cmd' })
  await new Promise((r) => setTimeout(r, 15))
  const wsNodes = flattenNodes(stateHost.render(OverlayComp, { sessionId: 'sess-cmd' }))
  const wsCards = wsNodes.filter((n) => n.props && n.props.className === 'dp-pk-item')
  assert.equal(wsCards.length, 1)
  assert.ok(wsNodes.some((n) => n.props && n.props.className === 'dp-pk-group-head'), '工作区聚合模式应显示子项目分组头')
  assert.ok(wsNodes.some((n) => n.props && n.props.className === 'dp-pk-tag dp-pk-tag-high'), '高优任务应显示高优标签')

  // 清理验证
  for (const eff of effects) if (typeof eff === 'function') eff()
  assert.equal(cmdDisposed, true, '卸载时应注销 /progress 命令')
  assert.equal(stateHost.render(OverlayComp, { sessionId: 'sess-cmd' }), null, '卸载后应关闭浮层')
  stateHost.unmount()
  ok('+ 菜单 /progress 自绘浮层（筛选胶囊/双行卡片/单项目/工作区聚合/追加/引用保留/防并发/卸载清理）验证通过')
}

console.log('== 6. 首次无档案自动收集（collect once → free editing） ==')
const bootTmp = mkdtempSync(join(tmpdir(), 'dp-boot-'))
try {
  const projDir = join(bootTmp, 'DemoApp')
  mkdirSync(join(projDir, 'docs', '需求'), { recursive: true })
  writeFileSync(join(projDir, 'package.json'), JSON.stringify({ name: 'demo', version: '1.2.3' }), 'utf-8')
  writeFileSync(join(projDir, 'docs', '需求', 'RQ-20261220-01.md'), [
    '# RQ-20261220-01 · 导出模块收口',
    '',
    '- **状态**：已交付',
  ].join('\n'), 'utf-8')
  writeFileSync(join(projDir, 'docs', '需求', 'RQ-20261228-02.md'), [
    '# RQ-20261228-02 · 暗色主题优化',
    '',
    '- **状态**：进行中',
  ].join('\n'), 'utf-8')
  writeFileSync(join(projDir, 'docs', '变更台账.md'), [
    '# 台账',
    '| ID | 日期 | 状态 | 类型 | 标题 | 锚点 |',
    '|---|---|---|---|---|---|',
    '| [CL-20261228-01](#x) | 2026-12-28 | `待验证` | 修复 | 按钮失焦问题 | `a.js::b` |',
    '| [CL-20261228-02](#x) | 2026-12-28 | `已落地` | 新功能 | 已完成不应导入 | `a.js::c` |',
    '| [CL-20261228-03](#x) | 2026-12-28 | `待验证` | 修复 | 泄露 sk-1234567890abcdefghijklmnop | `a.js::d` |',
  ].join('\n'), 'utf-8')
  writeFileSync(join(projDir, 'TODO.md'), [
    '- [x] 完成初始化脚手架',
    '- [ ] 补充 Windows 打包验证',
    '- [ ] 配置 token=super_secret_value_12345',
  ].join('\n'), 'utf-8')

  const entry = { name: 'DemoApp', path: projDir }
  const preview = scanProjectBootstrap(entry)
  assert.equal(preview.phase, 'v1.2.3')
  assert.equal(preview.goals.length, 2)
  assert.equal(preview.items.length, 2, '不应从 docs/变更台账.md 导入条目，仅保留 2 条 TODO')

  const first = bootstrapAllMissing([entry])
  assert.equal(first.length, 1)
  assert.equal(first[0].changed, true)
  const doc1 = readProgressDoc(entry).doc
  assert.equal(doc1.phase, 'v1.2.3')
  assert.equal(doc1.goals.length, 2)
  assert.equal(doc1.goals.every((g) => g.eta === ''), true, '自动收集不应把 RQ 创建日期当成 ETA 截止日')
  assert.equal(doc1.items.length, 2)
  assert.equal(doc1.items.every((i) => i.estimateH === 0), true, '自动收集不应强行编造预估工时')
  assert.equal(doc1.items.some((i) => i.sourceKey.startsWith('bootstrap:cl:')), false, '不应从变更台账收集未打勾条目')
  assert.equal(computeMetrics(doc1).hasEstimate, false, '未设置预估工时时 hasEstimate 应为 false')

  const todoItem = doc1.items.find((i) => i.sourceKey.startsWith('bootstrap:todo:') && i.status === 'open')
  const edited = patchItemById(doc1, todoItem.id, { title: '人改过的新标题', status: 'done' })
  saveProgressDoc(entry, edited.doc)

  const autoAgain = bootstrapAllMissing([entry])
  assert.equal(autoAgain.length, 0, '已存在 progress.json 时自动启动绝不回扫')

  const manualAgain = bootstrapProject(entry, { onlyIfMissing: false })
  assert.equal(manualAgain.changed, false, '手动再收集也不覆盖已编辑/已完成条目')
  const doc2 = readProgressDoc(entry).doc
  const after = doc2.items.find((i) => i.id === todoItem.id)
  assert.equal(after.title, '人改过的新标题')
  assert.equal(after.status, 'done')
  ok('首次自动收集（仅 RQ/TODO/version，跳过变更台账）、敏感词过滤与后续自由编辑保护通过')
} finally {
  rmSync(bootTmp, { recursive: true, force: true })
}

console.log('== 7. v0.6.0 回归：解耦/输入校验/防覆写/市场元数据 ==')
const regTmp = mkdtempSync(join(tmpdir(), 'dp-reg-'))
try {
  // 7.1 日期与状态严格校验
  assert.equal(isValidDateStr('2026-12-30'), true)
  assert.equal(isValidDateStr('2026-13-45'), false)
  assert.equal(isValidDateStr('tomorrow'), false)
  let d = emptyDoc('RegApp')
  d = createOrUpdateGoal(d, { id: 'g1', title: 'G1', eta: '2027-01-15' }).doc
  assert.throws(() => createOrUpdateGoal(d, { title: 'BadDate', eta: '2027-99-99' }), /日期格式无效/)
  assert.throws(() => patchGoalById(d, 'g1', { status: 'invalid' }), /不支持的目标状态/)
  assert.throws(() => patchGoalById(d, 'g1', { title: '   ' }), /不能为空/)
  d = createOrUpdateItem(d, { id: 'i1', title: 'I1', kind: 'upgrade', eta: '2027-02-01' }).doc
  assert.equal(d.items[0].eta, '2027-02-01')
  assert.throws(() => patchItemById(d, 'i1', { title: '' }), /不能为空/)
  assert.throws(() => patchItemById(d, 'i1', { eta: 'not-a-date' }), /日期格式无效/)
  assert.throws(() => setProjectPhase(d, { phaseEta: '2026-02-30' }), /日期格式无效/)

  // 7.2 密钥守卫全字段一致性（sourceKey / phase / api_key / 短 sk-）
  assert.throws(() => createOrUpdateItem(emptyDoc('S'), { title: 'ok', sourceKey: 'sk-1234567890abcdefghij' }), /安全校验拒绝/)
  assert.throws(() => createOrUpdateItem(emptyDoc('S'), { title: 'ok', summary: 'api_key=abcdef123456' }), /安全校验拒绝/)
  assert.throws(() => setProjectPhase(emptyDoc('S'), { phase: 'token=super_secret_123456' }), /安全校验拒绝/)

  // 7.3 bootstrap 多目录 RQ 去重 + 真实来源路径
  const multiRqDir = join(regTmp, 'MultiRq')
  mkdirSync(join(multiRqDir, 'docs', 'requirements'), { recursive: true })
  mkdirSync(join(multiRqDir, '需求'), { recursive: true })
  writeFileSync(join(multiRqDir, 'docs', 'requirements', 'RQ-20261201-01.md'), '# RQ-20261201-01 · English Spec\n\n- **状态**：进行中\n', 'utf-8')
  writeFileSync(join(multiRqDir, '需求', 'RQ-20261201-01.md'), '# RQ-20261201-01 · Duplicate Spec\n\n- **状态**：进行中\n', 'utf-8')
  const rqScan = scanProjectBootstrap({ name: 'MultiRq', path: multiRqDir })
  assert.equal(rqScan.goals.length, 1, '同名 RQ 文件应去重')
  assert.ok(rqScan.goals[0].note.includes('需求/RQ-20261201-01.md'), 'note 应记录真实相对路径')
  assert.equal(rqScan.goals[0].note.includes('docs/需求/'), false, '不应硬编码 docs/需求/')

  // 7.4 projects.json 原子写 .bak 与损坏防覆写
  const cfgFile = join(regTmp, 'projects.json')
  const realProj = join(regTmp, 'RealProj')
  mkdirSync(realProj, { recursive: true })
  saveRootsConfig(cfgFile, [{ name: 'RealProj', path: realProj }])
  saveRootsConfig(cfgFile, [{ name: 'RealProj', path: realProj }])
  assert.equal(existsSync(`${cfgFile}.bak`), true, 'saveRootsConfig 覆盖应生成 .bak')
  assert.equal(loadRootsConfig(cfgFile).error, '')

  // 7.5 GET /overview 无副作用 + POST /bootstrap 拒假路径 + sync-import path/容错/详情 + 未纳管预览
  const routes = []
  const fakeCtx = {
    get(key) {
      if (key === 'webServer') return { register(r) { routes.push(r); return () => {} } }
      return undefined
    },
    effect(fn) { return fn() },
  }
  registerRoutes(fakeCtx, { projectsFile: cfgFile, discoveredDirs: () => [] })
  const ovNoWrite = await callRoute(routes, 'GET', '/api/progress/overview')
  assert.equal(ovNoWrite.status, 200)
  assert.equal(existsSync(join(realProj, PROGRESS_DIR, 'progress.json')), false, 'GET /overview 不应创建 progress.json')

  const missingDir = join(regTmp, 'DoesNotExist')
  const badBoot = await callRoute(routes, 'POST', '/api/progress/bootstrap', { path: missingDir, name: 'Ghost' })
  assert.equal(badBoot.status, 400)
  assert.equal(existsSync(missingDir), false, 'POST /bootstrap 不应凭空创建不存在目录')

  const okAdd = await callRoute(routes, 'POST', '/api/progress/projects', { action: 'add', path: realProj, name: 'RealProj' })
  assert.equal(okAdd.status, 200)
  const syncByPath = await callRoute(routes, 'POST', '/api/progress/sync-import', {
    path: realProj,
    items: [
      { title: '   ', kind: 'bug', sourceKey: 'empty:1' },
      { title: '合法条目', kind: 'idea', sourceKey: 'valid:1', eta: '2027-03-01' },
    ],
  })
  assert.equal(syncByPath.status, 200)
  assert.equal(syncByPath.json.stats.itemsCreated, 1)
  assert.equal(syncByPath.json.stats.itemsSkipped, 1)
  assert.ok(Array.isArray(syncByPath.json.skippedDetails) && syncByPath.json.skippedDetails.length === 1)

  const syncSecret = await callRoute(routes, 'POST', '/api/progress/sync-import', {
    project: 'RealProj',
    items: [{ title: 'bad', summary: 'token=super_secret_value_123456' }],
  })
  assert.equal(syncSecret.status, 400)
  assert.equal(syncSecret.json.code, 'secret_rejected')

  // 未纳管但存在 progress.json 的子项目只读预览
  const unregChild = join(regTmp, 'UnregChild')
  saveProgressDoc({ name: 'UnregChild', path: unregChild }, createOrUpdateItem(emptyDoc('UnregChild'), { title: 'ChildTask' }).doc)
  const previewRes = await callRoute(routes, 'GET', `/api/progress/project?path=${encodeURIComponent(unregChild)}`)
  assert.equal(previewRes.status, 200)
  assert.equal(previewRes.json.registered, false)
  assert.equal(previewRes.json.items.length, 1)

  // progress_status 单项目 totals 口径完整 + buildCatalog 含 ideaOpen
  const [statusTool, upsertTool] = buildProgressToolSpecs({ configuredProjects: () => [{ name: 'RealProj', path: realProj }] })
  await upsertTool.execute({ project: 'RealProj', entity: 'item', title: '带日期任务', kind: 'upgrade', eta: '2027-04-01' })
  const singleSt = await statusTool.execute({ project: 'RealProj' })
  for (const key of ['doneCount', 'totalCount', 'ideaOpen', 'hasEstimate']) {
    assert.ok(key in singleSt.totals, `progress_status 单项目 totals 缺失字段 ${key}`)
  }
  assert.equal(singleSt.totals.ideaOpen, 1)
  const catCheck = await callRoute(routes, 'GET', '/api/progress/catalog')
  assert.equal(catCheck.json.entries[0].ideaOpen, 1)

  // 7.6 配置文件损坏防覆写保护
  writeFileSync(cfgFile, '{ broken json', 'utf-8')
  const ovCorrupt = await callRoute(routes, 'GET', '/api/progress/overview')
  assert.equal(ovCorrupt.status, 200)
  assert.ok(ovCorrupt.json.configError, 'overview 应透出 configError')
  const addOnCorrupt = await callRoute(routes, 'POST', '/api/progress/projects', { action: 'add', path: realProj })
  assert.equal(addOnCorrupt.status, 500)
  assert.equal(addOnCorrupt.json.code, 'config_corrupted')
  assert.equal(readFileSync(cfgFile, 'utf-8'), '{ broken json', '损坏配置不得被覆写')

  // 7.7 市场发布元数据核验
  const pkgRoot = join(HERE, '..')
  const pkg = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf-8'))
  assert.equal(pkg.name, 'dsh-progress-panel')
  const patchYml = readFileSync(join(pkgRoot, 'cordis.patch.yml'), 'utf-8')
  assert.ok(patchYml.includes('name: dsh-progress-panel'), 'cordis.patch.yml 必须匹配 package.json 包名')
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
  assert.equal(pkg.exports['./icon'], './icon.svg')
  for (const loc of ['en', 'zh']) {
    const locJson = JSON.parse(readFileSync(join(pkgRoot, 'locale', `${loc}.json`), 'utf-8'))
    assert.ok(locJson.meta?.title && locJson.meta?.description && locJson.meta?.detail)
    const detailPath = join(pkgRoot, locJson.meta.detail)
    assert.equal(existsSync(detailPath), true, `缺失 detail 文档: ${locJson.meta.detail}`)
    const detailLines = readFileSync(detailPath, 'utf-8').trim().split(/\r?\n/)
    assert.equal(detailLines.length, 1, `${locJson.meta.detail} 必须只有一行图片`)
    const imgMatch = detailLines[0].match(/^!\[[^\]]+\]\(([^)]+)\)$/)
    assert.ok(imgMatch, `${locJson.meta.detail} 图片语法不合规`)
    assert.equal(existsSync(join(dirname(detailPath), imgMatch[1])), true, `缺失预览图: ${imgMatch[1]}`)
  }
  const iconSvg = readFileSync(join(pkgRoot, 'icon.svg'), 'utf-8')
  assert.ok(iconSvg.includes('viewBox="0 0 36 36"'))
  assert.equal(/<(?:text|style|script|image|foreignObject)\b/i.test(iconSvg), false)
  const previewSvg = readFileSync(join(pkgRoot, 'docs', 'preview.svg'), 'utf-8')
  assert.ok(previewSvg.includes('viewBox="0 0 640 360"'))
  assert.equal(/<(?:text|style|script|foreignObject)\b/i.test(previewSvg), false)
  const clientSrc = readFileSync(CLIENT_JS, 'utf-8')
  assert.equal(clientSrc.includes('__dpToastTimer'), false, '不应污染 window 全局定时器')
  assert.ok(clientSrc.includes('bottom:calc(var(--dsh-composer-height,152px) + 12px)'), '面板底部应动态避开对话框并保留边距')
  assert.ok(clientSrc.includes('.dp-toast{position:fixed;right:22px;bottom:calc(var(--dsh-composer-height,152px) + 18px)'), 'Toast 应动态位于对话框上方')

  // 7.8 自定义 promptText 写入层自动补齐 progress_complete 收尾规则（空值保持为空、已有不重复）
  const pDoc0 = { schema: 1, project: 'PromptRuleProj', phase: '', phaseEta: '', goals: [], items: [] }
  const pEmpty = createOrUpdateItem(pDoc0, { id: 'i-pr-empty', title: '无自定义提示词', kind: 'upgrade' })
  assert.equal(pEmpty.item.promptText, '', '空 promptText 应保持为空以动态生成默认指令')
  const pCustom = createOrUpdateItem(pEmpty.doc, { id: 'i-pr-custom', title: '有自定义提示词', kind: 'bug', promptText: '修完跑测试' })
  assert.equal(
    pCustom.item.promptText,
    '修完跑测试\n\n完成后请调用 progress_complete（id: "i-pr-custom", project: "PromptRuleProj"）标记完成。',
    '新增自定义 promptText 应自动补齐带 id/project 的 progress_complete 规则',
  )
  const pDup = createOrUpdateItem(pCustom.doc, {
    id: 'i-pr-custom',
    title: '有自定义提示词',
    kind: 'bug',
    promptText: pCustom.item.promptText,
  }, { fromAutomation: true })
  assert.equal(pDup.action, 'skipped', '重复写入带规则 promptText 应完全幂等')
  const pPatched = patchItemById(pCustom.doc, 'i-pr-custom', { promptText: '更新指令正文' })
  assert.equal(
    pPatched.item.promptText,
    '更新指令正文\n\n完成后请调用 progress_complete（id: "i-pr-custom", project: "PromptRuleProj"）标记完成。',
    'patch 更新自定义 promptText 也应自动补齐规则',
  )

  ok('v0.6.0 全部回归校验（日期/状态/密钥/防覆写/只读overview/sync-import/未纳管预览/市场元数据）通过')
} finally {
  rmSync(regTmp, { recursive: true, force: true })
}

console.log(`\n全部通过 (${passed} 项检查)`)
