import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { JSDOM } from 'jsdom'

const hostSource = await readFile(new URL('../tavern-plugin/src/client/runtime/helper-host.js', import.meta.url), 'utf8')
const css = await readFile(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')
const pendingCss = css.slice(0, css.indexOf('/* Tavern components'))
const { mount, layers, installFacade, mountLegacy } = new Function(hostSource + ';return {mount:mountTavernScriptLayer,layers:tavernScriptLayers,installFacade:installTavernTrustedHostFacade,mountLegacy:mountTavernLegacyMessage}')()

test('脚本可扫描待接管正文，角色名改写后才显示副本并保留点击事件', async t => {
  const dom = new JSDOM('<style>' + pendingCss + '</style><div class="dsh-tavern-script-part"><div id="native"><p>千纱向你挥手。</p><button>原生按钮</button></div><div class="mes_text dsh-tavern-script-layer" data-dsh-script-layer data-session="s" data-mesid="0"></div></div>')
  t.after(() => dom.window.close())
  const { document, NodeFilter } = dom.window
  const native = document.querySelector('#native'), layer = document.querySelector('.mes_text')
  const cleanup = mount({ native, layer, sessionId: 's', messageId: 0 })
  t.after(cleanup)
  const displayed = layers(document, 's', 0)[0]
  assert.equal(displayed, layer)
  assert.notEqual(dom.window.getComputedStyle(displayed).display, 'none', '卡片不能把待处理正文误认为未显示')
  assert.equal(dom.window.getComputedStyle(displayed).opacity, '0', '未改写时仍显示原生正文')
  assert.equal(native.hidden, false)
  let nativeClicks = 0
  native.querySelector('button').addEventListener('click', () => nativeClicks++)
  native.querySelector('button').click()
  assert.equal(nativeClicks, 1, '只读取正文不破坏原生交互')
  const walker = document.createTreeWalker(displayed, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === 1 && (node.matches('button,[hidden],[inert]') || dom.window.getComputedStyle(node).display === 'none')) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    }
  })
  let text
  while (walker.nextNode()) if (walker.currentNode.nodeType === 3) { text = walker.currentNode; break }
  assert.ok(text)
  const name = document.createElement('span')
  name.textContent = '千纱'
  let opened = false
  name.addEventListener('click', () => { opened = true })
  text.replaceWith(name, '向你挥手。')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(native.hidden, true)
  assert.notEqual(dom.window.getComputedStyle(layer).opacity, '0')
  assert.equal(layer.hasAttribute('inert'), false)
  name.click()
  assert.equal(opened, true)
  assert.deepEqual(layers(document, 'another', 0), [])
  cleanup()
  assert.equal(native.hidden, false)
  assert.equal(layer.hidden, true)
})

test('开局脚本的 #chat .mes 能找到故事楼层里的开场，卸下后恢复原查询', () => {
  const dom = new JSDOM('<!doctype html><body><article><div class="mes" mesid="0" is_user="false"><div class="mes_text">开场</div></div></article><article><div class="mes" mesid="2" is_user="false"><div class="mes_text"><span class="thdl-ava is-ph"></span></div></div></article></body>')
  const { document } = dom.window
  const host = { document }
  const releaseA = installFacade(host, { document: {} })
  const releaseB = installFacade(host, { document: {} })
  const found = document.querySelectorAll('#chat .mes')
  assert.equal(found.length, 2)
  assert.deepEqual([...found].map(node => node.getAttribute('mesid')), ['0', '2'])
  assert.equal(document.querySelectorAll('#chat .thdl-ava.is-ph').length, 1)
  assert.equal(document.querySelectorAll('.mes_text').length, 2)
  releaseA()
  assert.equal(document.querySelectorAll('#chat .mes').length, 2)
  releaseB()
  assert.equal(document.querySelectorAll('#chat .mes').length, 0)
  assert.equal(document.querySelectorAll('#chat .thdl-ava.is-ph').length, 0)
  dom.window.close()
})

test('开场副本保留原文给脚本读取，脚本挂上界面后才盖住原生楼层', async () => {
  const dom = new JSDOM('<!doctype html><body><div id="native">变量更新完毕</div><div id="slot"></div></body>')
  const { document } = dom.window
  const native = document.getElementById('native')
  const node = document.getElementById('slot')
  const cleanup = mountLegacy({ node, native, source: '<content></content>' })
  const text = node.querySelector('.mes_text')
  assert.equal(text.textContent, '<content></content>')
  assert.equal(node.hidden, true)
  assert.equal(native.hidden, false)
  assert.equal(text.querySelector('[data-dsh-legacy-source]').hidden, true)
  const panel = document.createElement('div')
  panel.textContent = '创角'
  text.appendChild(panel)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(node.hidden, false)
  assert.equal(native.hidden, true)
  assert.equal(text.querySelector('[data-dsh-legacy-source]').hidden, true)
  assert.equal(panel.isConnected, true)
  cleanup()
  assert.equal(native.hidden, false)
  dom.window.close()
})

test('含行内片段与正文的消息归入同一个脚本层，纯行内消息保持独立片段', async t => {
  const vm = await import('./fixtures/client-vm.mjs')
  const dom = new JSDOM('<!doctype html><body></body>')
  t.after(() => dom.window.close())
  let descriptor
  const React = {
    Fragment: Symbol.for('react.fragment'),
    memo: fn => fn,
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  }
  vm.default.runInNewContext(await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8'), {
    window: Object.assign(dom.window, { __ModuleLoader__: { load: d => { descriptor = d } } }),
    document: dom.window.document,
    console,
  })
  const client = descriptor.factory(name => {
    if (name === 'react') return React
    if (name === '@deepseek-ai/dsh-client-ui-chat') return { MessageMarkdown: function MessageMarkdown() {} }
    return {}
  })
  const mixed = client.renderTavernProjection({
    parts: [
      { kind: 'html', content: '<details><summary>思考</summary><p>略</p></details>' },
      { kind: 'markdown', text: '{鸾媚}「进来吧。」\n\n<人物立绘>' },
      { kind: 'html', content: '<div class="xz-tc-wrap">人物面板</div>' },
    ],
  }, {
    sessionId: 's', turn: 2, streaming: false, trustedCardMode: true,
    scriptLayer: { sessionId: 's', messageId: 2 },
  })
  assert.equal(mixed.length, 1, '相邻行内片段与正文合并为单个脚本层，保证 .mes_text 唯一')
  assert.equal(mixed[0].type.name, 'TavernScriptLayerPart')
  const inner = mixed[0].children[0]
  assert.equal(inner.length, 3)
  assert.equal(inner[0].type, client.TavernInlineFragment)
  assert.equal(inner[0].props.grouped, true)
  assert.equal(inner[2].type, client.TavernInlineFragment)
  assert.equal(inner[2].props.grouped, true)

  const inlineOnly = client.renderTavernProjection({
    parts: [{ kind: 'html', content: '<p>「<ruby>你好<rt>こんにちは</rt></ruby>」</p>' }],
  }, {
    sessionId: 's', turn: 2, streaming: false, trustedCardMode: true,
    scriptLayer: { sessionId: 's', messageId: 2 },
  })
  assert.equal(inlineOnly.length, 1)
  assert.equal(inlineOnly[0].type, client.TavernInlineFragment)
  assert.equal(inlineOnly[0].props.grouped, undefined)
})
