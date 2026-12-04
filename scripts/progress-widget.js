// The review server's progress widget: a pill pinned bottom right that says
// how many are left to decide, and opens into two lists: what is still to
// decide, and every question asked. The server appends it after
// review-client.js in the page it serves, never in the static export or the
// error page. Plain browser JavaScript.
//
// It takes over the progress line review-client.js puts under the page's
// header (hidden here, so the count shows once) and keeps what that line
// carried: the open-only filter, waiting questions, stale entries and
// problems. "To decide" counts the notes with no verdict (an unresolved one
// with no answer) and no planner `outcome`, and the high requirements whose
// cases aren't marked reviewed. Other requirements' cases are never waited on.
//
// Questions: a reply is "new" until its thread is opened, by the same rule
// and the same localStorage record as item-actions.js (window.itemActions),
// which also opens an item's thread when a question row is chosen.
(function () {
  var rs = window.reviewServer;
  if (!rs || rs.error) return;

  var KIND = { choice: 'Choice', inferred: 'Inferred', provisional: 'Provisional', unresolved: 'Unresolved', 'left-out': 'Left out' };
  var RANK = { high: 0, normal: 1, low: 2 };
  var html = document.documentElement;
  var tid = function (e) { return e.note != null ? 'note:' + e.note : e.at != null ? 'at:' + e.at : 'on:' + e.on; };

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'cls') n.className = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (k) { if (k) n.appendChild(typeof k === 'string' ? document.createTextNode(k) : k); });
    return n;
  }
  var plural = function (n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); };

  // ---- The parts ----
  var root = el('div', { cls: 'pw', hidden: '' });
  var panel = el('div', { cls: 'pw-panel', id: 'pw-panel', role: 'dialog', 'aria-label': 'Review progress', hidden: '' });
  var tabNotes = el('button', { type: 'button', cls: 'pw-tab', role: 'tab', id: 'pw-tab-notes', 'aria-controls': 'pw-pane-notes', 'aria-selected': 'true' });
  var tabQs = el('button', { type: 'button', cls: 'pw-tab', role: 'tab', id: 'pw-tab-qs', 'aria-controls': 'pw-pane-qs', 'aria-selected': 'false', tabindex: '-1' });
  var tabs = el('div', { cls: 'pw-tabs', role: 'tablist', 'aria-label': 'Lists' }, [tabNotes, tabQs]);
  var close = el('button', { type: 'button', cls: 'pw-close', 'aria-label': 'Close' }, ['×']);
  // what's left to decide
  var title = el('p', { cls: 'pw-title', id: 'pw-title' });
  var list = el('ul', { cls: 'pw-list', 'aria-labelledby': 'pw-title' });
  var empty = el('p', { cls: 'pw-empty', text: 'Every note has a verdict or an answer, and every high requirement’s cases are reviewed.' });
  var paneNotes = el('div', { cls: 'pw-pane', role: 'tabpanel', id: 'pw-pane-notes', 'aria-labelledby': 'pw-tab-notes' }, [title, list, empty]);
  // the questions
  var qTitle = el('p', { cls: 'pw-title', id: 'pw-qtitle' });
  // read marks live in this browser only, so another device shows its own count
  var allRead = el('button', { type: 'button', cls: 'pw-filter pw-allread', hidden: '', text: 'Mark all as read' });
  allRead.addEventListener('click', function () { if (window.itemActions && window.itemActions.markAllSeen) window.itemActions.markAllSeen(); });
  var qList = el('ul', { cls: 'pw-list', 'aria-labelledby': 'pw-qtitle' });
  var qEmpty = el('p', { cls: 'pw-empty', text: 'No questions asked yet. Use Ask on any item.' });
  var paneQs = el('div', { cls: 'pw-pane', role: 'tabpanel', id: 'pw-pane-qs', 'aria-labelledby': 'pw-tab-qs', hidden: '' }, [qTitle, allRead, qList, qEmpty]);
  var filter = el('button', { type: 'button', cls: 'pw-filter', 'aria-pressed': 'false', text: 'Show only what’s open' });
  var extra = el('div', { cls: 'pw-extra' });
  panel.appendChild(el('div', { cls: 'pw-head' }, [tabs, close]));
  panel.appendChild(paneNotes);
  panel.appendChild(paneQs);
  panel.appendChild(el('div', { cls: 'pw-foot' }, [filter, extra]));
  var pillText = el('span', { cls: 'pw-pill-text' });
  var fresh = el('span', { cls: 'pw-new', hidden: '' });
  var flag = el('span', { cls: 'pw-flag', hidden: '' });
  var fill = el('span', { cls: 'pw-fill' });
  var pill = el('button', { type: 'button', cls: 'pw-pill', 'aria-expanded': 'false', 'aria-controls': 'pw-panel' }, [
    el('span', { cls: 'pw-pill-row' }, [pillText, fresh, flag]),
    el('span', { cls: 'pw-bar', 'aria-hidden': 'true' }, [fill]),
  ]);
  var offline = el('span', { cls: 'pw-offline', hidden: '', text: 'Offline' });
  pill.querySelector('.pw-pill-row').appendChild(offline);
  root.appendChild(panel);
  root.appendChild(pill);
  // a small indicator while the server can't be reached
  function drawOffline() {
    var c = rs.connection ? rs.connection() : null;
    var off = Boolean(c && c.status !== 'connected' && !(c.status === 'connected'));
    offline.hidden = !off;
    offline.textContent = c && c.status === 'expired' ? 'Link expired' : 'Offline';
    root.classList.toggle('pw-offline-on', off);
  }
  if (rs.onConnection) rs.onConnection(drawOffline);

  // ---- Showing the state ----
  var state = null;
  var labels = {}; // target id -> what it is, for a question row
  function settled(a) { return Boolean(a && (a.verdict || a.answer || a.outcome)); }
  function rank(n) { return Object.prototype.hasOwnProperty.call(RANK, n.level) ? RANK[n.level] : 1; }
  // a reference as a reader knows the thing, without the path to it (shortRef in util.mjs)
  function shortOn(on) {
    if (on === 'solution-spec') return 'the whole plan';
    return String(on || '').replace(/(?:solution-spec\.(?:components|connections|constraints|no-gos)\.|requirements\.|solution-spec\.)/g, '');
  }
  // a waiting question: who is answering it, as the server's state says
  function answeringText(q) {
    if (q.answering === 'watcher') return 'the planner is answering';
    if (q.answering === 'waking') return 'waking the planner';
    if (q.wakeFailed) return "couldn't be answered automatically; queued for the next session";
    return '';
  }

  // the same rule and record as item-actions.js, used when it isn't there
  function localSeen() {
    try { return JSON.parse(localStorage.getItem('review-ia-seen:' + ((state && state.solution) || '')) || '{}') || {}; } catch (e) { return {}; }
  }
  function newChecker() {
    if (window.itemActions && window.itemActions.isNew) return window.itemActions.isNew;
    var seen = localSeen();
    return function (q) { return Boolean(q && q.status === 'answered' && q.replyHtml) && seen[q.id] !== (q.replied || 'yes'); };
  }

  function makeLabels() {
    labels = {};
    (state.notes || []).forEach(function (n) { labels['note:' + n.note] = (KIND[n.kind] || n.kind) + ': ' + (n.name || n.note); });
    (state.items || []).forEach(function (it) { labels['on:' + it.on] = shortOn(it.on); });
    (state.walkthrough || []).forEach(function (w) { labels['at:' + w.at] = w.block ? w.name : w.at === 'summary' ? 'the summary' : 'section: ' + w.name; });
  }

  // keeps focus on the same row (or its list) across a redraw
  function keepFocus(ul, fn) {
    var a = document.activeElement;
    var id = a && ul.contains(a) ? a.getAttribute('data-id') : null;
    fn();
    if (id == null) return;
    var again = ul.querySelector('[data-id="' + CSS.escape(id) + '"]') || ul.querySelector('.pw-item');
    (again || close).focus({ preventScroll: true });
  }

  // The high requirements that have cases, in page order. The page says which
  // they are and how many cases each has.
  function caseItems() {
    return (state.items || []).map(function (it) {
      var node = it.type === 'requirement' && document.getElementById(it.dom);
      if (!node || !node.classList.contains('lvl-high')) return null;
      var more = node.querySelector(':scope > details.req-more');
      var n = more ? parseInt(more.querySelector(':scope > summary').textContent, 10) : 0;
      return n > 0 ? { on: it.on, dom: it.dom, key: it.dom.replace(/^requirement-/, ''), n: n } : null;
    }).filter(Boolean);
  }

  var counts = { open: 0, fresh: 0 };
  function draw() {
    if (!state) return;
    makeLabels();
    var answers = {};
    (state.answers || []).forEach(function (e) { if (e && typeof e === 'object') answers[tid(e)] = e; });

    // notes to decide
    var notes = state.notes || [];
    var open = notes
      .map(function (n, i) { return { n: n, i: i }; })
      .filter(function (x) { return !settled(answers['note:' + x.n.note]); })
      .sort(function (a, b) { return rank(a.n) - rank(b.n) || a.i - b.i; })
      .map(function (x) { return x.n; });
    var cases = caseItems();
    // a tick made before the cases changed doesn't count (the server says so with casesChanged)
    var unread = cases.filter(function (c) { var a = answers['on:' + c.on] || {}; c.again = Boolean(a.casesChanged); return a.cases !== 'reviewed' || c.again; });
    // high notes, then the cases (all high), then the other notes
    var first = open.filter(function (n) { return n.level === 'high'; });
    var rows = first.concat(unread, open.slice(first.length));
    var total = notes.length + cases.length;
    var highOpen = first.length + unread.length;
    open = rows;
    pillText.textContent = open.length ? open.length + ' left to decide' : 'All decided';
    fill.style.width = (total ? Math.round(((total - open.length) / total) * 100) : 100) + '%';
    title.textContent = open.length ? open.length + ' still to decide' + (highOpen ? ', ' + highOpen + ' high' : '') : 'Nothing left to decide';
    tabNotes.textContent = 'To decide (' + open.length + ')';
    keepFocus(list, function () {
      list.textContent = '';
      open.forEach(function (n) {
        if (n.dom && n.key) {
          list.appendChild(el('li', {}, [el('button', { type: 'button', cls: 'pw-item', 'data-id': 'cases:' + n.key, 'data-cases': n.dom }, [
            el('span', { cls: 'pw-meta' }, [el('span', { cls: 'pw-high', text: 'High' })]),
            el('span', { cls: 'pw-name', text: 'Read the ' + plural(n.n, 'case') + ' of ' + n.key + (n.again ? ' again: changed since reviewed' : '') }),
          ])]));
          return;
        }
        list.appendChild(el('li', {}, [el('button', { type: 'button', cls: 'pw-item', 'data-id': n.note, 'data-key': n.note }, [
          el('span', { cls: 'pw-meta' }, [
            el('span', { cls: 'pw-kind', text: KIND[n.kind] || n.kind }),
            n.level === 'high' ? el('span', { cls: 'pw-high', text: 'High' }) : null,
            n.on ? el('span', { cls: 'pw-on', text: 'on ' + shortOn(n.on) }) : null,
          ]),
          el('span', { cls: 'pw-name', text: n.name || n.note }),
        ])]));
      });
    });
    list.hidden = !open.length;
    empty.hidden = !!open.length;

    // questions: waiting or with an unread reply first, then the rest, each in the order asked
    var isNew = newChecker();
    var gone = {};
    ((state.stale || {}).questions || []).forEach(function (s) { gone[s.id] = true; });
    var qs = (state.questions || []).filter(function (q) { return q && typeof q === 'object' && q.id; }).map(function (q, i) {
      var st = isNew(q) ? 'new' : q.status !== 'answered' ? 'waiting' : 'answered';
      return { q: q, i: i, st: st, group: st === 'new' ? 0 : st === 'waiting' ? 1 : 2 };
    });
    qs.sort(function (a, b) { return a.group - b.group || a.i - b.i; });
    var nNew = qs.filter(function (x) { return x.st === 'new'; }).length;
    var nWait = qs.filter(function (x) { return x.st === 'waiting'; }).length;
    var STATE = { new: 'New reply', waiting: 'Waiting', answered: 'Answered' };
    tabQs.textContent = 'Questions (' + qs.length + ')';
    if (nNew) tabQs.appendChild(el('span', { cls: 'pw-dot', 'aria-label': plural(nNew, 'new reply', 'new replies') }));
    qTitle.textContent = qs.length ? [nWait ? nWait + ' waiting' : '', nNew ? plural(nNew, 'new reply', 'new replies') : '', (qs.length - nWait - nNew) + ' answered'].filter(Boolean).join(' · ') : 'Questions';
    keepFocus(qList, function () {
      qList.textContent = '';
      qs.forEach(function (x) {
        var target = tid(x.q);
        var text = String(x.q.text || '').replace(/\s+/g, ' ').trim();
        qList.appendChild(el('li', {}, [el('button', { type: 'button', cls: 'pw-item pw-q pw-q-' + x.st, 'data-id': x.q.id, 'data-target': target }, [
          el('span', { cls: 'pw-meta' }, [
            el('span', { cls: 'pw-qstate pw-st-' + x.st, text: STATE[x.st] }),
            el('span', { cls: 'pw-on', text: 'on ' + (labels[target] || (gone[x.q.id] ? 'something no longer in the plan' : shortOn(target.replace(/^\w+:/, '')))) }),
            x.st === 'waiting' && answeringText(x.q) ? el('span', { cls: 'pw-answering', text: answeringText(x.q) }) : null,
          ]),
          el('span', { cls: 'pw-name', text: text.length > 140 ? text.slice(0, 137) + '…' : text }),
        ])]));
      });
    });
    qList.hidden = !qs.length;
    qEmpty.hidden = !!qs.length;

    // what else the progress line carried
    extra.textContent = '';
    var st = state.stale || {};
    var stale = (st.answers || []).length + (st.questions || []).length;
    if (stale) {
      var ul = el('ul');
      (st.answers || []).forEach(function (s) { ul.appendChild(el('li', { text: 'Answer: ' + s.reason })); });
      (st.questions || []).forEach(function (s) { ul.appendChild(el('li', { text: 'Question ' + s.id + ': ' + s.reason })); });
      extra.appendChild(el('details', { cls: 'pw-stale' }, [el('summary', { text: stale + ' saved ' + (stale === 1 ? 'entry points' : 'entries point') + ' at things no longer in the plan' }), ul]));
    }
    var problems = state.problems || [];
    problems.forEach(function (p) { extra.appendChild(el('p', { cls: 'pw-problem', text: p })); });
    // the pill's flag is for problems only: entries left behind by a plan revision are normal, and the fold above lists them
    var notices = problems.length;
    flag.hidden = !notices;
    flag.textContent = notices ? '!' : '';
    fresh.hidden = !nNew;
    fresh.textContent = nNew ? nNew + ' new' : '';
    allRead.hidden = !nNew || !(window.itemActions && window.itemActions.markAllSeen);
    pill.setAttribute('aria-label', pillText.textContent +
      (nNew ? ', ' + plural(nNew, 'new reply', 'new replies') : '') +
      (nWait ? ', ' + plural(nWait, 'question') + ' waiting' : '') +
      (notices ? ', ' + plural(notices, 'notice') : ''));
    counts = { open: open.length, fresh: nNew };
    syncFilter();
    root.hidden = false;
  }
  document.addEventListener('itemactions:seen', draw);

  function syncFilter() { filter.setAttribute('aria-pressed', String(html.classList.contains('rv-open-only'))); }
  filter.addEventListener('click', function () { html.classList.toggle('rv-open-only'); });
  new MutationObserver(syncFilter).observe(html, { attributes: true, attributeFilter: ['class'] });

  // ---- Tabs ----
  function selectTab(which, focus) {
    var q = which === 'qs';
    tabNotes.setAttribute('aria-selected', String(!q));
    tabQs.setAttribute('aria-selected', String(q));
    tabNotes.tabIndex = q ? -1 : 0;
    tabQs.tabIndex = q ? 0 : -1;
    paneNotes.hidden = q;
    paneQs.hidden = !q;
    if (focus) (q ? tabQs : tabNotes).focus({ preventScroll: true });
  }
  tabs.addEventListener('click', function (e) { var t = e.target.closest('[role="tab"]'); if (t) selectTab(t === tabQs ? 'qs' : 'notes', true); });
  tabs.addEventListener('keydown', function (e) {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].indexOf(e.key) < 0) return;
    e.preventDefault();
    var toQs = e.key === 'End' || (e.key !== 'Home' && document.activeElement === tabNotes);
    selectTab(toQs ? 'qs' : 'notes', true);
  });

  // ---- Open and close ----
  function isOpen() { return pill.getAttribute('aria-expanded') === 'true'; }
  function openPanel() {
    // an unread reply is what the reader most likely came for
    if (counts.fresh) selectTab('qs');
    panel.hidden = false;
    pill.setAttribute('aria-expanded', 'true');
    root.classList.add('pw-is-open');
    var pane = paneQs.hidden ? paneNotes : paneQs;
    var first = pane.querySelector('.pw-item') || (paneQs.hidden ? tabNotes : tabQs);
    first.focus({ preventScroll: true });
  }
  function closePanel(refocus) {
    if (!isOpen()) return;
    panel.hidden = true;
    pill.setAttribute('aria-expanded', 'false');
    root.classList.remove('pw-is-open');
    if (refocus) pill.focus({ preventScroll: true });
  }
  pill.addEventListener('click', function () { if (isOpen()) closePanel(true); else openPanel(); });
  close.addEventListener('click', function () { closePanel(true); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && isOpen()) { e.preventDefault(); closePanel(true); }
  });
  // a click or tap anywhere else closes it
  document.addEventListener('pointerdown', function (e) { if (isOpen() && !root.contains(e.target)) closePanel(false); }, true);
  // arrows move between rows
  panel.addEventListener('keydown', function (e) {
    var ul = e.target.closest && e.target.closest('.pw-list');
    if (!ul) return;
    var step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step && e.key !== 'Home' && e.key !== 'End') return;
    var items = [].slice.call(ul.querySelectorAll('.pw-item'));
    var i = items.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    var next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : Math.max(0, Math.min(items.length - 1, i + step));
    items[next].focus();
  });

  // ---- Jumping ----
  function show(node, block, fold) {
    if (!node.hasAttribute('tabindex')) node.setAttribute('tabindex', '-1');
    window.reviewPage.jumpTo(node, block, fold); // opens any fold around it; Back returns from here
    node.focus({ preventScroll: true });
    node.classList.remove('pw-flash');
    void node.offsetWidth;
    node.classList.add('pw-flash');
  }
  function cardFor(key) {
    var all = document.querySelectorAll('aside.note[data-note="' + CSS.escape(key) + '"]');
    var filtering = html.classList.contains('rv-open-only');
    for (var i = 0; i < all.length; i++) {
      var a = all[i];
      if (a.closest('template, .note-pop, .diagram-viewer, [hidden]')) continue;
      if (filtering && a.closest('[data-rv-done]')) continue; // the filter hides it
      return a;
    }
    return null;
  }
  // where a target is on the page, when item-actions can't open its thread
  function placeOf(target) {
    var i = target.indexOf(':');
    var kind = target.slice(0, i);
    var v = target.slice(i + 1);
    if (kind === 'note') return cardFor(v);
    var hit = kind === 'on' ? (state.items || []).find(function (x) { return x.on === v; }) : (state.walkthrough || []).find(function (w) { return w.at === v; });
    if (!hit) return null;
    return hit.dom ? document.getElementById(hit.dom) : hit.sel ? document.querySelector(hit.sel) : null;
  }
  list.addEventListener('click', function (e) {
    var b = e.target.closest('.pw-item');
    if (!b) return;
    var dom = b.getAttribute('data-cases');
    if (dom) {
      var req = document.getElementById(dom);
      closePanel(false);
      // the requirement at the top, with its cases open
      if (req) show(req, 'start', req.querySelector(':scope > details.req-more'));
      else pill.focus({ preventScroll: true });
      return;
    }
    var card = cardFor(b.getAttribute('data-key'));
    closePanel(false);
    if (card) show(card); else pill.focus({ preventScroll: true });
  });
  qList.addEventListener('click', function (e) {
    var b = e.target.closest('.pw-item');
    if (!b) return;
    var target = b.getAttribute('data-target');
    closePanel(false);
    // a question on something since gone from the plan opens by the pill, to read
    if (window.itemActions && window.itemActions.open && window.itemActions.open(target, null, pill)) return;
    var node = placeOf(target);
    if (node) show(node); else pill.focus({ preventScroll: true });
  });

  // ---- Out of the way of the on-screen keyboard ----
  // While someone types in a box in the page with the on-screen keyboard up, the
  // widget steps aside: the browser tends to scroll that box to the bottom edge,
  // under the pill. A box in a movable panel needs no room (the panels draw above
  // the widget), and with no on-screen keyboard (a desktop) nothing is covered.
  // There is no media query for the keyboard, and the VirtualKeyboard API only
  // reports it when the page opts into overlaying content, so the keyboard is
  // read from the visual viewport: shorter by more than 120px than the tallest it
  // has been at this width. Both conditions are needed. The viewport alone also
  // shrank when a phone's address bar slid in on scroll, and the pill flickered.
  function typing() {
    var a = document.activeElement;
    if (!a || (a.closest && a.closest('.ia-panel, .pw'))) return false;
    if (a.tagName === 'TEXTAREA' || a.isContentEditable) return true;
    return a.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|reset|range|color|file|image)$/i.test(a.type);
  }
  var tallest = { width: 0, height: 0 };
  function keyboardUp() {
    var vv = window.visualViewport;
    if (!vv) return false;
    var w = window.innerWidth, h = vv.height * vv.scale;
    if (w !== tallest.width) tallest = { width: w, height: 0 }; // turned or resized: measure again
    if (h > tallest.height) tallest.height = h;
    return tallest.height - h > 120;
  }
  function placeAway() {
    var up = keyboardUp(); // always, so the tallest height stays current
    var away = up && typing();
    root.classList.toggle('pw-away', away);
    if (away) closePanel(false);
  }
  document.addEventListener('focusin', placeAway);
  document.addEventListener('focusout', function () { setTimeout(placeAway, 0); });
  if (window.visualViewport) window.visualViewport.addEventListener('resize', placeAway);
  placeAway();

  var style = el('style');
  style.textContent = [
    '.rv-progress { display: none !important; }',
    'body { padding-bottom: calc(4.5rem + env(safe-area-inset-bottom, 0px)); }',
    '.pw { position: fixed; z-index: 15; right: calc(12px + env(safe-area-inset-right, 0px)); bottom: calc(12px + env(safe-area-inset-bottom, 0px)); display: flex; flex-direction: column; align-items: flex-end; gap: 8px; max-width: calc(100vw - 24px - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px)); font-size: 0.9rem; pointer-events: none; transition: transform 0.15s ease, opacity 0.15s ease; }',
    '.pw > * { pointer-events: auto; }',
    '.pw[hidden], .pw-panel[hidden], .pw-flag[hidden], .pw-list[hidden], .pw-empty[hidden], .pw-pane[hidden], .pw-new[hidden] { display: none; }',
    '.pw.pw-away { transform: translateY(calc(100% + 24px)); opacity: 0; visibility: hidden; pointer-events: none; }',
    'html.viewer-open .pw { display: none; }',
    '.pw button { font: inherit; color: var(--fg); cursor: pointer; }',
    '.pw button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }',
    '.pw-pill { display: flex; flex-direction: column; justify-content: center; gap: 4px; min-height: 44px; min-width: 44px; padding: 6px 14px; border: 1px solid var(--accent); border-radius: 22px; background: var(--surface); box-shadow: 0 2px 10px rgba(0, 0, 0, 0.22); }',
    '.pw-pill:hover { background: var(--accent-tint); }',
    '.pw-pill[aria-expanded="true"] { background: var(--accent-tint); }',
    '.pw-pill-row { display: flex; align-items: center; gap: 6px; font-weight: 600; white-space: nowrap; }',
    '.pw-flag { display: inline-flex; align-items: center; justify-content: center; width: 1.2em; height: 1.2em; border-radius: 50%; background: var(--accent); color: var(--bg); font-size: 0.8em; }',
    '.pw-bar { display: block; height: 3px; border-radius: 2px; background: var(--rule); overflow: hidden; }',
    '.pw-fill { display: block; height: 100%; width: 0; background: var(--accent); transition: width 0.3s ease; }',
    '.pw-panel { box-sizing: border-box; width: 26rem; max-width: 100%; max-height: min(70vh, 34rem); display: flex; flex-direction: column; background: var(--surface); color: var(--fg); border: 1px solid var(--accent); border-radius: 6px; box-shadow: 0 6px 24px rgba(0, 0, 0, 0.3); overflow: hidden; }',
    '.pw-offline { padding: 0 6px; border-radius: 9px; border: 1px solid var(--accent); font-size: 0.75rem; font-weight: 700; color: var(--accent); }',
    '.pw-offline[hidden] { display: none; }',
    '.pw-new { padding: 0 6px; border-radius: 9px; background: var(--accent); color: var(--bg); font-size: 0.75rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; }',
    '.pw-head { display: flex; align-items: stretch; justify-content: space-between; gap: 8px; padding: 0 4px 0 4px; border-bottom: 1px solid var(--rule); background: var(--accent-tint); }',
    '.pw-tabs { display: flex; gap: 2px; }',
    '.pw-tab { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 10px; border: 0; border-bottom: 3px solid transparent; background: none; font-weight: 600; color: var(--muted) !important; }',
    '.pw-tab[aria-selected="true"] { border-bottom-color: var(--accent); color: var(--fg) !important; }',
    '.pw-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--accent); }',
    '.pw-pane { display: flex; flex-direction: column; min-height: 0; flex: 1 1 auto; }',
    '.pw-title { margin: 0; padding: 8px 12px 4px; font-size: 0.82rem; color: var(--muted); }',
    '.pw-qstate { font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; font-size: 0.72rem; padding: 0 5px; border-radius: 2px; border: 1px solid var(--rule); color: var(--muted); }',
    '.pw-st-new { background: var(--accent); border-color: var(--accent); color: var(--bg); }',
    '.pw-st-waiting { border-color: var(--accent); color: var(--accent); }',
    '.pw-close { min-width: 44px; min-height: 44px; border: 0; background: none; font-size: 1.4rem; line-height: 1; }',
    '.pw-list { list-style: none; margin: 0; padding: 4px 0; overflow-y: auto; flex: 1 1 auto; overscroll-behavior: contain; }',
    '.pw-list li { margin: 0; }',
    '.pw-item { display: block; width: 100%; min-height: 44px; box-sizing: border-box; padding: 6px 12px; border: 0; border-bottom: 1px solid var(--rule); background: none; text-align: left; }',
    '.pw-list li:last-child .pw-item { border-bottom: 0; }',
    '.pw-item:hover, .pw-item:focus-visible { background: var(--accent-tint); }',
    '.pw-meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; font-size: 0.8rem; color: var(--muted); }',
    '.pw-kind { font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--fg); }',
    '.pw-high { font-weight: 700; color: var(--accent); }',
    '.pw-on { overflow-wrap: anywhere; }',
    '.pw-answering { font-style: italic; }',
    '.pw-name { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; margin-top: 2px; }',
    '.pw-empty { margin: 0; padding: 12px; color: var(--muted); }',
    '.pw-foot { padding: 8px 12px; border-top: 1px solid var(--rule); }',
    '.pw-filter { min-height: 44px; padding: 0 12px; border: 1px solid var(--rule); border-radius: 3px; background: var(--surface); }',
    '.pw-filter[aria-pressed="true"] { background: var(--accent); border-color: var(--accent); color: var(--bg); }',
    '.pw-allread { margin: 0 0 8px; min-height: 36px; font-size: 0.85rem; }',
    '.pw-allread[hidden] { display: none; }',
    '.pw-extra p { margin: 6px 0 0; }',
    '.pw-waiting { color: var(--muted); }',
    '.pw-stale { margin-top: 6px; }',
    '.pw-stale > summary { cursor: pointer; color: var(--accent); min-height: 44px; display: flex; align-items: center; }',
    '.pw-stale ul { margin: 0; padding-left: 1.2rem; max-height: 8rem; overflow-y: auto; overflow-wrap: anywhere; }',
    '.pw-problem { overflow-wrap: anywhere; }',
    'aside.note.pw-flash, article.req.pw-flash { animation: pw-flash 1.6s ease-out; }',
    'aside.note:focus, article.req:focus { outline: 2px solid var(--accent); outline-offset: 2px; }',
    '@keyframes pw-flash { from { box-shadow: 0 0 0 4px var(--accent); } to { box-shadow: 0 0 0 4px transparent; } }',
    '@media (prefers-reduced-motion: reduce) { .pw, .pw-fill { transition: none; } aside.note.pw-flash, article.req.pw-flash { animation: none; } }',
    '@media (max-width: 700px) {',
    '  .pw { left: calc(12px + env(safe-area-inset-left, 0px)); }',
    '  .pw-panel { width: 100%; max-height: min(65vh, 34rem); }',
    '}',
  ].join('\n');
  document.head.appendChild(style);
  document.body.appendChild(root);

  // drawn a tick later, so item-actions.js (subscribed after this) has taken
  // the same state and loaded what has been seen
  rs.onState(function (s) { state = s; setTimeout(draw, 0); });
})();
