// GLP-1 Program: shared rules for the tenant pages (sidebar link) and glp1.html.
//
// Everything a group can vary comes from data/glp1-config.json (keyed by the
// tenant slug, default off). What a plan reimburses differs by group, so the
// program never states an amount, a price or a member share.
(function(root){
  'use strict';

  // The private demo tenant (reached only by its code on the landing page).
  var TEST_SLUG = 'maverick-testing-environment';

  // coverage level -> the indications it switches on, in page order
  var LEVELS = { diabetes: ['diabetes'], diabetes_and_weight: ['diabetes', 'weight_management'] };
  var INDICATION_LABELS = { diabetes: 'Diabetes', weight_management: 'Weight management' };
  var SOURCE_LABELS = { lilly_direct: 'LillyDirect', novocare: 'NovoCare Pharmacy' };
  var CHANNELS = ['manufacturer_direct', 'regular_plan'];

  // How a member is paid back, said the same way everywhere on the page.
  var REIMBURSE_TEXT = 'After you buy, submit your claim and Maverick reimburses you according to your plan.';

  // The GLP-1 medications bought from the manufacturer: names, forms and doses
  // only, no prices. One record per drug and form.
  var DRUGS = [
    { drug: 'Zepbound', generic: 'tirzepatide', form: 'KwikPen (single-patient use)', source: 'lilly_direct', indication_key: 'weight_management', url: 'https://www.lilly.com/lillydirect/zepbound', doses: ['2.5 mg', '5 mg', '7.5 mg', '10 mg', '12.5 mg', '15 mg'] },
    { drug: 'Zepbound', generic: 'tirzepatide', form: 'Single-dose vial', source: 'lilly_direct', indication_key: 'weight_management', url: 'https://www.lilly.com/lillydirect/zepbound', doses: ['2.5 mg', '5 mg', '7.5 mg', '10 mg', '12.5 mg', '15 mg'] },
    { drug: 'Mounjaro', generic: 'tirzepatide', form: 'Single-dose prefilled pen', source: 'lilly_direct', indication_key: 'diabetes', url: 'https://www.lilly.com/lillydirect/mounjaro', doses: ['2.5 mg', '5 mg', '7.5 mg', '10 mg', '12.5 mg', '15 mg'] },
    { drug: 'Trulicity', generic: 'dulaglutide', form: 'Single-dose pen', source: 'lilly_direct', indication_key: 'diabetes', url: 'https://www.lilly.com/lillydirect/trulicity', doses: ['0.75 mg', '1.5 mg', '3 mg', '4.5 mg'] },
    { drug: 'Wegovy pen', generic: 'semaglutide', form: 'Pen', source: 'novocare', indication_key: 'weight_management', url: 'https://www.novocare.com/delivery.html', doses: ['0.25 mg', '0.5 mg', '1 mg', '1.7 mg', '2.4 mg'] },
    { drug: 'Wegovy HD pen', generic: 'semaglutide', form: 'Pen', source: 'novocare', indication_key: 'weight_management', url: 'https://www.novocare.com/delivery.html', doses: ['7.2 mg'] },
    { drug: 'Wegovy pill', generic: 'oral semaglutide', form: 'Tablet', source: 'novocare', indication_key: 'weight_management', url: 'https://www.novocare.com/delivery.html', doses: ['1.5 mg', '4 mg', '9 mg', '25 mg'] },
    { drug: 'Ozempic pen', generic: 'semaglutide', form: 'Pen', source: 'novocare', indication_key: 'diabetes', url: 'https://www.novocare.com/delivery.html', doses: ['0.25 mg', '0.5 mg', '1 mg', '2 mg'] },
    { drug: 'Ozempic pill', generic: 'oral semaglutide', form: 'Tablet', source: 'novocare', indication_key: 'diabetes', url: 'https://www.novocare.com/delivery.html', doses: ['1.5 mg', '4 mg', '9 mg'] }
  ];

  function own(o, k){ return o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k); }
  function pad(n){ return (n < 10 ? '0' : '') + n; }

  // The member's own calendar date, as YYYY-MM-DD (dates in the config are
  // plain dates, so they are compared with the date on the member's device).
  function todayISO(d){
    d = d || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function isISODate(s){
    if(typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var p = s.split('-');
    return todayISO(new Date(+p[0], +p[1] - 1, +p[2])) === s; // rejects 2026-02-30 and the like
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

  // "diabetes" / "diabetes or weight management" (and / Diabetes and ... forms).
  // The tenant pages say these medications are bought from the manufacturer, so
  // an indication that stays on the regular plan is left out when another isn't.
  function scopeText(group, joiner, capital){
    var offered = offeredIndications(group);
    var direct = offered.filter(function(k){ return group[k].channel === 'manufacturer_direct'; });
    var words = (direct.length ? direct : offered).map(function(k){ return INDICATION_LABELS[k].toLowerCase(); });
    var s = words.join(' ' + (joiner || 'or') + ' ');
    return capital ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  }

  // Drug records a group's indication actually offers: the right indication,
  // bought direct from the manufacturer, from an allowed source.
  function drugsFor(group, indication){
    var ind = group[indication];
    if(!ind || ind.channel !== 'manufacturer_direct') return [];
    var sources = Array.isArray(ind.sources) ? ind.sources : [];
    return DRUGS.filter(function(r){ return r.indication_key === indication && sources.indexOf(r.source) !== -1; });
  }
  function allDrugsFor(group){
    return offeredIndications(group).reduce(function(list, k){ return list.concat(drugsFor(group, k)); }, []);
  }

  var GLP1 = {
    TEST_SLUG: TEST_SLUG, LEVELS: LEVELS, INDICATION_LABELS: INDICATION_LABELS, SOURCE_LABELS: SOURCE_LABELS,
    REIMBURSE_TEXT: REIMBURSE_TEXT, DRUGS: DRUGS,
    todayISO: todayISO, isISODate: isISODate, slugFromPath: slugFromPath, offeredIndications: offeredIndications,
    liveGroup: liveGroup, scopeText: scopeText, drugsFor: drugsFor, allDrugsFor: allDrugsFor
  };
  root.GLP1 = GLP1;
  if(typeof module === 'object' && module.exports) module.exports = GLP1;
})(typeof window !== 'undefined' ? window : globalThis);
