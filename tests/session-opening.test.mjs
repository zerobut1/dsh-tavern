import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { helperClient, helperHostHarness } from './fixtures/helper-host-harness.mjs'
import { createSessionOpeningChanges, sessionOpeningDescriptor, selectSessionOpening } from '../tavern-plugin/lib/domain/session-opening.js'
import { createTavernScriptHostAdapter } from '../tavern-plugin/lib/domain/tavern-script-host-adapter.js'
import { createWorldBookLibrary } from '../tavern-plugin/lib/domain/worldbook-library.js'
import { openingSettlementContext } from '../tavern-plugin/lib/domain/settlement-turn.js'

const card = { name: '测试卡', first_mes: '【首页】', alternate_greetings: ['实际开场', ''] }
const initial = () => ({ id: 'chat', sessionId: 'session', mode: 'story', messages: [{ role: 'assistant', text: '【首页】', greeting: true }] })

for (const method of ['saveChat', 'setChatMessage', 'setChatMessages', 'swipe.to']) test('第 0 楼兼容接口原地切换开场：' + method, async () => {
  const chat = initial()
  const descriptor = sessionOpeningDescriptor(chat, card)
  const calls = []
  let listener
  const parent = { postMessage(data) {
    calls.push(data.method)
    assert.equal(data.args.expectedOpeningVersion, descriptor.version)
    Promise.resolve().then(() => {
      const selection = selectSessionOpening({ chat, card, ...data.args })
      chat.messages[0].openingChoiceId = selection.id
      return { selectedIndex: data.args.swipeId, lifecycleRevision: 1, openingVersion: sessionOpeningDescriptor(chat, card).version }
    }).then(result => listener({ source: parent, data: { type: 'dsh-tavern-helper-response', token: 't', requestId: data.requestId, ok: true, result } }))
  } }
  const w = { parent, setTimeout, clearTimeout, Map, addEventListener(_name, fn) { listener = fn } }; w.window = w
  const html = helperClient.buildTavernFrameDocument({ token: 't', content: '', helperContext: { openingHost: descriptor } })
  const script = html.match(/<script data-dsh-tavern-session-opening>([\s\S]*?)<\/script>/)
  assert.ok(script, '正式消息必须加载开场宿主接口')
  vm.runInNewContext(script[1], w)
  if (method === 'swipe.to') {
    const ctx = w.SillyTavern.getContext()
    await assert.rejects(ctx.swipe.to(null, 'right', { forceMesId: 1, forceSwipeId: 1 }), /开场/)
    await assert.rejects(ctx.swipe.to(null, 'right', { forceMesId: 0, forceSwipeId: 99 }), /开场/)
    await ctx.swipe.to(null, 'right', { forceMesId: 0, forceSwipeId: 1 })
  } else if (method === 'setChatMessage') {
    await w.setChatMessage('实际开场', 0, { swipe_id: 1, refresh: 'display_and_render_current' })
  } else if (method === 'setChatMessages') {
    await w.setChatMessages([{ message_id: 0, swipe_id: 1 }])
  } else {
    w.SillyTavern.chat[0].swipe_id = 1
    w.SillyTavern.chat[0].mes = w.SillyTavern.chat[0].swipes[1]
    await w.SillyTavern.saveChat()
    await w.SillyTavern.reloadCurrentChat()
  }
  assert.deepEqual(calls, ['switchSessionOpening'])
  assert.equal(chat.sessionId, 'session')
  assert.equal(chat.messages[0].openingChoiceId, 'alternate:0')
  assert.equal(w.SillyTavern.chat[0].mes, '实际开场')
})

test('会话内开场阶段执行 /sys … | /cut 0 | /trigger 写入开局设定并阻断剧情开始后重复覆盖', async () => {
  let stored = {
    id: 'chat-opening-sys',
    sessionId: 'session-1',
    mode: 'story',
    cardPath: 'cards/daoyuan.json',
    tavernHelperLifecycleRevision: 2,
    mvu: { enabled: true, openingInitialization: { version: 2, status: 'pending' } },
    messages: [{
      role: 'assistant',
      greeting: true,
      swipeId: 1,
      text: '[重塑仙缘]',
      sourceText: '[重塑仙缘]',
      swipes: ['【首页】', '[重塑仙缘]'],
      variables: [{}, { stat_data: { 主角: { 境界: '筑基初期' } }, schema: { type: 'object' } }]
    }]
  }
  const ensured = []
  const session = { events: [], surface: { nodes: [] } }
  const opening = createSessionOpeningChanges({
    chats: {
      resolve: async () => structuredClone(stored),
      update: async (_id, mutate) => { const next = structuredClone(stored); mutate(next); stored = next; return structuredClone(stored) },
      openingSwitchState: async () => structuredClone(stored)
    },
    cards: { readChat: async () => card },
    snapshots: { rebuildPrefix: async () => ({ cardContextSnapshot: '含开局世界书的新前缀', cardContextRevision: 2 }) },
    native: {
      wait: async () => ({ session, agent: { phase: { kind: 'idle' } } }),
      assertReplacementAllowed() {},
      ensurePrefix: async (_s, text, rev) => ensured.push({ text, rev }),
      flush: async () => {}
    },
    scriptContinuity: {},
    serialize: (_id, work) => work(),
    now: () => 123456
  })

  const res = await opening.applyOpeningCommand('session-1', {
    line: '/sys [仙缘已定]\n**道号**: 林玄\n**容貌**: 眉目如画\n**出身**: 散修\n**功法**: 青莲剑诀 | /cut 0 | /trigger'
  })
  assert.deepEqual(res, { applied: true, input: '继续。', lifecycleRevision: 3 })
  assert.equal(stored.openingPrepared, true)
  assert.equal(stored.messages.length, 1)
  assert.equal(stored.messages[0].role, 'system')
  assert.equal(stored.messages[0].openingSetup, true)
  assert.equal(stored.messages[0].variables[0].stat_data.主角.境界, '筑基初期')
  assert.equal(stored.mvu.openingInitialization.status, 'complete')
  assert.equal(stored.tavernScriptPrompts[0].id, 'dsh-opening-system')
  assert.match(stored.tavernScriptPrompts[0].content, /林玄[\s\S]*眉目如画[\s\S]*青莲剑诀/)
  assert.deepEqual(ensured, [{ text: '含开局世界书的新前缀', rev: 2 }])

  // 模拟第一轮正文已落盘：结算上下文应包含开局设定，且再次执行开局 /sys 应被拒绝
  stored.messages.push({ role: 'user', text: '继续。' }, { role: 'assistant', text: '首轮正文' })
  assert.match(openingSettlementContext(stored.messages, 2), /林玄[\s\S]*青莲剑诀/)
  await assert.rejects(
    opening.applyOpeningCommand('session-1', { line: '/sys 二次覆盖 | /cut 0 | /trigger' }),
    /已有剧情/
  )
})

test('会话内 Helper 创建独立世界书、调用 createLorebookEntry 写入并自动绑定到当前人物卡', async () => {
  const files = new Map()
  const bindings = new Map()
  const cards = new Map([['cards/daoyuan.json', {
    name: '道渊', character_book: { name: '道渊主书', entries: [{ id: 0, comment: '主设定', content: '玄天界', enabled: true, keys: [] }] }
  }]])
  const library = createWorldBookLibrary({
    normalizePath: (p, kind) => String(p).startsWith(kind + 's/') ? p : kind + 's/' + p,
    removeStandalone: async () => {},
    resources: {
      async globalSources() { return [] },
      async setGlobal() {},
      async list() { return [...files.keys()] },
      async readText(p) { return files.get(p) },
      async metadata() { return { importedAt: 1, updatedAt: 2 } },
      async import(prepared, working) { const p = 'worldbooks/' + prepared.name; files.set(p, JSON.stringify(working)); return p },
      async write(p, text) { files.set(p, text) },
      async bindingForCard(cardPath) {
        const value = bindings.get(cardPath)
        if (!value) return { kind: 'default' }
        return { kind: 'multiple', sources: value.map(s => ({ ...s, available: true })) }
      },
      async bind(cardPath, locator) { bindings.set(cardPath, locator) },
      async bindMany(cardPath, sources) { bindings.set(cardPath, structuredClone(sources)) },
      async unbind(cardPath) { bindings.delete(cardPath) }
    },
    cards: { listPaths: async () => [...cards.keys()], read: async p => cards.get(p), update: async () => {} }
  })
  const chat = { id: 'c1', sessionId: 's1', cardPath: 'cards/daoyuan.json', mode: 'story', mvu: { enabled: true }, messages: [] }
  const adapter = createTavernScriptHostAdapter({
    resolveChat: async () => chat,
    writeChat: async () => chat,
    scriptDispatch: {},
    readCard: async () => cards.get(chat.cardPath),
    readExtensions: async () => ({ helperScripts: [{ id: 's', enabled: true, type: 'script', content: '1' }], regexScripts: [] }),
    worldBooks: library
  })
  let harness
  harness = helperHostHarness({
    sessionId: 's1',
    chatId: 'c1',
    characterName: '道渊',
    hostWorldbookBridge: true,
    worldbook: { name: '道渊主书', entries: [] },
    messages: []
  }, {
    onCall(msg) {
      if (msg.type !== 'dsh-tavern-helper-call') return
      const run = msg.method === 'createTavernHelperWorldbook'
        ? adapter.createWorldbook('s1', msg.args.name, msg.args.entries, 0)
        : msg.method === 'getTavernHelperWorldbook'
          ? adapter.getWorldbook('s1', msg.args.name, false, msg.args.knownVersion)
          : msg.method === 'patchTavernHelperWorldbook'
            ? adapter.patchWorldbook('s1', msg.args.name, msg.args.patch, false)
            : Promise.reject(new Error('unexpected: ' + msg.method))
      run.then(res => harness.reply(msg, res), err => harness.reply(msg, err.message, false))
    }
  })

  assert.equal(await harness.window.createLorebook('开局创建人物'), true)
  const createdUid = await harness.window.createLorebookEntry('开局创建人物', {
    comment: '主角开局', content: '青莲剑修', enabled: true, type: 'constant', keys: []
  })
  assert.notEqual(createdUid, null)
  const bound = await library.bound('cards/daoyuan.json', cards.get('cards/daoyuan.json'), chat)
  assert.ok(bound.view.entries.some(e => e.content === '玄天界'))
  assert.ok(bound.view.entries.some(e => e.content === '青莲剑修'))
  assert.equal(bindings.get('cards/daoyuan.json').length, 2)
  assert.equal(bindings.get('cards/daoyuan.json')[1].path, 'worldbooks/开局创建人物.json')
})
