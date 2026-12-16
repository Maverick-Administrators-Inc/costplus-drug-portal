// GLP-1 Program and the private test tenant. Built like receipt-check.mjs:
// headless Chromium against the local HTTP server and file://.
//   [data]       the config and the medication list are well formed and hold
//                no price or cost-share field; there is no GLP-1 price file;
//                no fee, "weight loss" or claim-form link anywhere in the GLP-1 files
//   [js]         glp1.js loads over HTTP and file://; prototype keys are never a group
//   [code]       only the exact code 10606 (spaces around it allowed) opens the
//                test tenant; every near miss is an ordinary miss
//   [tenants]    real tenants: no GLP-1 link, no banner, claim link intact;
//                test tenant: banner, demo-only claim ticket, GLP-1 link only once
//                its effective date has passed (HTTP and file://)
//   [neutral]    off, unknown, future-dated and missing groups get the identical page
//   [groups]     diabetes-only, LillyDirect-only and regular_plan groups
//   [no prices]  no price list, price table or dollar amount; no reward wording;
//                the plan reimburses 100% of the cost, said plainly
//   [claim]      demo claim: attestation gates the preview, it reimburses what
//                was paid, nothing is ever sent
//   [rules]      eligibility self-check, jump button, contact, self-pay
//   [phone]      the test banner and the section chips at 390 px
//
// Usage: node tests/glp1-check.mjs
import { chromium } from 'playwright-core';
import { readFile, readdir, access } from 'node:fs/promises';
import { serve } from './serve.mjs';

const ROOT = new URL('../', import.meta.url);
const TEST_SLUG = 'maverick-testing-environment';
const CLAIM_FORM = 'https://su007.share-na2.hsforms.com/2JD5rjAvZQgywDqKeLq1GUQ';
const TODAY = new Date('2026-12-16T12:00:00');
const REIMBURSE = 'Your plan reimburses 100% of the cost of your GLP-1 medication.';

const text = (f) => readFile(new URL(f, ROOT), 'utf8');
const config = JSON.parse(await text('data/glp1-config.json'));
const htmlFiles = (await readdir(ROOT)).filter((f) => f.endsWith('.html'));
const REAL = htmlFiles.filter((f) => !['index.html', 'glp1.html', `${TEST_SLUG}.html`].includes(f)).map((f) => f.slice(0, -5));

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log(`  ok  ${msg}`); } else { fail++; console.log(`  FAIL ${msg}`); } };
// Reward-style wording that must never appear on or in the GLP-1 page.
const REWARD_WORDS = /savings reward|reward|cash[\s-]?back|\bsavings?\b|\bsave\b|redirect participation|\b10\s?%|\$50\b|up to \$/gi;
// Price-list wording from the old calculator.
const PRICE_WORDS = /price my medication|estimated price|price estimate|your share|plan pays \$|intro(ductory)? price|first 2 fills|a month\b|prices checked/gi;

// ---------------------------------------------------------------- [data]
console.log('\n[data] config, medication list, no price file');
const G = (await import('../glp1.js')).default;
const files = { 'glp1.html': await text('glp1.html'), 'glp1.js': await text('glp1.js'), 'data/glp1-config.json': JSON.stringify(config) };
const priceFile = await access(new URL('data/glp1-prices.json', ROOT)).then(() => true, () => false);
const dataFiles = (await readdir(new URL('data/', ROOT))).filter((f) => /glp/i.test(f));
ok(!priceFile && dataFiles.join() === 'glp1-config.json', `no GLP-1 price file in the site; data/ holds only ${dataFiles.join(', ')}`);
const priceRefs = Object.entries({ ...files, 'README.md': await text('README.md'), 'package.json': await text('package.json') }).filter(([, t]) => /glp1-prices/.test(t)).map(([f]) => f);
ok(priceRefs.length === 0, `nothing refers to data/glp1-prices.json${priceRefs.length ? ' — ' + priceRefs.join(', ') : ''}`);

const problems = [];
const strings = (a) => Array.isArray(a) && a.length > 0 && a.every((s) => typeof s === 'string' && s.trim());
for (const r of G.DRUGS) {
  const where = `${r.drug} / ${r.form}`;
  const extra = Object.keys(r).filter((k) => !['drug', 'generic', 'form', 'source', 'indication_key', 'url', 'doses'].includes(k));
  if (extra.length) problems.push(`${where}: unexpected ${extra}`);
  for (const k of ['drug', 'generic', 'form']) if (typeof r[k] !== 'string' || !r[k]) problems.push(`${where}: ${k}`);
  if (!['diabetes', 'weight_management'].includes(r.indication_key)) problems.push(`${where}: indication_key`);
  if (!['lilly_direct', 'novocare'].includes(r.source)) problems.push(`${where}: source`);
  if (!/^https:\/\//.test(r.url || '')) problems.push(`${where}: url`);
  if (!strings(r.doses) || !r.doses.every((d) => /^\d+(\.\d+)? mg$/.test(d))) problems.push(`${where}: doses`);
}
const doseCount = G.DRUGS.reduce((n, r) => n + r.doses.length, 0);
ok(G.DRUGS.length > 0 && problems.length === 0, `medication list: names, forms and doses only, no price field (${G.DRUGS.length} records, ${doseCount} doses)${problems.length ? ' — ' + problems.join('; ') : ''}`);
ok(!/\bprice\s*:|intro_price|cost_share|\brate\s*:|\bcap\s*:/.test(files['glp1.js']), 'glp1.js has no price, intro price or cost-share code');

const tenantSources = Object.fromEntries(await Promise.all([...REAL, TEST_SLUG].map(async (s) => [`${s}.html`, await text(`${s}.html`)])));
const weightLoss = Object.entries({ ...files, ...tenantSources, 'index.html': await text('index.html') }).filter(([, t]) => /weight[\s-]*loss/i.test(t)).map(([f]) => f);
ok(weightLoss.length === 0, `no "weight loss" in any page or GLP-1 file${weightLoss.length ? ' — ' + weightLoss.join(', ') : ''}`);
// Only documented, member-facing settings may live in the public config, so
// no internal pricing term (and no cost share: the plan pays 100%) can slip in.
const extraKeys = [];
const allow = (obj, keys, where) => Object.keys(obj || {}).forEach((k) => { if (!keys.includes(k)) extraKeys.push(`${where}.${k}`); });
for (const [slug, g] of Object.entries(config)) {
  allow(g, ['level', 'effective_date', 'diabetes', 'weight_management'], slug);
  for (const k of ['diabetes', 'weight_management']) if (g[k]) allow(g[k], ['channel', 'sources', 'payment_method', 'fills_per_year', 'note'], `${slug}.${k}`);
}
ok(extraKeys.length === 0, `the config holds only the documented member-facing fields, no cost share${extraKeys.length ? ' — unexpected: ' + extraKeys.join(', ') : ''}`);
ok(!/hsforms|hubspot|<form[\s>]/i.test(files['glp1.html']) && !/hsforms|hubspot/i.test(files['glp1.js']), 'glp1.html has no <form> and no claim-form link');
const srcReward = Object.entries(files).flatMap(([f, t]) => (t.match(REWARD_WORDS) || []).map((m) => `${f}: ${m}`));
ok(srcReward.length === 0, `no reward wording anywhere in glp1.html, glp1.js or the config, comments included${srcReward.length ? ' — ' + srcReward.join(', ') : ''}`);
const srcPrice = Object.entries(files).flatMap(([f, t]) => (t.match(PRICE_WORDS) || []).map((m) => `${f}: ${m}`));
ok(srcPrice.length === 0, `no price-list wording anywhere in the GLP-1 files${srcPrice.length ? ' — ' + srcPrice.join(', ') : ''}`);
const drugNames = [...new Set(G.DRUGS.map((r) => r.drug.split(/\s+/)[0]))];
const named = drugNames.filter((n) => files['glp1.html'].includes(n));
ok(named.length === 0, `glp1.html source names no drug (every drug comes from glp1.js)${named.length ? ' — found ' + named.join(', ') : ''}`);
ok(REAL.every((s) => G.liveGroup(config, s, '2099-12-31') === null), `GLP-1 is off for every real tenant (${REAL.length}), today and later`);
ok(G.liveGroup(config, TEST_SLUG, '2026-12-16') !== null, 'GLP-1 is on for the test tenant');

const { server, port } = await serve();
const BASE = `http://127.0.0.1:${port}`;
const browser = await chromium.launch();
const errors = [];

async function newPage(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', ...opts });
  await ctx.route((u) => u.protocol.startsWith('http') && u.hostname !== '127.0.0.1', (r) => r.abort()); // fonts etc. aren't needed
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page };
}
const fileUrl = (p) => new URL(p, ROOT).href;
const settled = (page) => page.waitForFunction(() => !document.getElementById('main').hasAttribute('aria-busy'));

// ---------------------------------------------------------------- [js]
for (const [mode, url] of [['http', `${BASE}/glp1.html`], ['file://', fileUrl('glp1.html')]]) {
  console.log(`\n[js] ${mode}: glp1.js`);
  const { ctx, page } = await newPage();
  await page.goto(url);
  const r = await page.evaluate(() => {
    const G = window.GLP1;
    return { loaded: !!G, noPrice: !('price' in G) && !('quote' in G) && !('claim' in G),
             badKeys: ['constructor', '__proto__', 'toString', ''].map((k) => G.liveGroup({ x: 1 }, k, '2026-12-16')) };
  });
  ok(r.loaded && r.noPrice, 'glp1.js loads and has no pricing functions');
  ok(r.badKeys.every((x) => x === null), 'prototype keys and an empty slug are never a group');
  await ctx.close();
}
{
  const res = await fetch(`${BASE}/data/glp1-prices.json`);
  ok(res.status === 404, `data/glp1-prices.json is not served (${res.status})`);
}

// ---------------------------------------------------------------- [code]
console.log('\n[code] only the exact code opens the test tenant');
{
  const { ctx, page } = await newPage();
  const navs = [];
  await page.route((u) => u.pathname.endsWith('.html') && u.pathname !== '/index.html', (r) => { navs.push(new URL(r.request().url()).pathname.slice(1)); r.fulfill({ status: 204 }); });
  await page.goto(`${BASE}/index.html`);
  const message = () => page.evaluate(() => document.getElementById('noMatch').textContent);
  const card = () => page.evaluate(() => document.querySelector('.card').outerHTML);
  async function submit(s) {
    const before = navs.length;
    await page.fill('#lookup', s);
    await page.press('#lookup', 'Enter');
    if (await message()) return { miss: await card() };
    for (let i = 0; i < 100 && navs.length === before; i++) await page.waitForTimeout(10);
    return { nav: navs.length > before ? navs.at(-1) : null };
  }
  const atRest = await card();
  await page.fill('#lookup', '10606');
  ok(await card() === atRest && !(await message()) && navs.length === 0, 'typing 10606 alone changes nothing and opens nothing');
  const opens = ['10606', ' 10606 ', '   10606', '10606 '];
  const opened = [];
  for (const s of opens) opened.push((await submit(s)).nav);
  ok(opened.every((n) => n === `${TEST_SLUG}.html`), `${JSON.stringify(opens)} each open ${TEST_SLUG}.html${opened.some((n) => n !== `${TEST_SLUG}.html`) ? ' — got ' + opened.join(', ') : ''}`);
  const reference = (await submit('Qzxv')).miss;
  const misses = ['10', '106', '1060', '106060', '10606x', 'x10606', '1 0606', '10 606', '10-606', '10.606', '10606.', '10606 Inc', '10606 LLC', '10606 Group', '１０６０６', '010606', '10606 10606', '1o606', 'IO6O6', 'test', 'Maverick’s Testing Environment', 'maverick testing environment', TEST_SLUG];
  const wrong = [];
  for (const s of misses) {
    const r = await submit(s);
    if (r.nav || r.miss !== reference) wrong.push(s + (r.nav ? ' -> ' + r.nav : ' (different miss markup)'));
  }
  ok(wrong.length === 0, `${misses.length} near misses are ordinary misses with the same neutral message${wrong.length ? ' — ' + wrong.join('; ') : ''}`);
  ok(!(await page.evaluate(() => document.body.innerText)).includes('Testing'), 'the landing page never shows the test tenant');
  await ctx.close();
}

// ---------------------------------------------------------------- [tenants]
async function tenantState(page) {
  return page.evaluate(() => {
    const t = document.querySelector('.ticket');
    const shown = (el) => !el.hidden && el.getClientRects().length > 0;
    return {
      glp1Shown: [...document.querySelectorAll('[data-glp1]')].filter(shown).length,
      glp1Total: document.querySelectorAll('[data-glp1]').length,
      banner: shown(document.getElementById('testEnv')),
      testClass: document.documentElement.classList.contains('is-test-env'),
      ticketHref: t.getAttribute('href'), ticketDisabled: t.getAttribute('aria-disabled'), ticketText: t.innerText,
      links: [...document.querySelectorAll('[data-glp1-link]')].map((a) => a.getAttribute('href')),
      scopes: [...document.querySelectorAll('[data-glp1-scope]')].map((s) => s.textContent),
    };
  });
}
for (const [mode, urlOf] of [['http', (s) => `${BASE}/${s}.html`], ['file://', (s) => fileUrl(`${s}.html`)]]) {
  console.log(`\n[tenants] ${mode}: real tenants stay as they are`);
  const { ctx, page } = await newPage();
  await page.clock.setFixedTime(TODAY);
  const off = [];
  for (const s of REAL) {
    await page.goto(urlOf(s), { waitUntil: 'networkidle' });
    await page.waitForTimeout(150);
    const st = await tenantState(page);
    if (st.glp1Shown || st.banner || st.testClass || st.ticketHref !== CLAIM_FORM || st.ticketDisabled || st.glp1Total !== 3) off.push(`${s}: ${JSON.stringify(st)}`);
  }
  ok(off.length === 0, `${REAL.length} real tenants: no GLP-1 link, no banner, the claim form link intact${off.length ? ' — ' + off.join(' | ') : ''}`);

  console.log(`\n[tenants] ${mode}: the test tenant`);
  await page.goto(urlOf(TEST_SLUG), { waitUntil: 'networkidle' });
  await page.waitForTimeout(150);
  const st = await tenantState(page);
  ok(st.banner && st.testClass, 'the "Test environment, not a real plan" banner shows');
  ok(st.ticketHref === null && st.ticketDisabled === 'true' && /demo only/i.test(st.ticketText), 'the Cost Plus claim ticket is demo only, with no link to the real form');
  ok(await page.evaluate((u) => ![...document.querySelectorAll('a[href]')].some((a) => a.href.startsWith(u)), CLAIM_FORM), 'no live link to the real claim form on the page');
  if (mode === 'http') {
    ok(st.glp1Shown === 3, `GLP-1 sidebar card, welcome card and drug-search pointer show (${st.glp1Shown} of 3)`);
    ok(st.links.every((h) => h === `glp1.html?co=${TEST_SLUG}`), `every GLP-1 link goes to glp1.html?co=${TEST_SLUG}`);
    ok(st.scopes.join('|') === 'Diabetes and weight management|diabetes or weight management|diabetes or weight management', `the cards name the program's scope from config (${st.scopes.join(' / ')})`);
    const inList = await page.evaluate(() => !!document.querySelector('#sbNav [data-glp1], .wayfinder [data-glp1]') || document.querySelectorAll('#sbNav .sb-item').length !== 5);
    ok(!inList, 'the GLP-1 link is outside the five numbered sections (sidebar and mobile bar keep exactly 01-05)');
  } else {
    ok(st.glp1Shown === 0, 'over file:// the config cannot load, so the GLP-1 link stays hidden (fails closed)');
  }
  await ctx.close();
}
{
  console.log('\n[tenants] the GLP-1 link waits for the effective date, and fails closed');
  const { ctx, page } = await newPage();
  await page.clock.setFixedTime(new Date('2026-11-30T12:00:00'));
  await page.goto(`${BASE}/${TEST_SLUG}.html`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(150);
  let st = await tenantState(page);
  ok(st.glp1Shown === 0 && st.banner, 'the day before the effective date: banner yes, GLP-1 link no');
  await ctx.close();

  const fut = await newPage();
  await fut.page.route('**/data/glp1-config.json', (r) => r.fulfill({ json: { alkeme: { ...config[TEST_SLUG], effective_date: '2027-02-01' } } }));
  await fut.page.clock.setFixedTime(new Date('2027-01-31T12:00:00'));
  await fut.page.goto(`${BASE}/alkeme.html`, { waitUntil: 'networkidle' });
  await fut.page.waitForTimeout(150);
  const before = (await tenantState(fut.page)).glp1Shown;
  await fut.page.clock.setFixedTime(new Date('2027-02-01T09:00:00'));
  await fut.page.reload({ waitUntil: 'networkidle' });
  await fut.page.waitForTimeout(150);
  st = await tenantState(fut.page);
  ok(before === 0 && st.glp1Shown === 3 && !st.banner, 'a group with a future effective date gets no link until that date, then gets it (no banner on a real tenant)');
  await fut.ctx.close();

  const broken = await newPage();
  await broken.page.route('**/data/glp1-config.json', (r) => r.fulfill({ status: 404, body: 'not found' }));
  await broken.page.goto(`${BASE}/${TEST_SLUG}.html`, { waitUntil: 'networkidle' });
  await broken.page.waitForTimeout(150);
  st = await tenantState(broken.page);
  ok(st.glp1Shown === 0 && st.banner, 'a missing config leaves the link hidden (the banner still shows)');
  await broken.ctx.close();
}

// ---------------------------------------------------------------- [neutral]
async function glp1Page(co, { cfg, when = TODAY, file = false } = {}) {
  const { ctx, page } = await newPage();
  const requests = [];
  page.on('request', (r) => requests.push(r.url().replace(/^.*?\/(data\/[^?]*|glp1\.js)$/, '$1')));
  if (cfg) await page.route('**/data/glp1-config.json', (r) => r.fulfill({ json: cfg }));
  await page.clock.setFixedTime(when);
  const q = co === undefined ? '' : `?co=${encodeURIComponent(co)}`;
  await page.goto(file ? fileUrl('glp1.html') + q : `${BASE}/glp1.html${q}`);
  await settled(page);
  await page.waitForTimeout(100);
  return { ctx, page, requests };
}
const snapshot = (page) => page.evaluate(() => ({ title: document.title, body: document.body.outerHTML, text: document.body.innerText,
  off: !document.getElementById('gOff').hidden, program: !document.getElementById('gProgram').hidden }));

const D_ALL = { channel: 'manufacturer_direct', sources: ['lilly_direct', 'novocare'], payment_method: 'reimbursement', fills_per_year: null };
const W_ALL = { ...D_ALL };
const FAKE = {
  'zz-off': { level: 'off', effective_date: '2026-01-01', diabetes: D_ALL, weight_management: W_ALL },
  'zz-future': { level: 'diabetes_and_weight', effective_date: '2027-02-01', diabetes: D_ALL, weight_management: W_ALL },
  'zz-diabetes': { level: 'diabetes', effective_date: '2026-01-01', diabetes: D_ALL, weight_management: W_ALL },
  'zz-lilly': { level: 'diabetes_and_weight', effective_date: '2026-01-01', diabetes: { ...D_ALL, sources: ['lilly_direct'] }, weight_management: { ...W_ALL, sources: ['lilly_direct'] } },
  'zz-regular': { level: 'diabetes', effective_date: '2026-01-01', diabetes: { channel: 'regular_plan', note: 'Made-up test note: this group keeps these medications on its usual pharmacy plan.' } },
  'zz-mixed': { level: 'diabetes_and_weight', effective_date: '2026-01-01', diabetes: { channel: 'regular_plan' }, weight_management: { ...W_ALL, sources: ['lilly_direct'] } },
};
{
  console.log('\n[neutral] one identical answer for every group the program is not on for');
  const variants = [];
  for (const co of [...REAL, 'no-such-group', '', undefined, 'constructor', '__proto__']) variants.push([`real config, co=${co}`, await glp1Page(co)]);
  for (const co of ['zz-off', 'zz-future', 'no-such-group']) variants.push([`test config, co=${co}`, await glp1Page(co, { cfg: FAKE })]);
  const snaps = await Promise.all(variants.map(([, v]) => snapshot(v.page)));
  ok(snaps.every((s) => s.off && !s.program), `all ${snaps.length} show only the neutral message`);
  ok(/(isn.t|not) offered by your plan/i.test(snaps[0].text), 'the message says the program isn’t offered by your plan');
  const differ = variants.filter((v, i) => snaps[i].body !== snaps[0].body || snaps[i].title !== snaps[0].title).map(([n]) => n);
  ok(differ.length === 0, `byte-identical page for real slugs, unknown, missing, off and future-dated groups${differ.length ? ' — differs: ' + differ.join('; ') : ''}`);
  const reqs = variants.map(([, v]) => v.requests.filter((u) => /^data\/|glp1\.js$/.test(u)).sort().join(','));
  ok(reqs.every((r) => r === reqs[0]) && reqs[0] === 'data/glp1-config.json,glp1.js', `identical requests in every case, the config only and no price file (${reqs[0]})`);
  for (const [, v] of variants) await v.ctx.close();

  const later = await glp1Page('zz-future', { cfg: FAKE, when: new Date('2027-02-01T09:00:00') });
  ok((await snapshot(later.page)).program, 'the future-dated group opens on its effective date');
  await later.ctx.close();

  const offline = await glp1Page(TEST_SLUG, { file: true });
  const so = await snapshot(offline.page);
  ok(so.off && !so.program && await offline.page.locator('#testEnv').isVisible(), 'over file:// the page fails closed to the neutral message (test banner still shows)');
  await offline.ctx.close();
}

// ---------------------------------------------------------------- [groups]
const coveredNames = (page) => page.$$eval('#coveredCards li strong', (s) => [...new Set(s.map((x) => x.textContent.trim()))]);
{
  console.log('\n[groups] coverage level, sources and channel come from config');
  let v = await glp1Page('zz-diabetes', { cfg: FAKE });
  let s = await snapshot(v.page);
  ok(s.program && !/zepbound|wegovy/i.test(s.body), 'a diabetes group: no Zepbound or Wegovy anywhere on the page');
  ok(!/weight management/i.test(s.text), 'a diabetes group: weight management is never mentioned');
  const dNames = await coveredNames(v.page);
  const expectD = [...new Set(G.DRUGS.filter((r) => r.indication_key === 'diabetes').map((r) => r.drug))];
  ok(JSON.stringify(dNames) === JSON.stringify(expectD), `a diabetes group's covered list is the diabetes drugs only (${dNames.join(', ')})`);
  await v.ctx.close();

  v = await glp1Page('zz-lilly', { cfg: FAKE });
  s = await snapshot(v.page);
  const novo = [...new Set(G.DRUGS.filter((r) => r.source === 'novocare').map((r) => r.drug.split(' ')[0]))];
  ok(s.program && !novo.some((n) => s.body.includes(n)) && !/novocare/i.test(s.body), `a LillyDirect-only group never shows a NovoCare drug (${novo.join(', ')})`);
  await v.ctx.close();

  v = await glp1Page('zz-regular', { cfg: FAKE });
  s = await snapshot(v.page);
  const parts = await v.page.evaluate(() => ({ info: !!document.querySelector('.g-card.g-info[data-indication="diabetes"]'), claim: !!document.getElementById('claimDemo'), order: !!document.getElementById('g-order'), jump: !!document.getElementById('gJump') }));
  ok(s.program && parts.info && !parts.claim && !parts.order && !parts.jump, 'a regular_plan indication shows the information card, with no ordering steps, claim flow or "How to order" button');
  ok(!/\$\d/.test(s.text) && s.text.includes(FAKE['zz-regular'].diabetes.note), 'the information card shows the group’s note and no dollar amount');
  await v.ctx.close();

  v = await glp1Page('zz-mixed', { cfg: FAKE });
  const mixed = await v.page.evaluate(() => !!document.querySelector('.g-info[data-indication="diabetes"]'));
  const mNames = await coveredNames(v.page);
  ok(mixed && JSON.stringify(mNames) === JSON.stringify(['Zepbound']), `mixed group: diabetes on the regular plan, weight management from LillyDirect only (${mNames.join(', ')})`);
  await v.ctx.close();
}

// ---------------------------------------------------------------- [no prices]
{
  console.log('\n[no prices] no price list, no reward, 100% reimbursement');
  const v = await glp1Page(TEST_SLUG);
  const { page } = v;
  for (const d of await page.$$('details.g-faq')) await d.evaluate((x) => { x.open = true; });
  const st = await page.evaluate(() => ({
    text: document.getElementById('gProgram').innerText.replace(/’/g, "'"),
    html: document.getElementById('gProgram').innerHTML,
    priceBits: ['#g-price', '#quote', '#pickDrug', '#pickDose', '.g-calc', '.g-quote', '[data-price]', '[data-intro-price]', '[data-role]', 'table', '#g-refill', '#lastFill']
      .filter((sel) => document.querySelector(sel)),
    sections: [...document.querySelectorAll('#gProgram .g-sec')].map((s) => s.id),
    index: [...document.querySelectorAll('#gIndex a')].map((a) => a.innerText.replace(/\s+/g, ' ').trim()),
  }));
  ok(st.priceBits.length === 0, `no price table, calculator, price list or refill-price section on the page${st.priceBits.length ? ' — found ' + st.priceBits.join(', ') : ''}`);
  ok(st.sections.join() === 'g-what,g-eligible,g-covered,g-order,g-paid,g-faq', `sections A–F: ${st.index.join(' · ')}`);
  ok(!/\$\s?\d/.test(st.text), 'no dollar amount anywhere on the page before a claim is previewed');
  const priceWords = st.text.match(PRICE_WORDS);
  ok(!priceWords, `no price-list wording${priceWords ? ' — found: ' + priceWords.join(', ') : ''}`);
  const reward = st.text.match(REWARD_WORDS);
  const widget = await page.evaluate(() => !!document.querySelector('#gProgram [data-role="reward"], #gProgram .r-cap, #gProgram .r-stamp, #gProgram .paystub, #gProgram [class*="reward"]'));
  ok(!reward && !widget && !/reward/i.test(st.html), `no reward, savings or cash-back wording or widget anywhere in the GLP-1 section${reward ? ' — found: ' + reward.join(', ') : ''}${widget ? ' — reward widget found' : ''}`);
  ok(!/weight[\s-]*loss/i.test(st.text), 'no "weight loss"');
  const lead = await page.innerText('.g-lead');
  ok(lead.includes(REIMBURSE), `the hero says it: "${lead.trim()}"`);
  const what = await page.$$eval('#whatList li', (l) => l.map((x) => x.innerText));
  ok(['Diabetes', 'Weight management'].every((k) => what.some((w) => w.startsWith(k + ':') && w.includes(REIMBURSE))), 'section A: diabetes and weight management each say the plan reimburses 100% of the cost');
  const cards = await page.$$eval('#coveredCards .g-card', (c) => c.map((x) => x.innerText));
  ok(cards.length === 2 && cards.every((c) => c.includes(REIMBURSE)), 'section C: each covered card says the plan reimburses 100% of the cost');
  ok(/reimburses 100% of the cost of your GLP-1 medication/.test(await page.innerText('#paidReimb .g-steps')), 'the get-paid steps say Maverick reimburses 100% of the cost');
  ok(st.text.includes('How much does my plan pay?') && st.text.includes(REIMBURSE), 'the FAQ answers "How much does my plan pay?" with 100%');
  ok(!/minus your share|your share|cost share/i.test(st.text), 'no member share is mentioned anywhere');
  await v.ctx.close();
}

// ---------------------------------------------------------------- [claim]
{
  console.log('\n[claim] the demo claim screen reimburses what was paid and never sends anything');
  const v = await glp1Page(TEST_SLUG);
  const { page } = v;
  const sent = [];
  page.on('request', (rq) => sent.push(rq.method() + ' ' + rq.url()));
  await page.fill('#cName', 'Pat Example');
  await page.fill('#cEmail', 'pat@example.com');
  await page.fill('#cMember', 'TEST-0001');
  await page.fill('#cEmployer', 'Example Co');
  await page.fill('#cOrder', 'ORDER-123');
  await page.fill('#cDate', '2026-12-10');
  const opts = await page.$$eval('#cDrug option', (o) => o.slice(1).map((x) => x.textContent));
  ok(opts.length === G.DRUGS.length, `the medication menu lists every covered drug and form (${opts.length})`);
  const zIdx = opts.findIndex((x) => x.startsWith('Zepbound'));
  await page.selectOption('#cDrug', String(zIdx));
  const doses = await page.$$eval('#cDose option', (o) => o.map((x) => x.textContent));
  ok(JSON.stringify(doses) === JSON.stringify(G.DRUGS.find((r) => `${r.drug} · ${r.form}` === opts[zIdx]).doses), `the dose menu follows the medication (${doses.join(', ')})`);
  await page.selectOption('#cDose', '10 mg');
  await page.fill('#cPaid', '449');
  ok(await page.isDisabled('#cPreview'), 'the preview stays off until the self-pay attestation is checked');
  await page.check('#cAttest');
  ok(await page.isEnabled('#cPreview'), 'checking the attestation turns the preview on');
  await page.click('#cPreview');
  let summary = (await page.innerText('#cSummary')).trim();
  ok(summary === `You paid $449.00. ${REIMBURSE} We will reimburse $449.00.`, `summary: "${summary}"`);
  await page.fill('#cPaid', '500');
  ok(await page.isHidden('#cSummary'), 'editing a field clears the old summary');
  await page.click('#cPreview');
  summary = (await page.innerText('#cSummary')).trim();
  ok(summary === `You paid $500.00. ${REIMBURSE} We will reimburse $500.00.`, 'any amount paid is reimbursed in full ($500.00 -> $500.00), with no price cap');
  const dIdx = opts.findIndex((x) => x.startsWith('Mounjaro'));
  await page.selectOption('#cDrug', String(dIdx));
  await page.fill('#cPaid', '$1,049.50');
  await page.click('#cPreview');
  ok((await page.innerText('#cSummary')).trim() === `You paid $1049.50. ${REIMBURSE} We will reimburse $1049.50.`, 'a diabetes drug ("$1,049.50" typed) reimburses in full too: $1049.50');
  ok(!/share|reward|estimate/i.test(await page.innerText('#claimDemo')), 'the claim screen mentions no share, reward or estimate');
  const rejected = [];
  for (const bad of ['0', '0.00', '-5', '-449.00', 'abc', '12abc', '4.4.9']) {
    await page.fill('#cPaid', bad);
    const s2 = await page.evaluate(() => ({ off: document.getElementById('cPreview').disabled, msg: !document.getElementById('cPaidMsg').hidden, inv: document.getElementById('cPaid').getAttribute('aria-invalid') }));
    if (!(s2.off && s2.msg && s2.inv === 'true')) rejected.push(bad);
  }
  ok(rejected.length === 0 && /number above zero/.test(await page.textContent('#cPaidMsg')), `zero, negative and non-numbers are rejected with a plain message${rejected.length ? ' — accepted: ' + rejected.join(', ') : ''}`);
  await page.fill('#cPaid', '$1,049.50');
  ok(await page.isEnabled('#cPreview') && await page.isHidden('#cPaidMsg'), 'a normal amount ("$1,049.50") is accepted and the message clears');
  ok(await page.isDisabled('#cSubmit') && /demo only, nothing is sent/i.test(await page.innerText('#cSubmit')), 'Submit is disabled and labelled "demo only, nothing is sent"');
  ok(await page.isDisabled('#cReceipt') && await page.isDisabled('#cRx'), 'receipt and prescription uploads are disabled (no files collected)');
  await page.press('#cPaid', 'Enter');
  await page.locator('#cSubmit').click({ force: true });
  await page.waitForTimeout(300);
  ok(sent.length === 0 && (await page.$$('form')).length === 0, `no request leaves the page while filling, previewing or pressing Submit / Enter (${sent.length} sent)`);
  await v.ctx.close();
}

// ---------------------------------------------------------------- [rules]
{
  console.log('\n[rules] eligibility, jump button, wording');
  const v = await glp1Page(TEST_SLUG);
  const { page } = v;
  const answer = async (a) => { for (const [q, val] of Object.entries(a)) await page.check(`input[name="eq-${q}"][value="${val}"]`); return page.innerText('#eqResult'); };
  let t = await answer({ plan: 'yes', rx: 'yes', gov: 'no', hdhp: 'no' });
  ok(/look eligible/i.test(t) && !/price/i.test(t), `all clear: "${t.replace(/\s+/g, ' ').trim()}"`);
  t = await answer({ gov: 'yes' });
  ok(/Medicare, Medicaid and TRICARE/.test(t) && /RxRedirect@mavericktpa\.com/.test(t), 'Medicare/Medicaid/TRICARE: not eligible, with the reason and the contact');
  await answer({ gov: 'no', hdhp: 'yes' });
  ok(await page.isVisible('#eqDedQ'), 'an HDHP answer asks whether the deductible is met');
  t = await answer({ ded: 'no' });
  ok(/deductible/.test(t) && /not eligible yet/.test(t) && !/\$\d/.test(t), 'HDHP with the deductible not met: blocked, with no dollar figure');
  t = await answer({ ded: 'yes' });
  ok(/look eligible/i.test(t), 'HDHP with the deductible met: eligible');

  const jump = await page.getAttribute('#gJump', 'href');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.click('#gJump');
  await page.waitForTimeout(700);
  const top = await page.evaluate(() => document.getElementById('g-order').getBoundingClientRect().top);
  ok(jump === '#g-order' && /How to order/.test(await page.innerText('#gJump')) && top > -5 && top < 160, `the "How to order" button jumps to the ordering section (section top at ${Math.round(top)}px)`);
  for (const d of await page.$$('details.g-faq')) await d.evaluate((x) => { x.open = true; });
  const all = await page.evaluate(() => document.getElementById('gProgram').innerText);
  ok(/RxRedirect@mavericktpa\.com/.test(all) && /\(800\) 341-9000/.test(all), 'contact: RxRedirect@mavericktpa.com, (800) 341-9000');
  ok(/self-pay/i.test(all) && /can.t be combined with insurance/i.test(all), 'the page says to pay self-pay, not through insurance');
  ok(await page.$('meta[name="robots"][content*="noindex"]') !== null, 'glp1.html asks search engines not to index it');
  await v.ctx.close();
}

// ---------------------------------------------------------------- [phone]
{
  console.log('\n[phone] 390 px');
  const { ctx, page } = await newPage({ viewport: { width: 390, height: 844 } });
  await page.clock.setFixedTime(TODAY);
  const banner = () => page.evaluate(() => {
    const b = document.getElementById('testEnv'), s = b.querySelector('.te-short'), l = b.querySelector('.te-long');
    const r = b.getBoundingClientRect();
    return { visible: !b.hidden && r.height > 0 && r.bottom <= innerHeight + 1, height: Math.round(r.height), lines: s.getClientRects().length,
             fits: s.scrollWidth <= s.clientWidth + 1, longHidden: getComputedStyle(l).display === 'none', text: b.innerText.replace(/\s+/g, ' ').trim() };
  });
  for (const url of [`${BASE}/${TEST_SLUG}.html`, `${BASE}/glp1.html?co=${TEST_SLUG}`]) {
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(150);
    const b = await banner();
    ok(b.visible && b.lines === 1 && b.height <= 40 && b.fits && b.longHidden, `${url.split('/').pop()}: the test banner is one short line on screen (${b.height}px: "${b.text}")`);
  }
  const chips = await page.evaluate(() => { const ul = document.getElementById('gIndex'); const tops = new Set([...ul.children].map((li) => li.offsetTop)); return { rows: tops.size, scrolls: ul.scrollWidth > ul.clientWidth, n: ul.children.length }; });
  ok(chips.rows === 1 && chips.scrolls, `the ${chips.n} section chips sit in one scrolling row`);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForTimeout(150);
  const desk = await banner();
  ok(desk.visible && !desk.longHidden && /Not a real plan\. Made-up data for demos\. Nothing you enter here is sent\./.test(desk.text), 'on desktop the banner keeps its full text');
  await ctx.close();
}

ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join('; ') : ''}`);
await browser.close();
server.close();
console.log(`\nglp1-check: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
