// LENS: Candidate CRM functional e2e on the MOCK build (fake data only, no network).
// Usage: PW_PKG=<package.json beside a node_modules with playwright-core> node tests/e2e/crm_e2e.mjs <dist-mock dir> [port]
// Serves the build at http://127.0.0.1:<port>/candidate-crm/ and drives headless Edge at desktop and phone sizes.
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const DIST = path.resolve(process.argv[2] || 'dist-mock')
const PORT = Number(process.argv[3] || 5296)
// PW_PKG = path to a package.json whose node_modules has playwright-core (kept out of this repo's deps)
const PW_PKG = process.env.PW_PKG
if (!PW_PKG) { console.error('set PW_PKG to a package.json next to a node_modules that has playwright-core'); process.exit(2) }
const { chromium } = createRequire(path.resolve(PW_PKG))('playwright-core')
const BASE = `http://127.0.0.1:${PORT}/candidate-crm/`

// A closed popup / context can surface as an unhandled TargetClosedError inside playwright: log it, don't crash.
process.on('unhandledRejection', (e) => {
  if (e && e.name === 'TargetClosedError') console.log('info  ignored TargetClosedError after a page/context closed')
  else { fail++; console.log('FAIL  unhandled rejection -- ' + String(e && e.stack || e).split('\n')[0]) }
})
let pass = 0, fail = 0
const notes = []
const check = (name, ok, info = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  -- ' + info : ''}`) }
const note = (s) => { notes.push(s); console.log(`NOTE  ${s}`) }

// ---------------------------------------------------------------- static server (build only, under the base path)
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain' }
if (!existsSync(path.join(DIST, 'index.html'))) { console.error(`no index.html in ${DIST}`); process.exit(2) }
const server = createServer((req, res) => {
  const u = new URL(req.url, BASE)
  if (!u.pathname.startsWith('/candidate-crm/')) { res.writeHead(404); return res.end() }
  let rel = decodeURIComponent(u.pathname.slice('/candidate-crm/'.length)) || 'index.html'
  const file = path.resolve(DIST, rel)
  if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); return res.end() }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' })
  res.end(readFileSync(file))
})
await new Promise((ok, bad) => server.once('error', bad).listen(PORT, '127.0.0.1', ok))

const pad = (n) => String(n).padStart(2, '0')
const d0 = new Date()
const TODAY = `${d0.getFullYear()}-${pad(d0.getMonth() + 1)}-${pad(d0.getDate())}`

function parseCsv(s) {
  const rows = []; let row = [], f = '', q = false
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { f += '"'; i++ } else q = false } else f += ch }
    else if (ch === '"' && f === '') q = true
    else if (ch === ',') { row.push(f); f = '' }
    else if (ch === '\r' || ch === '\n') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(f); f = ''; if (row.some((c) => c !== '')) rows.push(row); row = [] }
    else f += ch
  }
  row.push(f); if (row.some((c) => c !== '')) rows.push(row)
  return rows
}

const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--mute-audio'] })
const PROFILES = [
  { name: 'desktop', opts: { viewport: { width: 1366, height: 768 } } },
  { name: 'phone', opts: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 } },
]

try {
  for (const prof of PROFILES) {
    const P = `[${prof.name}]`
    const phone = prof.name === 'phone'
    const ctx = await browser.newContext({ ...prof.opts, acceptDownloads: true })
    // THEME=dark|light presets the saved theme before the app loads (unset = the app default)
    if (process.env.THEME) await ctx.addInitScript((t) => { try { localStorage.setItem('crm-theme', t) } catch {} }, process.env.THEME)
    const page = await ctx.newPage()
    const errors = [], external = [], dialogs = [], loaded = []
    ctx.on('request', (r) => loaded.push(r.url()))
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
    ctx.on('request', (r) => { const u = r.url(); if (!u.startsWith(`http://127.0.0.1:${PORT}/`) && !/^(data|blob|about):/.test(u)) external.push(u) })
    page.on('dialog', (d) => { dialogs.push(d.message()); void d.accept() })
    const tid = (t) => page.getByTestId(t)
    const nav = (label) => page.locator(phone ? '.bottomnav a' : '.topnav a', { hasText: label }).first().click()
    const noHScroll = async (where) => {
      const r = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
      check(`${P} no horizontal page scroll: ${where}`, r.sw <= r.cw + 1, `scrollWidth=${r.sw} clientWidth=${r.cw}`)
    }
    const waitCount = async (loc, n, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { if ((await loc.count()) === n) return true; await page.waitForTimeout(100) } return false }

    // ---------------------------------------------------------------- 1. logged out
    await page.goto(BASE + '#/candidates')
    await tid('login-form').waitFor({ timeout: 15000 })
    if (process.env.THEME) check(`${P} theme applied: ${process.env.THEME}`, (await page.evaluate(() => document.documentElement.dataset.theme)) === process.env.THEME)
    check(`${P} logged out: deep link goes to the login page`,(await page.evaluate(() => location.hash)) === '#/login')
    check(`${P} logged out: no app data or nav`, (await page.locator('.topnav, .bottomnav, [data-testid=candidate-row]').count()) === 0)
    check(`${P} no sign-up / register on the login page`, !/sign ?up|register|create (an )?account/i.test(await page.locator('body').innerText()))
    if (phone) {
      const fs = await tid('login-email').evaluate((e) => parseFloat(getComputedStyle(e).fontSize))
      check(`${P} login inputs >= 16px (no iOS zoom)`, fs >= 16, `font-size=${fs}`)
      const h = (await tid('login-submit').boundingBox()).height
      check(`${P} sign-in button tap target >= 40px`, h >= 40, `h=${h}`)
    }
    await noHScroll('login')
    await tid('login-submit').click()
    check(`${P} empty login shows an error`, await tid('error').isVisible())
    await tid('login-email').fill('admin@example.test'); await tid('login-password').fill('short')
    await tid('login-submit').click()
    await page.getByText('Wrong email or password').waitFor({ timeout: 3000 }).catch(() => {})
    check(`${P} wrong password refused`, (await tid('login-form').isVisible()) && /Wrong email or password/.test(await tid('error').innerText()))
    await tid('login-email').fill('other@example.test'); await tid('login-password').fill('long-enough-pw')
    await tid('login-submit').click()
    await page.waitForTimeout(300)
    check(`${P} wrong email refused`, await tid('login-form').isVisible())
    await tid('login-email').fill('admin@example.test'); await tid('login-password').fill('fake-password-123')
    await tid('login-submit').click()

    // ---------------------------------------------------------------- 2. dashboard
    await tid('stat-total').waitFor({ timeout: 5000 })
    check(`${P} signed in lands on the dashboard`, (await page.evaluate(() => location.hash)) === '#/')
    check(`${P} dashboard total = 6`, /\b6\b/.test(await tid('stat-total').innerText()))
    check(`${P} dashboard open jobs = 1`, /\b1\b/.test(await tid('stat-open-jobs').innerText()))
    check(`${P} dashboard 6 stage tiles`, (await tid('stat').count()) === 6)
    const fu = await tid('dash-followup').allInnerTexts()
    check(`${P} dashboard follow-ups: overdue Bina then today Aarav (not rejected Farah)`, fu.length === 2 && /Bina/.test(fu[0]) && /Aarav/.test(fu[1]), JSON.stringify(fu.map((s) => s.split('\n')[0])))
    check(`${P} dashboard recent list`, (await tid('dash-recent-row').count()) === 6)
    if (phone) {
      check(`${P} phone: bottom nav shown, top nav hidden`, (await page.locator('.bottomnav').isVisible()) && !(await page.locator('.topnav').isVisible()))
      const hs = await page.locator('.bottomnav a').evaluateAll((as) => as.map((a) => a.getBoundingClientRect().height))
      check(`${P} bottom nav (admin: 6 items incl. Users) tap targets >= 40px`, hs.length === 6 && hs.every((h) => h >= 40), JSON.stringify(hs))
    } else {
      check(`${P} desktop: top nav shown, bottom nav hidden`, (await page.locator('.topnav').isVisible()) && !(await page.locator('.bottomnav').isVisible()))
    }
    await noHScroll('dashboard')

    // ---------------------------------------------------------------- 3. candidates list + filters
    await nav('Candidates')
    await tid('candidate-row').first().waitFor()
    check(`${P} candidates list shows 6`, (await tid('candidate-row').count()) === 6)
    await noHScroll('candidates')
    await tid('f-q').fill('bina')
    check(`${P} search "bina" -> 1 (debounced)`, await waitCount(tid('candidate-row'), 1))
    check(`${P} search is kept in the URL`, /q=bina/.test(await page.evaluate(() => location.hash)))
    await tid('f-q').fill('9000000001')
    check(`${P} phone search without spaces -> 1`, await waitCount(tid('candidate-row'), 1))
    await tid('f-q').fill('')
    check(`${P} clear search -> 6`, await waitCount(tid('candidate-row'), 6))
    await tid('toggle-filters').click()
    await tid('f-stage').selectOption('offer')
    check(`${P} stage filter offer -> 1`, await waitCount(tid('candidate-row'), 1))
    await tid('clear-filters').click()
    check(`${P} clear filters -> 6`, await waitCount(tid('candidate-row'), 6))
    await tid('f-q').fill('zzz-nobody')
    check(`${P} no match shows the empty state`, await waitCount(tid('empty'), 1))
    await tid('f-q').fill('')
    await waitCount(tid('candidate-row'), 6)

    // ---------------------------------------------------------------- 4. add candidate (validation, XSS as text, skills)
    await tid('add-candidate').click()
    await tid('candidate-form').waitFor()
    await tid('save-candidate').click()
    check(`${P} create with no name is refused`, (await tid('error').count()) > 0 && (await page.evaluate(() => location.hash)) === '#/candidates/new')
    const XSS = 'Test QA <img src=x onerror="window.__xss=1">'
    await tid('c-full_name').fill(XSS)
    await tid('c-email').fill('not-an-email')
    await tid('save-candidate').click()
    check(`${P} bad email is refused`, (await page.evaluate(() => location.hash)) === '#/candidates/new')
    await tid('c-email').fill('qa.person@example.test')
    await tid('c-phone').fill('+91 90000 11111')
    await tid('c-location').fill('Pune')
    await tid('c-job_title').fill('QA Engineer')
    await tid('c-total_exp_years').fill('3.5')
    await tid('skill-input').fill('Kafka'); await tid('skill-input').press('Enter')
    await tid('skill-input').fill('sql'); await tid('skill-input').press('Enter')
    await tid('skill-input').fill('Kafka'); await tid('skill-input').press('Enter')
    check(`${P} skills: tags added, duplicate ignored`, (await tid('skill-tag').count()) === 2, JSON.stringify(await tid('skill-tag').allInnerTexts()))
    await tid('c-next_follow_up').fill(TODAY)
    await tid('c-notes').fill('=HYPERLINK("http://x.invalid","x")')
    if (phone) {
      const h = (await tid('save-candidate').boundingBox()).height; check(`${P} save button tap target >= 40px`, h >= 40, `h=${h}`)
      const small = await page.locator('input:not([type=checkbox]):not([type=file]), select, textarea').evaluateAll((els) =>
        els.filter((e) => e.offsetParent && parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => `${e.dataset.testid || e.tagName}:${getComputedStyle(e).fontSize}`))
      check(`${P} every form field >= 16px (no iOS zoom)`, small.length === 0, small.slice(0, 5).join(' '))
    }
    await noHScroll('new candidate form')
    await tid('save-candidate').click()
    await page.waitForFunction(() => /^#\/candidates\/[^/]+$/.test(location.hash) && location.hash !== '#/candidates/new', null, { timeout: 5000 }).catch(() => {})
    const hash = await page.evaluate(() => location.hash)
    const newId = decodeURIComponent(hash.split('/')[2] || '')
    check(`${P} create goes to the new candidate page`, !!newId && newId !== 'new', hash)
    await tid('resume').waitFor()
    check(`${P} name with HTML shown as text, not run`, (await page.evaluate(() => window.__xss)) === undefined && (await page.locator('img[src=x]').count()) === 0)
    check(`${P} Call link uses the phone digits`, (await tid('call').getAttribute('href')) === 'tel:+919000011111')
    const wa = tid('whatsapp')
    check(`${P} WhatsApp link opens safely in a new tab`, (await wa.getAttribute('href')) === 'https://wa.me/919000011111' && (await wa.getAttribute('target')) === '_blank' && /noopener/.test(await wa.getAttribute('rel')))
    check(`${P} Email link`, (await tid('mail').getAttribute('href')) === 'mailto:qa.person@example.test')

    // edit
    await tid('c-stage').selectOption('screening')
    check(`${P} unsaved change shows Discard`, await tid('discard').isVisible())
    await tid('save-candidate').click()
    check(`${P} edit saves (toast)`, await tid('toast').filter({ hasText: 'Saved' }).waitFor({ timeout: 3000 }).then(() => true, () => false))

    // ---------------------------------------------------------------- 5. resume
    const pdf = (name) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n% fake test file\n') })
    await tid('resume-file').setInputFiles({ name: 'evil.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') })
    check(`${P} resume: .exe refused`, await tid('resume-error').isVisible())
    await tid('resume-file').setInputFiles({ name: 'big.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(5 * 1024 * 1024 + 1, 32) })
    check(`${P} resume: > 5 MB refused`, /5 MB/.test(await tid('resume-error').innerText()))
    await tid('resume-file').setInputFiles(pdf('Test CV one.pdf'))
    await tid('resume-name').waitFor({ timeout: 3000 }).catch(() => {})
    check(`${P} resume: upload shows the file name`, /Test CV one\.pdf/.test(await tid('resume-name').innerText().catch(() => '')))
    const [pop] = await Promise.all([ctx.waitForEvent('page', { timeout: 5000 }).catch(() => null), tid('resume-open').click()])
    if (pop) {
      // the app opens a blank tab inside the click, then points it at the (signed / blob) URL
      await pop.waitForURL(/^blob:/, { timeout: 5000 }).catch(() => {})
      check(`${P} resume: Open gives a new tab without opener`, (await pop.evaluate(() => window.opener === null).catch(() => false)) && /^blob:/.test(pop.url()), pop.url().slice(0, 40))
      await pop.close()
    } else check(`${P} resume: Open gives a new tab`, false, 'no popup')
    const nd = dialogs.length
    await tid('resume-file').setInputFiles(pdf('Test CV two.docx'.replace('.docx', '.pdf')))
    await page.waitForTimeout(400)
    check(`${P} resume: replace asks first, then replaces`, dialogs.length === nd + 1 && /Replace/.test(dialogs[nd]) && /Test CV two\.pdf/.test(await tid('resume-name').innerText()))
    await tid('resume-remove').click()
    check(`${P} resume: remove (confirmed) clears it`, await tid('resume-upload').waitFor({ timeout: 3000 }).then(() => true, () => false))

    // ---------------------------------------------------------------- 6. job links
    const opts = await tid('link-job-select').locator('option').allInnerTexts()
    check(`${P} link select lists open + on-hold jobs`, opts.length === 3, JSON.stringify(opts))
    await tid('link-job-select').selectOption({ index: 1 })
    await tid('link-job').click()
    check(`${P} link to a job`, await waitCount(tid('job-link'), 1))
    await tid('link-stage').first().selectOption('interview')
    check(`${P} change the link stage`, await tid('toast').filter({ hasText: 'Interview' }).waitFor({ timeout: 3000 }).then(() => true, () => false))
    check(`${P} linked job no longer offered`, (await tid('link-job-select').locator('option').count()) === 2)
    await tid('unlink').first().click()
    check(`${P} unlink (confirmed)`, await waitCount(tid('job-link'), 0))
    await noHScroll('candidate detail')

    // ---------------------------------------------------------------- 7. pipeline
    await nav('Pipeline')
    await tid('column').first().waitFor()
    check(`${P} pipeline has 6 columns`, (await tid('column').count()) === 6)
    check(`${P} pipeline shows all 7 candidates`, (await tid('kcard').count()) === 7)
    await tid('hide-closed').check()
    check(`${P} hide joined/rejected -> 4 columns`, (await tid('column').count()) === 4)
    await tid('hide-closed').uncheck()
    const col = (s) => page.locator(`[data-testid=column][data-stage=${s}]`)
    const aarav = page.locator('[data-testid=kcard]', { hasText: 'Test Aarav Demo' })
    if (phone) {
      await aarav.getByTestId('kcard-stage').selectOption('screening')
    } else {
      await aarav.dragTo(col('screening'))
    }
    const moved = await col('screening').locator('[data-testid=kcard]', { hasText: 'Test Aarav Demo' }).waitFor({ timeout: 3000 }).then(() => true, () => false)
    check(`${P} pipeline move new -> screening (${phone ? 'stage select' : 'drag and drop'})`, moved)
    await nav('Candidates')
    await tid('candidate-row').first().waitFor()
    const aRow = page.locator('[data-testid=candidate-row]', { hasText: 'Test Aarav Demo' })
    check(`${P} pipeline move persisted`, (await aRow.locator('select').inputValue()) === 'screening')

    // ---------------------------------------------------------------- 8. jobs
    await nav('Jobs')
    await tid('job-row').first().waitFor()
    check(`${P} jobs list shows 2, open first`, (await tid('job-row').count()) === 2 && /Frontend Developer/.test(await tid('job-row').first().innerText()))
    await noHScroll('jobs')
    await tid('add-job').click()
    await tid('job-form').waitFor()
    await tid('save-job').click()
    check(`${P} job with no title/client refused`, (await tid('error').count()) > 0 || (await page.locator('.field-error').count()) > 0)
    await tid('j-title').fill('QA Analyst'); await tid('j-client_name').fill('Test Client Pvt'); await tid('j-openings').fill('2')
    await tid('save-job').click()
    await page.waitForFunction(() => location.hash !== '#/jobs/new', null, { timeout: 5000 }).catch(() => {})
    await nav('Jobs')
    check(`${P} new job listed`, await waitCount(tid('job-row'), 3) && (await page.getByText('QA Analyst').count()) > 0)
    await page.locator('[data-testid=jobs-status][data-status=on_hold]').click()
    check(`${P} job status chip filter`, await waitCount(tid('job-row'), 1))
    await tid('jobs-all').click()

    // ---------------------------------------------------------------- 9. follow-ups
    await nav('Follow-ups')
    await tid('fu-overdue').waitFor()
    const od = await tid('fu-overdue').getByTestId('fu-row').allInnerTexts()
    check(`${P} overdue includes Bina`, od.some((t) => /Bina/.test(t)))
    if (od.some((t) => /Farah/.test(t))) note(`${prof.name}: Follow-ups page lists REJECTED Test Farah Dummy as overdue, but the dashboard hides joined/rejected (inconsistent)`)
    const todayRows = await tid('fu-today').getByTestId('fu-row').allInnerTexts()
    check(`${P} today lists Aarav and the new QA candidate`, todayRows.some((t) => /Aarav/.test(t)) && todayRows.some((t) => /Test QA/.test(t)), JSON.stringify(todayRows.map((s) => s.split('\n')[0])))
    await tid('fu-overdue').locator('[data-testid=fu-row]', { hasText: 'Bina' }).getByTestId('fu-done').click()
    check(`${P} Done clears the follow-up`, await tid('fu-overdue').locator('[data-testid=fu-row]', { hasText: 'Bina' }).waitFor({ state: 'detached', timeout: 3000 }).then(() => true, () => false))
    await tid('fu-today').locator('[data-testid=fu-row]', { hasText: 'Aarav' }).getByTestId('fu-tomorrow').click()
    check(`${P} Tomorrow moves it to Upcoming`, await tid('fu-later').locator('[data-testid=fu-row]', { hasText: 'Aarav' }).waitFor({ timeout: 3000 }).then(() => true, () => false))
    await noHScroll('follow-ups')

    // ---------------------------------------------------------------- 10. CSV export
    await nav('Candidates')
    await tid('candidate-row').first().waitFor()
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }).catch(() => null), tid('export-csv').click()])
    if (!dl) check(`${P} export downloads a file`, false)
    else {
      check(`${P} export file name`, dl.suggestedFilename() === `candidates-${TODAY}.csv`, dl.suggestedFilename())
      const buf = readFileSync(await dl.path())
      const txt = buf.toString('utf8')
      check(`${P} export has a UTF-8 BOM`, buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf)
      check(`${P} export uses CRLF`, txt.includes('\r\n') && !/[^\r]\n(?=[^"]*$)/.test(txt.split('\r\n')[0]))
      const rows = parseCsv(txt.replace(/^\uFEFF/, ''))
      check(`${P} export has header + 7 rows`, rows.length === 8, `rows=${rows.length}`)
      const bad = rows.flat().filter((c) => /^[=+\-@\t\r]/.test(c))
      check(`${P} export: no cell starts with = + - @ tab CR`, bad.length === 0, bad.slice(0, 3).join(' | '))
      check(`${P} export: phone guarded as '+91`, rows.flat().some((c) => c.startsWith("'+91")))
      check(`${P} export: formula note guarded`, rows.flat().some((c) => c.startsWith("'=HYPERLINK")))
      check(`${P} export: no internal ids / resume paths`, !txt.includes(newId) && !/resume_path/.test(txt))
    }

    // ---------------------------------------------------------------- 11. CSV import
    await tid('import-link').click()
    await tid('import-text').waitFor()
    await noHScroll('import')
    if (phone) {
      const fsq = await tid('import-text').evaluate((e) => parseFloat(getComputedStyle(e).fontSize))
      check(`${P} import textarea >= 16px (no iOS zoom)`, fsq >= 16, `font-size=${fsq}`)
    }
    await tid('import-text').fill('Name,Phone,Stage,Follow-up\nTest Import One,9000022222,new,\nTest Import Two,,screening,05/01/2027\nTest Bad Stage,,hired,\n')
    await tid('import-run').click()
    await tid('import-result').waitFor({ timeout: 5000 })
    const ir = tid('import-result')
    check(`${P} import: 2 created, 1 skipped`, (await ir.getAttribute('data-created')) === '2' && (await ir.getAttribute('data-skipped')) === '1')
    check(`${P} import: skipped row number shown`, /\b4\b/.test(await tid('import-skipped').first().innerText()), await tid('import-skipped').first().innerText())
    await nav('Candidates')
    check(`${P} imported rows listed`, await waitCount(tid('candidate-row'), 9))

    // ---------------------------------------------------------------- 12. delete candidate
    await page.locator('[data-testid=candidate-row]', { hasText: 'Test QA' }).getByTestId('candidate-open').click()
    await tid('delete-candidate').click()
    await page.waitForFunction(() => location.hash.startsWith('#/candidates') && !/#\/candidates\/./.test(location.hash), null, { timeout: 5000 }).catch(() => {})
    check(`${P} delete (confirmed) removes the candidate`, (await waitCount(tid('candidate-row'), 8)) && (await page.getByText('Test QA').count()) === 0)
    check(`${P} every delete asked first`, dialogs.filter((d) => /Delete/.test(d)).length === 1, JSON.stringify(dialogs))
    await page.evaluate((id) => { location.hash = '#/candidates/' + encodeURIComponent(id) }, newId)
    check(`${P} deleted candidate page says not found`, await page.getByText('Candidate not found').waitFor({ timeout: 3000 }).then(() => true, () => false))
    await page.evaluate(() => { location.hash = '#/no-such-page' })
    check(`${P} unknown route -> Page not found`, await page.getByText('Page not found').waitFor({ timeout: 3000 }).then(() => true, () => false))

    // ---------------------------------------------------------------- 12b. users (admin)
    check(`${P} admin sees the role badge`, (await tid('my-role').getAttribute('data-role')) === 'admin')
    await nav('Users')
    await tid('user-list').waitFor()
    check(`${P} users: 3 seeded users`, (await tid('user-row').count()) === 3)
    const meRow = page.locator('[data-testid=user-row][data-self="1"]')
    check(`${P} users: own row marked (you), role locked, no reset/disable/remove`, (await meRow.count()) === 1 && (await meRow.getByTestId('user-you').count()) === 1
      && (await meRow.getByTestId('user-role').isDisabled()) && (await meRow.locator('[data-testid=user-reset],[data-testid=user-toggle],[data-testid=user-remove]').count()) === 0)
    await noHScroll('users')
    await tid('add-user').click()
    await tid('new-user-email').fill('not-an-email'); await tid('new-user-password').fill('short')
    await tid('create-user').click()
    check(`${P} add user: bad email / short password refused`, (await tid('one-time-password').count()) === 0)
    await tid('new-user-email').fill('QA.New@Example.test')
    await tid('generate-password').click()
    const genPw = await tid('new-user-password').inputValue()
    check(`${P} add user: generated password is long`, genPw.length >= 16, `len=${genPw.length}`)
    check(`${P} add user: role defaults to Recruiter`, (await tid('new-user-role').inputValue()) === 'recruiter')
    await tid('create-user').click()
    await tid('one-time-password').waitFor({ timeout: 5000 })
    check(`${P} add user: one-time password shown once`, (await tid('one-time-password-value').innerText()).trim() === genPw)
    await tid('close-password').click()
    check(`${P} add user: password gone from the page after close`, !(await page.locator('body').innerText()).includes(genPw) && !(await page.content()).includes(genPw))
    const newRow = page.locator('[data-testid=user-row]', { hasText: 'qa.new@example.test' })
    check(`${P} add user: listed (email lowercased) as recruiter`, (await newRow.count()) === 1 && (await newRow.getAttribute('data-role')) === 'recruiter')
    await newRow.getByTestId('user-role').selectOption('admin')
    check(`${P} role change -> admin (confirmed)`, await page.waitForFunction(() => document.querySelector('[data-testid=user-row][data-role=admin]:not([data-self="1"])'), null, { timeout: 5000 }).then(() => true, () => false))
    await newRow.getByTestId('user-role').selectOption('recruiter')
    await newRow.getByTestId('user-reset').click()
    const resetOk = await tid('one-time-password').waitFor({ timeout: 5000 }).then(() => true, () => false)
    const resetPw = resetOk ? (await tid('one-time-password-value').innerText()).trim() : ''
    check(`${P} reset password shows a new one-time password`, resetOk && resetPw.length >= 10 && resetPw !== genPw)
    if (resetOk) await tid('close-password').click()
    await newRow.getByTestId('user-toggle').click()
    check(`${P} disable user`, await page.waitForFunction(() => [...document.querySelectorAll('[data-testid=user-row]')].some((r) => r.textContent.includes('qa.new@example.test') && r.getAttribute('data-disabled') === '1'), null, { timeout: 5000 }).then(() => true, () => false))
    await newRow.getByTestId('user-toggle').click()
    check(`${P} enable user`, await page.waitForFunction(() => [...document.querySelectorAll('[data-testid=user-row]')].some((r) => r.textContent.includes('qa.new@example.test') && r.getAttribute('data-disabled') === '0'), null, { timeout: 5000 }).then(() => true, () => false))
    await newRow.getByTestId('user-remove').click()
    await tid('remove-user-dialog').waitFor()
    await tid('remove-confirm-input').fill('wrong@example.test')
    check(`${P} remove: needs the typed email`, await tid('remove-confirm').isDisabled())
    await tid('remove-confirm-input').fill('qa.new@example.test')
    await tid('remove-confirm').click()
    check(`${P} remove user`, await waitCount(tid('user-row'), 3))
    const stores = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + location.href)
    check(`${P} no password in URL / local / session storage`, !stores.includes(genPw) && !stores.includes(resetPw || '\u0000'))

    // ---------------------------------------------------------------- 13. sign out
    await tid('sign-out').click()
    await tid('login-form').waitFor({ timeout: 3000 })
    check(`${P} sign out -> login`, (await page.evaluate(() => location.hash)) === '#/login')
    await page.goBack().catch(() => {})
    await page.waitForTimeout(300)
    check(`${P} Back after sign-out shows no data`, (await tid('candidate-row').count()) === 0 && (await tid('stat-total').count()) === 0)
    await page.evaluate(() => { location.hash = '#/candidates' })
    await page.waitForTimeout(300)
    check(`${P} deep link after sign-out -> login`, (await tid('login-form').isVisible()) && (await tid('candidate-row').count()) === 0)

    // ---------------------------------------------------------------- 14. recruiter + disabled accounts
    const loginAs = async (email) => {
      if (!(await tid('login-form').isVisible())) { await page.evaluate(() => { location.hash = '#/login' }); await tid('login-form').waitFor() }
      await tid('login-email').fill(email); await tid('login-password').fill('fake-password-123'); await tid('login-submit').click()
    }
    await loginAs('recruiter@example.test')
    await tid('stat-total').waitFor({ timeout: 5000 })
    check(`${P} recruiter: no Users nav`, (await page.locator('.topnav a, .bottomnav a', { hasText: 'Users' }).count()) === 0 && (await tid('my-role').getAttribute('data-role')) === 'recruiter')
    if (phone) check(`${P} recruiter: 5-item bottom nav`, (await page.locator('.bottomnav a').count()) === 5)
    await page.evaluate(() => { location.hash = '#/users' })
    await page.waitForTimeout(400)
    check(`${P} recruiter: #/users redirects away, no user list`, (await tid('user-list').count()) === 0 && (await page.evaluate(() => location.hash)) !== '#/users')
    await nav('Candidates')
    const recRows = await tid('candidate-row').first().waitFor({ timeout: 5000 }).then(() => true, () => false)
    check(`${P} recruiter can work with candidates`, recRows && (await tid('add-candidate').isVisible()), `rows=${await tid('candidate-row').count()}`)
    await (phone ? tid('account-link') : tid('account-email')).click()
    await tid('change-password-form').waitFor()
    await tid('new-password').fill('short'); await tid('repeat-password').fill('short'); await tid('change-password').click()
    check(`${P} account: short password refused`, (await tid('password-changed').count()) === 0)
    await tid('new-password').fill('a-new-password-123'); await tid('repeat-password').fill('a-new-password-124'); await tid('change-password').click()
    check(`${P} account: mismatch refused`, (await tid('password-changed').count()) === 0)
    await tid('new-password').fill('a-new-password-123'); await tid('repeat-password').fill('a-new-password-123'); await tid('change-password').click()
    check(`${P} account: change password works and clears the fields`, await tid('password-changed').waitFor({ timeout: 5000 }).then(() => true, () => false) && (await tid('new-password').inputValue()) === '')
    await tid('sign-out').first().click()
    await tid('login-form').waitFor()
    await loginAs('disabled@example.test')
    check(`${P} disabled account: No access card, no data`, await tid('no-access').waitFor({ timeout: 5000 }).then(() => true, () => false) && (await tid('stat-total').count()) === 0)
    await page.evaluate(() => { location.hash = '#/candidates' }); await page.waitForTimeout(400)
    check(`${P} disabled account: deep link stays blocked`, (await tid('no-access').isVisible()) && (await tid('candidate-row').count()) === 0)
    await tid('sign-out').click()
    check(`${P} disabled account: sign out works`, await tid('login-form').waitFor({ timeout: 5000 }).then(() => true, () => false))

    check(`${P} no page/console errors`, errors.length === 0, errors.slice(0, 3).join(' | '))
    check(`${P} no requests leave 127.0.0.1 (mock build)`, external.length === 0, external.slice(0, 3).join(' | '))
    check(`${P} mock mode never loads the Supabase client chunk`, !loaded.some((u) => /supabaseApi/.test(u)), loaded.filter((u) => /supabase/i.test(u)).join(' | '))
    await ctx.close()
  }
} catch (e) {
  check('e2e ran to the end', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | '))
} finally {
  await browser.close()
  server.close()
}
console.log(`\n${fail === 0 ? 'GREEN' : 'RED'}  pass=${pass} fail=${fail}${notes.length ? `  notes=${notes.length}` : ''}`)
process.exit(fail ? 1 : 0)
