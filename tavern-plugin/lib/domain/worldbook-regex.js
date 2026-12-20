import vm from 'node:vm'
import { createTavernRegexEngine } from './tavern-regex-engine.js'
import { hasWorldbookRandom, renderWorldbookRandom } from './worldbook-random.js'

const regexEngine = createTavernRegexEngine()
const TEMPLATE_HOST_HELPER_RE = /\b(?:await|getwi|getvar|setvar|getglobalvar|setglobalvar|getmessagevar|setmessagevar|triggerSlash)\b/
const DYNAMIC_EJS_EXPR_RE = /<%[=-][\s\S]*?%>/

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Return active SillyTavern world_info (placement 5) prompt-facing regex rules. */
export function worldInfoRegexScripts(regexScripts) {
  return (Array.isArray(regexScripts) ? regexScripts : []).filter(script =>
    script && script.enabled !== false && script.disabled !== true
    && Array.isArray(script.placement) && script.placement.map(Number).includes(5)
    && !(script.markdownOnly === true && script.promptOnly !== true)
  )
}

/** Whether a placement-5 regex output introduces dynamic inline EJS or random/roll macros. */
export function hasDynamicWorldInfoRegexOutput(text) {
  const value = str(text)
  return Boolean(value) && (DYNAMIC_EJS_EXPR_RE.test(value) || hasWorldbookRandom(value))
}

/**
 * Pure, deterministic placement-5 text substitution without rolling randomness.
 * Unmatched entries stay identical by reference so static prefix caching is untouched.
 */
export function applyWorldInfoRegexTemplates(entries, regexScripts, options = {}) {
  const active = worldInfoRegexScripts(regexScripts)
  if (!active.length || !Array.isArray(entries) || !entries.length) return entries
  let anyChanged = false
  const next = entries.map(entry => {
    if (!entry || entry.enabled === false || typeof entry.content !== 'string' || !entry.content) return entry
    const replaced = regexEngine.applyTavernRegexText(entry.content, active, {
      placement: 5,
      isMarkdown: false,
      isEdit: false,
      ignoreDepth: true,
      charName: options.charName,
      userName: options.userName,
      macroState: options.macroState
    })
    if (!replaced.changed) return entry
    anyChanged = true
    return { ...entry, content: replaced.text, worldInfoRegexMatched: true }
  })
  return anyChanged ? next : entries
}

function createEvalSandbox(random, scanTexts) {
  const math = Object.create(Math)
  math.random = () => {
    const value = Number(random())
    return Number.isFinite(value) && value >= 0 && value < 1 ? value : 0
  }
  const injectPrompts = (prompts) => {
    if (!Array.isArray(prompts)) return
    for (const item of prompts) {
      if (!item || typeof item !== 'object') continue
      if (item.should_scan === false) continue
      const content = str(item.content).trim()
      if (content) scanTexts.push(content)
    }
  }
  const helper = Object.freeze({ injectPrompts })
  const win = { TavernHelper: helper }
  win.parent = win
  win.top = win
  win.window = win
  return vm.createContext({
    Math: math,
    Date,
    JSON,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Map,
    Set,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    injectPrompts,
    TavernHelper: helper,
    window: win,
    parent: win,
    top: win
  })
}

/**
 * Evaluate inline EJS expressions and {{random}}/{{roll}} macros introduced by
 * placement-5 worldbook regexes inside an isolated VM sandbox, capturing any
 * TavernHelper.injectPrompts(..., { should_scan: true }) scan texts.
 */
export function evaluateWorldInfoRegexEntry(text, { random = Math.random } = {}) {
  const source = str(text)
  if (!source) return { text: source, scanTexts: [], changed: false }
  const scanTexts = []
  let sandbox = null
  let output = source.replace(/<%([=-])([\s\S]*?)%>/g, (match, _kind, rawExpr) => {
    const expr = str(rawExpr).replace(/-\s*$/, '').trim().replace(/;+\s*$/, '')
    if (!expr || TEMPLATE_HOST_HELPER_RE.test(expr)) return match
    try {
      sandbox ||= createEvalSandbox(random, scanTexts)
      const value = vm.runInContext('(' + expr + ')', sandbox, { timeout: 200 })
      if (value === undefined || value === null) return ''
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
      return match
    } catch {
      return match
    }
  })
  output = renderWorldbookRandom(output, random)
  const uniqueScanTexts = [...new Set(scanTexts.filter(Boolean))]
  return { text: output, scanTexts: uniqueScanTexts, changed: output !== source || uniqueScanTexts.length > 0 }
}

function matchesKeyword(haystack, keyword, { caseSensitive = false, wholeWords = false } = {}) {
  const needle = str(keyword).trim()
  if (!needle) return false
  if (wholeWords && /^[A-Za-z0-9_]+$/.test(needle)) {
    return new RegExp('\\b' + escapeRegExp(needle) + '\\b', caseSensitive ? '' : 'i').test(haystack)
  }
  return caseSensitive
    ? haystack.includes(needle)
    : haystack.toLowerCase().includes(needle.toLowerCase())
}

function matchesEntryKeys(entry, scanText) {
  const primary = Array.isArray(entry.primaryKeys) ? entry.primaryKeys
    : (Array.isArray(entry.keys) ? entry.keys : [])
  if (!primary.length) return false
  const opts = { caseSensitive: entry.caseSensitive === true, wholeWords: entry.matchWholeWords === true }
  const primaryHit = primary.some(key => matchesKeyword(scanText, key, opts))
  if (!primaryHit) return false
  if (entry.selective !== true) return true
  const secondary = Array.isArray(entry.secondaryKeys) ? entry.secondaryKeys : []
  if (!secondary.length) return true
  const hits = secondary.filter(key => matchesKeyword(scanText, key, opts)).length
  const logic = Number(entry.selectiveLogic) || 0
  if (logic === 1) return hits === 0 // NOT_ANY
  if (logic === 2) return hits < secondary.length // NOT_ALL
  if (logic === 3) return hits === secondary.length // AND_ALL
  return hits > 0 // AND_ANY
}

/**
 * Recall enabled worldbook entries triggered by injected scan texts (e.g., character
 * profiles corresponding to names randomly sampled by placement-5 MVU rules).
 */
export function recallWorldbookEntriesByScanTexts(entries, scanTexts, {
  excludeEntry = () => false,
  maxEntries = 8,
  maxChars = 24000
} = {}) {
  const needles = [...new Set((Array.isArray(scanTexts) ? scanTexts : []).map(item => str(item).trim()).filter(Boolean))]
  if (!needles.length || !Array.isArray(entries) || !entries.length) return []
  const haystack = needles.join('\n')
  const matched = []
  const seenContent = new Set()
  let totalChars = 0
  for (const entry of entries) {
    if (!entry || entry.enabled === false || excludeEntry(entry)) continue
    const content = str(entry.content).trim()
    if (!content || seenContent.has(content)) continue
    if (!matchesEntryKeys(entry, haystack)) continue
    if (matched.length >= maxEntries || (totalChars > 0 && totalChars + content.length > maxChars)) break
    seenContent.add(content)
    totalChars += content.length
    matched.push(entry)
  }
  return matched
}
