// GLP-1 Program and the private test tenant. Built like receipt-check.mjs:
// headless Chromium against the local HTTP server and file://.
//   [data]      the hand-maintained price file and the config are well formed;
//               no fee, "weight loss" or claim-form link anywhere in the GLP-1 files
//   [math]      the one pricing function: none / percent (with and without a
//               cap) / flat; member share + plan pays == drug cost for every dose
//               (HTTP and file://); the spec example $449 -> $134.70 / $314.30
//   [code]      only the exact code 10606 (spaces around it allowed) opens the
//               test tenant; every near miss is an ordinary miss
//   [tenants]   real tenants: no GLP-1 link, no banner, claim link intact;
//               test tenant: banner, demo-only claim ticket, GLP-1 link only once
//               its effective date has passed (HTTP and file://)
//   [neutral]   off, unknown, future-dated and missing groups get the identical page
//   [groups]    diabetes-only, LillyDirect-only and regular_plan groups
//   [calc]      every dose: price, conditions next to it, intro until its end date
//   [claim]     demo claim: attestation gates the preview, nothing is ever sent
//   [rules]     eligibility self-check, refill reminder, no reward widget or text
//
// Usage: node tests/glp1-check.mjs
import { chromium } from 'playwright-core';
import { readFile, readdir } from 'node:fs/promises';
import { serve } from './serve.mjs';

const ROOT = new URL('../', import.meta.url);
const TEST_SLUG = 'maverick-testing-environment';
const CLAIM_FORM = 'https://su007.share-na2.hsforms.com/2JD5rjAvZQgywDqKeLq1GUQ';
const TODAY = new Date('2026-12-16T12:00:00'); // pinned: intro prices and dates stay meaningful

const text = (f) => readFile(new URL(f, ROOT), 'utf8');
const catalog = JSON.parse(await text('data/glp1-prices.json'));
const config = JSON.parse(await text('data/glp1-config.json'));
const htmlFiles = (await readdir(ROOT)).filter((f) => f.endsWith('.html'));
const REAL = htmlFiles.filter((f) => !['index.html', 'glp1.html', `${TEST_SLUG}.html`].includes(f)).map((f) => f.slice(0, -5));

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log(`  ok  ${msg}`); } else { fail++; console.log(`  FAIL ${msg}`); } };
const money = (cents) => '$' + (cents / 100).toFixed(2);
// A note that only says the source page doesn't define a month stays in the
// price file for reviewers but must never reach members.
const MONTH_NOTE = /one month\s*=\s*not stated/i;
const shown = (list) => (list || []).filter((c) => !MONTH_NOTE.test(c));
// Member-facing dates read "Dec 31, 2026": written out here independently of glp1.js.
const human = (t) => String(t).replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m, y, mo, d) => new Date(+y, +mo - 1, +d).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }));
const memberConds = (list) => shown(list).map(human);
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/;

// Independent oracle for the cost-share rules (spec 4.3), in whole cents.
function oracle(price, cs) {
  const cost = Math.round(price * 100);
  let share = 0;
  if (cs.type === 'percent') { share = Math.round(+(cost * cs.rate).toFixed(6)); if (cs.cap != null) share = Math.min(share, Math.round(cs.cap * 100)); }
  if (cs.type === 'flat') share = Math.round(cs.amount * 100);
  share = Math.min(share, cost);
  return { cost, share, plan: cost - share };
}

// ---------------------------------------------------------------- [data]
console.log('\n[data] price file and config');
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const problems = [];
if (!ISO.test(catalog.effective_date)) problems.push('effective_date');
if (typeof catalog.reviewed_by !== 'string' || !catalog.reviewed_by) problems.push('reviewed_by');
if (typeof catalog.disclaimer !== 'string' || !catalog.disclaimer) problems.push('disclaimer');
if (!Array.isArray(catalog.drugs) || !catalog.drugs.length) problems.push('drugs');
const strings = (a) => Array.isArray(a) && a.length > 0 && a.every((s) => typeof s === 'string' && s.trim());
const cents = (n) => typeof n === 'number' && isFinite(n) && n > 0 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-9;
let doseCount = 0;
for (const r of catalog.drugs || []) {
  const where = `${r.drug} / ${r.form}`;
  for (const k of ['drug', 'generic', 'indication', 'form']) if (typeof r[k] !== 'string' || !r[k]) problems.push(`${where}: ${k}`);
  if (!['diabetes', 'weight_management'].includes(r.indication_key)) problems.push(`${where}: indication_key`);
  if (!['lilly_direct', 'novocare'].includes(r.source)) problems.push(`${where}: source`);
  if (!/^https:\/\//.test(r.source_url || '')) problems.push(`${where}: source_url`);
  if (!Array.isArray(r.doses) || !r.doses.length) problems.push(`${where}: doses`);
  for (const d of r.doses || []) {
    doseCount++;
    const w = `${where} ${d.dose}`;
    const extra = Object.keys(d).filter((k) => !['dose', 'price', 'intro_price', 'intro_ends', 'intro_conditions', 'conditions'].includes(k));
    if (extra.length) problems.push(`${w}: unexpected ${extra}`);
    if (typeof d.dose !== 'string' || !d.dose) problems.push(`${w}: dose`);
    if (!cents(d.price)) problems.push(`${w}: price must be a number in cents`);
    if (!strings(d.conditions)) problems.push(`${w}: conditions`);
    const hasIntro = ['intro_price', 'intro_ends', 'intro_conditions'].map((k) => d[k] !== undefined);
    if (hasIntro.some(Boolean) && !hasIntro.every(Boolean)) problems.push(`${w}: intro_price, intro_ends and intro_conditions go together`);
    if (d.intro_price !== undefined) {
      if (!cents(d.intro_price) || !(d.intro_price < d.price)) problems.push(`${w}: intro_price must be a number below price`);
      if (!ISO.test(d.intro_ends) || isNaN(Date.parse(d.intro_ends))) problems.push(`${w}: intro_ends`);
      if (!strings(d.intro_conditions)) problems.push(`${w}: intro_conditions`);
    }
  }
}
ok(problems.length === 0, `price file matches the schema (${catalog.drugs.length} drug records, ${doseCount} doses)${problems.length ? ' — ' + problems.join('; ') : ''}`);

const files = { 'glp1.html': await text('glp1.html'), 'glp1.js': await text('glp1.js'), 'data/glp1-prices.json': JSON.stringify(catalog), 'data/glp1-config.json': JSON.stringify(config) };
const tenantSources = Object.fromEntries(await Promise.all([...REAL, TEST_SLUG].map(async (s) => [`${s}.html`, await text(`${s}.html`)])));
const weightLoss = Object.entries({ ...files, ...tenantSources, 'index.html': await text('index.html') }).filter(([, t]) => /weight[\s-]*loss/i.test(t)).map(([f]) => f);
ok(weightLoss.length === 0, `no "weight loss" in any page or GLP-1 file${weightLoss.length ? ' — ' + weightLoss.join(', ') : ''}`);
// Only documented, member-facing settings may live in these public files, so
// no internal pricing term can slip into them.
const extraKeys = [];
const allow = (obj, keys, where) => Object.keys(obj || {}).forEach((k) => { if (!keys.includes(k)) extraKeys.push(`${where}.${k}`); });
allow(catalog, ['effective_date', 'reviewed_by', 'disclaimer', 'drugs'], 'prices');
(catalog.drugs || []).forEach((r, i) => allow(r, ['drug', 'generic', 'indication', 'indication_key', 'source', 'form', 'source_url', 'doses'], `prices.drugs[${i}]`));
for (const [slug, g] of Object.entries(config)) {
  allow(g, ['level', 'effective_date', 'diabetes', 'weight_management'], slug);
  for (const k of ['diabetes', 'weight_management']) if (g[k]) {
    allow(g[k], ['channel', 'sources', 'payment_method', 'cost_share', 'fills_per_year', 'note'], `${slug}.${k}`);
    allow(g[k].cost_share, ['type', 'rate', 'cap', 'amount'], `${slug}.${k}.cost_share`);
  }
}
ok(extraKeys.length === 0, `config and price file hold only the documented member-facing fields${extraKeys.length ? ' — unexpected: ' + extraKeys.join(', ') : ''}`);
ok(!/hsforms|hubspot|<form[\s>]/i.test(files['glp1.html']) && !/hsforms|hubspot/i.test(files['glp1.js']), 'glp1.html has no <form> and no claim-form link');
const drugNames = [...new Set(catalog.drugs.flatMap((r) => r.drug.split(/\s+/)[0]))];
const named = drugNames.filter((n) => files['glp1.html'].includes(n));
ok(named.length === 0, `glp1.html source names no drug (every drug comes from the data)${named.length ? ' — found ' + named.join(', ') : ''}`);

const G = (await import('../glp1.js')).default;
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

// ---------------------------------------------------------------- [math]
const SHARES = [
  { type: 'none' }, { type: 'percent', rate: 0.30, cap: null }, { type: 'percent', rate: 0.30, cap: 100 },
  { type: 'percent', rate: 0.25, cap: null }, { type: 'percent', rate: 0.3333, cap: null }, { type: 'percent', rate: 1, cap: null },
  { type: 'flat', amount: 50 }, { type: 'flat', amount: 1000 },
];
const PRICES = [...new Set(catalog.drugs.flatMap((r) => r.doses.flatMap((d) => [d.price, d.intro_price].filter((x) => x !== undefined))))];
for (const [mode, url] of [['http', `${BASE}/glp1.html`], ['file://', fileUrl('glp1.html')]]) {
  console.log(`\n[math] ${mode}: the one pricing function`);
  const { ctx, page } = await newPage();
  await page.goto(url);
  const r = await page.evaluate(({ PRICES, SHARES }) => {
    const G = window.GLP1;
    const out = { example: G.price(449, { type: 'percent', rate: 0.30, cap: null }), rows: [] };
    for (const p of PRICES) for (const cs of SHARES) out.rows.push({ p, cs, r: G.price(p, cs) });
    out.none = G.price(449, { type: 'none' });
    out.capped = G.price(449, { type: 'percent', rate: 0.30, cap: 100 });
    out.flatLow = G.price(449, { type: 'flat', amount: 50 });
    out.flatHigh = G.price(30, { type: 'flat', amount: 50 });
    out.claimIntro = G.claim(199, 349, { type: 'percent', rate: 0.30, cap: null });
    out.claimAbove = G.claim(500, 449, { type: 'percent', rate: 0.30, cap: null });
    out.badKeys = ['constructor', '__proto__', 'toString', ''].map((k) => G.liveGroup({ x: 1 }, k, '2026-12-16'));
    return out;
  }, { PRICES, SHARES });
  ok(r.example.member_share === 134.7 && r.example.plan_pays === 314.3 && r.example.drug_cost === 449, `spec example: $449.00 at 30% -> member $134.70, plan $314.30`);
  ok(r.none.member_share === 0 && r.none.plan_pays === 449, 'none: plan pays 100%');
  ok(r.capped.member_share === 100 && r.capped.plan_pays === 349, 'percent with a $100 cap: share capped at $100.00');
  ok(r.flatLow.member_share === 50 && r.flatHigh.member_share === 30 && r.flatHigh.plan_pays === 0, 'flat: $50 share, never more than the drug cost');
  const bad = r.rows.filter(({ p, cs, r: x }) => {
    const o = oracle(p, cs);
    return x.drug_cost_cents !== o.cost || x.member_share_cents !== o.share || x.plan_pays_cents !== o.plan ||
      x.member_share_cents + x.plan_pays_cents !== x.drug_cost_cents || !Number.isInteger(x.member_share_cents) || x.member_share_cents < 0;
  });
  ok(bad.length === 0, `member share + plan pays == drug cost for every catalog price × ${SHARES.length} cost shares (${r.rows.length} cases)${bad.length ? ' — ' + bad.slice(0, 3).map((b) => b.p + ' ' + JSON.stringify(b.cs)).join('; ') : ''}`);
  ok(r.claimIntro.member_share === 59.7 && r.claimIntro.reimburse === 139.3 && !r.claimIntro.above_catalog, 'claim: paid $199 (intro) -> share $59.70, reimburse $139.30');
  ok(r.claimAbove.member_share === 134.7 && r.claimAbove.reimburse === 314.3 && r.claimAbove.above_catalog, 'claim: paid $500 on a $449 dose counts only $449');
  ok(r.badKeys.every((x) => x === null), 'prototype keys and an empty slug are never a group');
  await ctx.close();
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
  const opens = ['10606', ' 10606 ', '   10606', '10606 '];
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
    ok((await page.innerText('.a-glp1 .ag-note')).trim() === 'No Savings Reward on GLP-1 fills.', 'the GLP-1 welcome card says "No Savings Reward on GLP-1 fills."');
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

const D_ALL = { channel: 'manufacturer_direct', sources: ['lilly_direct', 'novocare'], payment_method: 'reimbursement', cost_share: { type: 'none' }, fills_per_year: null };
const W_30 = { channel: 'manufacturer_direct', sources: ['lilly_direct', 'novocare'], payment_method: 'reimbursement', cost_share: { type: 'percent', rate: 0.3, cap: null }, fills_per_year: null };
const FAKE = {
  'zz-off': { level: 'off', effective_date: '2026-01-01', diabetes: D_ALL, weight_management: W_30 },
  'zz-future': { level: 'diabetes_and_weight', effective_date: '2027-02-01', diabetes: D_ALL, weight_management: W_30 },
  'zz-diabetes': { level: 'diabetes', effective_date: '2026-01-01', diabetes: D_ALL, weight_management: W_30 },
  'zz-lilly': { level: 'diabetes_and_weight', effective_date: '2026-01-01', diabetes: { ...D_ALL, sources: ['lilly_direct'] }, weight_management: { ...W_30, sources: ['lilly_direct'] } },
  'zz-regular': { level: 'diabetes', effective_date: '2026-01-01', diabetes: { channel: 'regular_plan', note: 'Made-up test note: this group keeps these medications on its usual pharmacy plan.' } },
  'zz-mixed': { level: 'diabetes_and_weight', effective_date: '2026-01-01', diabetes: { channel: 'regular_plan' }, weight_management: { ...W_30, sources: ['lilly_direct'] } },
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
  ok(reqs.every((r) => r === reqs[0]) && reqs[0].includes('data/glp1-config.json') && reqs[0].includes('data/glp1-prices.json'), `identical data requests in every case (${reqs[0]})`);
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
const chipNames = (page) => page.$$eval('#pickDrug .chip', (b) => b.map((x) => x.firstChild.textContent.trim()));
{
  console.log('\n[groups] coverage level, sources and channel come from config');
  let v = await glp1Page('zz-diabetes', { cfg: FAKE });
  let s = await snapshot(v.page);
  ok(s.program && !/zepbound|wegovy/i.test(s.body), 'a diabetes group: no Zepbound or Wegovy anywhere on the page');
  ok(!/weight management/i.test(s.text), 'a diabetes group: weight management is never mentioned');
  const dNames = await chipNames(v.page);
  const expectD = [...new Set(catalog.drugs.filter((r) => r.indication_key === 'diabetes').map((r) => r.drug))];
  ok(JSON.stringify(dNames) === JSON.stringify(expectD), `a diabetes group's drug list is the diabetes drugs only (${dNames.join(', ')})`);
  await v.ctx.close();

  v = await glp1Page('zz-lilly', { cfg: FAKE });
  s = await snapshot(v.page);
  const novo = [...new Set(catalog.drugs.filter((r) => r.source === 'novocare').map((r) => r.drug.split(' ')[0]))];
  ok(s.program && !novo.some((n) => s.body.includes(n)) && !/novocare/i.test(s.body), `a LillyDirect-only group never shows a NovoCare drug (${novo.join(', ')})`);
  await v.ctx.close();

  v = await glp1Page('zz-regular', { cfg: FAKE });
  s = await snapshot(v.page);
  const parts = await v.page.evaluate(() => ({ info: !!document.querySelector('.g-card.g-info[data-indication="diabetes"]'), calc: !!document.getElementById('g-price'), claim: !!document.getElementById('claimDemo'), order: !!document.getElementById('g-order') }));
  ok(s.program && parts.info && !parts.calc && !parts.claim && !parts.order, 'a regular_plan indication shows the information card, with no price calculator, ordering steps or claim flow');
  ok(!(await v.page.$('#gJump')), 'no "Price my medication" button when there is nothing to price');
  ok(!/\$\d/.test(s.text) && s.text.includes(FAKE['zz-regular'].diabetes.note), 'the information card shows the group’s note and no prices');
  await v.ctx.close();

  v = await glp1Page('zz-mixed', { cfg: FAKE });
  const mixed = await v.page.evaluate(() => !!document.querySelector('.g-info[data-indication="diabetes"]'));
  const mNames = await chipNames(v.page);
  ok(mixed && JSON.stringify(mNames) === JSON.stringify(['Zepbound']), `mixed group: diabetes on the regular plan, weight management priced from LillyDirect only (${mNames.join(', ')})`);
  await v.ctx.close();
}

// ---------------------------------------------------------------- [calc]
const cfgT = config[TEST_SLUG];
async function checkAllDoses(page, when) {
  const issues = [];
  let n = 0;
  const names = await chipNames(page);
  for (let di = 0; di < names.length; di++) {
    await page.locator('#pickDrug .chip').nth(di).click();
    const forms = catalog.drugs.filter((r) => r.drug === names[di]);
    for (let fi = 0; fi < forms.length; fi++) {
      await page.locator('#pickForm .chip').nth(fi).click();
      const rec = forms[fi];
      for (let i = 0; i < rec.doses.length; i++) {
        await page.locator('#pickDose .chip').nth(i).click();
        const d = rec.doses[i], cs = cfgT[rec.indication_key].cost_share, o = oracle(d.price, cs);
        const q = await page.evaluate(() => {
          const price = document.querySelector('#quote [data-price]');
          const next = price && price.closest('.q-line').nextElementSibling;
          const intro = document.querySelector('#quote [data-intro-price]');
          const introNext = intro && intro.closest('.q-line').nextElementSibling;
          const li = (ul) => (ul && ul.matches('ul.g-conds') ? [...ul.children].map((x) => x.textContent) : null);
          const t = (sel) => { const e = document.querySelector(sel); return e && e.textContent; };
          const cols = [...document.querySelectorAll('#quote .q-cols > .q-col')];
          return { price: price && price.textContent, conds: li(next), share: t('#quote [data-role="share"]'), plan: t('#quote [data-role="plan"]'),
                   intro: intro && intro.textContent, introConds: li(introNext), introShare: t('#quote [data-role="intro-share"]'), introPlan: t('#quote [data-role="intro-plan"]'),
                   cols: cols.length, firstIsIntro: !!(cols[0] && cols[0].querySelector('[data-intro-price]')),
                   labels: cols.map((c) => (c.querySelector('.q-col-lbl') || {}).innerText || ''), text: document.getElementById('quote').innerText };
        });
        n++;
        const where = `${rec.drug} ${rec.form} ${d.dose}`;
        if (q.price !== money(o.cost)) issues.push(`${where}: price ${q.price}`);
        if (JSON.stringify(q.conds) !== JSON.stringify(memberConds(d.conditions))) issues.push(`${where}: conditions not next to the price`);
        if (ISO_DATE.test(q.text)) issues.push(`${where}: an ISO date is shown`);
        if (/not stated on page/i.test(q.text)) issues.push(`${where}: "Not stated on page" shown to members`);
        if (q.share !== money(o.share) || q.plan !== money(o.plan)) issues.push(`${where}: share/plan ${q.share}/${q.plan}`);
        const introOn = d.intro_price !== undefined && when <= d.intro_ends;
        if (introOn) {
          const io = oracle(d.intro_price, cs);
          if (q.intro !== money(io.cost) || JSON.stringify(q.introConds) !== JSON.stringify(memberConds(d.intro_conditions)) || !q.text.includes('Dec 31, 2026'))
            issues.push(`${where}: intro price, its conditions or end date missing`);
          if (q.introShare !== money(io.share) || q.introPlan !== money(io.plan)) issues.push(`${where}: intro share/plan ${q.introShare}/${q.introPlan}`);
          if (q.cols !== 2 || !q.firstIsIntro || !/^First 2 fills \(new patients\)/.test(q.labels[0]) || !/^After that/.test(q.labels[1]))
            issues.push(`${where}: intro card is not two columns, intro first (${q.cols} columns: ${q.labels.join(' | ')})`);
        }
        if (!introOn && (q.intro || q.cols !== 0 || memberConds(d.intro_conditions).some((c) => q.text.includes(c)))) issues.push(`${where}: intro shown after it ended`);
      }
    }
  }
  return { n, issues };
}
{
  console.log('\n[calc] the test tenant’s price calculator');
  let v = await glp1Page(TEST_SLUG);
  const names = await chipNames(v.page);
  ok(JSON.stringify(names) === JSON.stringify([...new Set(G.allDrugsFor(cfgT, catalog).map((r) => r.drug))]), `drug chips: ${names.join(', ')}`);
  await v.page.locator('#pickDrug .chip', { hasText: 'Zepbound' }).click();
  await v.page.locator('#pickDose .chip', { hasText: /^10 mg$/ }).click();
  const z = await v.page.evaluate(() => [...document.querySelectorAll('#quote [data-price], #quote [data-role]')].map((x) => x.textContent).join(' '));
  ok(z === '$449.00 $134.70 $314.30', `Zepbound 10 mg: $449.00, your share $134.70, plan pays $314.30 (${z})`);
  let r = await checkAllDoses(v.page, '2026-12-16');
  ok(r.issues.length === 0, `every dose (${r.n}): price, its conditions right under it (human dates), share and plan pay; an active intro gets its own first column with its conditions, end date, share and plan${r.issues.length ? ' — ' + r.issues.slice(0, 4).join('; ') : ''}`);
  const noted = catalog.drugs.flatMap((x) => x.doses.filter((d) => d.conditions.some((c) => MONTH_NOTE.test(c))).map((d) => `${x.drug} ${d.dose}`));
  const rendered = /not stated on page/i.test(await v.page.evaluate(() => document.body.innerHTML));
  ok(noted.length > 0 && !rendered && !r.issues.some((i) => i.includes('Not stated')), `"One month = Not stated on page" never renders (${noted.length} doses carry it in the price file; checked after visiting every dose)`);
  await v.ctx.close();
  v = await glp1Page(TEST_SLUG, { when: new Date('2027-01-01T08:00:00') });
  r = await checkAllDoses(v.page, '2027-01-01');
  ok(r.issues.length === 0, `on Jan 1, 2027 every intro price and its conditions are gone and the card is back to one column (${r.n} doses)${r.issues.length ? ' — ' + r.issues.slice(0, 4).join('; ') : ''}`);
  await v.ctx.close();

  console.log('\n[calc] the intro card, dates, labels');
  v = await glp1Page(TEST_SLUG);
  const card = async (drug, dose) => {
    await v.page.locator('#pickDrug .chip', { hasText: drug }).first().click();
    await v.page.locator('#pickDose .chip', { hasText: new RegExp('^' + dose.replace('.', '\\.') + '$') }).click();
    return v.page.evaluate(() => ({ cols: [...document.querySelectorAll('#quote .q-cols > .q-col')].map((c) => c.innerText.replace(/\s+/g, ' ')), text: document.getElementById('quote').innerText, foot: document.querySelector('#quote .q-foot').innerText }));
  };
  let c = await card('Wegovy pen', '0.25 mg');
  ok(c.cols.length === 2 && /^First 2 fills \(new patients\) Until Dec 31, 2026 .*\$199\.00.*Your share \(30%\) \$59\.70 Your plan pays \$139\.30/.test(c.cols[0]) && /^After that .*\$349\.00.*Your share \(30%\) \$104\.70 Your plan pays \$244\.30/.test(c.cols[1]),
     'Wegovy pen 0.25 mg while the intro runs: "First 2 fills (new patients)" $199.00 / $59.70 / $139.30, then "After that" $349.00 / $104.70 / $244.30');
  ok(!ISO_DATE.test(c.text) && /Rx written by Dec 31, 2026/.test(c.text), 'dates in conditions read "Dec 31, 2026", never ISO');
  ok((c.foot.match(/Dec 16, 2026/g) || []).length === 1 && (c.foot.match(/checked/gi) || []).length === 1, `the prices-checked date shows once ("${c.foot.split('.')[0]}…")`);
  c = await card('Mounjaro', '5 mg');
  ok(/Your share \(none\)\s*\$0\.00/.test(c.text) && c.cols.length === 0, 'a group with no member share labels it "Your share (none)"');
  await v.ctx.close();
}

// ---------------------------------------------------------------- [claim]
{
  console.log('\n[claim] the demo claim screen never sends anything');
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
  const zIdx = await page.$$eval('#cDrug option', (o) => o.findIndex((x) => x.textContent.startsWith('Zepbound')));
  await page.selectOption('#cDrug', String(zIdx - 1));
  await page.selectOption('#cDose', '10 mg');
  await page.fill('#cPaid', '449');
  ok(await page.isDisabled('#cPreview'), 'the preview stays off until the self-pay attestation is checked');
  await page.check('#cAttest');
  ok(await page.isEnabled('#cPreview'), 'checking the attestation turns the preview on');
  await page.click('#cPreview');
  const summary = (await page.innerText('#cSummary')).trim();
  ok(summary.startsWith('You paid $449.00. Your share is $134.70. We will reimburse $314.30.'), `summary: "${summary.split('\n')[0]}"`);
  await page.fill('#cPaid', '500');
  ok(await page.isHidden('#cSummary'), 'editing a field clears the old summary');
  await page.click('#cPreview');
  ok(/Your share is \$134\.70\. We will reimburse \$314\.30\./.test(await page.innerText('#cSummary')) && /more than the estimated price/.test(await page.innerText('#cSummary')), 'paying above the estimate: only the estimate counts, and the note says so');
  const dIdx = await page.$$eval('#cDrug option', (o) => o.findIndex((x) => x.textContent.startsWith('Mounjaro')));
  await page.selectOption('#cDrug', String(dIdx - 1));
  await page.fill('#cPaid', '499');
  await page.click('#cPreview');
  ok((await page.innerText('#cSummary')).startsWith('You paid $499.00. Your share is $0.00. We will reimburse $499.00.'), 'a diabetes drug (no cost share) reimburses in full');
  const rejected = [];
  for (const bad of ['0', '0.00', '-5', '-449.00', 'abc', '12abc', '4.4.9']) {
    await page.fill('#cPaid', bad);
    const st = await page.evaluate(() => ({ off: document.getElementById('cPreview').disabled, msg: !document.getElementById('cPaidMsg').hidden, inv: document.getElementById('cPaid').getAttribute('aria-invalid') }));
    if (!(st.off && st.msg && st.inv === 'true')) rejected.push(bad);
  }
  ok(rejected.length === 0 && /number above zero/.test(await page.textContent('#cPaidMsg')), `zero, negative and non-numbers are rejected with a plain message${rejected.length ? ' — accepted: ' + rejected.join(', ') : ''}`);
  await page.fill('#cPaid', '$1,049.50');
  ok(await page.isEnabled('#cPreview') && await page.isHidden('#cPaidMsg'), 'a normal amount ("$1,049.50") is accepted and the message clears');
  ok(await page.isDisabled('#cSubmit') && /demo only, nothing is sent/i.test(await page.innerText('#cSubmit')), 'Submit is disabled and labelled "demo only, nothing is sent"');
  ok(await page.isDisabled('#cReceipt') && await page.isDisabled('#cRx'), 'receipt and prescription uploads are disabled (no files collected)');
  ok(await page.isVisible('#cRule') && /pending confirmation/i.test(await page.innerText('#cRule')), 'the share rule is marked as pending confirmation');
  await page.press('#cPaid', 'Enter');
  await page.locator('#cSubmit').click({ force: true });
  await page.waitForTimeout(300);
  ok(sent.length === 0 && (await page.$$('form')).length === 0, `no request leaves the page while filling, previewing or pressing Submit / Enter (${sent.length} sent)`);
  await v.ctx.close();
}

// ---------------------------------------------------------------- [rules]
{
  console.log('\n[rules] eligibility, refills, wording');
  const v = await glp1Page(TEST_SLUG);
  const { page } = v;
  const answer = async (a) => { for (const [q, val] of Object.entries(a)) await page.check(`input[name="eq-${q}"][value="${val}"]`); return page.innerText('#eqResult'); };
  let t = await answer({ plan: 'yes', rx: 'yes', gov: 'no', hdhp: 'no' });
  ok(/look eligible/i.test(t), 'all clear: "You look eligible"');
  t = await answer({ gov: 'yes' });
  ok(/Medicare, Medicaid and TRICARE/.test(t) && /RxRedirect@mavericktpa\.com/.test(t), 'Medicare/Medicaid/TRICARE: not eligible, with the reason and the contact');
  await answer({ gov: 'no', hdhp: 'yes' });
  ok(await page.isVisible('#eqDedQ'), 'an HDHP answer asks whether the deductible is met');
  t = await answer({ ded: 'no' });
  ok(/deductible/.test(t) && /not eligible yet/.test(t) && !/\$\d/.test(t), 'HDHP with the deductible not met: blocked, with no dollar figure');
  t = await answer({ ded: 'yes' });
  ok(/look eligible/i.test(t), 'HDHP with the deductible met: eligible');

  const rule = await page.innerText('#refillRules');
  ok(/Zepbound 7\.5 mg, 10 mg, 12\.5 mg and 15 mg/.test(rule) && /45 days/.test(rule), `refill reminder covers Zepbound 7.5 mg and up, 45 days (${rule.trim()})`);
  await page.fill('#lastFill', '2026-12-15');
  await page.dispatchEvent('#lastFill', 'change');
  t = await page.innerText('#refillOut');
  ok(/Jan 29, 2027/.test(t) && /44 days/.test(t), `last fill Dec 15 -> "${t.trim()}"`);
  await page.fill('#lastFill', '2026-12-17');
  await page.dispatchEvent('#lastFill', 'change');
  t = await page.innerText('#refillOut');
  ok(/in the future/.test(t) && !/Order your next fill/.test(t) && await page.getAttribute('#lastFill', 'max') === '2026-12-16', `a fill date in the future is rejected ("${t.trim()}")`);

  for (const d of await page.$$('details.g-faq')) await d.evaluate((x) => { x.open = true; });
  await page.locator('#pickDrug .chip').first().click();
  const all = await page.evaluate(() => document.getElementById('gProgram').innerText);
  // The only reward wording allowed in the GLP-1 section is the plain "no":
  const NO_REWARD = ['No Savings Reward on GLP-1 fills.', 'Do GLP-1 fills earn a Savings Reward?', "No. GLP-1 medications are a separate program and don't earn the Cost Plus Savings Reward."];
  const flat = all.replace(/’/g, "'");
  ok(NO_REWARD.every((x) => flat.includes(x)), 'section A says "No Savings Reward on GLP-1 fills." and the FAQ answers "Do GLP-1 fills earn a Savings Reward?" with a plain no');
  const banned = NO_REWARD.reduce((t, x) => t.split(x).join(' '), flat).match(/savings reward|redirect participation|reward|\b10\s?%|\$50\b|up to \$|weight[\s-]*loss/gi);
  const widget = await page.evaluate(() => !!document.querySelector('#gProgram [data-role="reward"], #gProgram .r-cap, #gProgram .r-stamp, #gProgram .paystub, #gProgram [class*="reward"]'));
  ok(!banned && !widget, `beyond that "no", no reward amount, percent, text or widget and no "weight loss" anywhere in the GLP-1 section${banned ? ' — found: ' + banned.join(', ') : ''}${widget ? ' — reward widget found' : ''}`);

  const jump = await page.getAttribute('#gJump', 'href');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.click('#gJump');
  await page.waitForTimeout(700);
  const top = await page.evaluate(() => document.getElementById('g-price').getBoundingClientRect().top);
  ok(jump === '#g-price' && /Price my medication/.test(await page.innerText('#gJump')) && top > -5 && top < 160, `the "Price my medication" button jumps to the price section (section top at ${Math.round(top)}px)`);
  // Every dollar amount shown is a catalog price, one named in a price's own
  // conditions, or a member share / plan-pays figure derived from them, so no
  // other charge can appear.
  const allowed = new Set();
  for (const r of catalog.drugs) for (const d of r.doses) {
    const cs = cfgT[r.indication_key].cost_share;
    for (const p of [d.price, d.intro_price].filter((x) => x !== undefined)) { const o = oracle(p, cs); [o.cost, o.share, o.plan].forEach((c) => allowed.add(c)); }
    for (const c of [...d.conditions, ...(d.intro_conditions || [])]) for (const m of c.matchAll(/\$(\d+(?:\.\d{2})?)/g)) allowed.add(Math.round(+m[1] * 100));
  }
  const stray = [...all.matchAll(/\$(\d[\d,]*(?:\.\d{2})?)/g)].map((m) => m[0]).filter((m) => !allowed.has(Math.round(+m.slice(1).replace(/,/g, '') * 100)));
  ok(stray.length === 0, `every dollar amount on the GLP-1 page is a catalog price or a share of one${stray.length ? ' — unexpected: ' + stray.join(', ') : ''}`);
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
