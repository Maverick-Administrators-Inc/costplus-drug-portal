// GLP-1 Program: shared rules for the tenant pages (sidebar link) and glp1.html.
//
// Everything a group can vary comes from data/glp1-config.json (keyed by the
// tenant slug, default off) and every price from data/glp1-prices.json, which
// is maintained BY HAND. Never add a tool that pulls prices from the
// manufacturer sites: those pages carry intro offers and footnoted conditions
// that an automated pull gets wrong.
//
// Money is worked in whole cents and rounded once, at the last step, so a
// member's share plus what the plan pays always equals the drug cost exactly.
(function(root){
  'use strict';

  // The private demo tenant (reached only by its code on the landing page).
  var TEST_SLUG = 'maverick-testing-environment';

  // coverage level -> the indications it switches on, in page order
  var LEVELS = { diabetes: ['diabetes'], diabetes_and_weight: ['diabetes', 'weight_management'] };
  var INDICATION_LABELS = { diabetes: 'Diabetes', weight_management: 'Weight management' };
  var SOURCE_LABELS = { lilly_direct: 'LillyDirect', novocare: 'NovoCare Pharmacy' };
  var CHANNELS = ['manufacturer_direct', 'regular_plan'];

  function own(o, k){ return o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k); }
  function pad(n){ return (n < 10 ? '0' : '') + n; }

  // The member's own calendar date, as YYYY-MM-DD (dates in the files are
  // plain dates, so they are compared with the date on the member's device).
  function todayISO(d){
    d = d || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function isISODate(s){
    if(typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var d = parseISO(s);
    return todayISO(d) === s; // rejects 2026-02-30 and the like
  }
  function parseISO(s){ var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function addDays(iso, n){ var d = parseISO(iso); d.setDate(d.getDate() + n); return todayISO(d); }
  function daysBetween(fromISO, toISO){ return Math.round((parseISO(toISO) - parseISO(fromISO)) / 864e5); }
  // Member-facing dates read "Dec 31, 2026", never ISO.
  function fmtDate(iso){ return parseISO(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }); }
  // Rewrites any ISO date inside a sentence ("Rx written by 2026-12-31") the same way.
  function humanDates(text){
    return String(text).replace(/\b\d{4}-\d{2}-\d{2}\b/g, function(d){ return isISODate(d) ? fmtDate(d) : d; });
  }

  // A tenant page's slug is its file name: ".../example-group.html" -> "example-group".
  function slugFromPath(pathname){
    var last = String(pathname || '').split('/').pop() || '';
    try{ last = decodeURIComponent(last); }catch(e){}
    return last.replace(/\.html?$/i, '').toLowerCase();
  }

  // The indications a group's level switches on that also have settings.
  function offeredIndications(group){
    return (LEVELS[group.level] || []).filter(function(k){
      return own(group, k) && group[k] && CHANNELS.indexOf(group[k].channel) !== -1;
    });
  }

  // The group's settings when the program is live for this slug today, else
  // null. A missing slug, level "off" (or anything unknown), a bad or future
  // effective_date, or no usable indication all answer the same null, so the
  // callers can't tell "not a group" from "group with GLP-1 off".
  function liveGroup(config, slug, today){
    if(!slug || !own(config, slug)) return null;
    var g = config[slug];
    if(!g || typeof g !== 'object' || !own(LEVELS, g.level)) return null;
    if(!isISODate(g.effective_date) || (today || todayISO()) < g.effective_date) return null;
    return offeredIndications(g).length ? g : null;
  }

  // "diabetes" / "diabetes or weight management" (and / Diabetes and ... forms)
  function scopeText(group, joiner, capital){
    var words = offeredIndications(group).map(function(k){ return INDICATION_LABELS[k].toLowerCase(); });
    var s = words.join(' ' + (joiner || 'or') + ' ');
    return capital ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  }

  // Catalog drug records a group's indication actually offers: the right
  // indication, bought direct from the manufacturer, from an allowed source.
  function drugsFor(group, catalog, indication){
    var ind = group[indication];
    if(!ind || ind.channel !== 'manufacturer_direct') return [];
    var sources = Array.isArray(ind.sources) ? ind.sources : [];
    return ((catalog && catalog.drugs) || []).filter(function(r){
      return r.indication_key === indication && sources.indexOf(r.source) !== -1;
    });
  }
  function allDrugsFor(group, catalog){
    return offeredIndications(group).reduce(function(list, k){ return list.concat(drugsFor(group, catalog, k)); }, []);
  }

  function toCents(n){
    if(typeof n !== 'number' || !isFinite(n) || n < 0) throw new Error('bad amount');
    return Math.round(n * 100);
  }
  // round to whole cents, after killing binary float noise (44900 * 0.3 is
  // 13470.000000000002 in floating point)
  function roundCents(x){ return Math.round(+x.toFixed(6)); }

  // THE pricing function (spec 4.3), shared by the price calculator and the
  // claim summary. cost_share rules:
  //   none    -> member_share = 0
  //   percent -> member_share = min(round(drug_cost * rate), cap ?? drug_cost)
  //   flat    -> member_share = min(amount, drug_cost)
  // and plan_pays = drug_cost - member_share. Rounded to cents once, here.
  function price(drugCost, costShare){
    var cost = toCents(drugCost);
    var cs = costShare || { type: 'none' };
    var share;
    if(cs.type === 'none') share = 0;
    else if(cs.type === 'percent'){
      if(typeof cs.rate !== 'number' || !(cs.rate >= 0 && cs.rate <= 1)) throw new Error('bad rate');
      share = roundCents(cost * cs.rate);
      if(cs.cap !== null && cs.cap !== undefined) share = Math.min(share, toCents(cs.cap));
    }
    else if(cs.type === 'flat') share = toCents(cs.amount);
    else throw new Error('unknown cost_share type');
    share = Math.min(share, cost);
    return {
      drug_cost: cost / 100, member_share: share / 100, plan_pays: (cost - share) / 100,
      drug_cost_cents: cost, member_share_cents: share, plan_pays_cents: cost - share
    };
  }

  // Conditions a member sees. A note that only records that the source page
  // doesn't define a month ("One month = Not stated on page") is kept in the
  // price file for the reviewers but never shown to members.
  function memberConditions(list){
    return (list || []).filter(function(c){ return !/^\s*one month\s*=\s*not stated\b/i.test(c); });
  }

  function introActive(dose, today){
    return typeof dose.intro_price === 'number' && isISODate(dose.intro_ends) && (today || todayISO()) <= dose.intro_ends;
  }

  // Calculator quote for one dose of one catalog record (spec 4.3 output).
  function quote(record, doseName, indicationCfg, today){
    var dose = (record.doses || []).filter(function(d){ return d.dose === doseName; })[0];
    var out = { drug: record.drug, form: record.form, dose: doseName, drug_cost: null, member_share: null, plan_pays: null,
                card_amount: null, conditions: dose ? memberConditions(dose.conditions) : [], intro: null, eligible: true, reasons: [] };
    function no(reason){ out.eligible = false; out.reasons.push(reason); return out; }
    if(!dose) return no('This dose isn’t in the price list.');
    if(!indicationCfg || indicationCfg.channel !== 'manufacturer_direct') return no('Covered through your regular pharmacy plan.');
    if((indicationCfg.sources || []).indexOf(record.source) === -1) return no('Your plan doesn’t cover this manufacturer.');
    try{
      var p = price(dose.price, indicationCfg.cost_share);
      out.drug_cost = p.drug_cost; out.member_share = p.member_share; out.plan_pays = p.plan_pays;
      if(indicationCfg.payment_method === 'prefunded_card') out.card_amount = p.drug_cost;
      if(introActive(dose, today)){
        var ip = price(dose.intro_price, indicationCfg.cost_share);
        out.intro = { price: ip.drug_cost, member_share: ip.member_share, plan_pays: ip.plan_pays,
                      ends: dose.intro_ends, conditions: memberConditions(dose.intro_conditions) };
      }
    }catch(e){ return no('Your plan’s cost share isn’t set up yet.'); }
    return out;
  }

  // Claim summary: "You paid $X. Your share is $Y. We will reimburse $Z."
  // Demo rule, pending confirmation: the share is figured on what the member
  // actually paid, counting no more than the catalog (regular) price for that
  // dose; anything paid above it is not counted.
  function claim(amountPaid, catalogPrice, costShare){
    var paid = toCents(amountPaid), cat = toCents(catalogPrice);
    var p = price(Math.min(paid, cat) / 100, costShare);
    return { amount_paid: paid / 100, counted: p.drug_cost, member_share: p.member_share, reimburse: p.plan_pays,
             above_catalog: paid > cat, member_share_cents: p.member_share_cents, reimburse_cents: p.plan_pays_cents };
  }

  // Refill window, read from the dose's own conditions ("…refill within 45 days…").
  function refillDays(dose){
    var m = (dose.conditions || []).join(' ').match(/refill within (\d+) days/i);
    return m ? +m[1] : null;
  }

  // Plain-words statement of a member's share for one indication.
  function shareText(cs){
    if(!cs || cs.type === 'none') return 'Your plan pays 100% of the price. You pay nothing.';
    if(cs.type === 'percent'){
      var pct = Math.round(cs.rate * 1000) / 10;
      var s = 'You pay ' + pct + '% of the price. Your plan pays the other ' + (Math.round((100 - pct) * 10) / 10) + '%';
      return s + (cs.cap !== null && cs.cap !== undefined ? ', and your share is never more than ' + money(cs.cap) + ' a fill.' : '.');
    }
    if(cs.type === 'flat') return 'You pay ' + money(cs.amount) + ' a fill (or the full price, if it’s lower). Your plan pays the rest.';
    return '';
  }

  function money(n){ return '$' + (Math.round(n * 100) / 100).toFixed(2); }

  var GLP1 = {
    TEST_SLUG: TEST_SLUG, LEVELS: LEVELS, INDICATION_LABELS: INDICATION_LABELS, SOURCE_LABELS: SOURCE_LABELS,
    todayISO: todayISO, isISODate: isISODate, addDays: addDays, daysBetween: daysBetween, fmtDate: fmtDate, humanDates: humanDates,
    slugFromPath: slugFromPath, offeredIndications: offeredIndications, liveGroup: liveGroup, scopeText: scopeText,
    drugsFor: drugsFor, allDrugsFor: allDrugsFor, price: price, quote: quote, claim: claim, introActive: introActive,
    refillDays: refillDays, shareText: shareText, money: money, memberConditions: memberConditions
  };
  root.GLP1 = GLP1;
  if(typeof module === 'object' && module.exports) module.exports = GLP1;
})(typeof window !== 'undefined' ? window : globalThis);
