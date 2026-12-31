# Cost Plus Drugs Member Portal

Static site — plain HTML/CSS/JS, no build step — for the Cost Plus Drugs
reimbursement program administered by Maverick Administrators. Every page also
works opened directly via `file://`.

- `index.html` — employer lookup landing page
- `alkeme.html` / `acme-corporation.html` / `verita-global.html` /
  `kamco-supply-corp-of-boston.html` / `sample-company.html` /
  `zampell-refractories.html` / `juliano-group.html` / `coverys.html` /
  `barton-associates.html` — tenant portals. Structurally identical: only
  the `<title>`, the `employer-legal-name` meta (the legal name the Submit
  chapter's copy chips put on the clipboard), the topbar company name, and the
  welcome headline differ. `alkeme.html` is the reference — edit it, then
  mirror those four strings into every other tenant file and confirm with a
  diff.

### Adding an employer

1. Copy an existing tenant file to `<slug>.html` (slug = lowercased name with
   spaces as hyphens, e.g. `verita-global.html`) and swap the four tenant
   strings: `<title>`, the `employer-legal-name` meta, the topbar crumb, the
   welcome headline.
2. In `index.html`, add the employer to the `COMPANIES` registry: its slug,
   full name, and any approved aliases. That is the only place the name goes
   on the landing page — never in the placeholder, the copy, or a suggestion
   list: visitors must not be able to tell which employers take part. Members
   match on a full name or alias (case, punctuation and spacing are ignored, as
   is a trailing suffix like Inc or LLC typed as its own word); partial names
   never open a portal.
3. Register the file in `TENANTS` in `tests/tenant-parity.mjs` and in the
   default page list in `tests/receipt-check.mjs`, then run `npm test`.
- `data/drug-prices.json` — weekly price catalog, refreshed by
  `.github/workflows/update-drug-prices.yml` (scraper lives in `scraper/`)
- `maverick-testing-environment.html` — a private demo tenant with made-up
  data only. It is not an employer: it isn't in `COMPANIES`, and the landing
  page opens it only for one exact demo code (see `DEMO_CODE` in
  `index.html`). Hidden, not locked. It shows a "Test environment" banner
  and never links to the real claim form.

### GLP-1 Program (Phase 1, reimbursement only)

- `glp1.html` — one shared page for every group, read as `glp1.html?co=<slug>`.
  Any group the program isn't live for (unknown, `off`, future start date)
  gets the identical neutral "not offered by your plan" page.
- `data/glp1-config.json` — per-group settings keyed by tenant slug. A slug
  that isn't listed is off. On: the demo tenant, and `verita-global` from
  2027-01-01 (weight management through LillyDirect; diabetes stays on the
  regular pharmacy plan). Dates are read from the member's device.
- What the plan reimburses is different for every group, so the page never
  states a percentage, a price or a member share: members are reimbursed
  "according to your plan". There is no GLP-1 price file. Never put a group's
  percentage in this repo; it is public.
- `glp1.js` — the shared rules: the config checks and the list of GLP-1
  medications (names, forms and doses only, no prices) bought from the
  manufacturer. The tenant pages use it to show their "GLP-1 Program" link
  only when their group is live.
- "Submit a GLP-1 claim" on `glp1.html` opens the same HubSpot claim form as
  the Cost Plus ticket, in a new tab. For the demo tenant the button is
  disabled, says "Demo only" and has no link to the real form.
- The eligibility check asks about HDHP deductibles itself. The spec
  assumed an existing Cost Plus HDHP gate to reuse, but none exists in
  this site; this stands in for it pending confirmation.

## Tests

`npm test` runs four suites:

**Tenant parity** — asserts every portal file is structurally identical to
`alkeme.html`, differing by exactly the four tenant lines above (each must
reduce to its reference counterpart under the tenant swap, with no other
tenant's name appearing in the file).

**Employer lookup** — no employer name appears in the landing page's text,
placeholder, attributes or meta tags; typing changes nothing on the page;
every miss shows the same neutral message; only a full name or alias (any
case, spacing, punctuation or corporate suffix) opens a portal; and leaving
the page clears the field and its undo history (checked with a real
back/forward-cache restore). Names are read from the `COMPANIES` registry, so
a new employer is covered automatically.
One exception is outside the lookup's control: the program brand "Alkeme Rx
Redirect", which the page must display, shares its first word with one
employer, so the check sets the brand aside and can't vouch for that name.

**GLP-1 Program** (`tests/glp1-check.mjs`) — over HTTP and `file://`: the
config and the medication list hold no price or cost-share field; only the
exact demo code opens the demo tenant; real tenants show no GLP-1 link or
banner; off and unknown groups get the identical page; diabetes-only,
single-manufacturer and regular-plan groups; no price list, no dollar
amount, no percentage and no reward wording on the page; the exact
reimbursement wording; the claim button opens the shared form for a real group
and never for the demo tenant; Verita shows nothing on 2026-12-31 and the
program on 2027-01-01, with every other employer off; no fee or "weight loss" wording.

**Lookup / receipt end-to-end** — 29 assertions per portal file, run in
headless Chromium against both a local HTTP server and `file://`:

- searching a real drug prints the receipt with a real price line from the catalog
- strength chips switch selection and update the prefilled amount
- the try-it calculator recalculates the reward live (10% of savings)
- the $50 reward cap note appears/hides at the right threshold
- unknown drugs fall back to the formula-only no-match copy
- over `file://` (data fetch blocked) the receipt still prints, with no page errors

One-time setup:

```sh
npm install
npx playwright install chromium   # only if Chromium isn't already in Playwright's cache
```

Run:

```sh
npm test                    # all four suites, every portal file
npm test -- alkeme.html     # a single file
```
