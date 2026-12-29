// LENS: CRM-3D checks on the MOCK build: themes, lazy 3D chunk, hidden-tab pause, reduced motion, tilt, contrast AA.
// Usage: PW_PKG=<package.json beside playwright-core> node tests/e2e/crm_3d_a11y.mjs <dist-mock dir> [port]
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const DIST = path.resolve(process.argv[2] || 'dist-mock')
const PORT = Number(process.argv[3] || 5297)
if (!process.env.PW_PKG) { console.error('set PW_PKG'); process.exit(2) }
const { chromium } = createRequire(path.resolve(process.env.PW_PKG))('playwright-core')
const BASE = `http://127.0.0.1:${PORT}/candidate-crm/`
let pass = 0, fail = 0
const check = (n, ok, info = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${info ? '  -- ' + info : ''}`) }
process.on('unhandledRejection', (e) => { if (e && e.name === 'TargetClosedError') return; fail++; console.log('FAIL  unhandled -- ' + String(e && e.message || e).split('\n')[0]) })

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }
const server = createServer((req, res) => {
  const u = new URL(req.url, BASE)
  if (!u.pathname.startsWith('/candidate-crm/')) { res.writeHead(404); return res.end() }
  const file = path.resolve(DIST, decodeURIComponent(u.pathname.slice(15)) || 'index.html')
  if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); return res.end() }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }); res.end(readFileSync(file))
})
await new Promise((ok, bad) => server.once('error', bad).listen(PORT, '127.0.0.1', ok))

const DESK = { viewport: { width: 1366, height: 768 } }
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--mute-audio'] })

async function open(opts, { theme, rafCount = false } = {}) {
  const ctx = await browser.newContext(opts)
  if (theme) await ctx.addInitScript((t) => localStorage.setItem('crm-theme', t), theme)
  if (rafCount) await ctx.addInitScript(() => { const raf = window.requestAnimationFrame.bind(window); window.__raf = 0; window.requestAnimationFrame = (cb) => { window.__raf++; return raf(cb) } })
  const page = await ctx.newPage()
  page.setDefaultTimeout(10000)
  const errors = [], reqs = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  ctx.on('request', (r) => reqs.push(r.url()))
  return { ctx, page, errors, reqs, tid: (t) => page.getByTestId(t) }
}
const login = async (s, email = 'admin@example.test') => {
  await s.page.goto(BASE); await s.tid('login-form').waitFor()
  await s.tid('login-email').fill(email); await s.tid('login-password').fill('fake-password-123'); await s.tid('login-submit').click()
  await s.tid('stat-total').first().waitFor()
}
const go = async (s, hash) => { await s.page.evaluate((h) => { location.hash = h }, hash); await s.page.waitForTimeout(700) }
const state = (s) => s.page.evaluate(() => document.querySelector('[data-testid=hero-3d]')?.getAttribute('data-state') ?? null)

// contrast: every visible element with its own text; background = composited ancestor colours over the page base
const contrastScan = (page) => page.evaluate(() => {
  const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 } }
  const over = (top, bot) => ({ r: top.r * top.a + bot.r * (1 - top.a), g: top.g * top.a + bot.g * (1 - top.a), b: top.b * top.a + bot.b * (1 - top.a), a: 1 })
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b) }
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
  const rootBg = parse(getComputedStyle(document.documentElement).backgroundColor) || { r: 0, g: 0, b: 0, a: 0 }
  const bodyBg = parse(getComputedStyle(document.body).backgroundColor) || { r: 0, g: 0, b: 0, a: 0 }
  let base = rootBg.a > 0 ? over(rootBg, { r: 255, g: 255, b: 255, a: 1 }) : { r: 255, g: 255, b: 255, a: 1 }
  if (bodyBg.a > 0) base = over(bodyBg, base)
  const stops = (img) => (img.match(/rgba?\([^)]+\)/g) || []).map(parse).filter(Boolean)
  // all candidate backgrounds: composited colours; a gradient (not text-clipped) contributes each of its colour stops
  const bgsOf = (el, skipSelf = false) => {
    const stack = []
    for (let e = skipSelf ? el.parentElement : el; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      const cs = getComputedStyle(e)
      const g = (cs.webkitBackgroundClip || cs.backgroundClip) !== 'text' ? stops(cs.backgroundImage) : []
      if (g.length) { stack.push(g); if (g.every((s) => s.a >= 1)) break; continue }
      const c = parse(cs.backgroundColor); if (c && c.a > 0) stack.push([c]); if (c && c.a >= 1) break
    }
    let bgs = [base]
    for (let i = stack.length - 1; i >= 0; i--) bgs = stack[i].flatMap((layer) => bgs.map((b) => over(layer, b)))
    return bgs
  }
  const bad = []; let n = 0
  for (const el of document.querySelectorAll('body *')) {
    if (!el.offsetParent && getComputedStyle(el).position !== 'fixed') continue
    if (!(el.checkVisibility?.() ?? true)) continue
    const own = [...el.childNodes].some((x) => x.nodeType === 3 && x.textContent.trim())
    if (!own || el.closest('[aria-hidden=true],canvas,[disabled],option')) continue
    const cs = getComputedStyle(el)
    if (parseFloat(cs.opacity) === 0 || cs.visibility === 'hidden') continue
    const textClip = (cs.webkitBackgroundClip || cs.backgroundClip) === 'text' && stops(cs.backgroundImage).length
    const fgs0 = textClip ? stops(cs.backgroundImage) : [parse(cs.webkitTextFillColor && parse(cs.webkitTextFillColor)?.a > 0 ? cs.webkitTextFillColor : cs.color)]
    if (!fgs0[0]) continue
    const bgs = bgsOf(el, !!textClip)
    const size = parseFloat(cs.fontSize), boldish = parseInt(cs.fontWeight) >= 700
    const need = size >= 24 || (boldish && size >= 18.66) ? 3 : 4.5
    let r = Infinity
    for (const bg of bgs) for (const f0 of fgs0) r = Math.min(r, ratio(f0.a < 1 ? over(f0, bg) : f0, bg))
    n++
    if (r < need) bad.push(`${el.tagName.toLowerCase()}${el.dataset.testid ? '[' + el.dataset.testid + ']' : el.className ? '.' + String(el.className).split(' ')[0] : ''} "${el.textContent.trim().slice(0, 24)}" ${r.toFixed(2)}<${need}`)
  }
  return { n, bad: [...new Set(bad)] }
})

try {
  // ---------------------------------------------------------------- themes
  {
    const s = await open(DESK)
    await s.page.goto(BASE); await s.tid('login-form').waitFor()
    check('default theme is dark', (await s.page.evaluate(() => document.documentElement.dataset.theme)) === 'dark')
    const t = s.tid('theme-toggle').first()
    check('toggle labelled for the other theme', /light/i.test((await t.getAttribute('aria-label')) || ''))
    await t.click()
    check('toggle -> light, saved as "light" only', (await s.page.evaluate(() => [document.documentElement.dataset.theme, JSON.stringify({ ...localStorage })])).join('|') === 'light|{"crm-theme":"light"}')
    await s.page.reload(); await s.tid('login-form').waitFor()
    check('light theme remembered after reload', (await s.page.evaluate(() => document.documentElement.dataset.theme)) === 'light')
    await s.page.evaluate(() => localStorage.setItem('crm-theme', '<img src=x onerror=alert(1)>')); await s.page.reload(); await s.tid('login-form').waitFor()
    check('garbage saved theme falls back safely', ['dark', 'light'].includes(await s.page.evaluate(() => document.documentElement.dataset.theme)) && s.errors.length === 0)
    await s.ctx.close()
  }

  // ---------------------------------------------------------------- lazy 3D chunk + hidden-tab pause (desktop)
  {
    const s = await open(DESK, { rafCount: true })
    await s.page.goto(BASE); await s.tid('login-form').waitFor()
    const html = await (await fetch(BASE)).text()
    check('3D chunk not referenced by index.html (not on first paint)', !/globe/i.test(html))
    const running = await s.page.waitForFunction(() => document.querySelector('[data-testid=hero-3d]')?.getAttribute('data-state') === 'running', null, { timeout: 8000 }).then(() => true, () => false)
    check('login hero reaches running', running, `state=${await state(s)}`)
    check('globe chunk lazy-loaded after first paint', s.reqs.some((u) => /globe-[^/]+\.js$/.test(u)))
    const hide = (v) => s.page.evaluate((vis) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => vis }); Object.defineProperty(document, 'hidden', { configurable: true, get: () => vis === 'hidden' }); document.dispatchEvent(new Event('visibilitychange')) }, v)
    await hide('hidden'); await s.page.waitForTimeout(300)
    const r0 = await s.page.evaluate(() => window.__raf); await s.page.waitForTimeout(1500); const r1 = await s.page.evaluate(() => window.__raf)
    check('hidden tab: hero paused, html.fx-hidden, rAF loop stopped', (await state(s)) === 'paused' && (await s.page.evaluate(() => document.documentElement.classList.contains('fx-hidden'))) && r1 - r0 <= 2, `state=${await state(s)} rafDelta=${r1 - r0}`)
    const anims = await s.page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)
    check('hidden tab: no running CSS animations', anims === 0, `running=${anims}`)
    await hide('visible'); await s.page.waitForTimeout(500)
    const r2 = await s.page.evaluate(() => window.__raf); await s.page.waitForTimeout(800); const r3 = await s.page.evaluate(() => window.__raf)
    check('visible again: hero running, rAF resumes', (await state(s)) === 'running' && r3 - r2 > 5, `state=${await state(s)} rafDelta=${r3 - r2}`)
    await login(s)
    check('dashboard hero present and running', await s.page.waitForFunction(() => document.querySelector('[data-testid=hero-3d]')?.getAttribute('data-state') === 'running', null, { timeout: 8000 }).then(() => true, () => false))
    await go(s, '#/candidates')
    const r4 = await s.page.evaluate(() => window.__raf); await s.page.waitForTimeout(1200); const r5 = await s.page.evaluate(() => window.__raf)
    check('leaving the dashboard stops the 3D loop', (await s.tid('hero-3d').count()) === 0 && r5 - r4 <= 3, `heroes=${await s.tid('hero-3d').count()} rafDelta=${r5 - r4}`)
    // tilt with a fine pointer
    await go(s, '#/')
    const stat = s.page.locator('.stat').first(); const bb = await stat.boundingBox()
    await s.page.mouse.move(bb.x + 5, bb.y + 5); await s.page.mouse.move(bb.x + bb.width - 5, bb.y + 5, { steps: 5 })
    check('desktop: pointer tilt on stat cards', await stat.evaluate((e) => e.classList.contains('tilting') || !!e.style.getPropertyValue('--rx')))
    await s.page.evaluate(() => window.dispatchEvent(new Event('blur'))); await s.page.waitForTimeout(400)
    check('desktop: tilt resets when the window loses focus', !(await stat.evaluate((e) => e.classList.contains('tilting'))))
    check('desktop: no page errors', s.errors.length === 0, s.errors.slice(0, 2).join(' | '))
    await s.ctx.close()
  }

  // ---------------------------------------------------------------- phone: no tilt on touch
  {
    const s = await open(PHONE)
    await login(s)
    const stat = s.page.locator('.stat').first()
    // stat cards are links (a tap navigates), so send touch pointer moves instead of tapping
    await stat.evaluate((e) => { const b = e.getBoundingClientRect(); for (const x of [b.left + 4, b.right - 4]) e.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'touch', clientX: x, clientY: b.top + 4 })) })
    await s.page.waitForTimeout(300)
    check('phone: no tilt on touch', !(await stat.evaluate((e) => e.classList.contains('tilting') || !!e.style.getPropertyValue('--rx'))))
    check('phone: no page errors', s.errors.length === 0, s.errors.slice(0, 2).join(' | '))
    await s.ctx.close()
  }

  // ---------------------------------------------------------------- reduced motion: all motion + 3D off
  for (const [name, opts] of [['desktop', DESK], ['phone', PHONE]]) {
    const s = await open({ ...opts, reducedMotion: 'reduce' }, { rafCount: true })
    await s.page.goto(BASE); await s.tid('login-form').waitFor(); await s.page.waitForTimeout(2500)
    check(`[${name}] reduced motion: login hero off`, (await state(s)) === 'off' || (await state(s)) === null, `state=${await state(s)}`)
    await login(s); await s.page.waitForTimeout(2500)
    check(`[${name}] reduced motion: dashboard hero off`, (await state(s)) === 'off' || (await state(s)) === null, `state=${await state(s)}`)
    check(`[${name}] reduced motion: globe chunk never fetched`, !s.reqs.some((u) => /globe/.test(u)))
    let maxAnims = 0, maxTrans = 0
    for (const h of ['#/', '#/candidates', '#/pipeline', '#/jobs', '#/followups', '#/users']) {
      await go(s, h)
      maxAnims = Math.max(maxAnims, await s.page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && (a.effect?.getComputedTiming?.().duration ?? 0) > 20).length))
      maxTrans = Math.max(maxTrans, await s.page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => { const cs = getComputedStyle(e); return parseFloat(cs.animationDuration) > 0.02 && cs.animationName !== 'none' }).length))
    }
    check(`[${name}] reduced motion: no running animations on any page`, maxAnims === 0 && maxTrans === 0, `anims=${maxAnims} animatedEls=${maxTrans}`)
    const r0 = await s.page.evaluate(() => window.__raf); await s.page.waitForTimeout(1200); const r1 = await s.page.evaluate(() => window.__raf)
    check(`[${name}] reduced motion: no rAF loop`, r1 - r0 <= 2, `rafDelta=${r1 - r0}`)
    if (name === 'desktop') {
      await go(s, '#/')
      const stat = s.page.locator('.stat').first(); const bb = await stat.boundingBox()
      await s.page.mouse.move(bb.x + 5, bb.y + 5); await s.page.mouse.move(bb.x + bb.width - 5, bb.y + 5, { steps: 5 })
      check(`[${name}] reduced motion: no tilt`, !(await stat.evaluate((e) => e.classList.contains('tilting') || !!e.style.getPropertyValue('--rx'))))
    }
    check(`[${name}] reduced motion: no page errors`, s.errors.length === 0, s.errors.slice(0, 2).join(' | '))
    await s.ctx.close()
  }

  // ---------------------------------------------------------------- contrast AA, both themes, every page
  for (const theme of ['dark', 'light']) {
    for (const [name, opts] of [['desktop', DESK], ['phone', PHONE]]) {
      const s = await open({ ...opts, reducedMotion: 'reduce' }, { theme })
      await s.page.goto(BASE); await s.tid('login-form').waitFor()
      const pages = [['login', null], ['dashboard', '#/'], ['candidates', '#/candidates'], ['new candidate', '#/candidates/new'], ['pipeline', '#/pipeline'], ['jobs', '#/jobs'], ['follow-ups', '#/followups'], ['import', '#/import'], ['users', '#/users'], ['account', '#/account']]
      let total = 0; const bad = []
      for (const [label, hash] of pages) {
        if (label === 'dashboard') await login(s)
        else if (hash) await go(s, hash)
        const r = await contrastScan(s.page); total += r.n
        for (const b of r.bad) bad.push(`${label}: ${b}`)
      }
      // a candidate detail page (resume, links)
      await go(s, '#/candidates'); await s.tid('candidate-open').first().click(); await s.tid('resume').waitFor()
      const r = await contrastScan(s.page); total += r.n; for (const b of r.bad) bad.push(`detail: ${b}`)
      check(`[${theme}/${name}] contrast AA on all visible text (${total} nodes)`, bad.length === 0, bad.slice(0, 6).join(' ; '))
      check(`[${theme}/${name}] no page errors`, s.errors.length === 0, s.errors.slice(0, 2).join(' | '))
      await s.ctx.close()
    }
  }
} catch (e) {
  check('3d/a11y script ran to the end', false, String(e && e.message || e).split('\n')[0])
} finally {
  await browser.close(); server.close()
}
console.log(`\n${fail === 0 ? 'GREEN' : 'RED'}  pass=${pass} fail=${fail}`)
process.exit(fail ? 1 : 0)
