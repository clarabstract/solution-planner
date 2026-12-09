// The "what changed" view, in the browser. Plain JavaScript, no modules.
//
// The page carries its configuration in <script id="changes-data">: the
// mode ("server" for the review server, "static" for an export made with
// --diff), the chosen source, and the comparison the server or the export
// built (see diff-model.mjs). With no comparison the page is left exactly as
// it is, apart from the control that turns the view on.
//
// Every tag and diagram badge is a button: it opens, beside itself, the
// changes it stands for (comparison.explain). What was taken out of a section
// is left there as a ghost line (comparison.gone).
(function () {
  var dataEl = document.getElementById('changes-data');
  if (!dataEl) return;
  var cfg;
  try { cfg = JSON.parse(dataEl.textContent); } catch (e) { return; }
  var cmp = cfg.comparison;
  var root = document.documentElement;
  var params = new URLSearchParams(location.search);

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'cls') n.className = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (k) { if (k != null) n.appendChild(typeof k === 'string' ? document.createTextNode(k) : k); });
    return n;
  }
  var SYMBOL = { added: '+', changed: '~', removed: '−' };
  var NOUN = { field: 'field', component: 'component', requirement: 'requirement', connection: 'connection', constraint: 'constraint', 'no-go': 'no-go', note: 'note', story: 'story' };
  // `why` names the entries of comparison.explain that the tag stands for.
  function tag(change, why, cls) {
    return el('button', { type: 'button', cls: 'chg-tag chg-tag-' + change + (cls ? ' ' + cls : ''), title: 'What changed?', 'aria-expanded': 'false', 'aria-label': change + ': what changed?', 'data-chg-why': why }, [SYMBOL[change] + ' ' + change]);
  }
  var esc = function (s) { return (window.CSS && CSS.escape) ? CSS.escape(s) : String(s).replace(/["\\]/g, '\\$&'); };

  // ---- Styles ---------------------------------------------------------------
  var style = el('style');
  style.textContent = [
    ':root { --chg-add: #1d6b35; --chg-mod: #7a4d00; --chg-del: #a3261e; --chg-add-bg: #e3f3e7; --chg-del-bg: #fbe5e3; }',
    '@media (prefers-color-scheme: dark) { :root { --chg-add: #74d08f; --chg-mod: #f0c060; --chg-del: #ff8f85; --chg-add-bg: #17331f; --chg-del-bg: #3a1a18; } }',
    '.chg-ctl { border: 1px solid var(--rule); border-radius: 6px; padding: 0.4rem 0.5rem; margin-bottom: 0.8rem; font-size: 0.8rem; display: flex; flex-wrap: wrap; gap: 0.35rem; align-items: center; }',
    '.chg-ctl label { font-weight: 600; }',
    '.chg-ctl select, .chg-ctl input, .chg-ctl button { font: inherit; color: var(--fg); background: var(--surface); border: 1px solid var(--rule); border-radius: 3px; padding: 0.2rem 0.35rem; max-width: 100%; }',
    '.chg-ctl select { flex: 1 1 8rem; min-width: 0; }',
    '.chg-ctl input { flex: 1 1 7rem; min-width: 0; font-family: var(--mono); }',
    '.chg-ctl button[aria-pressed="true"] { background: var(--accent); border-color: var(--accent); color: var(--bg); }',
    '.chg-ctl .chg-note { flex-basis: 100%; color: var(--muted); margin: 0; }',
    '.chg-strip { margin: 1rem 0 0.4rem; padding: 0.6rem 0.9rem; border: 2px solid var(--fg); background: var(--surface); }',
    '.chg-strip h2 { position: static; height: auto; line-height: 1.25; border: 0; font-size: 1.05rem; margin: 0 0 0.2rem; white-space: normal; }',
    // what was compared and the tallies: a small footnote under the list, not a headline
    '.chg-strip .chg-meta { color: var(--muted); font-size: 0.78rem; line-height: 1.35; margin: 0.6rem 0 0; }',
    '.chg-strip h3 { font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); margin: 0.7rem 0 0.2rem; }',
    '.chg-strip ul { list-style: none; margin: 0; padding: 0; }',
    '.chg-strip li { margin: 0.25rem 0; overflow-wrap: anywhere; }',
    '.chg-strip .chg-sum { color: var(--muted); font-size: 0.9rem; }',
    '.chg-strip .chg-problem { color: var(--chg-del); }',
    '.chg-strip details > summary { cursor: pointer; color: var(--accent); font-size: 0.88rem; }',
    '.chg-strip .chg-type { display: inline-block; font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); border: 1px solid var(--rule); padding: 0.1rem 0.3rem; margin-right: 0.3rem; }',
    '.chg-tag { display: inline-block; font: 700 0.7rem/1 var(--sans); letter-spacing: 0.03em; padding: 0.2rem 0.35rem; margin: 0 0.3rem; border: 1.5px solid; border-radius: 2px; vertical-align: middle; background: var(--surface); white-space: nowrap; }',
    'button.chg-tag { cursor: pointer; position: relative; text-transform: none; }',
    'button.chg-tag[aria-expanded="true"] { background: var(--accent-tint); }',
    '.chg-pop { position: fixed; z-index: 60; box-sizing: border-box; width: max-content; max-width: min(30rem, calc(100vw - 16px)); overflow: auto; background: var(--surface); color: var(--fg); border: 1px solid var(--accent); border-radius: 4px; box-shadow: 0 4px 18px rgba(0, 0, 0, 0.28); padding: 0.4rem 0.7rem; font: 400 0.88rem/1.45 var(--sans); text-align: left; white-space: normal; overflow-wrap: anywhere; }',
    '.chg-pop[hidden] { display: none; }',
    '.chg-pop ul { margin: 0.1rem 0; padding-left: 1.1rem; }',
    '.chg-pop > ul { padding-left: 0.9rem; }',
    '.chg-gone { margin: 0.3rem 0; font-size: 0.85rem; color: var(--chg-del); max-width: 68ch; }',
    '.chg-gone > summary { cursor: pointer; border: 1.5px dotted; border-radius: 2px; padding: 0.15rem 0.5rem; overflow-wrap: anywhere; }',
    '.chg-gone > div { color: var(--fg); border-left: 2px dotted var(--rule); padding-left: 0.6rem; margin: 0.2rem 0 0 0.4rem; overflow-wrap: anywhere; }',
    '.chg-gone > div p { margin: 0.25rem 0; }',
    '.chg-gone.chg-gone-settled { color: var(--muted); }',
    '.chg-gone.chg-gone-settled > summary { border: 0; padding-left: 0; }',
    '.chg-strip .chg-settled { margin-top: 0.5rem; }',
    '.chg-strip details.chg-settled > summary { color: var(--muted); }',
    '.chg-strip .chg-settled li { color: var(--muted); font-size: 0.88rem; }',
    '.chg-tag-added { color: var(--chg-add); border-style: solid; }',
    '.chg-tag-changed { color: var(--chg-mod); border-style: dashed; }',
    '.chg-tag-removed { color: var(--chg-del); border-style: dotted; }',
    '.chg.chg-added { outline: 2px solid var(--chg-add); outline-offset: 2px; }',
    '.chg.chg-changed { outline: 2px dashed var(--chg-mod); outline-offset: 2px; }',
    '.chg.chg-removed { outline: 2px dotted var(--chg-del); outline-offset: 2px; opacity: 0.8; }',
    '.chg-ghost .purpose, .chg-ghost .statement { text-decoration: line-through; text-decoration-thickness: 1px; }',
    '.block.chg-block-added, .block.chg-block-changed { border-left: 3px solid var(--chg-mod); padding-left: 0.6rem; }',
    '.block.chg-block-added { border-left-color: var(--chg-add); border-left-style: solid; }',
    '.block.chg-block-changed { border-left-style: dashed; }',
    '.chg-box { margin: 0.3rem 0; font-size: 0.88rem; }',
    '.chg-box > summary { cursor: pointer; color: var(--chg-mod); }',
    '.chg-box .chg-f { margin: 0.35rem 0; }',
    '.chg-box .chg-f > b { font-weight: 600; margin-right: 0.3rem; }',
    'ins.chg-ins { text-decoration: underline; text-decoration-thickness: 2px; background: var(--chg-add-bg); color: inherit; }',
    'del.chg-del { text-decoration: line-through; background: var(--chg-del-bg); color: inherit; }',
    '.chg-lines { list-style: none; margin: 0.2rem 0; padding: 0; font-family: var(--mono); font-size: 0.82rem; }',
    '.chg-lines li { white-space: pre-wrap; overflow-wrap: anywhere; padding-left: 1.2em; text-indent: -1.2em; }',
    '.chg-lines .op-add { background: var(--chg-add-bg); }',
    '.chg-lines .op-del { background: var(--chg-del-bg); text-decoration: line-through; }',
    '.chg-lines .op-same { color: var(--muted); }',
    '.chg-unchanged { margin: 0.4rem 0; }',
    '.chg-unchanged > summary { cursor: pointer; color: var(--muted); font-size: 0.88rem; }',
    '.chg-case { border-left: 2px solid var(--rule); padding-left: 0.5rem; margin: 0.35rem 0; }',
    'svg .chg-badge { cursor: pointer; }',
    'svg .chg-badge .chg-hit { fill: transparent; stroke: none; }',
    'svg .chg-badge:focus-visible rect:not(.chg-hit) { stroke: var(--accent); stroke-width: 3; }',
    'svg .chg-badge rect { stroke-width: 1.5; fill: var(--surface); }',
    'svg .chg-badge text { font: 700 12px var(--sans); }',
    'svg .chg-badge-added rect { stroke: var(--chg-add); } svg .chg-badge-added text { fill: var(--chg-add); }',
    'svg .chg-badge-changed rect { stroke: var(--chg-mod); stroke-dasharray: 3 2; } svg .chg-badge-changed text { fill: var(--chg-mod); }',
    'svg .chg-badge-removed rect { stroke: var(--chg-del); stroke-dasharray: 1.5 1.5; } svg .chg-badge-removed text { fill: var(--chg-del); }',
    // an outline round an arrow is its bounding box, which reads as a frame: arrows carry their own marks
    'svg g.edge.chg { outline: none; }',
    // with the view off (the static export's toggle) the diagrams draw as usual
    'html:not(.chg-off) svg .box.chg-removed { opacity: 0.6; }',
    'html:not(.chg-off) svg .box.chg-removed .shape { stroke-dasharray: 5 4; fill: none; }',
    'html:not(.chg-off) svg .edge.chg-removed path { stroke-dasharray: 5 4; } html:not(.chg-off) svg .edge.chg-removed { opacity: 0.65; }',
    'html:not(.chg-off) svg .edge.chg-added path { stroke-width: 3; }',
    'html:not(.chg-off) svg .edge.chg-changed path { stroke-dasharray: 9 3 2 3; }',
    'html.chg-off .chg-strip, html.chg-off .chg-tag, html.chg-off .chg-box, html.chg-off .chg-ghost, html.chg-off .chg-badge, html.chg-off .chg-gone, html.chg-off .chg-pop, html.chg-off .diagram.chg-ghostmap { display: none !important; }',
    'html.chg-off .chg { outline: none; opacity: 1; }',
    'html:not(.chg-off) .diagram.chg-replaced, html:not(.chg-off) .chg-replaced-hint { display: none; }',
    'html.chg-off .block.chg-block-added, html.chg-off .block.chg-block-changed { border-left: 0; padding-left: 0; }',
    // changed only: everything without a change folds away
    'html.chg-only:not(.chg-off) main section.story:not(.chg-has), html.chg-only:not(.chg-off) main .block:not(.chg-has):not(.chg-block-added):not(.chg-block-changed),',
    'html.chg-only:not(.chg-off) main .card:not(.chg):not(.chg-has), html.chg-only:not(.chg-off) main article.req:not(.chg):not(.chg-has), html.chg-only:not(.chg-off) main ul.plain > li:not(.chg),',
    'html.chg-only:not(.chg-off) main .req-list > li:not(.chg), html.chg-only:not(.chg-off) main aside.note:not(.chg), html.chg-only:not(.chg-off) main .part:not(.chg-has),',
    'html.chg-only:not(.chg-off) main .group:not(.chg-has), html.chg-only:not(.chg-off) main section.checks, html.chg-only:not(.chg-off) main .marker:not(.chg-has) { display: none; }',
    // the "look at these first" list of unchanged things, and folds with nothing changed inside
    'html.chg-only:not(.chg-off) .top > .first, html.chg-only:not(.chg-off) main details[data-fold]:not(.chg-has), html.chg-only:not(.chg-off) .chg-gone-settled { display: none; }',
    '@media (pointer: coarse), (max-width: 700px) {',
    '  .chg-ctl select, .chg-ctl input, .chg-ctl button { min-height: 44px; font-size: 16px; }',
    // a summary keeps its disclosure triangle: padding, not flex, makes it a big enough target
    '  .chg-strip details > summary, .chg-box > summary, .chg-gone > summary { min-height: 44px; box-sizing: border-box; padding: 0.6rem 0; font-size: 16px; }',
    '  .chg-gone:not(.chg-gone-settled) > summary { padding-left: 0.5rem; padding-right: 0.5rem; }',
    // a bigger place to tap than the tag looks
    '  button.chg-tag::after { content: ""; position: absolute; inset: -0.7rem -0.35rem; }',
    '}',
  ].join('\n');
  document.head.appendChild(style);

  // ---- The control ------------------------------------------------------------

  function go(source, only) {
    var u = new URL(location.href);
    if (source) u.searchParams.set('changes', source); else u.searchParams.delete('changes');
    if (only) u.searchParams.set('only', '1'); else u.searchParams.delete('only');
    if (window.reviewPage) { window.reviewPage.savePlace(); if (window.reviewPage.keepMenu) window.reviewPage.keepMenu(); }
    location.assign(u.toString());
  }

  var onlyBtn = null;
  function setOnly(on) {
    root.classList.toggle('chg-only', on);
    if (onlyBtn) onlyBtn.setAttribute('aria-pressed', String(on));
    var u = new URL(location.href);
    if (on) u.searchParams.set('only', '1'); else u.searchParams.delete('only');
    try { history.replaceState(history.state, '', u.toString()); } catch (e) {}
    openFolds();
  }

  function control() {
    var box = el('div', { cls: 'chg-ctl', role: 'group', 'aria-label': 'Changes' });
    var sel = el('select', { id: 'chg-source' });
    box.appendChild(el('label', { for: 'chg-source', text: 'Changes' }));
    box.appendChild(sel);
    sel.appendChild(el('option', { value: '', text: 'Off' }));
    var note = el('p', { cls: 'chg-note', 'aria-live': 'polite' });
    if (cfg.mode === 'static') {
      // the export holds one comparison: the choice is on or off
      if (cmp || cfg.error) sel.appendChild(el('option', { value: cfg.source, text: (cmp && cmp.source && cmp.source.label) || cfg.source }));
      sel.value = cfg.source || '';
      sel.addEventListener('change', function () {
        root.classList.toggle('chg-off', !sel.value);
        if (onlyBtn) onlyBtn.hidden = !sel.value;
      });
    } else {
      var custom = el('input', { type: 'text', id: 'chg-custom', placeholder: 'ref or a..b', 'aria-label': 'Compare with a commit or range', autocomplete: 'off', spellcheck: 'false' });
      var show = el('button', { type: 'button', text: 'Compare' });
      var submit = function () {
        var v = custom.value.trim();
        if (!v) { note.textContent = 'Type a commit, a branch, or a range such as HEAD~3..HEAD.'; return; }
        go(v.indexOf('git:') === 0 ? v : 'git:' + v, false);
      };
      show.addEventListener('click', submit);
      custom.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); submit(); } });
      sel.addEventListener('change', function () { go(sel.value, false); });
      var token = params.get('token') || '';
      fetch('/api/changes/sources', { headers: { 'X-Review-Token': token } }).then(function (r) { return r.json(); }).then(function (s) {
        (s.sources || []).forEach(function (src, i) {
          sel.appendChild(el('option', { value: src.id, text: src.label + (i === 0 ? ' (default)' : ''), title: src.detail || '' }));
        });
        if (cfg.source && !(s.sources || []).some(function (x) { return x.id === cfg.source; })) sel.appendChild(el('option', { value: cfg.source, text: cfg.source }));
        sel.value = cfg.source || '';
        if (s.custom) { box.appendChild(custom); box.appendChild(show); if (cfg.source && cfg.source.indexOf('git:') === 0) custom.value = cfg.source.slice(4); }
        if (!(s.sources || []).length) note.textContent = s.note || 'Nothing to compare with.';
        if (!(s.sources || []).length && !s.custom) sel.disabled = true;
      }, function () { note.textContent = 'Could not list what to compare with.'; });
    }
    if (cmp) {
      onlyBtn = el('button', { type: 'button', 'aria-pressed': 'false', text: 'Changed only' });
      onlyBtn.addEventListener('click', function () { setOnly(!root.classList.contains('chg-only')); });
      box.appendChild(onlyBtn);
    }
    box.appendChild(note);
    var view = document.querySelector('.view-ctl');
    if (view) view.insertAdjacentElement('afterend', box);
    else { var top = document.querySelector('.top'); if (top) top.appendChild(box); }
  }

  // ---- Rendering a change ------------------------------------------------------------

  function words(list) {
    var p = el('span', { cls: 'chg-words' });
    (list || []).forEach(function (w, i) {
      if (i) p.appendChild(document.createTextNode(' '));
      p.appendChild(w[0] === '+' ? el('ins', { cls: 'chg-ins', text: w[1] }) : w[0] === '-' ? el('del', { cls: 'chg-del', text: w[1] }) : document.createTextNode(w[1]));
    });
    return p;
  }
  function lines(list, all) {
    var ul = el('ul', { cls: 'chg-lines' });
    (list || []).forEach(function (l) {
      if (!all && l[0] === '=') return;
      var text = Array.isArray(l[1]) ? '| ' + l[1].join(' | ') + ' |' : l[1];
      ul.appendChild(el('li', { cls: l[0] === '+' ? 'op-add' : l[0] === '-' ? 'op-del' : 'op-same' }, [(l[0] === '=' ? '  ' : (l[0] === '+' ? '+ ' : '− ')) + text]));
    });
    return ul;
  }
  function fieldHtml(f, row) {
    var d = el('div', { cls: 'chg-f' }, [el('b', { text: f.label })]);
    if (f.kind === 'flags') d.appendChild(el('ul', {}, f.lines.map(function (l) { return el('li', { text: l }); })));
    else if (f.kind === 'text') d.appendChild(words(f.words));
    else if (f.kind === 'list') {
      if (f.reordered) d.appendChild(document.createTextNode('reordered'));
      var ops = [];
      (f.added || []).forEach(function (x) { ops.push(['+', x]); });
      (f.removed || []).forEach(function (x) { ops.push(['-', x]); });
      if (ops.length) d.appendChild(lines(ops));
    } else if (f.kind === 'value') d.appendChild(document.createTextNode(f.reordered ? 'reordered' : (f.old || 'none') + ' → ' + (f.new || 'none')));
    else if (f.kind === 'cases') {
      var m = f.matched || {};
      d.appendChild(document.createTextNode('Cases matched ' + (m.title || 0) + ' by title, ' + (m.content || 0) + ' by content.' + (f.reordered ? ' Reordered.' : '')));
      if (f.background) d.appendChild(el('div', { cls: 'chg-case' }, [el('p', { text: 'Background' }), lines(f.background)]));
      (f.cases || []).forEach(function (c, i) {
        var box = el('div', { cls: 'chg-case' }, [el('p', {}, [tag(c.change, 'case:' + row.key + ':' + i), c.label, c.oldLabel ? ' (was ' + c.oldLabel + ')' : '', c.matchedBy ? ' · matched by ' + c.matchedBy : ''])]);
        if (c.description) box.appendChild(words(c.description));
        if (c.steps) box.appendChild(lines(c.steps, c.change === 'changed'));
        (c.tables || []).forEach(function (t) { box.appendChild(el('p', { text: t.label })); box.appendChild(lines(t.rows, true)); });
        d.appendChild(box);
      });
    }
    return d;
  }
  function changeBox(row) {
    if (!row || row.change !== 'changed' || !row.fields.length) return null;
    var d = el('details', { cls: 'chg-box' }, [el('summary', { text: 'What changed: ' + row.summary })]);
    row.fields.forEach(function (f) { d.appendChild(fieldHtml(f, row)); });
    return d;
  }

  // ---- What a tag stands for -------------------------------------------------------------

  var explain = (cmp && cmp.explain) || {};
  function entryList(entries) {
    return el('ul', {}, entries.map(function (e) {
      var li = el('li', {}, [e.t]);
      if (e.words) { li.appendChild(document.createTextNode(': ')); li.appendChild(words(e.words)); }
      if (e.sub && e.sub.length) li.appendChild(entryList(e.sub));
      return li;
    }));
  }
  var why = null; // the one popover, made on first use
  var whyFor = null;
  function closeWhy(refocus) {
    if (!whyFor) return;
    var t = whyFor;
    whyFor = null;
    why.hidden = true;
    t.setAttribute('aria-expanded', 'false');
    if (refocus && t.focus) t.focus({ preventScroll: true });
  }
  // under the tag, or above it where there's more room
  function placeWhy() {
    var r = whyFor.getBoundingClientRect();
    if (!whyFor.isConnected || (!r.width && !r.height)) return closeWhy(false);
    var vw = document.documentElement.clientWidth;
    var vh = window.innerHeight;
    why.style.maxHeight = '';
    why.style.left = '0px';
    why.style.top = '0px';
    var below = vh - r.bottom - 12;
    var above = r.top - 12;
    var h = why.offsetHeight;
    var under = h <= below || below >= above;
    why.style.maxHeight = Math.max(80, under ? below : above) + 'px';
    why.style.left = Math.max(8, Math.min(r.left, vw - why.offsetWidth - 8)) + 'px';
    why.style.top = (under ? r.bottom + 4 : Math.max(8, r.top - why.offsetHeight - 4)) + 'px';
  }
  function openWhy(t) {
    if (!why) {
      why = el('div', { cls: 'chg-pop', id: 'chg-pop', role: 'region', 'aria-label': 'What changed', tabindex: '-1' });
      document.body.appendChild(why);
    }
    closeWhy(false);
    var entries = [];
    t.getAttribute('data-chg-why').split(' ').forEach(function (key) { entries = entries.concat(explain[key] || []); });
    why.textContent = '';
    why.appendChild(entryList(entries.length ? entries : [{ t: 'No detail was recorded for this.' }]));
    why.hidden = false;
    whyFor = t;
    t.setAttribute('aria-expanded', 'true');
    // a preview under way would cover it
    var peek = document.querySelector('.note-pop');
    if (peek && !peek.contains(t)) peek.hidden = true;
    placeWhy();
  }
  function toggleWhy(t) { if (whyFor === t) closeWhy(false); else openWhy(t); }
  var whyTarget = function (e) { return e.target.closest ? e.target.closest('[data-chg-why]') : null; };
  // On window, capturing: a tag may sit in a link, a summary or a diagram,
  // none of which should also act on the click.
  window.addEventListener('click', function (e) {
    var t = whyTarget(e);
    if (t) {
      e.preventDefault();
      e.stopImmediatePropagation();
      toggleWhy(t);
    } else if (whyFor && !why.contains(e.target)) closeWhy(false);
  }, true);
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && whyFor) {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeWhy(true);
      return;
    }
    // a diagram badge is not a button element, so it needs its keys
    var t = whyTarget(e);
    if (t && t.tagName.toLowerCase() === 'g' && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      toggleWhy(t);
    }
    // Tab leaving the tag leaves its list behind
    else if (e.key === 'Tab' && whyFor) closeWhy(false);
  }, true);
  window.addEventListener('scroll', function (e) { if (whyFor && !why.contains(e.target)) placeWhy(); }, { capture: true, passive: true });
  window.addEventListener('resize', function () { if (whyFor) placeWhy(); });

  // ---- Marking items wherever they appear ---------------------------------------------

  var byAnchor = {};
  function mark(node, change, anchor, row, place) {
    if (!node || node.classList.contains('chg')) return;
    node.classList.add('chg', 'chg-' + change);
    var t = tag(change, anchor);
    var box = changeBox(row);
    if (place === 'after-head') {
      var head = node.querySelector(':scope > header, :scope > h4, :scope > .note-head, :scope > .ent-head, :scope > .statement');
      if (head) { head.appendChild(t); if (box) head.insertAdjacentElement('afterend', box); return; }
    }
    node.insertBefore(t, node.firstChild);
    if (box) node.appendChild(box);
  }
  // Where a badge goes: a flow step's beside its number, an arrow's on the
  // middle of its line, a box's in its bottom left corner.
  function badgeAt(node) {
    var no = node.querySelector(':scope > text.step-no');
    if (no) {
      var nx = parseFloat(no.getAttribute('x')) || 0;
      var ny = parseFloat(no.getAttribute('y')) || 0;
      return { x: nx + 7 * no.textContent.length + 4, y: ny - 12 };
    }
    var line = node.classList.contains('edge') && node.querySelector(':scope > path');
    if (line && line.getTotalLength) {
      try {
        var p = line.getPointAtLength(line.getTotalLength() / 2);
        return { x: p.x - 8, y: p.y - 8 };
      } catch (e) { /* fall through to the box */ }
    }
    var shape = node.querySelector('rect, path');
    if (!shape || !shape.getBBox) return null;
    try {
      var bb = shape.getBBox();
      return { x: bb.x + 2, y: bb.y + bb.height - 10 };
    } catch (e) { return null; }
  }
  // The badge goes at the end of the drawing, over everything and outside the
  // box's link, so it is a control of its own.
  function svgBadge(node, change, key) {
    var at = badgeAt(node);
    var svg = node.ownerSVGElement;
    if (!at || !svg) return null;
    var ns = 'http://www.w3.org/2000/svg';
    var part = function (name, attrs) {
      var n = document.createElementNS(ns, name);
      Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
      return n;
    };
    var g = part('g', { 'class': 'chg-badge chg-badge-' + change, tabindex: '0', role: 'button', 'aria-expanded': 'false', 'aria-label': change + ': what changed?', 'data-chg-why': key });
    var x = at.x;
    var y = at.y;
    var tx = part('text', { x: x + 8, y: y + 12, 'text-anchor': 'middle' });
    tx.textContent = SYMBOL[change];
    var title = part('title', {});
    title.textContent = change + ': what changed?';
    g.appendChild(title);
    g.appendChild(part('rect', { 'class': 'chg-hit', x: x - 6, y: y - 6, width: 28, height: 28 }));
    g.appendChild(part('rect', { x: x, y: y, width: 16, height: 16, rx: 3 }));
    g.appendChild(tx);
    svg.appendChild(g);
    svg.setAttribute('role', 'group'); // an image's insides can't be reached
    return g;
  }
  function markSvg(node, change, key) {
    if (!node) return;
    if (node.classList.contains('chg')) {
      // one arrow can stand for several connections: its badge says all of them
      var g = node.chgBadge;
      if (g && g.getAttribute('data-chg-why').split(' ').indexOf(key) < 0) g.setAttribute('data-chg-why', g.getAttribute('data-chg-why') + ' ' + key);
      return;
    }
    node.classList.add('chg', 'chg-' + change);
    node.chgBadge = svgBadge(node, change, key);
  }

  function markAll() {
    var items = cmp.items || {};
    Object.keys(items).forEach(function (anchor) {
      var change = items[anchor];
      var i = anchor.indexOf(':');
      var type = anchor.slice(0, i);
      var key = anchor.slice(i + 1);
      var row = byAnchor[anchor];
      var href = '#' + (type === 'note' ? '' : type + '-') + key;
      var q = function (sel) { return [].slice.call(document.querySelectorAll(sel)); };
      if (type === 'component') {
        q('article.card').forEach(function (c) {
          if (c.id === 'component-' + key || c.querySelector(':scope > header a[href="' + esc(href) + '"]')) mark(c, change, anchor, row, 'after-head');
        });
        q('svg a.box[href="' + esc(href) + '"]').forEach(function (b) { markSvg(b, change, anchor); });
        q('ol.order .comps a[href="' + esc(href) + '"]').forEach(function (a) { a.parentNode.insertBefore(tag(change, anchor), a.nextSibling); a.classList.add('chg-has'); });
      } else if (type === 'requirement') {
        q('article.req').forEach(function (a) {
          if (a.id === 'requirement-' + key || a.querySelector(':scope > h4 a[href="' + esc(href) + '"]')) mark(a, change, anchor, row, 'after-head');
        });
        q('.req-list > li').forEach(function (li) { if (li.querySelector(':scope > .statement a[href="' + esc(href) + '"]')) mark(li, change, anchor, row, 'after-head'); });
      } else if (type === 'connection') {
        var li = document.getElementById('connection-' + key);
        if (li) mark(li, change, anchor, row);
        q('.links li').forEach(function (l) { if (l.querySelector('a.conn[href="' + esc(href) + '"]')) mark(l, change, anchor, null); });
        q('svg.map g.edge').forEach(function (g) {
          var t = g.querySelector('title');
          var keys = t ? t.textContent.split(': ')[0].split(', ') : [];
          if (keys.indexOf(key) >= 0) markSvg(g, change, anchor);
        });
      } else if (type === 'constraint' || type === 'no-go') {
        q('ul.plain > li').forEach(function (l) {
          if (l.id === type + '-' + key || l.querySelector(':scope > .ent-head a[href="' + esc(href) + '"], :scope > a[href="' + esc(href) + '"]')) mark(l, change, anchor, row);
        });
      } else if (type === 'note') {
        q('aside.note[data-note="' + esc(key) + '"]').forEach(function (a) {
          if (a.closest('.chg-strip')) return;
          mark(a, change, anchor, row, 'after-head');
        });
      } else if (type === 'field') {
        var label = { problem: 'Problem', budget: 'Budget', stakes: 'Stakes' }[key];
        q('dl.facts > dt').forEach(function (dt) {
          if (dt.textContent.trim() === label && dt.nextElementSibling) mark(dt.nextElementSibling, change, anchor, row);
        });
      }
    });
    // story blocks and sections
    Object.keys(cmp.blocks || {}).forEach(function (id) {
      var b = document.getElementById(id);
      var m = cmp.blocks[id];
      if (!b) return;
      if (m.change === 'added' || m.change === 'changed') {
        b.classList.add('chg-block-' + m.change);
        b.insertBefore(tag(m.change, 'block:' + id, 'chg-block-tag'), b.firstChild);
      }
      b.classList.add('chg-has');
      (m.stepsAdded || []).forEach(function (n) {
        var e = b.querySelectorAll('svg.flow g.edge')[n];
        // a reworded step is the same step, changed
        var key = 'step:' + id + ':' + n;
        if (e) markSvg(e, explain[key] && explain[key][0].words ? 'changed' : 'added', key);
      });
    });
    Object.keys(cmp.sections || {}).forEach(function (id) {
      var s = document.getElementById(id);
      if (!s) return;
      var h = s.querySelector(':scope > h2');
      // before the title: a pinned heading cuts a long one off at the end
      if (h) h.insertBefore(tag(cmp.sections[id], 'section:' + id), h.firstChild);
      s.classList.add('chg-has');
    });
    goneLines();
    // whatever holds a change keeps it in the "changed only" view
    // except that a changed connection or requirement listed in an unchanged
    // component's body doesn't keep that component: it has its own entry, and
    // whether a story card's body is filled in yet would decide otherwise
    [].forEach.call(document.querySelectorAll('.chg, .chg-has, .chg-gone:not(.chg-gone-settled)'), function (n) {
      var body = n.parentElement && n.parentElement.closest('.card-body, .req-body');
      for (var p = n.parentElement; p; p = p.parentElement) {
        if (body && !body.contains(p)) break; // up to the edge of the body, not past it
        if (p.matches && p.matches('section.story, .block, .part, .group, .card, article.req, .marker, .placed-notes, details[data-fold]')) p.classList.add('chg-has');
      }
    });
  }

  // ---- Removed things stay visible ------------------------------------------------------

  // A line where each thing was taken out of a section, opening to what it
  // said; settled notes are one quiet line.
  function goneLines() {
    Object.keys(cmp.gone || {}).forEach(function (id) {
      var section = document.getElementById(id);
      if (!section) return;
      var last = {}; // the line last put after each place, to keep their order
      cmp.gone[id].forEach(function (g) {
        var line = el('details', { cls: 'chg-gone' + (g.settled ? ' chg-gone-settled' : '') }, [
          el('summary', { text: (g.settled ? '' : '− ') + g.label }),
          el('div', {}, g.full.map(function (t) { return el('p', { text: t }); })),
        ]);
        var at = g.after || '';
        var prev = last[at] || (at && (document.getElementById(at + '-notes') || document.getElementById(at))) || section.querySelector(':scope > .text') || section.querySelector(':scope > h2');
        if (prev) prev.insertAdjacentElement('afterend', line);
        else section.appendChild(line);
        last[at] = line;
      });
    });
  }

  function ghostTemplate(id, kids) {
    if (document.getElementById(id)) return;
    var t = document.createElement('template');
    t.id = id;
    var d = el('div', { cls: 'peek' }, kids);
    t.content.appendChild(d);
    document.body.appendChild(t);
  }
  function listUl(label, items) {
    if (!items || !items.length) return null;
    return el('div', { cls: 'field' }, [el('h5', { text: label }), el('ul', {}, items.map(function (x) { return el('li', { text: x }); }))]);
  }
  function ghosts() {
    var g = cmp.ghosts || {};
    var part = function (id) { var h = document.getElementById(id); return h && h.closest('.part'); };
    (g.component || []).forEach(function (c) {
      var p = part('reference-components');
      if (!p || document.getElementById('component-' + c.key)) return;
      var cards = p.querySelector('.cards') || p.appendChild(el('div', { cls: 'cards' }));
      cards.appendChild(el('article', { cls: 'card chg-ghost action-' + c.action, id: 'component-' + c.key }, [
        el('header', {}, [el('h4', {}, [el('code', { text: c.key })]), el('span', { cls: 'tag', text: c.kind }), el('span', { cls: 'tag tag-action', text: c.action })]),
        el('p', { cls: 'purpose', text: c.purpose }),
        el('div', { cls: 'cols' }, [listUl('Owned', c.owns), listUl('Did not', c['does-not'])]),
      ]));
      ghostTemplate('peek-component-' + c.key, [el('p', { cls: 'peek-head' }, [el('code', { text: c.key }), tag('removed', 'component:' + c.key)]), el('p', { cls: 'purpose', text: c.purpose })]);
    });
    (g.requirement || []).forEach(function (r) {
      var p = part('reference-requirements');
      if (!p || document.getElementById('requirement-' + r.key)) return;
      var grp = p.querySelector('.chg-ghost-group');
      if (!grp) { grp = el('section', { cls: 'group chg-ghost-group' }, [el('h4', { text: 'Removed' })]); p.appendChild(grp); }
      grp.appendChild(el('article', { cls: 'req chg-ghost', id: 'requirement-' + r.key }, [
        el('h4', { cls: 'req-key' }, [el('code', { text: r.key })]),
        el('p', { cls: 'statement', text: r.statement }),
        el('p', { cls: 'owners', text: 'Owners were: ' + (r.owners.join(', ') || 'none') + ' · ' + r.cases + ' case' + (r.cases === 1 ? '' : 's') }),
      ]));
      ghostTemplate('peek-requirement-' + r.key, [el('p', { cls: 'peek-head' }, [el('code', { text: r.key }), tag('removed', 'requirement:' + r.key)]), el('p', { cls: 'statement', text: r.statement })]);
    });
    var rowsInto = function (partId, kind, list, render) {
      var p = part(partId);
      if (!p) return;
      var ul = p.querySelector('ul.plain') || p.appendChild(el('ul', { cls: 'plain' }));
      (list || []).forEach(function (x) {
        if (document.getElementById(kind + '-' + x.key)) return;
        ul.appendChild(el('li', { cls: 'chg-ghost', id: kind + '-' + x.key }, render(x)));
        ghostTemplate('peek-' + kind + '-' + x.key, [el('p', { cls: 'peek-head' }, [el('code', { text: x.key }), tag('removed', kind + ':' + x.key)])].concat(render(x).slice(1)));
      });
    };
    rowsInto('reference-connections', 'connection', g.connection, function (c) { return [el('code', { text: c.key }), ': ' + c.from + ' to ' + c.to + '; used ' + (c.uses.join('; ') || 'nothing')]; });
    rowsInto('reference-constraints', 'constraint', g.constraint, function (c) { return [el('code', { text: c.key }), ' ', el('span', { cls: 'statement', text: c.statement })]; });
    rowsInto('reference-no-gos', 'no-go', g['no-go'], function (c) { return [el('code', { text: c.key }), ' ', el('span', { cls: 'statement', text: c.statement })]; });
    (g.note || []).forEach(function (n) {
      ghostTemplate('peek-chg-note-' + n.key, [el('p', { cls: 'peek-head' }, [el('strong', { text: n.kind }), ' ', tag('removed', 'note:' + n.key), n.on ? ' on ' + n.on : '']), el('p', { text: n.text })]);
    });
    // maps that would have shown a removed box or arrow, drawn again with them in
    Object.keys(cmp.maps || {}).forEach(function (id) {
      var b = document.getElementById(id);
      var d = b && b.querySelector(':scope > .diagram');
      if (!d) return;
      var copy = el('div', { cls: 'diagram chg-ghostmap' });
      copy.innerHTML = cmp.maps[id]; // drawn and escaped by the server
      d.classList.add('chg-replaced');
      d.insertAdjacentElement('afterend', copy);
    });
  }

  // ---- The strip ------------------------------------------------------------------------

  function strip() {
    var s = el('section', { cls: 'chg-strip', id: 'changes', 'aria-label': 'What changed' });
    s.appendChild(el('h2', { text: 'What changed' }));
    if (!cmp) {
      s.appendChild(el('p', { cls: 'chg-problem', text: 'Can’t compare: ' + (cfg.error || 'unknown problem') }));
      return s;
    }
    var src = cmp.source || {};
    var label = String(src.label || cfg.source || '');
    var pair = src.oldLabel ? src.oldLabel + ' → ' + src.newLabel : '';
    // say what was compared once: "Uncommitted changes (HEAD → working tree)" and
    // "517e538 → Working tree" become "Uncommitted changes · 517e538 → Working tree";
    // a label without a range in brackets ("Drafts against approved files") is enough alone,
    // and a typed ref is labelled by the pair already
    var bracketed = /\s*\([^()]*→[^()]*\)\s*$/.test(label);
    var srcText = bracketed && pair ? label.replace(/\s*\([^()]*\)\s*$/, '') + ' · ' + pair : label;
    if (cmp.notice) s.appendChild(el('p', { cls: 'chg-problem', text: cmp.notice }));
    (cmp.problems || []).forEach(function (p) { s.appendChild(el('p', { cls: 'chg-problem', text: p })); });
    var groups = cmp.groups || {};
    Object.keys(groups).forEach(function (g) {
      var rows = cmp.rows.filter(function (r) { return String(r.group) === g && !r.settled; });
      if (!rows.length) return;
      s.appendChild(el('h3', { text: groups[g] }));
      var main = rows.filter(function (r) { return r.level !== 'low'; });
      var low = rows.filter(function (r) { return r.level === 'low'; });
      if (main.length) s.appendChild(el('ul', {}, main.map(rowHtml)));
      if (low.length) s.appendChild(el('details', {}, [el('summary', { text: low.length + ' change' + (low.length === 1 ? '' : 's') + ' to items rated Skip' }), el('ul', {}, low.map(rowHtml))]));
    });
    var settled = cmp.rows.filter(function (r) { return r.settled; });
    if (settled.length) {
      s.appendChild(el('details', { cls: 'chg-settled' }, [
        el('summary', { text: settled.length + ' accepted note' + (settled.length === 1 ? '' : 's') + ' settled' }),
        el('ul', {}, settled.map(function (r) { return el('li', {}, [r.old.kind + ': ' + r.old.text]); })),
      ]));
    }
    // the added and removed items are what matter; the source and tallies trail them
    var meta = [];
    if (srcText) meta.push(el('span', { cls: 'chg-src', text: srcText }));
    if (cmp.counts) meta.push(el('span', { cls: 'chg-counts', text: cmp.counts }));
    if (meta.length) s.appendChild(el('p', { cls: 'chg-meta' }, meta.length === 2 ? [meta[0], ' · ', meta[1]] : meta));
    return s;
  }
  function rowHtml(r) {
    var peek = r.type === 'note' && r.change === 'removed' ? 'peek-chg-note-' + r.key : r.peek;
    // notes and story parts are named in words, not by a key
    var words = r.type === 'note' || r.type === 'story';
    var link = el('a', { cls: 'ref', href: r.href || '#changes' }, [words ? r.label : el('code', { text: r.label })]);
    if (peek) link.setAttribute('data-peek', peek);
    var li = el('li', {}, [el('span', { cls: 'chg-type', text: NOUN[r.type] || r.type }), tag(r.change, (r.type === 'story' ? 'story' : r.type) + ':' + r.key), link]);
    if (r.level === 'high') li.appendChild(el('span', { cls: 'lvl-mark', text: 'Review' }));
    if (r.summary && r.summary !== r.change) li.appendChild(el('span', { cls: 'chg-sum', text: ' ' + r.summary }));
    if (r.level === 'high' && r.why) li.appendChild(el('span', { cls: 'first-why', text: r.why }));
    return li;
  }

  // ---- Cases in the changes view ----------------------------------------------------------
  // A requirement whose cases changed shows only the changed and added cases
  // open; the unchanged ones stay folded behind "N unchanged cases". Every
  // other case list stays folded, as it is everywhere.
  function foldUnchangedCases() {
    Object.keys(byAnchor).forEach(function (anchor) {
      var row = byAnchor[anchor];
      if (!row || row.type !== 'requirement' || !row.fields) return;
      var f = row.fields.filter(function (x) { return x.kind === 'cases'; })[0];
      if (!f) return;
      var shown = {};
      (f.cases || []).forEach(function (c) { shown[c.label] = true; });
      var entry = document.getElementById('requirement-' + row.key);
      var more = entry && entry.querySelector(':scope > details.req-more');
      if (!more || more.querySelector('.chg-unchanged')) return;
      var run = [];
      var flush = function () {
        if (!run.length) return;
        var d = el('details', { cls: 'chg-unchanged' }, [el('summary', { text: run.length + ' unchanged case' + (run.length === 1 ? '' : 's') })]);
        run[0].parentNode.insertBefore(d, run[0]);
        run.forEach(function (n) { d.appendChild(n); });
        run = [];
      };
      [].slice.call(more.querySelectorAll('section.case')).forEach(function (sec, i, all) {
        var h = sec.querySelector(':scope > h5');
        if (!shown[h ? h.textContent : '']) {
          if (run.length && run[run.length - 1].nextElementSibling !== sec) flush();
          run.push(sec);
        } else flush();
        if (i === all.length - 1) flush();
      });
      more.open = true;
    });
  }

  // ---- Folds in the "changed only" view ---------------------------------------------------

  function openFolds() {
    if (!root.classList.contains('chg-only')) return;
    var view = root.getAttribute('data-view') || 'default';
    [].forEach.call(document.querySelectorAll('main details[data-fold]'), function (d) {
      if (!d.classList.contains('chg-has')) return;
      var kind = d.getAttribute('data-fold');
      d.open = kind === 'low' ? view === 'all' : view !== 'high';
    });
  }

  // ---- Start ------------------------------------------------------------------------------

  control();
  if (!cmp && !cfg.error) return;
  (cmp ? cmp.rows : []).forEach(function (r) { if (r.type !== 'story') byAnchor[r.type + ':' + r.key] = r; });
  var top = document.querySelector('.top');
  var before = top && (top.querySelector(':scope > .first') || top.querySelector(':scope > .counts'));
  var st = strip();
  if (before) before.insertAdjacentElement('beforebegin', st);
  else if (top) top.appendChild(st);
  if (!cmp) return;
  ghosts();
  markAll();
  foldUnchangedCases();
  new MutationObserver(openFolds).observe(root, { attributes: true, attributeFilter: ['data-view'] });
  if (params.get('only') === '1') setOnly(true);
  if (window.reviewPage) window.reviewPage.restoreScroll();
})();
