// The review server's ask and comment actions. The server appends it after
// review-client.js in the page it serves, never in the static export or the
// error page. Plain browser JavaScript.
//
// Every place an item is named gets the same two actions, "Ask" and
// "Comment": beside the heading of each component card, requirement entry and
// row, connection, constraint, no-go and note, in the story and in the
// reference; beside each story section's heading; above each diagram and
// build order; and inside every preview popover. On a device that hovers they
// show while the item is hovered or holds focus (the space is kept, so nothing
// moves); on touch, one "more" button opens the panel that holds them. An item with a comment or
// questions shows a marker with a count, and "new" while a reply is unseen.
//
// Both actions open one floating panel (a separate element from the shared
// preview popover, so the preview's own hover and focus rules can't close it
// while typing). It closes on Escape, its close button, or after a submit
// shows the result and the reader clicks elsewhere. It saves through the
// same API as review-client.js: whole answer entries, keeping their other
// fields, and questions. The old always-visible pair (.rv-common) is hidden.
(function () {
  var rs = window.reviewServer;
  if (!rs || rs.error) return;

  var pop = document.querySelector('.note-pop');
  var state = null;
  var answers = {}; // target id -> entry
  var byTarget = {}; // target id -> questions
  var itemByDom = {}; // element id of an item's entry -> target id
  var noteKeys = {}; // note key -> true
  var names = {}; // target id -> { kind, name }
  var live = new WeakSet(); // the .ia-acts this script made (copies are replaced)

  var tid = function (e) { return e.note != null ? 'note:' + e.note : e.at != null ? 'at:' + e.at : 'on:' + e.on; };
  var targetOf = function (id) {
    var i = id.indexOf(':');
    var t = {};
    t[id.slice(0, i)] = id.slice(i + 1);
    return t;
  };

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

  // ---- What has been seen ----
  // A reply counts as new until the reader opens it: kept per question id
  // (with the reply's time, so a later reply is new again).
  function seenKey() { return 'review-ia-seen:' + ((state && state.solution) || ''); }
  function loadSeen() {
    try { return JSON.parse(localStorage.getItem(seenKey()) || '{}') || {}; } catch (e) { return {}; }
  }
  var seen = {};
  function isNew(q) { return Boolean(q && q.status === 'answered' && q.replyHtml) && seen[q.id] !== (q.replied || 'yes'); }
  // the planner's outcome on an answer is new the same way, kept under "o:" and the target
  function outcomeNew(id) { var a = answers[id]; return Boolean(a && a.outcomeHtml) && seen['o:' + id] !== (a.resolved || 'yes'); }
  function markSeen(qs, id) {
    var changed = false;
    qs.forEach(function (q) { if (isNew(q)) { seen[q.id] = q.replied || 'yes'; changed = true; } });
    if (id && outcomeNew(id)) { seen['o:' + id] = answers[id].resolved || 'yes'; changed = true; }
    if (!changed) return;
    try { localStorage.setItem(seenKey(), JSON.stringify(seen)); } catch (e) {}
    refresh();
    // for the progress widget's question index
    try { document.dispatchEvent(new CustomEvent('itemactions:seen')); } catch (e) {}
  }

  // ---- Where the actions go ----

  function skip(node) { return node.closest('template, .diagram-viewer, .ia-panel'); }
  function domTarget(href) {
    if (!href || href.charAt(0) !== '#') return null;
    var id = decodeURIComponent(href.slice(1));
    return itemByDom[id] || null;
  }
  // the item an element is the entry of: by its own id, else by the link that names it
  function itemTarget(node, linkSel) {
    if (node.id && itemByDom[node.id]) return itemByDom[node.id];
    var a = node.querySelector(linkSel);
    return a ? domTarget(a.getAttribute('href')) : null;
  }

  // [host, heading, target, how] for everything under `root`
  function hostsIn(root, inPop) {
    var out = [];
    var add = function (host, head, target, how) { if (host && head && target) out.push([host, head, target, how || 'head']); };
    var each = function (sel, fn) {
      [].forEach.call(root.querySelectorAll(sel), function (n) { if (!skip(n) && (inPop || !n.closest('.note-pop'))) fn(n); });
    };
    each('aside.note[data-note]', function (n) {
      var key = n.getAttribute('data-note');
      if (noteKeys[key]) add(n, n.querySelector(':scope > .note-head'), 'note:' + key);
    });
    if (inPop) {
      each('.peek', function (n) {
        var head = n.querySelector(':scope > .peek-head');
        var a = head && head.querySelector('a[href]');
        add(n, head, a ? domTarget(a.getAttribute('href')) : null);
      });
      return out;
    }
    each('article.card', function (n) { add(n, n.querySelector(':scope > header'), itemTarget(n, ':scope > header h4 a.ref[href]'), 'flex'); });
    each('article.req', function (n) { add(n, n.querySelector(':scope > h4'), itemTarget(n, ':scope > h4 a.ref[href]')); });
    each('ul.req-list > li', function (n) {
      var h = n.querySelector(':scope > .ent-head');
      if (h) return add(n, h, itemTarget(h, ':scope > .ent-key > a.ref[href]'), 'flex');
      var p = n.querySelector(':scope > p.statement');
      add(n, p, p && itemTarget(p, ':scope > a.ref[href]'));
    });
    each('ul.plain > li', function (n) {
      var first = [].find.call(n.children, function (c) { return !c.classList.contains('ia-acts'); });
      var t = n.id && itemByDom[n.id] ? itemByDom[n.id] : first && first.matches('a.ref[href]') ? domTarget(first.getAttribute('href')) : null;
      var eh = n.querySelector(':scope > .ent-head');
      if (eh) return add(n, eh, t || itemTarget(eh, ':scope > .ent-key > a.ref[href]'), 'flex');
      add(n, n, t);
    });
    if (root === document && state) {
      (state.walkthrough || []).forEach(function (w) {
        var node = w.dom ? document.getElementById(w.dom) : w.sel ? document.querySelector(w.sel) : null;
        if (!node) return;
        if (w.block) {
          if (['map', 'flow', 'order'].indexOf(w.block) >= 0) add(node, node, 'at:' + w.at, 'row');
        } else if (w.dom) add(node, node.querySelector(':scope > h2'), 'at:' + w.at);
        else add(node, node, 'at:' + w.at); // the summary
      });
    }
    return out;
  }

  function label(id) {
    var n = names[id];
    if (n) return n.kind + ' ' + n.name;
    // gone from the plan since: named without the path to it
    var key = String(id).replace(/^\w+:/, '').replace(/(?:solution-spec\.(?:components|connections|constraints|no-gos)\.|requirements\.|solution-spec\.)/g, '');
    return 'no longer in the plan: ' + key;
  }

  function makeActs(target) {
    var name = label(target);
    var acts = el('span', { cls: 'ia-acts', 'data-target': target });
    acts.appendChild(el('button', { type: 'button', cls: 'ia-act', 'data-ia': 'ask', 'aria-label': 'Ask about ' + name, text: 'Ask' }));
    acts.appendChild(el('button', { type: 'button', cls: 'ia-act', 'data-ia': 'comment', 'aria-label': 'Comment on ' + name, text: 'Comment' }));
    acts.appendChild(el('button', { type: 'button', cls: 'ia-mark', 'data-ia': 'view', hidden: '' }));
    // touch only: opens the panel, which holds the two actions (a pinned heading has no room for them)
    acts.appendChild(el('button', { type: 'button', cls: 'ia-more', 'data-ia': 'view', 'aria-haspopup': 'dialog', 'aria-label': 'Ask or comment on ' + name, text: '⋯' }));
    live.add(acts);
    return acts;
  }

  // returns how many it added
  function attach(root, inPop) {
    var added = 0;
    hostsIn(root, inPop).forEach(function (h) {
      var host = h[0], head = h[1], target = h[2], how = h[3];
      var old = head.querySelector(':scope > .ia-acts');
      if (old && live.has(old) && old.getAttribute('data-target') === target) return;
      if (old) old.remove(); // a copy made with a card body or a preview
      var acts = makeActs(target);
      acts.classList.add(how === 'row' ? 'ia-row' : how === 'flex' ? 'ia-flex' : 'ia-head');
      head.insertBefore(acts, head.firstChild);
      host.classList.add('ia-item');
      host.iaActs = acts;
      added++;
    });
    return added;
  }

  // ---- Showing the state ----

  function counts(id) {
    var a = answers[id] || {};
    var qs = byTarget[id] || [];
    return {
      comment: a.comment ? 1 : 0,
      // an outcome shows under the comment; on its own (an overruled choice) it counts by itself
      outcome: a.outcomeHtml && !a.comment ? 1 : 0,
      hasOutcome: Boolean(a.outcomeHtml),
      questions: qs.length,
      waiting: qs.filter(function (q) { return q.status !== 'answered'; }).length,
      fresh: qs.filter(isNew).length + (outcomeNew(id) ? 1 : 0),
    };
  }

  var BUBBLE = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2 3.5A1.5 1.5 0 0 1 3.5 2h9A1.5 1.5 0 0 1 14 3.5v6a1.5 1.5 0 0 1-1.5 1.5H7l-3 3v-3h-.5A1.5 1.5 0 0 1 2 9.5z" fill="currentColor"/></svg>';

  function refreshActs(acts) {
    var id = acts.getAttribute('data-target');
    var c = counts(id);
    var mark = acts.querySelector('.ia-mark');
    if (!mark) return;
    var total = c.comment + c.outcome + c.questions;
    mark.hidden = !total;
    mark.classList.toggle('ia-new', c.fresh > 0);
    var key = total + '/' + c.fresh + '/' + c.waiting;
    if (mark.iaKey === key) return;
    mark.iaKey = key;
    mark.innerHTML = BUBBLE + '<span class="ia-count"></span>' + (c.fresh ? '<span class="ia-new-tag">new</span>' : '');
    mark.querySelector('.ia-count').textContent = String(total);
    var parts = [];
    if (c.comment) parts.push('your comment');
    if (c.hasOutcome) parts.push('the outcome');
    if (c.questions) parts.push(c.questions + ' question' + (c.questions === 1 ? '' : 's') + (c.waiting ? ' (' + c.waiting + ' waiting)' : ''));
    if (c.fresh) parts.push(c.fresh + ' new');
    mark.setAttribute('aria-label', 'Show ' + parts.join(', ') + ' on ' + label(id));
  }

  // the outcome alone, as under a note's verdict or answer
  function outcomeBlock(a, fresh) {
    var box = el('div', { cls: 'ia-outcome' });
    box.innerHTML = window.threadView.html({ outcomeHtml: a.outcomeHtml, resolved: a.resolved, outcomeFresh: fresh });
    return box;
  }

  // An outcome shown in place (not in the panel) is new until it has been on
  // screen; the panel marks its own. Without IntersectionObserver, at once.
  var shown = typeof IntersectionObserver === 'function' ? new IntersectionObserver(function (entries) {
    entries.forEach(function (x) {
      if (!x.isIntersecting) return;
      shown.unobserve(x.target);
      markSeen([], x.target.iaTarget);
    });
  }) : null;
  function seenWhenShown(block, id) {
    block.iaTarget = id;
    if (shown) shown.observe(block);
    else markSeen([], id);
  }

  // Under a note's verdict or answer (review-client's controls), the outcome
  // the planner wrote for it.
  function noteOutcomes() {
    [].forEach.call(document.querySelectorAll('aside.note[data-note]'), function (aside) {
      if (aside.closest('template, .note-pop, .diagram-viewer, .ia-panel')) return;
      var a = answers['note:' + aside.getAttribute('data-note')];
      var old = aside.querySelector(':scope > .ia-outcome');
      var html = a && a.outcomeHtml ? a.outcomeHtml + '|' + (a.resolved || '') : '';
      if (old && (!live.has(old) || old.iaKey !== html)) { old.remove(); old = null; }
      if (!html) return;
      if (!old) {
        old = outcomeBlock(a, false);
        old.iaKey = html;
        live.add(old);
        // shown in place, so reading it here counts: seen once it has been on screen
        seenWhenShown(old, 'note:' + aside.getAttribute('data-note'));
      }
      var controls = aside.querySelector(':scope > .rv-note');
      var want = controls ? controls.nextSibling : null;
      if (old.parentNode !== aside || (controls && old.previousSibling !== controls)) aside.insertBefore(old, want);
    });
  }

  function refresh() {
    [].forEach.call(document.querySelectorAll('.ia-acts[data-target]'), refreshActs);
    noteOutcomes();
  }

  var firstApply = true;
  function apply(s) {
    state = s;
    if (firstApply) seen = loadSeen();
    answers = {};
    (s.answers || []).forEach(function (e) { if (e && typeof e === 'object') answers[tid(e)] = e; });
    byTarget = {};
    (s.questions || []).forEach(function (q) { if (q && typeof q === 'object') (byTarget[tid(q)] = byTarget[tid(q)] || []).push(q); });
    itemByDom = {};
    names = {};
    (s.items || []).forEach(function (it) {
      itemByDom[it.dom] = 'on:' + it.on;
      var key = it.dom.indexOf(it.type + '-') === 0 ? it.dom.slice(it.type.length + 1) : it.on;
      names['on:' + it.on] = { kind: it.type, name: key };
    });
    noteKeys = {};
    (s.notes || []).forEach(function (n) { noteKeys[n.note] = true; names['note:' + n.note] = { kind: 'note', name: n.name || n.note }; });
    (s.walkthrough || []).forEach(function (w) {
      names['at:' + w.at] = { kind: w.block ? (w.block === 'order' ? 'build order' : w.block === 'flow' ? 'flow' : 'map') : w.at === 'summary' ? 'the' : 'section', name: w.at === 'summary' ? 'summary' : w.name };
    });
    var added = attach(document);
    if (pop && !pop.hidden) attach(pop, true);
    refresh();
    if (panel.open) drawThread();
    // the actions just added moved what is below them: put the reader back
    if (firstApply && added && window.reviewPage) window.reviewPage.restoreScroll();
    firstApply = false;
  }

  // New content: lazily copied card bodies, previews, controls review-client adds.
  var pending = false;
  new MutationObserver(function (records) {
    if (!state) return;
    var popChanged = false;
    var other = false;
    records.forEach(function (r) {
      [].forEach.call(r.addedNodes, function (n) {
        if (n.nodeType !== 1 || n.closest('.ia-acts, .ia-panel') || n.classList.contains('ia-acts')) return;
        if (pop && pop.contains(n)) popChanged = true;
        else other = true;
      });
    });
    if (popChanged) decoratePop();
    if (other && !pending) {
      pending = true;
      requestAnimationFrame(function () { pending = false; if (attach(document)) refresh(); });
    }
  }).observe(document.body, { childList: true, subtree: true });

  // The preview popover: actions on what it previews, and on each note in it.
  function decoratePop() {
    if (!pop || pop.hidden) return;
    [].forEach.call(pop.querySelectorAll('.ia-acts'), function (a) { a.classList.remove('ia-show', 'ia-showf'); });
    if (attach(pop, true)) {
      [].forEach.call(pop.querySelectorAll('.ia-acts'), refreshActs);
      // the actions made it taller after it was placed: keep it on screen
      var r = pop.getBoundingClientRect();
      var over = r.bottom - (window.innerHeight - 8);
      if (over > 0) pop.style.top = Math.max(window.scrollY + 8, parseFloat(pop.style.top || '0') - over) + 'px';
    }
  }

  // ---- Hover and focus ----
  // Only the innermost item lights up, so a card inside a section shows the
  // card's actions, not the section's too.
  function itemOf(n) {
    var i = n && n.closest ? n.closest('.ia-item') : null;
    return i && !i.closest('.note-pop') ? i : null;
  }
  var lit = {};
  function lightUp(cls, item) {
    var next = item && item.iaActs && item.iaActs.isConnected ? item.iaActs : null;
    if (lit[cls] === next) return;
    if (lit[cls]) lit[cls].classList.remove(cls);
    if (next) next.classList.add(cls);
    lit[cls] = next;
  }
  document.addEventListener('pointerover', function (e) { if (e.pointerType === 'mouse') lightUp('ia-show', itemOf(e.target)); });
  document.documentElement.addEventListener('pointerleave', function () { lightUp('ia-show', null); });
  document.addEventListener('focusin', function (e) { lightUp('ia-showf', itemOf(e.target)); });
  document.addEventListener('focusout', function (e) { if (!e.relatedTarget) lightUp('ia-showf', null); });

  // From a focused name, ArrowDown moves into its preview's actions.
  var lastTrigger = null;
  document.addEventListener('focusin', function (e) {
    var t = e.target.closest && e.target.closest('[data-peek]');
    if (t && (!pop || !pop.contains(t))) lastTrigger = t;
  });
  document.addEventListener('pointerover', function (e) {
    var t = e.target.closest && e.target.closest('[data-peek]');
    if (t && (!pop || !pop.contains(t))) lastTrigger = t;
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'ArrowDown' || !pop || pop.hidden || e.altKey || e.ctrlKey || e.metaKey) return;
    var t = document.activeElement && document.activeElement.closest && document.activeElement.closest('[data-peek]');
    if (!t || pop.contains(t)) return;
    var b = pop.querySelector('.ia-acts button:not([hidden])');
    if (!b) return;
    e.preventDefault();
    b.focus();
  });

  // ---- The panel ----

  var panel = { open: false, target: null, mode: 'view', opener: null, root: null, drafts: {} };

  function buildPanel() {
    var root = el('div', { cls: 'ia-panel', role: 'dialog', hidden: '' });
    root.innerHTML = '<div class="ia-p-head" tabindex="0" title="Drag to move, or use the arrow keys" aria-roledescription="drag handle" aria-label="Move this panel: drag it, or use the arrow keys (Shift for bigger steps)">' +
      '<span class="ia-grip" aria-hidden="true">⠿</span><p class="ia-p-title"></p><button type="button" class="ia-close" aria-label="Close">×</button></div>' +
      '<div class="ia-context"></div><div class="ia-thread"></div><button type="button" class="ia-cue" hidden>New reply below ↓</button>' +
      '<div class="ia-form" hidden><p class="ia-hint" role="note" hidden></p><label class="ia-label"></label><textarea class="ia-text" rows="4"></textarea>' +
      '<div class="ia-row-btns"><button type="button" class="ia-btn ia-submit"></button><button type="button" class="ia-btn ia-cancel">Close</button><span class="ia-status" aria-live="polite"></span><span class="ia-key"></span></div></div>' +
      '<div class="ia-p-acts"><button type="button" class="ia-btn" data-mode="ask">Ask a question</button><button type="button" class="ia-btn" data-mode="comment"></button><span class="ia-status ia-done" aria-live="polite"></span></div>';
    var id = 'ia-text-' + Math.random().toString(36).slice(2);
    root.querySelector('.ia-text').id = id;
    root.querySelector('.ia-label').setAttribute('for', id);
    document.body.appendChild(root);
    root.querySelector('.ia-close').addEventListener('click', function () { closePanel(true); });
    root.querySelector('.ia-cancel').addEventListener('click', function () { closePanel(true); });
    root.querySelector('.ia-submit').addEventListener('click', submit);
    root.querySelector('.ia-thread').addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-prop]');
      if (!b || b.disabled) return;
      var action = b.getAttribute('data-prop');
      if (action === 'edit') editFirst(b.getAttribute('data-q'));
      else proposalAct(b.getAttribute('data-q'), action, b.getAttribute('data-fp'));
    });
    root.querySelector('.ia-p-acts').addEventListener('click', function (e) {
      var b = e.target.closest('[data-mode]');
      if (b) setMode(b.getAttribute('data-mode'), true);
    });
    var box = root.querySelector('.ia-text');
    box.iaSaved = '';
    box.addEventListener('input', function () {
      panel.drafts[panel.target + '|' + panel.mode] = box.value;
      rs.draft.set('ia:' + panel.target + '|' + panel.mode, box.value); // survives a reload
    });
    box.addEventListener('keydown', function (e) { if (rs.isSendKey(e)) { e.preventDefault(); submit(); } });
    box.addEventListener('focus', function () { setTimeout(keepInView, 350); });
    dragHandle(root.querySelector('.ia-p-head'));
    var thread = root.querySelector('.ia-thread');
    var cue = root.querySelector('.ia-cue');
    thread.addEventListener('scroll', function () { if (!cue.hidden && atEnd(thread)) cue.hidden = true; }, { passive: true });
    cue.addEventListener('click', function () {
      var all = thread.querySelectorAll('.th-qa');
      reveal(thread, all[all.length - 1], true);
      cue.hidden = true;
    });
    // Tab stays inside the panel; Escape leaves it
    root.addEventListener('keydown', function (e) {
      if (e.key !== 'Tab') return;
      var f = [].filter.call(root.querySelectorAll('button, textarea, a[href], .ia-p-head'), function (x) { return !x.closest('[hidden]') && x.offsetParent !== null; });
      if (!f.length) return;
      var i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    });
    panel.root = root;
  }

  function q(sel) { return panel.root.querySelector(sel); }

  // A waiting question: who is answering it, as the server's state says
  function waitingText(x) {
    if (x.answering === 'watcher') return 'Waiting for a reply: the planner is answering…';
    if (x.answering === 'waking') return 'Waiting for a reply: waking the planner…';
    if (x.wakeFailed) return "Waiting for a reply: couldn't be answered automatically; it's queued for the next session.";
    return 'Waiting for a reply';
  }

  var NEAR_END = 24;
  var reduced = function () { return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); };
  function atEnd(th) { return th.scrollHeight - th.scrollTop - th.clientHeight <= NEAR_END; }
  // scroll the thread box itself (never the page) so an entry shows in full
  function reveal(th, entry, smooth) {
    if (!entry) return;
    var er = entry.getBoundingClientRect();
    var tr = th.getBoundingClientRect();
    var top = er.top - tr.top + th.scrollTop;
    var to = window.threadView.revealTop(top, top + er.height, th.scrollTop, th.clientHeight);
    if (Math.abs(to - th.scrollTop) < 1) return;
    if (smooth && !reduced() && th.scrollTo && Math.abs(to - th.scrollTop) <= th.clientHeight * 2) th.scrollTo({ top: to, behavior: 'smooth' });
    else th.scrollTop = to;
  }
  function showCue(on) { var c = q('.ia-cue'); if (c) c.hidden = !on; }

  function drawThread() {
    var id = panel.target;
    var a = answers[id] || {};
    var qs = byTarget[id] || [];
    var th = q('.ia-thread');
    var same = panel.drawn === id;
    var prevTop = th.scrollTop;
    var wasAtEnd = !same || atEnd(th);
    var replies = {};
    var newReply = null;
    qs.forEach(function (x) {
      replies[x.id] = x.replyHtml ? (x.replied || 'yes') : '';
      if (same && replies[x.id] && panel.replies[x.id] !== replies[x.id]) newReply = x.id;
    });
    var submitted = panel.submitted;
    panel.submitted = null;
    th.innerHTML = window.threadView.html({
      comment: panel.mode !== 'comment' ? a.comment : '',
      outcomeHtml: a.outcomeHtml,
      resolved: a.resolved,
      outcomeFresh: outcomeNew(id),
      questions: qs.map(function (x) {
        var ps = propStatus[x.id];
        return { q: x, fresh: isNew(x), waiting: waitingText(x), propStatus: ps && ps.text, propRetry: ps && ps.retry };
      }),
    });
    if (!th.firstChild && panel.mode === 'view') th.appendChild(el('p', { cls: 'ia-empty', text: 'Nothing said here yet.' }));
    // the reader's place in the thread: kept, unless the plan says to show an entry
    var plan = same ? window.threadView.scrollPlan({ submitted: submitted, atBottom: wasAtEnd, newReply: Boolean(newReply), replyToAsked: Boolean(newReply) && panel.asked === newReply }) : 'keep';
    var entries = th.querySelectorAll('.th-qa');
    var keepTop = same ? prevTop : 0;
    if (th.scrollTop !== keepTop) th.scrollTop = keepTop; // (setting it would cut short a scroll in progress)
    if (plan === 'start') reveal(th, entries[0], true);
    else if (plan === 'end') reveal(th, (newReply && panel.asked === newReply && th.querySelector('.th-qa[data-qid="' + newReply + '"]')) || entries[entries.length - 1], true);
    if (!same) showCue(false);
    else if (plan === 'cue') showCue(true);
    else if (plan !== 'keep' || atEnd(th)) showCue(false);
    if (newReply && panel.asked === newReply) panel.asked = null;
    panel.drawn = id;
    panel.replies = replies;
    // the box grew or shrank: the panel keeps within the window
    if (panel.open) place();
    q('[data-mode="comment"]').textContent = a.comment ? 'Edit comment' : 'Add a comment';
    propOffline();
    markSeen(qs, id);
  }

  // ---- Proposed answers ----
  // The box under a reply (thread-view.js) holds Use this / Replace, Edit
  // first and Dismiss. Use and Dismiss go to the server, which records the
  // proposal as it stored it, never text from the page, and only if it is
  // still the one the page showed (fp). Edit first records nothing: it puts
  // the proposal into the reviewer's own input for the target.
  var propStatus = {}; // question id -> { text, retry } after a failed or refused click
  function findQuestion(qid) {
    var all = (state && state.questions) || [];
    for (var k in byTarget) all = all.concat(byTarget[k]);
    for (var i = all.length - 1; i >= 0; i--) if (all[i] && all[i].id === qid) return all[i];
    return null;
  }
  function propOffline() {
    if (!panel.root) return;
    var cs = window.connectionState;
    var ok = cs.canSave(rs.connection());
    [].forEach.call(panel.root.querySelectorAll('[data-prop="use"], [data-prop="dismiss"], [data-prop="restore"]'), function (b) {
      b.disabled = !ok;
      if (!ok) b.title = cs.whyNot(rs.connection()); else b.removeAttribute('title');
    });
  }
  function putQuestion(x) {
    if (!x || !x.id) return;
    Object.keys(byTarget).forEach(function (k) {
      byTarget[k] = byTarget[k].map(function (y) { return y.id === x.id ? x : y; });
    });
    if (state && state.questions) state.questions = state.questions.map(function (y) { return y && y.id === x.id ? x : y; });
  }
  function proposalAct(qid, action, fp) {
    var cs = window.connectionState;
    if (!cs.canSave(rs.connection())) { propStatus[qid] = { text: cs.whyNot(rs.connection()) }; return drawThread(); }
    propStatus[qid] = { text: action === 'use' ? 'Saving…' : 'Sending…' };
    drawThread();
    rs.api('POST', '/api/proposal', { question: qid, action: action, fp: fp }).then(function (r) {
      delete propStatus[qid];
      if (r && r.entry) { answers[tid(r.entry)] = r.entry; if (action === 'use') rs.adopt(r.entry); }
      if (r && r.question) putQuestion(r.question);
      if (panel.open) drawThread();
      refresh();
    }, function (err) {
      // a refusal (out of date, changed since shown) is said as it is; a failed save can be retried
      propStatus[qid] = err.status === 409 ? { text: 'Not recorded: ' + err.message + '.' } : { text: 'Not saved: ' + err.message + '. Nothing was recorded; the proposal is kept.', retry: action };
      if (panel.open) drawThread();
    });
  }
  function editFirst(qid) {
    var x = findQuestion(qid);
    var p = x && x.proposalView;
    if (!p) return;
    var target = tid(p.target);
    var f = p.fields || {};
    if (f.answer) {
      // an unresolved note's answer: its own box under the note, filled in and left unsaved
      var box = [].find.call(document.querySelectorAll('aside.note[data-note] > .rv-note [data-rv-answer]'), function (b) {
        return b.closest('aside.note').getAttribute('data-note') === p.target.note && !b.closest('template, .note-pop, .diagram-viewer, .ia-panel');
      });
      if (!box) { propStatus[qid] = { text: "That note's answer box isn't on this page." }; return drawThread(); }
      closePanel(false);
      box.value = f.answer;
      box.dispatchEvent(new Event('input', { bubbles: true })); // marks it unsaved, and keeps it as a draft
      window.reviewPage.jumpTo(box); // opens any fold around it; Back returns from here
      box.focus({ preventScroll: true });
      return;
    }
    // a verdict, a comment, or both: the comment box in this panel, on the target
    if (f.comment) {
      panel.drafts[target + '|comment'] = f.comment;
      rs.draft.set('ia:' + target + '|comment', f.comment);
    }
    panel.hint = f.verdict
      ? 'Proposed verdict: ' + (f.verdict === 'accept' ? 'Accept' : 'Overrule') + '. Nothing is recorded yet: choose it with Accept or Overrule under the note' + (f.comment ? ', and save the comment here.' : '.')
      : 'The proposed comment, not saved yet.';
    if (panel.open && panel.target === target) setMode('comment', true);
    else if (!openThread(target, 'comment')) {
      panel.hint = null;
      propStatus[qid] = { text: "What it is on isn't on this page." };
      drawThread();
    }
  }

  // what was typed and not sent: this page's, else the tab's kept copy
  function draftOf(k) {
    if (panel.drafts[k] != null) return panel.drafts[k];
    var kept = rs.draft.get('ia:' + k);
    return kept || null;
  }

  function setMode(mode, focus) {
    panel.mode = mode;
    var a = answers[panel.target] || {};
    var form = q('.ia-form');
    var box = q('.ia-text');
    form.hidden = mode === 'view';
    q('.ia-p-acts').hidden = mode !== 'view';
    q('.ia-status').textContent = '';
    if (mode !== 'view') q('.ia-done').textContent = '';
    // what Edit first says about the proposal it loaded; any other change of mode clears it
    q('.ia-hint').textContent = panel.hint || '';
    q('.ia-hint').hidden = !panel.hint;
    panel.hint = null;
    panel.root.setAttribute('aria-label', (mode === 'ask' ? 'Ask about ' : mode === 'comment' ? 'Comment on ' : 'What you said on ') + label(panel.target));
    if (mode === 'comment') {
      q('.ia-label').textContent = 'Your comment';
      q('.ia-submit').textContent = 'Save comment';
      var d = draftOf(panel.target + '|comment');
      box.value = d != null ? d : a.comment || '';
    } else if (mode === 'ask') {
      q('.ia-label').textContent = 'Ask the planner';
      q('.ia-submit').textContent = 'Send question';
      box.value = draftOf(panel.target + '|ask') || '';
    }
    box.iaSaved = mode === 'comment' ? a.comment || '' : '';
    drawThread();
    q('.ia-submit').textContent = mode === 'comment' ? 'Save comment' : 'Send question';
    q('.ia-key').textContent = rs.keyHint(false, mode === 'ask' ? 'send' : 'save');
    rs.applyOffline();
    place();
    if (focus) {
      if (mode === 'view') (q('.ia-p-acts [data-mode="ask"]')).focus({ preventScroll: true });
      else { box.focus({ preventScroll: true }); box.setSelectionRange(box.value.length, box.value.length); }
    }
  }

  var anchorRect = null;
  var besideHost = null; // the item the panel is about, when opened from it
  function pageRect(r) {
    var sx = window.scrollX, sy = window.scrollY;
    return { left: r.left + sx, right: r.right + sx, top: r.top + sy, bottom: r.bottom + sy, width: r.width };
  }
  // ---- Moving it ----
  // The title bar is a drag handle (pointer events, so mouse, pen and touch)
  // and takes the arrow keys. A moved panel is fixed to the viewport where it
  // was put, whatever is redrawn, saved or scrolled, and stays there when it
  // is opened on another item; closing it puts it back by its anchor next
  // time. The handle always stays in view; across, the panel stays wholly in
  // view when it fits (at phone width it can only be moved up and down).
  function viewport() {
    var vv = window.visualViewport;
    return { left: vv ? vv.offsetLeft : 0, top: vv ? vv.offsetTop : 0, w: vv ? vv.width : document.documentElement.clientWidth, h: vv ? vv.height : window.innerHeight };
  }
  function keepMoved() {
    var p = panel.root;
    var m = panel.moved;
    var v = viewport();
    var w = p.offsetWidth;
    // how far down the panel the handle ends (its border and margins included)
    var head = Math.ceil(q('.ia-p-head').getBoundingClientRect().bottom - p.getBoundingClientRect().top) || 44;
    var minX = v.left + 8;
    var maxX = Math.max(minX, v.left + v.w - Math.min(w, v.w - 16) - 8);
    m.x = Math.max(minX, Math.min(m.x, maxX));
    m.y = Math.max(v.top, Math.min(m.y, v.top + v.h - head));
    p.style.position = 'fixed';
    p.style.left = m.x + 'px';
    p.style.top = m.y + 'px';
  }
  function moveTo(x, y) {
    if (!panel.moved) { var r = panel.root.getBoundingClientRect(); panel.moved = { x: r.left, y: r.top }; }
    var ox = panel.moved.x;
    var oy = panel.moved.y;
    panel.moved.x = x == null ? ox : x;
    panel.moved.y = y == null ? oy : y;
    keepMoved();
    // a preview opened from inside the panel moves with it (it already sits above it)
    var dx = panel.moved.x - ox;
    var dy = panel.moved.y - oy;
    if (pop && !pop.hidden && lastTrigger && panel.root.contains(lastTrigger) && (dx || dy)) {
      pop.style.left = (parseFloat(pop.style.left) || 0) + dx + 'px';
      pop.style.top = (parseFloat(pop.style.top) || 0) + dy + 'px';
    }
  }
  function moveBy(dx, dy) {
    var r = panel.moved || panel.root.getBoundingClientRect();
    moveTo((panel.moved ? r.x : r.left) + dx, (panel.moved ? r.y : r.top) + dy);
  }
  function dragHandle(head) {
    var drag = null;
    head.addEventListener('pointerdown', function (e) {
      // the close button is a control, not part of the handle
      if (e.target.closest('button') || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.preventDefault(); // no text selection while dragging
      head.focus({ preventScroll: true });
      if (!panel.moved) moveBy(0, 0);
      drag = { id: e.pointerId, dx: e.clientX - panel.moved.x, dy: e.clientY - panel.moved.y };
      try { head.setPointerCapture(e.pointerId); } catch (err) {}
      panel.root.classList.add('ia-dragging');
    });
    head.addEventListener('pointermove', function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      moveTo(e.clientX - drag.dx, e.clientY - drag.dy);
    });
    var end = function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      panel.root.classList.remove('ia-dragging');
    };
    head.addEventListener('pointerup', end);
    head.addEventListener('pointercancel', end);
    head.addEventListener('lostpointercapture', end);
    head.addEventListener('keydown', function (e) {
      var step = e.shiftKey ? 80 : 16;
      var d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (!d || e.target !== head || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      moveBy(d[0], d[1]);
    });
  }
  var keepSoon = function () { if (panel.open && panel.moved) keepMoved(); };
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', keepSoon);
    window.visualViewport.addEventListener('scroll', keepSoon);
  }

  function place() {
    var p = panel.root;
    if (panel.moved) return keepMoved();
    p.style.position = '';
    var vw = document.documentElement.clientWidth;
    var vh = window.innerHeight;
    var w = Math.min(448, vw - 16);
    p.style.width = w + 'px';
    // the anchor is kept in page coordinates, so a later redraw doesn't jump
    var sx = window.scrollX, sy = window.scrollY;
    var a = anchorRect;
    var r = { left: a.left - sx, right: a.right - sx, top: a.top - sy, bottom: a.bottom - sy, width: a.width };
    var h = p.offsetHeight;
    var left = Math.max(8, Math.min(r.right - w, vw - w - 8));
    if (r.width > w) left = Math.max(8, Math.min(r.left, vw - w - 8));
    var below = vh - r.bottom - 8;
    // never under the banner pinned at the top (lost connection, revising, updated)
    var min = 8 + (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--conn-h')) || 0);
    var top = below >= h || below >= r.top - min ? r.bottom + 6 : Math.max(min, r.top - h - 6);
    // beside the item, where the window has room for it there, so the item stays readable
    if (besideHost && besideHost.isConnected) {
      var hr = besideHost.getBoundingClientRect().right;
      if (vw - hr - 20 >= w) { left = hr + 12; top = Math.max(min, Math.min(r.top - 4, vh - h - 8)); }
    }
    // never off the bottom of the window when it fits
    if (h <= vh - min - 8) top = Math.min(top, vh - h - 8);
    p.style.left = left + window.scrollX + 'px';
    p.style.top = top + window.scrollY + 'px';
  }

  function openPanel(target, mode, opener, fromPop) {
    if (!panel.root) buildPanel();
    panel.target = target;
    panel.opener = opener;
    panel.trigger = fromPop ? lastTrigger : null;
    var ctx = q('.ia-context');
    ctx.textContent = '';
    if (fromPop) {
      // what the preview showed, so the reader keeps its context
      var r0 = pop.getBoundingClientRect();
      anchorRect = pageRect({ left: r0.left, right: r0.right, top: r0.top, bottom: r0.top, width: r0.width });
      besideHost = null;
      [].forEach.call(pop.childNodes, function (n) { ctx.appendChild(n.cloneNode(true)); });
      [].forEach.call(ctx.querySelectorAll('.ia-acts, .rv'), function (n) { n.remove(); });
    } else {
      var r = opener.getBoundingClientRect();
      anchorRect = pageRect(r);
      var host = opener.closest && opener.closest('aside.note, article.req, li.ent, .card');
      besideHost = host || null;
    }
    ctx.hidden = !ctx.firstChild;
    q('.ia-p-title').textContent = label(target);
    q('.ia-done').textContent = '';
    panel.root.hidden = false;
    panel.open = true;
    setMode(mode, true);
  }

  function closePanel(refocus) {
    if (!panel.open) return;
    panel.open = false;
    panel.drawn = null;
    panel.root.hidden = true;
    // next time it opens by its anchor again
    panel.moved = null;
    panel.root.style.position = '';
    panel.root.classList.remove('ia-dragging');
    if (!refocus) return;
    var back = panel.opener && panel.opener.isConnected && panel.opener.offsetParent !== null && !panel.opener.closest('.note-pop') ? panel.opener : panel.trigger;
    if (back && back.isConnected && back.focus) back.focus({ preventScroll: true });
  }

  var sending = {}; // target|mode|text on its way, so a second press doesn't send it twice
  function submit() {
    var id = panel.target;
    var mode = panel.mode;
    var box = q('.ia-text');
    var status = q('.ia-status');
    var v = box.value;
    var cs = window.connectionState;
    if (!cs.canSave(rs.connection())) { status.textContent = cs.whyNot(rs.connection()); return; }
    var key = id + '|' + mode + '|' + v;
    if (sending[key]) return;
    var failed = function (what, err) {
      delete sending[key];
      // the text stays in the box; the button becomes Retry
      status.textContent = what + err.message + '. What you typed is kept.';
      q('.ia-submit').textContent = 'Retry';
    };
    var done = function (msg) {
      delete sending[key];
      var typed = panel.drafts[id + '|' + mode];
      var here = panel.open && panel.target === id;
      if (here) panel.submitted = mode === 'comment' ? 'comment' : 'ask';
      if (typed != null && typed !== v) {
        // typed on while it was on its way: that stays in the box, unsaved
        if (here) { status.textContent = msg + '. What you typed since is not.'; drawThread(); }
      } else {
        delete panel.drafts[id + '|' + mode];
        rs.draft.clear('ia:' + id + '|' + mode);
        if (here) { setMode('view', true); q('.ia-done').textContent = msg; }
      }
      refresh();
    };
    if (mode === 'comment') {
      var entry = Object.assign({}, answers[id] || targetOf(id), { comment: v.trim() });
      Object.keys(entry).forEach(function (k) {
        var x = entry[k];
        if (x === '' || x == null || (Array.isArray(x) && !x.length)) delete entry[k];
      });
      status.textContent = 'Saving…';
      sending[key] = true;
      return rs.api('POST', '/api/answer', entry).then(function (r) {
        var saved = (r && r.entry) || entry;
        if (Object.keys(saved).length > 1) answers[id] = saved; else delete answers[id];
        done(saved.comment ? 'Comment saved' : 'Comment removed');
      }, function (err) { failed('Not saved: ', err); });
    }
    if (!v.trim()) { status.textContent = 'Write a question first'; return; }
    status.textContent = 'Sending…';
    sending[key] = true;
    return rs.api('POST', '/api/question', Object.assign(targetOf(id), { text: v })).then(function (r) {
      var question = r && r.question;
      if (question) {
        var list = byTarget[id] = byTarget[id] || [];
        if (!list.some(function (x) { return x.id === question.id; })) list.push(question);
        panel.asked = question.id;
      }
      done('Question sent');
    }, function (err) { failed('Not sent: ', err); });
  }

  // On a phone the on-screen keyboard covers the bottom of the screen
  function keepInView() {
    if (!panel.open) return;
    var form = q('.ia-form');
    if (form.hidden) return;
    var vv = window.visualViewport;
    var r = form.getBoundingClientRect();
    var top = vv ? vv.offsetTop : 0;
    var bottom = top + (vv ? vv.height : window.innerHeight);
    // a moved panel doesn't scroll with the page: it moves up itself, as far as its handle allows
    if (panel.moved) { if (r.bottom > bottom - 8) moveBy(0, -(r.bottom - bottom + 8)); return; }
    if (r.bottom > bottom - 8) window.scrollBy(0, r.bottom - bottom + 8);
    else if (r.top < top + 8) window.scrollBy(0, r.top - top - 8);
  }
  // the thread box shrinks with the on-screen keyboard, so the form below it stays in view with it
  function vvHeight() { document.documentElement.style.setProperty('--ia-vvh', viewport().h + 'px'); }
  if (window.visualViewport) {
    vvHeight();
    window.visualViewport.addEventListener('resize', function () { vvHeight(); setTimeout(keepInView, 50); });
  }

  // ---- Using them ----

  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('.ia-acts [data-ia]');
    if (!b) return;
    e.preventDefault();
    var acts = b.closest('.ia-acts');
    var what = b.getAttribute('data-ia');
    openPanel(acts.getAttribute('data-target'), what === 'view' ? 'view' : what, b, Boolean(pop && pop.contains(b)));
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && panel.open) { e.preventDefault(); closePanel(true); }
  });
  // A click elsewhere closes it, but never while there's a box to type in
  document.addEventListener('pointerdown', function (e) {
    if (!panel.open || panel.root.contains(e.target) || panel.mode !== 'view') return;
    if (e.target.closest && e.target.closest('.ia-acts')) return; // opening another
    closePanel(false);
  }, true);
  window.addEventListener('resize', function () { if (panel.open) place(); });
  rs.onConnection(function () { rs.applyOffline(); propOffline(); });

  // ---- Looks ----
  var style = el('style');
  style.textContent = [
    // the pair review-client.js adds to every target; the note and requirement controls stay
    '.rv-common { display: none !important; }',
    // line-height is left to the heading, so the buttons sit in the middle of a pinned bar
    '.ia-acts { font-family: var(--sans); font-size: 0.78rem; font-weight: 400; font-style: normal; white-space: nowrap; letter-spacing: normal; text-transform: none; }',
    '.ia-acts.ia-head { float: right; margin-left: 0.5rem; }',
    '.ia-acts.ia-flex { order: 9; margin-left: auto; flex: none; display: inline-flex; align-items: center; }',
    '.ia-acts.ia-row { display: flex; justify-content: flex-end; align-items: center; min-height: 1.6rem; margin: 0 0 0.2rem; }',
    '.ia-acts button { font: inherit; line-height: 1.4; vertical-align: middle; cursor: pointer; margin-left: 0.25rem; }',
    '.ia-act, .ia-more { padding: 0 0.45rem; border: 1px solid var(--rule); border-radius: 3px; background: var(--surface); color: var(--accent); }',
    '.ia-act:hover, .ia-more:hover, .ia-mark:hover { border-color: var(--accent); }',
    '.ia-mark { display: inline-flex; align-items: center; gap: 0.25rem; padding: 0 0.45rem; border: 1px solid var(--accent); border-radius: 1rem; background: var(--surface); color: var(--accent); font-weight: 600; }',
    '.ia-mark[hidden] { display: none; }',
    '.ia-mark.ia-new { background: var(--accent); color: var(--bg); }',
    '.ia-new-tag { font-size: 0.72rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; }',
    '.ia-acts button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; opacity: 1; }',
    // a device that hovers: the two actions show on hover or focus, in space kept for them
    '@media (hover: hover) {',
    '  .ia-more { display: none; }',
    '  .ia-act { opacity: 0; transition: opacity 0.12s; }',
    '  .ia-acts.ia-show .ia-act, .ia-acts.ia-showf .ia-act, .ia-acts:focus-within .ia-act, .note-pop .ia-act { opacity: 1; }',
    '}',
    // touch: one "more" button on each item opens the panel with the two actions; in a preview they show at once
    '@media (hover: none) {',
    '  :root { --bar1: 44px; --bar2: 44px; }',
    '  .ia-act { display: none; }',
    '  .note-pop .ia-act { display: inline-flex; }',
    '  .note-pop .ia-more { display: none; }',
    '  .ia-acts button { min-height: 44px; min-width: 44px; box-sizing: border-box; align-items: center; justify-content: center; }',
    '  .ia-more { display: inline-flex; font-size: 1.1rem; line-height: 1; }',
    '  .ia-acts.ia-row { min-height: 44px; }',
    '}',
    '@media (prefers-reduced-motion: reduce) { .ia-act { transition: none; } }',
    // the panel
    '.ia-panel { position: absolute; z-index: 21; box-sizing: border-box; max-width: calc(100vw - 16px); background: var(--surface); color: var(--fg); border: 1px solid var(--accent); border-radius: 4px; box-shadow: 0 4px 18px rgba(0, 0, 0, 0.28); padding: 0.2rem 0.7rem 0.6rem; font-size: 0.9rem; }',
    '.ia-panel[hidden], .ia-panel [hidden] { display: none; }',
    // the title bar is the drag handle; only it takes touch for itself, so the content still scrolls
    '.ia-p-head { display: flex; align-items: center; gap: 0.4rem; margin: -0.2rem -0.7rem 0; padding: 0 0.3rem 0 0.5rem; border-bottom: 1px solid var(--rule); border-radius: 4px 4px 0 0; background: var(--accent-tint); cursor: move; touch-action: none; user-select: none; -webkit-user-select: none; }',
    '.ia-p-head:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }',
    '.ia-dragging, .ia-dragging .ia-p-head { cursor: grabbing; }',
    '.ia-dragging { box-shadow: 0 8px 28px rgba(0, 0, 0, 0.35); }',
    '.ia-grip { color: var(--muted); font-size: 1rem; line-height: 1; }',
    '.ia-p-title { flex: 1; margin: 0.3rem 0; font-weight: 600; overflow-wrap: anywhere; }',
    '.ia-close { min-width: 2.2rem; min-height: 2.2rem; border: 0; background: none; color: var(--fg); font: inherit; font-size: 1.3rem; line-height: 1; cursor: pointer; }',
    '.ia-context { max-height: 9rem; overflow: auto; border-bottom: 1px solid var(--rule); font-size: 0.85rem; }',
    '.ia-context .note { margin: 0.3rem 0; }',
    '.ia-context .peek-head { margin: 0.3rem 0; }',
    '.ia-thread { max-height: min(26rem, 55vh, calc(var(--ia-vvh, 100vh) - 14rem)); min-height: 5rem; overflow: auto; overscroll-behavior: contain; }',
    '.ia-cue { display: block; margin: 0.3rem auto 0; font: inherit; font-size: 0.8rem; padding: 0.1rem 0.8rem; border: 1px solid var(--accent); border-radius: 999px; background: var(--accent-tint); color: var(--fg); cursor: pointer; }',
    '@media (pointer: coarse), (max-width: 700px) { .ia-cue { min-height: 44px; } }',
    window.threadView.css,
    'aside.note > .ia-outcome { margin-top: 0.5rem; }',
    '.ia-empty { color: var(--muted); margin: 0.5rem 0; }',
    '.ia-hint { margin: 0.5rem 0 0; padding: 0.25rem 0.5rem; border-left: 3px solid var(--accent); background: var(--accent-tint); font-size: 0.85rem; }',
    '.ia-label { display: block; margin: 0.5rem 0 0.2rem; color: var(--muted); }',
    '.ia-text { font: inherit; width: 100%; box-sizing: border-box; background: var(--bg); color: var(--fg); border: 1px solid var(--rule); border-radius: 3px; padding: 0.35rem; resize: vertical; }',
    '.ia-row-btns, .ia-p-acts { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; margin-top: 0.4rem; }',
    '.ia-btn { font: inherit; padding: 0.15rem 0.7rem; border: 1px solid var(--rule); border-radius: 3px; background: var(--surface); color: var(--fg); cursor: pointer; }',
    '.ia-btn:hover { border-color: var(--accent); }',
    '.ia-submit { background: var(--accent); border-color: var(--accent); color: var(--bg); }',
    '.ia-status { color: var(--muted); }',
    '.ia-key { color: var(--muted); font-size: 0.8rem; visibility: hidden; }',
    '.ia-form:focus-within .ia-key { visibility: visible; }',
    '@media (hover: none), (pointer: coarse) { .ia-key { display: none; } }',
    '@media (pointer: coarse), (max-width: 700px) {',
    '  .ia-btn, .ia-close { min-height: 44px; min-width: 44px; }',
    '  .ia-p-head { min-height: 44px; }',
    '  .ia-text { font-size: 16px; padding: 0.5rem; }',
    '}',
  ].join('\n');
  document.head.appendChild(style);

  // ---- For other scripts (the progress widget) ----
  // open(target): scrolls to the first place the item's actions sit (opening
  // any fold around it) and opens its thread; target is a target id such as
  // "note:<key>", "on:<reference>" or "at:<address>". Returns false when the
  // item has no actions on the page. isNew(question): an unseen reply.
  // A target no longer in the plan has no place on the page: with `opener`
  // (the widget's row), its thread opens there, to read only.
  function openThread(target, mode, opener) {
    if (!state) return false;
    var acts = [].find.call(document.querySelectorAll('.ia-acts[data-target]'), function (a) {
      return a.getAttribute('data-target') === target && live.has(a) && !a.closest('template, .note-pop, .diagram-viewer, .ia-panel, [hidden]');
    });
    if (!acts && opener && !names[target] && (byTarget[target] || []).length) {
      openPanel(target, 'view', opener, false);
      q('.ia-p-acts').hidden = true;
      moveBy(0, 0); // held in the window like the pill it opened by, not left behind on scroll
      q('.ia-close').focus({ preventScroll: true });
      return true;
    }
    if (!acts) return false;
    window.reviewPage.jumpTo(acts);
    var opener = [].find.call(acts.querySelectorAll('button'), function (b) { return !b.hidden && b.offsetParent !== null; }) || acts;
    openPanel(target, mode || 'view', opener, false);
    return true;
  }
  // Every reply and outcome at once, for the progress widget's "Mark all as read".
  function markAllSeen() {
    var qs = ((state && state.questions) || []).filter(function (q) { return q && typeof q === 'object'; });
    markSeen(qs, null);
    Object.keys(answers).forEach(function (id) { markSeen([], id); });
  }
  window.itemActions = { open: openThread, isNew: isNew, markAllSeen: markAllSeen };

  rs.onState(apply);
})();
