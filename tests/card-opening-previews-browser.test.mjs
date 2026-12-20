import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'
import { projectCardOpeningPreviews } from '../tavern-plugin/lib/domain/card-opening-previews.js'
import { browserReactScript } from './fixtures/browser-react.mjs'

const rule = (findRegex, replaceString) => ({ findRegex, replaceString, placement: [2], markdownOnly: true })

test('a whole-opening display replacement renders an interactive iframe', { timeout: 15000 }, async t => {
  const result = await projectCardOpeningPreviews({
    card: { first_mes: '[DEMO_OPENING]' },
    extensions: { regexScripts: [rule('^\\[DEMO_OPENING\\]$', '<button onclick="this.textContent=\'已开始\'">开始游戏</button>')] }
  })
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    : route.fulfill({ status: 204 }))
  await page.goto('http://tavern.test/')
  await page.addScriptTag({ content: await browserReactScript() })
  await page.addScriptTag({ content: `window.__ModuleLoader__={load(d){window.client=d.factory(name=>name==='react'?modules.react:{});}};` })
  await page.addScriptTag({ content: await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8') })
  await page.evaluate(projection => {
    modules['react-dom/client'].createRoot(document.querySelector('main')).render(
      client.renderTavernProjection(projection, { turn: 1, trustedCardMode: true })
    )
  }, result.openings[0].projection)
  const frame = page.frameLocator('iframe.dsh-tavern-message-frame')
  await frame.getByRole('button', { name: '开始游戏' }).click({ timeout: 5000 })
  await frame.getByRole('button', { name: '已开始' }).waitFor({ timeout: 5000 })
})

test('an opaque card frame displays embedded images through the parent page', { timeout: 15000 }, async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const origin = 'http://127.0.0.1:8765'
  const path = '/api/dsh-tavern/cast-asset?card=' + 'a'.repeat(64) + '&file=' + 'b'.repeat(32) + '.gif&access=' + 'c'.repeat(43)
  const pixel = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
  let parentReads = 0
  await page.route('**/*', route => {
    const request = route.request()
    if (request.isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    if (request.url() === origin + path && request.frame() === page.mainFrame()) {
      parentReads++
      return route.fulfill({ contentType: 'image/gif', body: pixel })
    }
    return route.fulfill({ status: 404 })
  })
  await page.goto(origin)
  await page.addScriptTag({ content: await browserReactScript() })
  await page.addScriptTag({ content: `window.__ModuleLoader__={load(d){window.client=d.factory(name=>name==='react'?modules.react:{});}};` })
  await page.addScriptTag({ content: await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8') })
  await page.evaluate(({ origin, path }) => {
    const content = '<img id="static" src="' + path + '"><div style="background-image:url(' + path + ')"></div>'
      + '<script>const image = new Image(); image.onload = () => { image.id = "dynamic"; document.body.append(image); }; image.src = '
      + JSON.stringify(origin + path) + ';</script>'
    modules['react-dom/client'].createRoot(document.querySelector('main')).render(
      modules.react.createElement(client.TavernMessageFrame, { content, turn: 1, trustedCardMode: false })
    )
  }, { origin, path })
  const frame = page.frameLocator('iframe.dsh-tavern-message-frame')
  await frame.locator('#dynamic').waitFor({ timeout: 5000 })
  await frame.locator('#static').evaluate(image => image.decode())
  assert.equal(await frame.locator('#static').evaluate(image => image.naturalWidth), 1)
  assert.equal(await frame.locator('#dynamic').evaluate(image => image.naturalWidth), 1)
  assert.match(await frame.locator('div[style*="background-image"]').evaluate(node => node.style.backgroundImage), /blob:null\//)
  assert.equal(parentReads, 1)
})

test('a trusted opening can read its card and lazily load the source before the shared Helper frame starts', { timeout: 15000 }, async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const scriptContent = '// raw source marker\n' + 'x'.repeat(3_897_054)
  let scriptReads = 0
  await page.route('**/*', route => {
    const request = route.request()
    if (request.isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    const url = new URL(request.url())
    if (url.pathname === '/api/dsh-tavern/session-resource') {
      if (url.searchParams.get('cap') === 'source-fixture') {
        scriptReads++
        return route.fulfill({ json: { kind: 'card-script-trees', revision: 1,
          value: [{ id: 'loader', content: scriptContent }] } })
      }
      return route.fulfill({ json: { kind: 'card', revision: 1, value: { name: 'Fixture', extensions: { openingArt: 'Card artwork' } } } })
    }
    return route.fulfill({ status: 204 })
  })
  await page.goto('http://tavern.test/')
  await page.addScriptTag({ content: await browserReactScript() })
  await page.addScriptTag({ content: `window.__ModuleLoader__={load(d){window.client=d.factory(name=>name==='react'?modules.react:{});}};` })
  await page.addScriptTag({ content: await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8') })
  await page.evaluate(() => {
    const helperContext = { chatId: 'chat', messages: [], characterName: 'Fixture', character: { name: 'Fixture' },
      characterResourceAccess: { kind: 'card', revision: 1, token: 'fixture' },
      characterScriptAccess: { kind: 'card-script-trees', revision: 1, token: 'source-fixture' } }
    const content = `<p id="artwork"></p><script>
      const context = parent.SillyTavern.getContext();
      const owner = context.characters[context.characterId];
      document.querySelector('#artwork').textContent = owner.data.extensions.openingArt;
    </script>`
    modules['react-dom/client'].createRoot(document.querySelector('main')).render(
      modules.react.createElement(client.TavernMessageFrame, { content, helperContext, trustedCardMode: true, turn: 1 })
    )
  })
  const frame = page.frameLocator('iframe.dsh-tavern-message-frame')
  await frame.getByText('Card artwork', { exact: true }).waitFor({ timeout: 5000 })
  assert.equal(scriptReads, 0)
  const opening = page.frames().find(candidate => candidate.url() === 'about:srcdoc')
  const readSource = () => opening.evaluate(() => {
    const started = performance.now()
    const context = parent.SillyTavern.getContext()
    const character = context.characters[context.characterId]
    const script = character.data.extensions.tavern_helper.scripts[0]
    return { ms: performance.now() - started, marker: script.content.slice(0, 20), shallow: !!character.shallow }
  })
  const cold = await readSource()
  assert.equal(cold.marker, '// raw source marker')
  assert.equal(cold.shallow, false)
  assert.equal(scriptReads, 1)
  const warm = await readSource()
  assert.equal(warm.marker, cold.marker)
  assert.equal(scriptReads, 1)
  t.diagnostic(`Chromium trusted floor, 3.90 MB source: cold ${cold.ms.toFixed(2)} ms, warm ${warm.ms.toFixed(2)} ms`)
})
