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
  patchItemById,
  readProgressDoc,
  saveProgressDoc,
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

  const m = computeMetrics(doc)
  // 直观计数口径：goals 1/2 (50%), items 1/3 (33.3%), 合计 2/5 (40%)
  assert.equal(m.goalPercent, 50)
  assert.equal(m.itemPercent, 33.3)
  assert.equal(m.doneCount, 2)
  assert.equal(m.totalCount, 5)
  assert.equal(m.percent, 40)
  assert.equal(m.bugOpen, 1)
  assert.equal(m.open, 1)
  assert.equal(m.doing, 1)
  assert.equal(m.done, 1)
  assert.equal(m.dropped, 1)
  assert.equal(m.remainingHours, 2)
  assert.equal(m.estimateHours, 9)
  assert.equal(m.actualHours, 8.5)
  ok('直观完成度（done/total）、工时剩余（负值归零）、Bug 计数、软删/放弃剔除准确')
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
  assert.ok(loaded && loaded.id === 'dsh-progress', 'client.js 必须通过 __ModuleLoader__.load 注册 dsh-progress')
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
  assert.equal(registered.length, 1, '应仅向 conversation.view 注册')
  assert.equal(registered[0].meta.name, 'conversation.view')
  assert.equal(registered[0].meta.id, 'dsh-progress')
  assert.equal(registered[0].meta.order, 125)
  assert.equal(registered[0].meta.label(), '项目进度')
  assert.equal(registered[0].meta.inject('sess-123').sessionId, 'sess-123')
  const tree = registered[0].comp({ sessionId: 'sess-123' })
  assert.equal(tree.props.className, 'dp-page')
  ok('client.js 语法、ModuleLoader 注册、conversation.view 插槽与首帧渲染验证通过')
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
  assert.equal(preview.phase, 'v1.2.3（初始导入）')
  assert.equal(preview.goals.length, 2)
  assert.equal(preview.items.length, 2, '不应从 docs/变更台账.md 导入条目，仅保留 2 条 TODO')

  const first = bootstrapAllMissing([entry])
  assert.equal(first.length, 1)
  assert.equal(first[0].changed, true)
  const doc1 = readProgressDoc(entry).doc
  assert.equal(doc1.phase, 'v1.2.3（初始导入）')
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

console.log(`\n全部通过 (${passed} 项检查)`)
