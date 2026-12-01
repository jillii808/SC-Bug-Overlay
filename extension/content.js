// SC Bug Filler: fills the Issue Council report form from the report saved by the SC Bug Overlay.
// It finds fields by their visible labels (not fixed selectors), fills only empty fields, highlights what it
// filled, attaches the screenshot and clip to file inputs, and NEVER presses Submit.
(() => {
  if (window.__scbugLoaded) return;
  window.__scbugLoaded = true;

  const POLL_MS = 4000;
  const st = { needsYou: '', dumps: [], dumpText: '', scan: null, report: null, files: null, auto: true, nextAuto: true, results: [], note: '', min: false, busy: false, lastId: null, newFills: 0, advances: 0, lastClick: '' };
  try { st.auto = localStorage.getItem('scbug-auto') !== '0'; st.nextAuto = localStorage.getItem('scbug-next') !== '0'; } catch {}

  // Guided filling is the default for this update; later user choices persist.
  try {
    if (localStorage.getItem('scbug-guided-flow') !== '1') {
      st.auto = true; st.nextAuto = true;
      localStorage.setItem('scbug-auto', '1'); localStorage.setItem('scbug-next', '1');
      localStorage.setItem('scbug-guided-flow', '1');
    }
  } catch {}

  // ---- Field rules: first match by label text; each field is filled once, one element per rule ----
  const RULES = [
    { key: 'frequency', label: 'How often (1-5)',  test: /(technical repro|frequency|how often|reproducibility|repro(duc)?ibility|1\s*-\s*5|1 to 5)/ },
    { key: 'steps',     label: 'Steps to reproduce', test: /(steps? to repro|repro(duction)? steps|how to repro|\bsteps\b)/ },
    { key: 'expected',  label: 'Expected result',  test: /(expected)/ },
    { key: 'workaround',label: 'Workaround',       test: /(work-?\s?around)/ },
    { key: 'build',     label: 'Game build',       test: /(game build|build version|\bbuild\b|game version|\bversion\b)/ },
    { key: 'category',  label: 'Category / area',  test: /(category|\barea\b|component|asset type)/ },
    { key: 'platform',  label: 'Platform',         test: /(platform)/ },
    { key: 'title',     label: 'Title',            test: /(title|summary|subject|headline)/ },
    { key: 'description', label: 'What happened',  test: /(actual|what happened|description|describe|details)/ },
    { key: 'environment', label: 'Game environment', test: /(game environment|environment)/ },
  ];

  const norm = (t) => (t || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const root = () => document.getElementById('scbug-root');
  const IS_TOP = window === window.top;
  // querySelectorAll that also looks inside open shadow roots (many component libraries hide their inputs there)
  function deepQueryAll(sel, node = document) {
    const out = [...node.querySelectorAll(sel)];
    // never look inside our own panel
    node.querySelectorAll('*').forEach((el) => { if (el.shadowRoot && el.id !== 'scbug-root') out.push(...deepQueryAll(sel, el.shadowRoot)); });
    return out;
  }

  // ---- Finding and describing fields ----
  function visible(el) {
    if (!el.getClientRects().length) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  }
  function labelParts(el) {
    const parts = [];
    const add = (t, w) => { t = norm(t); if (t) parts.push({ t: t.slice(0, 160), w }); };
    if (el.labels) [...el.labels].forEach((l) => add(l.textContent, 3));
    add(el.getAttribute('aria-label'), 3);
    (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean).forEach((id) => { const rn = el.getRootNode(); const n = (rn.getElementById ? rn.getElementById(id) : null) || document.getElementById(id); if (n) add(n.textContent, 3); });
    const wrap = el.closest('label'); if (wrap) add(wrap.textContent, 3);
    add(el.getAttribute('placeholder') || el.getAttribute('data-placeholder'), 2);
    if (el.tagName === 'SELECT' && el.options[0] && el.options[0].value === '') add(el.options[0].textContent, 2); // "Category" placeholder option
    add(el.getAttribute('name'), 1); add(el.id, 1);
    // No real label: use the text just before the field (previous siblings of it or its parents)
    if (!parts.some((p) => p.w >= 3)) {
      let node = el;
      for (let depth = 0; node && depth < 4; depth++) {
        let sib = node.previousElementSibling;
        for (let hops = 0; sib && hops < 2; hops++, sib = sib.previousElementSibling) {
          if (!sib.querySelector('input,textarea,select,[contenteditable="true"]')) add(sib.textContent, 2);
        }
        node = node.parentElement;
        if (!node || /^(FORM|BODY|MAIN)$/.test(node.tagName)) break;
      }
    }
    return parts;
  }
  const fieldEls = () => [...deepQueryAll(
    'input:not([type]),input[type=text],input[type=search],input[type=url],input[type=number],textarea,select,[contenteditable=""],[contenteditable="true"],[role=textbox]'
  )].filter((el) => !root()?.contains(el) && !el.disabled && !el.readOnly && visible(el));

  function bestRule(parts) {
    let best = null;
    RULES.forEach((rule, order) => {
      const score = parts.reduce((s, p) => s + (rule.test.test(p.t) ? p.w : 0), 0);
      if (score > 0 && (!best || score > best.score)) best = { rule, score, order };
    });
    return best;
  }

  // ---- Setting values so frameworks (React, Vue) notice them ----
  function setNative(el, value) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  }
  function setEditable(el, value) {
    el.focus();
    const sel = getSelection(); sel.removeAllRanges();
    const r = document.createRange(); r.selectNodeContents(el); sel.addRange(r);
    if (!document.execCommand('insertText', false, value)) { el.textContent = value; el.dispatchEvent(new Event('input', { bubbles: true })); }
  }
  function pickOption(sel, key, value) {
    const opts = [...sel.options].filter((o) => !o.disabled && o.value !== '');
    const v = norm(value);
    let hit;
    if (key === 'frequency') hit = opts.find((o) => norm(o.textContent).startsWith(v) || norm(o.value) === v);
    else if (key === 'platform') hit = opts.find((o) => /\bpc\b/.test(norm(o.textContent)));
    else hit = opts.find((o) => norm(o.textContent) === v) || opts.find((o) => norm(o.textContent).includes(v) || v.includes(norm(o.textContent)));
    return hit || null;
  }
  const mark = (el) => { el.dataset.scbug = '1'; el.style.outline = '2px solid #a9c5d3'; el.style.outlineOffset = '1px'; };
  const current = (el) => (el.isContentEditable ? el.textContent : el.value) || '';

  function applyTo(el, key, value) {
    if (key === 'title' && el.maxLength > 0) value = String(value).slice(0, el.maxLength);
    if (el.dataset.scbug === '1') return 'filled'; // already filled by us
    if (norm(current(el)) && el.tagName !== 'SELECT') return 'has-text'; // never overwrite what the user typed
    if (el.tagName === 'SELECT') {
      const opt = pickOption(el, key, value);
      if (!opt) return 'no-option';
      setNative(el, opt.value);
    } else if (el.isContentEditable || el.getAttribute('role') === 'textbox') {
      setEditable(el, value);
    } else {
      setNative(el, value);
    }
    mark(el);
    st.newFills++;
    return 'filled';
  }

  // Preparing evidence explicitly requests the title handoff, independently of
  // general autofill/Next. Wait for the SPA field, and consume this only once.
  function fillPreparedTitle() {
    if (!st.titlePending || !st.report?.manualEvidence || st.report.localOnly ||
        !/\/issues\/create\/?$/.test(location.pathname)) return;
    const candidates = fieldEls().filter(el => el.tagName === 'INPUT' &&
      (el.getAttribute('name') === 'title' || el.closest('.c-issue-form-title')));
    if (candidates.length !== 1) return;
    const el = candidates[0];
    st.titlePending = false;
    const status = norm(current(el)) ? 'has-text' : applyTo(el, 'title', st.report.title);
    st.results = st.results.filter(r => r.key !== 'title');
    st.results.push({key:'title',label:'Title',state:status});
    // This title-only handoff never advances the page.
    st.scan = scanSummary();
    render();
  }

  const isComboLike = (el) => el.tagName !== 'SELECT' && (el.getAttribute('role') === 'combobox' || el.hasAttribute('aria-autocomplete') || el.hasAttribute('aria-haspopup') || el.hasAttribute('list') || el.readOnly);
  function radioGroups() {
    const groups = {};
    deepQueryAll('input[type=radio]').forEach((r) => { if (!root()?.contains(r) && visible(r)) (groups[r.name || '_'] ||= []).push(r); });
    return Object.values(groups);
  }
  const radioText = (r) => norm((r.labels && r.labels[0]?.textContent) || r.getAttribute('aria-label') || r.value);

  // ---- Fill everything that can be filled right now ----
  function fillAll() {
    if (!st.report) return;
    const value = { title: st.report.title, description: st.report.description, steps: st.report.steps, expected: st.report.expected,
      workaround: st.report.workaround, build: st.report.build, category: st.report.category, platform: st.report.platform || 'PC', frequency: st.report.frequency };
    const results = [];
    const done = new Set();

    // one best element per rule
    const chosen = {};
    fieldEls().forEach((el) => {
      const b = bestRule(labelParts(el));
      if (b && (!chosen[b.rule.key] || b.score > chosen[b.rule.key].score)) chosen[b.rule.key] = { el, score: b.score };
    });
    RULES.forEach((rule) => {
      const val = value[rule.key];
      if (!val) return;
      const c = chosen[rule.key];
      if (c && rule.key === 'build' && isComboLike(c.el)) return; // picked from a list in fillChoices
      if (c) { const r = applyTo(c.el, rule.key, String(val)); results.push({ key: rule.key, label: rule.label, state: r }); done.add(rule.key); }
    });

    // radio buttons (frequency 1-5, platform)
    radioGroups().forEach((g) => {
      const texts = g.map(radioText);
      if (value.frequency && texts.includes('1') && texts.includes('5') && !done.has('frequency')) {
        const r = g[texts.indexOf(String(value.frequency))];
        if (r) { if (!r.checked) { r.click(); st.newFills++; } results.push({ key: 'frequency', label: 'How often (1-5)', state: 'filled' }); done.add('frequency'); }
      } else if (texts.some((t) => t === 'pc') && !done.has('platform')) {
        const r = g[texts.indexOf('pc')]; if (!r.checked) { r.click(); st.newFills++; } results.push({ key: 'platform', label: 'Platform', state: 'filled' }); done.add('platform');
      }
    });

    // keep the best known outcome per field; fields not on this page yet stay "waiting"
    const merged = new Map(st.results.map((r) => [r.key, r]));
    results.forEach((r) => merged.set(r.key, r));
    RULES.forEach((rule) => { if (value[rule.key] && !merged.has(rule.key)) merged.set(rule.key, { key: rule.key, label: rule.label, state: 'waiting' }); });
    st.results = [...merged.values()];
    return results.length;
  }

  // ---- Custom dropdowns, choice buttons and the Next button (things that need a click) ----
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function clickEl(el, deep) {
    el.scrollIntoView({ block: 'nearest' });
    let target = el, x = 0, y = 0;
    const r = el.getBoundingClientRect();
    if (r.width && r.height) {
      x = r.left + r.width / 2; y = r.top + r.height / 2;
      const hit = deep ? document.elementFromPoint(x, y) : null;
      if (hit && !root()?.contains(hit) && (el.contains(hit) || hit.contains(el))) target = hit;
    }
    const o = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    ['pointerover', 'mouseover', 'pointerdown', 'mousedown'].forEach((t) => target.dispatchEvent(t.startsWith('pointer') ? new PointerEvent(t, o) : new MouseEvent(t, o)));
    try { target.focus && target.focus(); } catch {}
    o.buttons = 0;
    ['pointerup', 'mouseup'].forEach((t) => target.dispatchEvent(t.startsWith('pointer') ? new PointerEvent(t, o) : new MouseEvent(t, o)));
    target.dispatchEvent(new MouseEvent('click', o));
  }
  const keyOn = (el, key) => ['keydown', 'keyup'].forEach((t) => el.dispatchEvent(new KeyboardEvent(t, { key, code: key, bubbles: true, cancelable: true, composed: true })));
  const setResult = (key, label, state) => {
    const i = st.results.findIndex((r) => r.key === key);
    if (i >= 0) st.results[i] = { key, label, state }; else st.results.push({ key, label, state });
  };
  const optionMatches = (key, value, text) => {
    const t = norm(text), v = norm(value);
    if (key === 'frequency') return t.startsWith(v);
    if (key === 'platform') return /\bpc\b/.test(t);
    if (key === 'environment') return t === v || new RegExp('\\b' + v + '\\b').test(t);
    if (key === 'build') {
      const changelist = v.match(/\b\d{6,}\b/);
      if (changelist) return (t.match(/\b\d{6,}\b/g) || []).includes(changelist[0]);
      const version = v.match(/\d+\.\d+\.\d+/);
      return version ? (t.match(/\d+\.\d+\.\d+/g) || []).includes(version[0]) : t === v;
    }
    return t === v || (t && (t.includes(v) || v.includes(t)));
  };
  const isDone = (key) => st.results.some((r) => r.key === key && ['filled', 'has-text', 'selected'].includes(r.state));

  // A button/menu that opens a list of options (not a real <select>)
  st.tries = {}; st.log = [];
  // Different ways of opening a dropdown: libraries differ in which event opens (and which one closes) the list
  function openWith(el, mode) {
    const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y), target = hit && (el.contains(hit) || hit.contains(el)) ? hit : el;
    const o = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    const fire = (t, ev) => target.dispatchEvent(t.startsWith('pointer') ? new PointerEvent(t, ev) : new MouseEvent(t, ev));
    try { target.focus && target.focus(); } catch {}
    if (mode === 'full') { clickEl(el, true); }
    else if (mode === 'press') { ['pointerdown', 'mousedown'].forEach((t) => fire(t, o)); o.buttons = 0; ['pointerup', 'mouseup'].forEach((t) => fire(t, o)); }
    else if (mode === 'click') { o.buttons = 0; fire('click', o); }
    else { keyOn(el, 'Enter'); keyOn(el, ' '); keyOn(el, 'ArrowDown'); }
  }
  const brief = (e) => `${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 3).join('.') : ''}[${(e.getAttribute('role') || '')}]`;
  const isDisabled = (el) => getComputedStyle(el).pointerEvents === 'none' || el.disabled || el.getAttribute('aria-disabled') === 'true' || !!el.closest('[aria-disabled=true],[disabled],[class*=disabled]');
  // Issue Council's real c-select: labels stay present after selection and options
  // live in a portal. Never use a surrounding form section as the click target.
  async function councilDropdown(rule, value) {
    if (!['environment', 'build'].includes(rule.key)) return null;
    const label = rule.key === 'environment' ? 'game environment' : 'game version';
    const find = () => deepQueryAll('.c-select__trigger').find(el => visible(el) &&
      norm(el.querySelector('.c-select-trigger__label')?.textContent) === label);
    let trigger = find();
    if (!trigger) return null; // other sites/mocks still use the generic routine
    const selected = () => norm(find()?.querySelector('.c-select-trigger__content')?.textContent);
    if (selected()) return optionMatches(rule.key, value, selected());
    if (isDisabled(trigger)) return false;
    const tr = st.tries[rule.key] || (st.tries[rule.key] = { n: 0, t: 0 });
    if (tr.n >= 4 || Date.now() - tr.t < 2500) return false;
    tr.n++; tr.t = Date.now();
    if (!trigger.classList.contains('c-select-trigger--is-active')) trigger.click();
    let options = [], opt;
    for (let i = 0; i < 8; i++) {
      await sleep(200);
      options = deepQueryAll('.c-dropdown-list .c-select-option[role=option]')
        .filter(el => visible(el) && !isDisabled(el));
      const matches = options.filter(el => optionMatches(rule.key, value, el.textContent));
      if (matches.length === 1) { opt = matches[0]; break; }
    }
    st.log.push({ rule: rule.key, attempt: tr.n, trigger: trigger.outerHTML.slice(0, 220),
      options: options.map(el => norm(el.textContent)), matched: opt ? norm(opt.textContent) : null });
    st.seen ||= {}; st.seen[rule.key] = options.map(el => norm(el.textContent));
    if (opt) {
      opt.click();
      for (let i = 0; i < 8; i++) {
        await sleep(150);
        if (optionMatches(rule.key, value, selected())) {
          trigger = find(); if (trigger) mark(trigger);
          st.newFills++; return true;
        }
      }
    }
    trigger = find();
    if (trigger?.classList.contains('c-select-trigger--is-active')) trigger.click();
    if (tr.n >= 4) setResult(rule.key, rule.label, 'no-option');
    return false;
  }
  async function customDropdown(rule, value) {
    const council = await councilDropdown(rule, value);
    if (council !== null) return council;
    const tr = st.tries[rule.key] || (st.tries[rule.key] = { n: 0, t: 0 });
    if (tr.n >= 4 || Date.now() - tr.t < 2500) return false; // never keep re-opening a list
    const triggers = [...deepQueryAll('[role=combobox],[aria-haspopup=listbox],[aria-haspopup=menu],[aria-haspopup=true],button,[class*=select],[class*=dropdown]')]
      .filter((el) => visible(el) && !root()?.contains(el) && el.dataset.scbug !== '1' && !isDisabled(el) && Number(el.dataset.scbugTry || 0) < 4 && !el.closest('nav,header')
        && !(el.parentElement && el.parentElement.querySelectorAll(':scope > button,:scope > [role=radio]').length > 1)); // chips are not dropdowns
    let trigger = triggers.find((el) => {
      const parts = labelParts(el); parts.push({ t: norm(el.textContent).slice(0, 80), w: 2 });
      return parts.reduce((sum, p) => sum + (rule.test.test(p.t) ? p.w : 0), 0) > 0;
    });
    if (!trigger && ['environment', 'build'].includes(rule.key)) { // fallback: any short visible text that names the dropdown (placeholder) and is not disabled
      trigger = deepQueryAll('div,span,p,label,li,a').find((el) => visible(el) && !root()?.contains(el) && !isDisabled(el) && el.dataset.scbug !== '1' && Number(el.dataset.scbugTry || 0) < 4
        && !el.children.length && norm(el.textContent).length < 40 && rule.test.test(norm(el.textContent)) && !/^(what|select|choose)/.test(norm(el.textContent)));
    }
    if (!trigger) return false;
    trigger.dataset.scbugTry = String(Number(trigger.dataset.scbugTry || 0) + 1);
    tr.n++; tr.t = Date.now();
    const before = new Set(deepQueryAll('*').filter((e) => !root()?.contains(e) && visible(e)));
    openWith(trigger, ['full', 'press', 'click', 'keys'][tr.n - 1] || 'full');
    // The list can be built anywhere on the page (even outside the dropdown), so look for whatever appears after the click
    let fresh = [], opt = null;
    for (let i = 0; i < 6 && !opt; i++) {
      await sleep(250);
      fresh = deepQueryAll('*').filter((e) => !before.has(e) && !root()?.contains(e) && visible(e) && !e.children.length && norm(e.textContent) && norm(e.textContent).length < 90);
      opt = fresh.find((el) => optionMatches(rule.key, value, el.textContent)) || [...deepQueryAll('[role=option],[role=menuitem],[role=listbox] li,[class*=option],[class*=menu] li')]
        .filter((el) => visible(el) && !root()?.contains(el)).find((el) => optionMatches(rule.key, value, el.textContent));
    }
    st.log.push({ rule: rule.key, attempt: tr.n, trigger: trigger.outerHTML.slice(0, 220), parent: brief(trigger.parentElement || trigger), newItems: fresh.slice(0, 10).map((e) => `${brief(e)} "${norm(e.textContent).slice(0, 30)}"`), matched: opt ? norm(opt.textContent).slice(0, 40) : null });
    st.seen = st.seen || {}; st.seen[rule.key] = fresh.map((e) => norm(e.textContent)).filter((t, i, a) => a.indexOf(t) === i).slice(0, 12);
    if (opt) {
      const label0 = norm(trigger.textContent), gone = () => !opt.isConnected || !visible(opt) || norm(trigger.textContent) !== label0;
      const strategies = [
        () => clickEl(opt, true),
        () => { let a = opt; for (let i = 0; i < 3 && a.parentElement; i++) { a = a.parentElement; clickEl(a, false); if (gone()) break; } },
        () => { try { opt.focus(); } catch {} keyOn(opt, 'Enter'); keyOn(trigger, 'Enter'); },
        () => { opt.click(); (opt.parentElement || opt).click(); },
      ];
      for (const go of strategies) { go(); await sleep(450); if (gone()) { trigger.dataset.scbug = '1'; st.newFills++; return true; } }
      return false; // clicked but the page ignored it: a later attempt tries again
    }
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); // nothing matched: close the list
    if (tr.n >= 4) setResult(rule.key, rule.label, 'no-option'); // give up: you pick this one
    return false;
  }
  // Buttons/chips such as "1 2 3 4 5" or "PC / Console"
  function choiceChip(rule, value) {
    const v = norm(rule.key === 'platform' ? 'pc' : value);
    const els = [...deepQueryAll('button,[role=radio],[role=option],label,[class*=chip],[class*=pill]')]
      .filter((el) => visible(el) && !root()?.contains(el) && el.dataset.scbug !== '1' && norm(el.textContent) === v);
    return els.find((el) => { let a = el.parentElement, ctx = ''; for (let i = 0; i < 4 && a; i++, a = a.parentElement) ctx += ' ' + norm(a.textContent).slice(0, 200); return rule.test.test(ctx); });
  }
  // Game version picker: a search box / list where the build must be chosen from the offered versions
  async function buildCombo(rule, value) {
    const el = fieldEls().find((e) => isComboLike(e) && e.dataset.scbug !== '1' && Number(e.dataset.scbugTry || 0) < 3 && (bestRule(labelParts(e)) || {}).rule === rule);
    if (!el) return false;
    el.dataset.scbugTry = String(Number(el.dataset.scbugTry || 0) + 1);
    clickEl(el); el.focus();
    const ver = (value.match(/\d+\.\d+(\.\d+)?/) || [value])[0];
    if (!el.readOnly) setNative(el, ver);
    await sleep(500);
    const opts = [...deepQueryAll('[role=option],[role=menuitem],[role=listbox] li,[class*=option],[class*=menu] li,datalist option')].filter((o) => visible(o) && !root()?.contains(o));
    const opt = opts.find((o) => optionMatches('build', value, o.textContent)) || null;
    if (opt) { clickEl(opt); el.dataset.scbug = '1'; el.style.outline = '2px solid #a9c5d3'; st.newFills++; return true; }
    return false;
  }
  // Local, deterministic matching: no report text leaves the computer for classification.
  // Only choose among labels actually offered by the current category picker.
  function inferCategory(report, labels) {
    const normalize = text => String(text || '').toLowerCase().replace(/[’']/g, '').replace(/\s+/g, ' ').trim();
    const explicit = labels.find(label => normalize(label) === normalize(report.category));
    if (explicit) return { label: explicit, reason: 'your saved category' };
    const rules = [
      ['AI Behavior', /\b(npcs?|ai behavior|enemy ai|enemies|guards?)\b/],
      ['Anticheat', /\b(anti.?cheat|easy anti.?cheat|eac)\b/],
      ['Arena Commander', /\barena commander\b/],
      ['Characters/Animation', /\b(animations?|t.?pose|character customi[sz]ation|character model)\b/],
      ['Commodity Trading', /\b(commodity|commodities|trading|trade routes?|buying cargo|selling cargo|sell cargo)\b/],
      ['Crafting', /\b(craft(?:ing)?|blueprints?)\b/],
      ['Death / Respawning', /\b(respawn(?:ing)?|regenerat(?:e|ion)|death screen|dead body|corpse)\b/],
      ['Desynchronization', /\b(desync\w*|rubber.?band\w*|server lag)\b/],
      ['Engineering Gameplay', /\b(engineering|fuses?|power relays?|life support)\b/],
      ['Experimental VR', /\b(vr|virtual reality)\b/],
      ['Exploit / Account Issue', /\b(exploits?|account issue|duplication|duping)\b/],
      ['FPS Weapons and Gadgets', /\b(rifles?|pistols?|grenades?|reload(?:ing)?|handheld weapons?|guns?)\b/],
      ['Freight Elevators', /\b(freight|cargo) (elevators?|lifts?)\b/],
      ['Game Audio', /\b(audio|sounds?|music|volume|voice chat)\b/],
      ['General UI', /\b(ui|user interface|menus?|tooltips?|hud)\b/],
      ['Graphics / Game Client Framerate', /\b(graphics|frame ?rate|low fps|fps drops?|stutter\w*|textures?|rendering|flicker\w*)\b/],
      ['Haptics', /\b(haptics?|force feedback|controller vibration)\b/],
      ['Injuries / Medical Gameplay', /\b(medical|medpens?|medguns?|healing|injur\w*|bleeding|hospital)\b/],
      ['Inventory', /\b(inventory|backpacks?|item storage|equip(?:ping)? items?)\b/],
      ['Item Recovery - Ship Loadouts', /\b(item recovery|ship loadouts?)\b/],
      ['Keybinds and Controls', /\b(keybind\w*|key bind\w*|joysticks?|hotas|mouse sensitivity|controls?|input binding)\b/],
      ['Law System and Criminality', /\b(crime ?stat|prison|criminal|fines?|law system)\b/],
      ['Localization', /\b(locali[sz]ation|translations?|translated|subtitles?|wrong language)\b/],
      ['Locations and Environments', /\b(terrain|terrain collision|invisible walls?|fall(?:ing)? through (?:the )?(?:floor|ground)|environment geometry)\b/],
      ['Login and Disconnect Errors', /\b(log ?in|disconnect\w*|30k|30000|19000|authentication)\b/],
      ['Long Term Persistence', /\b(persistence|lost progress|progress reset|items? (?:lost|missing) after (?:a )?(?:relog|patch))\b/],
      ['Mining, Refining, and Harvesting', /\b(mining|refin(?:ing|ery)|harvesting|mining laser|ore)\b/],
      ['mobiGlas', /\bmobi\s?glas\b/],
      ['Object dropping / spawning and cleanup', /\b(object spawn\w*|item spawn\w*|dropp?ing items?|object cleanup|despawn\w*)\b/],
      ['Persistent Universe Missions', /\b(missions?|contracts?|quest\w*|objectives?)\b/],
      ['Personal Hangars', /\b(personal hangars?|hangar doors?|hangar access|hangar spawn)\b/],
      ['Quantum Travel / Jump Points', /\b(quantum|jump points?|jump tunnels?)\b/],
      ['Refueling', /\b(refuel\w*|fuel pumps?|fuel transfer)\b/],
      ['Reputation', /\b(reputation|rep gain|rep loss)\b/],
      ['Salvage and Repair', /\b(salvag\w*|repair\w*|hull scraping)\b/],
      ['Ship UI', /\b(mfds?|ship hud|cockpit display|ship ui|ship interface)\b/],
      ['Ships and Vehicles', /\b(ships?|vehicles?|thrusters?|landing gear|flight handling|engines?|shields?)\b/],
      ['Terminals/Kiosks', /\b(terminals?|kiosks?|asop)\b/],
      ['Transport', /\b(elevators?|lifts?|trams?|trains?|shuttles?|transit)\b/],
    ];
    const title = normalize(report.title), body = normalize(report.description + ' ' + (report.steps || ''));
    const scores = rules.map(([label, re]) => ({label: labels.find(x => normalize(x) === normalize(label)),
      score: (re.test(title) ? 6 : 0) + (re.test(body) ? 3 : 0)})).filter(x => x.label && x.score);
    // Specific terms take precedence over the generic words they contain.
    const suppress = (specific, generic) => {
      if (scores.some(x => normalize(x.label) === normalize(specific)))
        scores.forEach(x => { if (normalize(x.label) === normalize(generic)) x.score = 0; });
    };
    suppress('Freight Elevators', 'Transport');
    suppress('Ship UI', 'General UI'); suppress('Ship UI', 'Ships and Vehicles');
    suppress('Item Recovery - Ship Loadouts', 'Ships and Vehicles');
    scores.sort((a,b) => b.score-a.score);
    const best = scores[0], second = scores[1];
    if (!best || best.score < 3 || (second && best.score-second.score < 3)) return null;
    return {label: best.label, reason: 'matched report title/description/steps'};
  }
  async function fillCouncilCategory() {
    const heading = deepQueryAll('h2').find(el => visible(el) && norm(el.textContent) === 'issue category');
    const group = heading?.closest('.c-issue-form-group');
    if (!group) return false;
    const options = [...group.querySelectorAll('.c-chip-list [role=button]')].filter(el => visible(el) && !isDisabled(el));
    if (!options.length) return false;
    const next = [...group.querySelectorAll('button')].find(el => norm(el.textContent) === 'next');
    if (isDone('category')) return true;
    // An enabled Next means the user has already selected a category.
    if (next && !isDisabled(next)) {
      setResult('category', 'Category / area', 'selected');
      st.categoryNext = next; st.newFills++;
      return true;
    }
    const match = inferCategory(st.report, options.map(el => el.textContent.trim()));
    if (!match) { setResult('category', 'Category / area', 'choose-category'); return true; }
    const option = options.find(el => el.textContent.trim() === match.label);
    option.click();
    await sleep(250);
    if (next && !isDisabled(next)) {
      mark(option); st.newFills++; st.categoryNext = next;
      setResult('category', 'Category: ' + match.label, 'filled');
      st.log.push({rule: 'category', matched: match.label, reason: match.reason});
    }
    return true;
  }
  async function fillChoices() {
    if (!st.report) return;
    const categoryHandled = await fillCouncilCategory();
    const value = { category: st.report.category, platform: st.report.platform || 'PC', frequency: st.report.frequency, build: st.report.build,
      environment: /ptu/i.test(st.report.build || '') ? 'PTU' : /live/i.test(st.report.build || '') ? 'LIVE' : '' };
    const order = ['environment', 'build'];
    const priority = key => order.includes(key) ? order.indexOf(key) : order.length;
    for (const rule of RULES.filter((r) => value[r.key]).sort((a, b) => priority(a.key) - priority(b.key))) {
      if (rule.key === 'category' && categoryHandled) continue;
      if (isDone(rule.key)) continue;
      if (rule.key === 'build' && await buildCombo(rule, String(value[rule.key]))) { setResult('build', rule.label, 'filled'); continue; }
      const chip = choiceChip(rule, String(value[rule.key]));
      if (chip) { clickEl(chip); chip.dataset.scbug = '1'; st.newFills++; setResult(rule.key, rule.label, 'filled'); continue; }
      if (await customDropdown(rule, String(value[rule.key]))) setResult(rule.key, rule.label, 'filled');
    }
  }
  // Moves a multi-step form forward. It only ever clicks Next/Continue/Skip, never Submit, Create, Post, Send, Save...
  const NEXT = /^(next|continue|proceed|skip|next step)\b/i;
  const DANGER = /(submit|create|post|publish|send|save|confirm|delete|remove|cancel|close|sign ?in|log ?in|accept|agree|report|file)/i;
  // Confirmations of your own PC data that is already on screen. Clicked only when exactly one such button is visible.
  const CONFIRM_OWN_DATA = [/^this is my device$/i, /^these are my settings$/i, /^this is my version$/i];
  // Declarations only you can make: never clicked, the panel just reminds you.
  const ONLY_YOU = /(i checked (these|the) (issues|duplicates)|checked (these|the) (issues|duplicates)|i have (searched|checked))/i;
  async function advance() {
    if (!st.nextAuto || !st.report || st.advances >= 20 || deepQueryAll('[role=dialog]').some(visible)) return;
    if (st.results.some(r => r.key === 'category' && r.state === 'choose-category')) return;
    const text = (el) => norm(el.textContent || el.value);
    const all = [...deepQueryAll('button,[role=button],input[type=button],a[role=button]')]
      .filter((el) => visible(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true' && !root()?.contains(el) && el.dataset.scbugClicked !== '1');
    // Device step: confirm the device only when there is exactly one "This is my device" button (never guess between several)
    let btn = st.categoryNext?.isConnected && !isDisabled(st.categoryNext) ? st.categoryNext : null;
    st.categoryNext = null;
    for (const re of CONFIRM_OWN_DATA) {
      const hits = all.filter((el) => re.test(text(el)));
      if (!btn && hits.length === 1) { btn = hits[0]; break; }
    }
    if (!btn) {
      if (st.newFills === 0) return;
      btn = all.find((el) => NEXT.test(text(el)) && !DANGER.test(text(el)));
    }
    if (!btn) return;
    btn.dataset.scbugClicked = '1';
    st.newFills = 0; st.advances++; st.lastClick = (btn.textContent || btn.value).trim().slice(0, 30);
    await sleep(500); // let the page register the filled values first
    clickEl(btn);
    await sleep(400);
    clearTimeout(timer); timer = setTimeout(run, 800); // fill whatever the next step shows
  }

  // ---- Attaching the screenshot and clip ----
  const fileTypeOf = (f) => (f.type.startsWith('video/') ? 'video' : 'image');
  const isSpecs = (f) => /dxdiag/i.test(f.name) && /\.(txt|xml)$/i.test(f.name); // the DXDiag system-specs file
  // What does this upload box want: system specs (DXDiag) or evidence (screenshot/video)?
  function inputKind(input) {
    const accept = norm(input.accept);
    if (/image|video|\.png|\.mp4/.test(accept)) return 'evidence';
    let ctx = labelParts(input).map((p) => p.t).join(' ');
    for (let a = input.parentElement, i = 0; a && i < 3; a = a.parentElement, i++) ctx += ' ' + norm(a.textContent).slice(0, 160);
    return /(dx\s?diag|device|system (info|spec)|specs?\b|hardware)/.test(ctx) ? 'specs' : 'evidence';
  }
  function attachFiles() {
    if (st.report?.localOnly) return 0;
    if (!st.files || !st.files.length) return 0;
    if (st.attachmentReport !== st.report?.id) {
      st.attachmentReport = st.report?.id;
      st.assignedFiles = new Set();
    }
    st.assignedFiles ||= new Set();
    const fileKey = f => `${f.name}:${f.size}`;
    const inputs = [...deepQueryAll('input[type=file]')].filter((i) => !i.disabled && !i.dataset.scbugAttached && !root()?.contains(i) && !i.files.length);
    let n = 0;
    const left = st.files.filter(f => !st.assignedFiles.has(fileKey(f)));
    const assign = (input, files) => {
      if (!files.length) return;
      const dt = new DataTransfer();
      files.forEach((f) => dt.items.add(f));
      input.files = dt.files;
      // Record before events: a framework may replace the input in its handler.
      files.forEach(f => st.assignedFiles.add(fileKey(f)));
      input.dataset.scbugAttached = '1'; n += files.length;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    inputs.forEach((input) => {
      const accept = norm(input.accept);
      const kind = inputKind(input);
      const takes = (f) => {
        const ext = '.' + f.name.split('.').pop().toLowerCase();
        if (st.report.manualEvidence && (!/\.(jpg|jpeg|png|gif|txt|xml|log|ini)$/.test(ext) || f.size > 25000000)) return false;
        if (kind === 'specs' && !isSpecs(f)) return false;
        if (kind === 'evidence' && !st.report.manualEvidence && isSpecs(f)) return false;
        return !accept || accept.split(',').map(x => x.trim()).some(x => x === ext || (f.type && x === f.type) || (x.endsWith('/*') && f.type.startsWith(x.slice(0,-1))));
      };
      if (input.multiple) { const mine = left.filter(takes); mine.forEach((f) => left.splice(left.indexOf(f), 1)); assign(input, mine); }
      else { const f = left.find(takes); if (f) { left.splice(left.indexOf(f), 1); assign(input, [f]); } }
    });
    // A CSS class containing "drop" may be a dropdown, not an upload target.
    // Only actual file inputs count; assignment does not confirm server upload.
    st.attached = st.assignedFiles.size;
    return n;
  }

  // ---- Getting the report: from the overlay, or from a folder the user picks ----
  const ask = (msg) => new Promise((resolve) => { try { chrome.runtime.sendMessage(msg, (r) => resolve(chrome.runtime.lastError ? { ok: false } : r)); } catch { resolve({ ok: false }); } });
  function b64ToFile(b64, name, mime) {
    const bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], name, { type: mime });
  }
  async function loadLatest() {
    const r = await ask({ type: 'latest' });
    if (!r || !r.ok) { if (!st.report) st.note = 'Waiting for a report. Save one in the SC Bug Overlay, or choose the report folder.'; return render(); }
    if (r.report.id === st.lastId) {
      if ((r.report.rev || 1) === (st.rev || 1)) { fillPreparedTitle(); return; }
      st.rev = r.report.rev || 1; st.report.dxdiagPending = r.report.dxdiagPending; // e.g. the system-specs file just finished
      st.report.files = r.report.files; st.filesLoaded = false;
      return run();
    }
    st.rev = r.report.rev || 1;
    st.lastId = r.report.id; st.report = r.report; st.files = null; st.results = []; st.attached = 0; st.note = ''; st.newFills = 0; st.advances = 0; st.lastClick = '';
    st.files = []; st.filesLoaded = false; // files are fetched when the page actually shows an upload box
    st.titlePending = !!st.report.manualEvidence && !st.report.localOnly && !!String(st.report.title || '').trim();
    fillPreparedTitle();
    if (st.auto) run(); else render();
  }
  async function loadFolder(fileList) {
    const files = [...fileList];
    const rj = files.find((f) => /(^|[\\/])report\.json$/.test(f.webkitRelativePath || f.name));
    if (!rj) { st.note = 'That folder has no report.json.'; return render(); }
    const report = JSON.parse(await rj.text());
    st.lastId = report.id; st.report = report; st.results = []; st.attached = 0; st.note = ''; st.newFills = 0; st.advances = 0; st.lastClick = '';
    st.files = files.filter((f) => report.files.includes(f.name)); st.filesLoaded = true;
    run();
  }

  async function ensureFiles() {
    if (st.report?.localOnly) return;
    if (st.filesLoaded || !st.report) return;
    const needs = deepQueryAll('input[type=file]').some((i) => !i.disabled && !root()?.contains(i) && !i.dataset.scbugAttached);
    if (!needs) return;
    const have = new Set((st.files || []).map((f) => f.name));
    for (const name of st.report.files) {
      if (have.has(name)) continue;
      const f = await ask({ type: 'file', name });
      if (f && f.ok) st.files.push(b64ToFile(f.base64, name, f.mime));
    }
    st.filesLoaded = st.report.files.every(name => st.files.some(f => f.name === name));
  }
  function scanSummary() {
    const waiting = deepQueryAll('button,[role=button],input[type=button]').filter(visible).find((el) => ONLY_YOU.test(norm(el.textContent || el.value)));
    if (!waiting) st.acked = false; // button gone: ready to remind again if it comes back
    st.needsYou = waiting && !st.acked && !waiting.disabled ? (waiting.textContent || waiting.value).trim().slice(0, 40) : '';
    const els = fieldEls();
    return { n: els.length, m: els.filter((el) => bestRule(labelParts(el))).length };
  }
  // A description of what this page/frame looks like to the extension (labels only, never what you typed)
  function makeDump() {
    const fields = fieldEls().map((el) => {
      const parts = labelParts(el);
      return { tag: el.tagName.toLowerCase(), type: el.type || '', role: el.getAttribute('role') || '', editable: el.isContentEditable,
        inShadow: el.getRootNode() !== document, rule: (bestRule(parts) || { rule: {} }).rule.key || null, labels: parts.map((p) => `${p.w}:${p.t.slice(0, 60)}`) };
    });
    return {
      frame: IS_TOP ? 'top' : 'iframe', path: location.pathname, reportLoaded: !!st.report,
      iframes: document.querySelectorAll('iframe').length, shadowHosts: [...document.querySelectorAll('*')].filter((e) => e.shadowRoot).length,
      fieldsFound: fields.length, fields,
      allInputsIncludingHidden: deepQueryAll('input,textarea,select,[contenteditable]').length,
      buttons: deepQueryAll('button,[role=button]').filter(visible).map((b) => norm(b.textContent || b.value).slice(0, 40)).filter(Boolean).slice(0, 30),
      fileInputs: deepQueryAll('input[type=file]').map((i) => ({ accept: i.accept, multiple: i.multiple, visible: visible(i) })),
      results: st.results.map((r) => `${r.key}:${r.state}`), attempts: st.log || [],
    };
  }
  try {
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg.type === 'fill') { st.advances = 0; run(); }
      if (msg.type === 'dump-request') chrome.runtime.sendMessage({ type: 'dump-reply', dump: makeDump() });
      if (msg.type === 'dump-reply' && IS_TOP) st.dumps.push(msg.dump);
    });
  } catch {}

  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('button,[role=button],input[type=button]');
    if (b && e.isTrusted && ONLY_YOU.test(norm(b.textContent || b.value))) { st.acked = true; st.needsYou = ''; render(); }
    // Refresh even with autofill disabled, then honor the automatic Next setting.
    // Wait for the site's click handler to commit the user's selection first.
    if (b && e.isTrusted && b.matches('.c-chip-list [role=button]') && !isDisabled(b)) {
      const group = b.closest('.c-issue-form-group');
      if (!group || norm(group.querySelector('h2')?.textContent) !== 'issue category') return;
      setTimeout(async () => {
        const next = [...group.querySelectorAll('button')].find(el => norm(el.textContent) === 'next');
        if (!group.isConnected || !next || isDisabled(next)) return;
        st.categoryNext = next; st.newFills++;
        setResult('category', 'Category / area', 'selected');
        render();
        while (st.busy) await sleep(50);
        if (st.categoryNext === next) { await advance(); render(); }
      }, 0);
    }
  }, true);
  async function run() {
    if (st.busy) return;
    st.busy = true;
    try { fillAll(); await fillChoices(); await ensureFiles(); attachFiles(); st.scan = scanSummary(); render(); await advance(); } finally { st.busy = false; }
    render();
  }

  // ---- Floating panel (shadow DOM keeps the site's CSS out) ----
  function build() {
    const host = document.createElement('div'); host.id = 'scbug-root';
    host.style.cssText = 'position:fixed;left:20px;bottom:20px;z-index:2147483647;';
    const sh = host.attachShadow({ mode: 'open' });
    sh.innerHTML = `<style>
      :host{all:initial;color-scheme:dark}*{box-sizing:border-box;font-family:"Bahnschrift","Segoe UI",sans-serif}
      .p{width:360px;max-width:calc(100vw - 40px);max-height:calc(100vh - 40px);overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:#637681 #172027;background:#172027;color:#e5e9eb;border:1px solid #637681;border-radius:3px;font-size:14px;line-height:1.5}
      .h{display:flex;justify-content:space-between;align-items:center;padding:14px 16px;border-bottom:1px solid #46545e;background:#26343f;color:#e5e9eb;font-size:17px;font-weight:600}
      button{cursor:pointer;background:#273640;border:1px solid #71818c;border-radius:2px;color:#e2e9ed;padding:8px 11px;font-size:13px;line-height:1.4;font-weight:600}
      button:hover{background:#394c59}button.pri{background:#c3d2da;border-color:#d7e3e9;color:#14232c}button.pri:hover{background:#e2eaf0}
      button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid #ddb56e;outline-offset:2px}
      .h button{border-color:transparent;background:none;padding:2px 7px;font-size:15px}.h button:hover{background:#3a4a56;border-color:#71818c}
      .b{padding:16px;display:flex;flex-direction:column;gap:10px}.t{font-weight:600;color:#e5e9eb;overflow-wrap:anywhere}.n{color:#a0afb8;line-height:1.45;overflow-wrap:anywhere}
      ul{list-style:none;margin:0;padding:10px 0;border-top:1px solid #33414b;border-bottom:1px solid #33414b;display:flex;flex-direction:column;gap:6px}
      li{display:flex;gap:7px;align-items:baseline}li i{width:5px;height:5px;background:#ddb56e;flex:none}li span{overflow-wrap:anywhere;min-width:0}
      li.filled i,li.selected i{background:#9ab996}li.missing i,li.no-option i{background:#df8c83}li.has-text i{background:#a0afb8}
      li.choose-category{color:#ffb23e;font-weight:600}li.choose-category i{background:#ffb23e}
      .warn{color:#ddb56e;border-left:2px solid #ddb56e;padding-left:8px}
      .r{display:flex;gap:6px;flex-wrap:wrap}label{display:flex;gap:7px;align-items:flex-start;color:#b4c0c8;font-size:13px;line-height:1.45}input[type=checkbox]{accent-color:#b4cbd6;margin:2px 0 0;flex:none}
      .min{min-height:48px;padding:12px 18px;cursor:pointer;color:#e5e9eb;background:#26343f;border:1px solid #637681;border-radius:3px;font-weight:600;font-size:14px}
      textarea{width:100%;height:110px;resize:vertical;background:#10181e;color:#e5e9eb;border:1px solid #52616b;border-radius:2px;padding:7px;font-size:11px;line-height:1.4}
</style><div id="v"></div>`;
    document.documentElement.appendChild(host);
    sh.addEventListener('click', (e) => {
      const a = e.target.closest('[data-a]'); if (!a) return;
      const act = a.dataset.a;
      if (act === 'min') { st.min = !st.min; render(); }
      if (act === 'move') { st.panelRight = !st.panelRight; render(); }
      if (act === 'fill') { st.results = st.results.filter((r) => r.state === 'filled'); st.advances = 0; st.tries = {}; run(); try { chrome.runtime.sendMessage({ type: 'fill-frames' }); } catch {} }
      if (act === 'debug') {
        st.dumps = [makeDump()]; st.dumpText = 'Collecting…'; render();
        try { chrome.runtime.sendMessage({ type: 'dump-broadcast' }); } catch {}
        setTimeout(() => { st.dumpText = JSON.stringify(st.dumps, null, 1); st.lastHtml = null; render(); }, 1500);
      }
      if (act === 'copy') { const ta = shadow.getElementById('dump'); ta.select(); try { navigator.clipboard.writeText(ta.value); } catch { document.execCommand('copy'); } }
      if (act === 'reload') { st.lastId = null; loadLatest(); }
      if (act === 'folder') sh.getElementById('pick').click();
    });
    sh.addEventListener('change', (e) => {
      if (e.target.id === 'next') { st.nextAuto = e.target.checked; try { localStorage.setItem('scbug-next', st.nextAuto ? '1' : '0'); } catch {} }
      if (e.target.id === 'auto') { st.auto = e.target.checked; try { localStorage.setItem('scbug-auto', st.auto ? '1' : '0'); } catch {} }
      if (e.target.id === 'pick') loadFolder(e.target.files);
    });
    return sh;
  }
  let shadow = null;
  function render() {
    if (!IS_TOP) return; // only the top page shows the panel; frames just fill quietly
    if (!shadow) shadow = build();
    const v = shadow.getElementById('v');
    const put = (html) => {
      if (st.lastHtml === html) return;
      const old = v.querySelector('.p'), keep = old ? old.scrollTop : 0;
      st.lastHtml = html; v.innerHTML = html;
      const p = v.querySelector('.p'); if (!p) return;
      if (st.needsYou && st.shownNeeds !== st.needsYou) { st.shownNeeds = st.needsYou; p.scrollTop = 0; } else p.scrollTop = keep;
      if (!st.needsYou) st.shownNeeds = '';
    };
    // Stay visible until the player explicitly minimizes; keep right-side form actions clear.
    const host = root();
    // Let the site's modal own the screen; restore the full assistant when it closes.
    const modalOpen = deepQueryAll('[role=dialog]').some(visible);
    host.style.display = modalOpen ? 'none' : '';
    host.style.top = 'auto';
    host.style.bottom = '20px';
    host.style.left = st.panelRight ? 'auto' : '20px';
    host.style.right = st.panelRight ? '20px' : 'auto';
    if (st.min) { put(`<button class="min" data-a="min">SC Bug Filler · Open assistant</button>`); return; }
    const stateText = { filled: 'Filled', selected: 'user-selected', waiting: 'Not on this page yet', 'has-text': 'Already has your text', 'choose-category': 'No clear text match — choose a category', 'no-option': 'No matching option, set it yourself', missing: 'Not found' };
    const list = st.results.filter((r) => r.state !== 'waiting').map((r) => `<li class="${r.state}"><i></i><span>${r.label}: ${stateText[r.state] || r.state}${r.state === 'no-option' && st.seen && st.seen[r.key] && st.seen[r.key].length ? ` (list showed: ${st.seen[r.key].join(', ').replace(/</g, '&lt;')})` : ''}</span></li>`).join('');
    put(`<div class="p"><div class="h"><span>SC Bug Filler</span><div><button data-a="move" style="font-size:12px" title="Move panel to the other side">${st.panelRight ? 'Move left' : 'Move right'}</button><button data-a="min" aria-label="Minimize panel" title="Minimize panel">▾</button></div></div><div class="b">
      ${st.needsYou ? `<div class="n warn${st.shownNeeds !== st.needsYou ? ' flash' : ''}">Review the possible duplicates on the page, then press “${st.needsYou.replace(/</g, '&lt;')}”.</div>` : ''}
      ${st.report ? `<div class="t">${st.report.title.replace(/</g, '&lt;')}</div>
        ${st.report.dxdiagPending ? '<div class="n">System specs file is still being generated by Windows; it will be added when ready.</div>' : ''}
        ${st.scan ? `<div class="n">Found ${st.scan.n} form field(s) on this page, ${st.scan.m} recognised.</div>` : ''}
        <div class="n">Build ${st.report.build ? st.report.build.replace(/</g, '&lt;') : 'unknown'} · ${st.report.files ? st.report.files.length : 0} file(s) ready${st.attached ? ` · ${st.attached} added to form` : ''}</div>
        ${Object.keys(st.seen || {}).filter((k) => !isDone(k) && st.seen[k].length).map((k) => `<div class="n">${k} list showed: ${st.seen[k].join(', ').replace(/</g, '&lt;')}</div>`).join('')}
        ${st.report.manualEvidence ? '<div class="n warn">Prepared evidence is added automatically when you open Add evidence. Check the upload results, then choose Save evidence. Video clips stay in your report folder; this site accepts video links.</div>' : ''}
        <ul>${list || '<li><i></i><span>Open the report form to fill it in</span></li>'}</ul>
        <div class="n">${st.lastClick ? `Clicked “${st.lastClick.replace(/</g, '&lt;')}”. ` : ''}Highlighted fields will be automatically filled. Review the results before submitting.</div>`
      : `<div class="n">${st.note || 'Looking for a report…'}</div>`}
      <div class="r"><button class="pri" data-a="fill">Fill now</button><button data-a="reload">Reload</button><button data-a="folder">Choose folder…</button><button data-a="debug">Debug</button></div>
      ${st.dumpText ? `<textarea id="dump" readonly aria-label="Debug information">${st.dumpText.replace(/</g, '&lt;')}</textarea><button data-a="copy">Copy debug info</button>` : ''}
      <label><input type="checkbox" id="auto" ${st.auto ? 'checked' : ''}> Fill automatically when the form appears</label>
      <label><input type="checkbox" id="next" ${st.nextAuto ? 'checked' : ''}> Click Next / Continue for me (never Submit)</label>
      <input type="file" id="pick" webkitdirectory multiple hidden></div></div>`);
  }

  // ---- Watch the page: fill fields as the form appears (the site is a single-page app) ----
  let timer = null;
  new MutationObserver((muts) => {
    if (!st.report) return;
    // ignore our own panel and our own highlighting
    if (muts.every((m) => (root() && root().contains(m.target)) || (m.type === 'attributes' && m.target.dataset && m.target.dataset.scbug === '1'))) return;
    clearTimeout(timer); timer = setTimeout(() => { fillPreparedTitle(); render(); if (st.auto) run(); }, 700);
  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class', 'style', 'aria-hidden', 'open'] });

  render();
  loadLatest();
  setInterval(loadLatest, POLL_MS);

  if (window.__SCBUG_TEST) window.__scbug = { st, fillAll, attachFiles, run, labelParts, bestRule, loadFolder, fieldEls, fillPreparedTitle, loadLatest };
})();
