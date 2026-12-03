import assert from 'node:assert/strict'
import test from 'node:test'
import { createPlayWorldBook } from '../tavern-plugin/lib/domain/play-world-book.js'
import { createForegroundWorldbook } from '../tavern-plugin/lib/domain/foreground-worldbook.js'
import { createPlayCardSnapshots } from '../tavern-plugin/lib/domain/play-card-snapshots.js'
import { applyWorldInfoRegexTemplates } from '../tavern-plugin/lib/domain/worldbook-regex.js'
import { inspectWorldBookDocument } from '../tavern-plugin/lib/domain/worldbook-resource.js'

function worldBookRecord(entries) {
  return {
    source: { kind: 'embedded', path: 'cards/test.json' },
    document: { name: '测试世界书', entries },
    view: inspectWorldBookDocument({ name: '测试世界书', entries })
  }
}

const regexScripts = [
  {
    id: 'beauty-picker',
    scriptName: '绝色抽签',
    findRegex: '/\\[RANDOM_BEAUTY\\]/g',
    replaceString: "<%= (() => { const pool = ['沈青璃', '苏映雪']; const picked = pool[Math.floor(Math.random() * pool.length)]; window.parent.TavernHelper.injectPrompts([{ id: 'beauty', position: 'none', content: picked, should_scan: true }, { id: 'ignored', position: 'none', content: '不应被扫描的旁白', should_scan: false }]); return picked; })() %>",
    placement: [5],
    disabled: false,
    markdownOnly: false,
    promptOnly: true
  },
  {
    id: 'npc-picker',
    scriptName: '偶遇人物',
    findRegex: '/\\[RANDOM_NPC\\]/g',
    replaceString: "<%= (() => { const pool = ['墨清寒', '白昭宁']; const picked = pool[Math.floor(Math.random() * pool.length)]; window.parent.TavernHelper.injectPrompts([{ id: 'npc', position: 'none', content: picked, should_scan: true }]); return picked; })() %>",
    placement: [5],
    disabled: false,
    markdownOnly: false,
    promptOnly: true
  },
  {
    id: 'combat-dice',
    scriptName: '战斗骰子',
    findRegex: '/\\[RANDOM_ROLL\\]/g',
    replaceString: '{{random::11::22::33::44}}',
    placement: [5],
    disabled: false,
    markdownOnly: false,
    promptOnly: true
  },
  {
    id: 'markdown-only-ignored',
    scriptName: '仅显示正则',
    findRegex: '/\\[RANDOM_ROLL\\]/g',
    replaceString: '不应生效',
    placement: [5],
    disabled: false,
    markdownOnly: true,
    promptOnly: false
  }
]

test('placement 5 正则在 MVU 结算规则中求值并关联抽中角色世界书设定', async () => {
  const book = worldBookRecord([
    { uid: 1, comment: '常驻总纲', content: '世界背景总纲', constant: true, enabled: true, keys: [] },
    { uid: 2, comment: '[mvu_update]榜单更新规则', content: '本期新晋候选人：[RANDOM_BEAUTY]。必须使用世界书已有角色资料。', constant: false, enabled: true, keys: [] },
    { uid: 3, comment: '人物：沈青璃', content: '沈青璃，青云宗剑修，冰灵根。', constant: false, enabled: true, keys: ['沈青璃'] },
    { uid: 4, comment: '人物：苏映雪', content: '苏映雪，丹霞谷丹师，火木双灵根。', constant: false, enabled: true, keys: ['苏映雪'] },
    { uid: 5, comment: '不应被召回', content: '这是不应被扫描的旁白设定。', constant: false, enabled: true, keys: ['不应被扫描的旁白'] }
  ])
  const card = { name: '道渊', extensions: { regex_scripts: regexScripts } }
  const chat = { id: 'chat-1', sessionId: 'sess-1', cardPath: 'cards/test.json', messages: [], macroState: { userName: '林风' } }
  const { mvuUpdateRules } = createPlayWorldBook({
    worldBooks: { bound: async () => book },
    readChatCard: async () => card,
    poolEntries: async () => [],
    readOnlyTemplateRuntime: async () => ({ render: async text => ({ ok: true, text, scopes: {} }) }),
    regexScripts: async () => regexScripts
  })

  const first = await mvuUpdateRules(chat, card, { messageId: 'm-1', swipeId: 0, message: { turn: 1 } })
  const second = await mvuUpdateRules(chat, card, { messageId: 'm-1', swipeId: 0, message: { turn: 1 } })
  assert.deepEqual(first, second, '同一结算目标的随机抽取应确定性一致')

  const joined = first.join('\n\n')
  assert.doesNotMatch(joined, /\[RANDOM_BEAUTY\]|<%/)
  const picked = joined.includes('沈青璃') ? '沈青璃' : '苏映雪'
  assert.match(joined, /本期新晋候选人：(沈青璃|苏映雪)/)
  assert.match(joined, /【本轮关联世界书设定/)
  assert.ok(joined.includes(picked === '沈青璃' ? '青云宗剑修' : '丹霞谷丹师'), '应附带抽中角色的世界书资料')
  assert.doesNotMatch(joined, /不应被扫描的旁白设定/, 'should_scan: false 不应触发召回')
  assert.doesNotMatch(joined, /世界背景总纲/, '常驻世界书不应重复塞进关联设定块')
})

test('placement 5 正则将动态常驻条目移出静态前缀、逐轮求值并将扫描词传入前台召回', async () => {
  const book = worldBookRecord([
    { uid: 1, comment: '纯静态世界观', content: '玄天界分为东洲与北域。', constant: true, enabled: true, keys: [] },
    { uid: 2, comment: '[mvu_plot]动态偶遇', content: '本轮可偶遇人物：[RANDOM_NPC]', constant: true, enabled: true, keys: [] },
    { uid: 3, comment: '[mvu_plot]战斗审查', content: '本轮天道判定点数：[RANDOM_ROLL]', constant: true, enabled: true, keys: [] },
    { uid: 4, comment: '角色：墨清寒', content: '墨清寒，北域寒潭散修。', constant: false, enabled: true, keys: ['墨清寒'] },
    { uid: 5, comment: '角色：白昭宁', content: '白昭宁，东洲天机阁弟子。', constant: false, enabled: true, keys: ['白昭宁'] }
  ])
  const staticEntryBefore = book.view.entries[0]
  const applied = applyWorldInfoRegexTemplates(book.view.entries, regexScripts)
  assert.equal(applied[0], staticEntryBefore, '未命中正则的静态常驻条目应保持原对象引用')
  assert.equal(applied[1].worldInfoRegexMatched, true)
  assert.equal(applied[2].worldInfoRegexMatched, true)

  const card = { name: '道渊', extensions: { regex_scripts: regexScripts } }
  const chat = { id: 'chat-2', sessionId: 'sess-2', cardPath: 'cards/test.json', messages: [], macroState: { userName: '林风' } }
  const snapshots = createPlayCardSnapshots({
    worldBooks: { bound: async () => book },
    planner: { plan: async ({ worldBookContext }) => ({ text: worldBookContext }) },
    readCard: async () => card,
    readLatestCard: async () => card,
    writeChat: async next => next,
    regexScripts: async () => regexScripts
  })
  const fixedPrefix = await snapshots.constantContext(chat, card)
  assert.match(fixedPrefix, /玄天界分为东洲与北域/)
  assert.doesNotMatch(fixedPrefix, /\[RANDOM_NPC\]|\[RANDOM_ROLL\]|动态偶遇|战斗审查/, '命中动态正则的常驻条目不应烘焙进静态前缀')

  const { playWorldBook } = createPlayWorldBook({
    worldBooks: { bound: async () => book },
    readChatCard: async () => card,
    poolEntries: async () => [],
    readOnlyTemplateRuntime: async () => ({ render: async text => ({ ok: true, text, scopes: {} }) }),
    regexScripts: async () => regexScripts
  })
  const project = createForegroundWorldbook({
    bound: async (_cardPath, resolvedCard, resolvedChat) => playWorldBook(resolvedChat, resolvedCard),
    runtime: async () => ({ render: async text => ({ ok: true, text, scopes: {} }) }),
    globalVariables: async () => ({}),
    templateSettings: async () => ({ enabled: false })
  })

  const projected = await project({
    requestKey: 'turn-1',
    chat,
    card,
    turn: 1,
    userText: '在坊市闲逛'
  })
  assert.equal(projected.error, null)
  assert.match(projected.staticPrefix, /玄天界分为东洲与北域/)
  assert.doesNotMatch(projected.staticPrefix, /本轮可偶遇人物|本轮天道判定点数/)
  assert.match(projected.context, /本轮可偶遇人物：(墨清寒|白昭宁)/)
  assert.match(projected.context, /本轮天道判定点数：(11|22|33|44)/)
  assert.doesNotMatch(projected.context, /\[RANDOM_NPC\]|\[RANDOM_ROLL\]|<%|不应生效/)
  const pickedNpc = projected.context.includes('本轮可偶遇人物：墨清寒') ? '墨清寒' : '白昭宁'
  assert.ok(
    projected.automaticContext.includes(pickedNpc === '墨清寒' ? '北域寒潭散修' : '东洲天机阁弟子'),
    'injectPrompts 注入的扫描词应自动召回对应角色卡世界书条目'
  )
})
