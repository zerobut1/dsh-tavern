import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from './fixtures/client-vm.mjs'

import { helperHostHarness } from './fixtures/helper-host-harness.mjs'
import { projectTavernHostScript } from '../tavern-plugin/lib/domain/tavern-host-script-projection.js'

let descriptor
vm.runInNewContext(await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8'), {
  window: { __ModuleLoader__: { load(value) { descriptor = value } } },
  console
})
const client = descriptor.factory(() => ({}))

function installStaticAssetShim(targetWindow, baseURI = 'http://127.0.0.1:4193/') {
  const html = client.buildTavernHelperScriptDocument({ token: 't', scripts: [], context: {} })
  const match = html.match(/<script data-dsh-tavern-static-cache>([\s\S]*?)<\/script>/)
  assert.ok(match, 'script host document should include static asset shim')
  const noop = () => {}
  const domStub = {
    URL,
    document: { baseURI, documentElement: {} },
    Element: { prototype: { setAttribute: noop, getAttribute: () => null } },
    MutationObserver: class { observe() {} },
    CSSStyleDeclaration: { prototype: { setProperty: noop } }
  }
  Object.assign(targetWindow, domStub)
  vm.runInNewContext(match[1], targetWindow)
}

test('动态 import 脚本在后续脚本切换后仍保持自身脚本身份、嵌套 import 标签与按钮事件绑定', async () => {
  const { window: w, sent } = helperHostHarness({}, {
    scripts: [
      { id: 'workshop', name: '工坊脚本', buttons: [{ name: '打开工坊', visible: true }] },
      { id: 'phone', name: '手机脚本', buttons: [{ name: '打开手机', visible: true }] }
    ]
  })
  installStaticAssetShim(w)
  w.__dshTavernHelperSetCurrentScript('workshop')

  const compiled = projectTavernHostScript("import('https://cdn.example.test/workshop.min.js')", { imports: true })
  assert.match(compiled, /__dshTavernStaticAssetUrl/)

  // Simulate un-awaited dynamic import initiated during workshop's entry evaluation.
  const importedUrl = vm.runInNewContext(
    compiled.replace(/import\(/, '('),
    w,
    { filename: 'dsh-tavern-script:workshop' }
  )
  assert.match(
    importedUrl,
    /^http:\/\/127\.0\.0\.1:4193\/api\/dsh-tavern\/static-assets\?url=https%3A%2F%2Fcdn\.example\.test%2Fworkshop\.min\.js&host=3#dsh-tavern-script:workshop$/
  )

  // Loader advances to later script before the dynamic module finishes downloading.
  w.__dshTavernHelperSetCurrentScript('phone')

  const result = vm.runInNewContext(`(() => {
    const id = getScriptId();
    const name = getScriptName();
    const nestedUrl = globalThis.__dshTavernStaticAssetUrl('./panel.js', 'https://cdn.example.test/workshop.min.js');
    const eventName = getButtonEvent('打开工坊');
    eventOnButton('打开工坊', () => { window.workshopOpened = true; });
    return { id, name, nestedUrl, eventName };
  })()`, w, { filename: importedUrl })

  assert.equal(result.id, 'workshop')
  assert.equal(result.name, '工坊脚本')
  assert.match(result.nestedUrl, /panel\.js&host=3#dsh-tavern-script:workshop$/)

  const receipt = sent.at(-1)
  const workshopButtonId = receipt.buttons.workshop[0].button_id
  assert.equal(result.eventName, workshopButtonId, '按钮事件名必须绑定到工坊脚本自身而非最后加载的手机脚本')
  assert.ok(receipt.scripts.find(s => s.id === 'workshop').names.includes(workshopButtonId))

  await w.eventEmit(workshopButtonId)
  assert.equal(w.workshopOpened, true)
})

test('无调用栈标识的外部回调按唯一按钮归属兜底，且跨脚本模块迟到错误不污染当前加载', async () => {
  const { window: w, sent } = helperHostHarness({}, {
    scripts: [
      { id: 'workshop', name: '工坊脚本', buttons: [{ name: '唯一工坊按钮', visible: true }] },
      { id: 'phone', name: '手机脚本', buttons: [{ name: '打开手机', visible: true }] }
    ]
  })
  w.__dshTavernHelperSetCurrentScript('phone')
  w.eventOnButton('唯一工坊按钮', () => { w.fallbackOpened = true })
  const workshopButtonId = sent.at(-1).buttons.workshop[0].button_id
  assert.equal(w.getButtonEvent('唯一工坊按钮'), workshopButtonId)
  await w.eventEmit(workshopButtonId)
  assert.equal(w.fallbackOpened, true)

  // Verify helper-loader tags static/unwrapped local module imports and ignores errors from other tagged modules.
  const loaderSrc = await readFile(new URL('../tavern-plugin/src/client/runtime/helper-loader.js', import.meta.url), 'utf8')
  const loadFn = vm.runInNewContext(`(${loaderSrc.slice(loaderSrc.indexOf('function loadTavernHelperModule'))})`, {
    createTavernPreviewWindow: () => ({}),
    createTavernFrameLifecycle: () => ({ mount(fn) { fn(); return () => {} } })
  })
  const listeners = new Set()
  const appended = []
  const fakeWindow = {
    performance: { now: () => 0, getEntriesByType: () => [] },
    addEventListener(type, fn) { if (type === 'error') listeners.add(fn) },
    removeEventListener(type, fn) { if (type === 'error') listeners.delete(fn) }
  }
  const fakeDoc = {
    baseURI: 'http://127.0.0.1:4193/',
    createElement() { return { remove() {} } },
    body: {
      appendChild(el) {
        appended.push(el)
        for (const fn of [...listeners]) {
          fn({ filename: 'http://127.0.0.1:4193/api/dsh-tavern/static-assets?url=x&host=3#dsh-tavern-script:other', error: new Error('other script error') })
        }
        const completeKey = el.textContent.match(/window\[("[^"]+")\]/)[1]
        fakeWindow[JSON.parse(completeKey)]()
      }
    }
  }
  const boundLoad = vm.runInNewContext(`(${loadFn.toString()})`, {
    window: fakeWindow,
    document: fakeDoc,
    URL,
    createTavernPreviewWindow: () => ({}),
    createTavernFrameLifecycle: () => ({ mount(fn) { fn(); return () => {} } })
  })
  await boundLoad("import('/api/dsh-tavern/static-assets?url=https%3A%2F%2Fcdn.example.test%2Fa.js&host=3');", 'workshop', false)
  assert.match(appended[0].textContent, /static-assets\?url=https%3A%2F%2Fcdn\.example\.test%2Fa\.js&host=3#dsh-tavern-script:workshop/)
})
