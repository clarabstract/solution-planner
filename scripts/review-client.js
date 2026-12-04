// The review server's client script. The server inlines it into the page it
// serves, never into the static export. Plain browser JavaScript.
//
// It takes the token from the page's URL once and sends it as a header on
// every request after that. It listens for the server's events: `reload`
// (the plan's files changed: if the plan now differs, a notice offers a
// reload, which keeps the reader's place; nothing reloads by itself) and
// `state` (answers or questions changed).
(function () {
  var cfg = window.REVIEW_SERVER || {};
  var token = new URLSearchParams(location.search).get('token') || '';
  var listeners = [];

  // ---- The connection ----
  // connection-state.js decides the state from what happens; this feeds it
  // every API call and the event stream, and tells whoever listens.
  var cs = window.connectionState;
  var conn = cs.initial;
  var connListeners = [];
  function feed(ev) {
    var next = cs.reduce(conn, ev, Date.now());
    if (next === conn) return;
    conn = next;
    connListeners.forEach(function (f) { try { f(conn); } catch (e) {} });
    // "Reconnected" shows briefly, then the state goes back to plain connected
    if (conn.status === 'connected' && conn.recovered) setTimeout(function () { feed({ type: 'ok' }); }, 3000);
  }
  var NO_SERVER = "Can't reach the review server";

  function api(method, path, body) {
    // a save from a page that is out of date brings back a dismissed notice
    if (method !== 'GET' && (upd.plan || upd.build)) { upd = cs.noticeReduce(upd, { type: 'write' }); showNotice(); }
    var opts = { method: method, headers: { 'X-Review-Token': token } };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(path, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (!r.ok) {
          feed({ type: 'fail', status: r.status });
          var e = new Error(r.status === 403 || r.status === 421 ? 'This link no longer works: the review server now uses a new one' : data.error || ('HTTP ' + r.status));
          e.status = r.status;
          throw e;
        }
        feed({ type: 'ok' });
        return data;
      });
    }, function () {
      feed({ type: 'fail', network: true });
      var e = new Error(NO_SERVER);
      e.network = true;
      throw e;
    });
  }

  // Unsaved text survives a reload, per tab: sessionStorage, if it is there.
  var draftKey = function (k) { return 'review-draft:' + location.pathname + '|' + k; };
  var draft = {
    get: function (k) { try { return sessionStorage.getItem(draftKey(k)) || ''; } catch (e) { return ''; } },
    set: function (k, v) { try { if (v) sessionStorage.setItem(draftKey(k), v); else sessionStorage.removeItem(draftKey(k)); } catch (e) {} },
    clear: function (k) { try { sessionStorage.removeItem(draftKey(k)); } catch (e) {} },
  };

  // Reloads keeping the reader's place, open folds and view (the page's own
  // script saves them); `changes` opens the reloaded page on that comparison.
  function reload(changes) {
    if (window.reviewPage) window.reviewPage.savePlace();
    if (typeof changes !== 'string') return location.reload();
    var p = new URLSearchParams(location.search);
    p.set('changes', changes);
    location.assign(location.pathname + '?' + p.toString());
  }

  // A newer plan or newer code: never a reload by itself, only a notice with
  // Reload and Dismiss (connection-state.js decides when it shows), and, when
  // there is something to compare with, "Reload and show changes".
  var upd = cs.noticeInitial;
  var notice = null;
  var changesSource; // the default comparison source once asked: its id, or false for none
  function outdated(kind, target, detail) {
    upd = cs.noticeReduce(upd, { type: kind, target: target, detail: detail });
    showNotice();
  }
  function askSources() {
    fetch('/api/changes/sources', { headers: { 'X-Review-Token': token } }).then(function (r) { return r.ok ? r.json() : {}; }).then(function (s) {
      var first = s && s.sources && s.sources[0];
      changesSource = first && typeof first.id === 'string' ? first.id : false;
      showNotice();
    }, function () { changesSource = undefined; }); // asked again the next time the notice is drawn
  }
  function showNotice() {
    if (!document.body) return;
    var text = cs.noticeText(upd);
    if (!text) { if (notice) notice.hidden = true; return; }
    if (!notice) {
      notice = el('div', { cls: 'rv-update', role: 'status' }, [el('span', { cls: 'rv-update-msg' })]);
      var go = el('button', { type: 'button', cls: 'rv-btn', text: 'Reload' });
      go.addEventListener('click', function () { reload(); });
      var diff = el('button', { type: 'button', cls: 'rv-btn rv-update-changes', text: 'Reload and show changes', hidden: '' });
      diff.addEventListener('click', function () { reload(changesSource); });
      var no = el('button', { type: 'button', cls: 'rv-btn', text: 'Dismiss', 'aria-label': 'Dismiss this notice' });
      no.addEventListener('click', function () { upd = cs.noticeReduce(upd, { type: 'dismiss' }); showNotice(); });
      notice.appendChild(go);
      notice.appendChild(diff);
      notice.appendChild(no);
      document.body.appendChild(notice);
    }
    if (upd.plan && changesSource === undefined) { changesSource = null; askSources(); }
    notice.querySelector('.rv-update-msg').textContent = text;
    notice.querySelector('.rv-update-changes').hidden = !(upd.plan && changesSource);
    notice.hidden = false;
  }

  // Server-sent events over fetch, so the token travels as a header like
  // every other request (EventSource can't send one).
  //
  // A phone that sleeps or changes network can leave the stream dead without
  // an error, so a stream silent for longer than the server's heartbeat
  // allows is dropped, and the page reconnects when it wakes, comes back
  // online, or the stream fails. After reconnecting it never assumes it
  // missed nothing: it fetches the state again, and shows the notice if the
  // plan's version differs from the one the page was drawn from.
  var SILENT_MS = 40000;
  var version = null; // the plan version this page was drawn from
  var current = null; // { ctl, timer } for the open stream
  var retry = 0;
  var connected = false;

  function stop() {
    if (!current) return;
    clearTimeout(current.timer);
    try { current.ctl.abort(); } catch (e) {}
    current = null;
    connected = false;
  }
  function fetchState() {
    return fetch('/api/state', { headers: { 'X-Review-Token': token } }).then(function (r) {
      if (!r.ok) {
        feed({ type: 'fail', status: r.status });
        // the server's reason, such as why the plan can't be read, goes into the notice
        return r.json().catch(function () { return {}; }).then(function (data) {
          var e = new Error('state ' + r.status); e.status = r.status; e.reason = typeof data.error === 'string' ? data.error.split('\n')[0].slice(0, 300) : ''; throw e;
        });
      }
      feed({ type: 'ok' });
      return r.json();
    }, function (e) { feed({ type: 'fail', network: true }); throw e; });
  }
  function onState(s) {
    if (cfg.error) return reload(); // the plan can be read again
    if (!version) version = s.version;
    if (s.version && s.version !== version) outdated('plan', s.version, cs.revisionDetail(s.revision));
    if (cfg.build && s.build && s.build !== cfg.build) outdated('build', s.build);
    listeners.forEach(function (f) { f(s); });
  }
  function listen(isRetry) {
    stop();
    if (conn.status === 'expired') return; // a new link is needed; retrying is pointless
    var me = { ctl: new AbortController(), timer: 0 };
    current = me;
    var alive = function () {
      clearTimeout(me.timer);
      me.timer = setTimeout(function () { if (current === me) { stop(); feed({ type: 'drop' }); later(); } }, SILENT_MS);
    };
    alive();
    var buf = '';
    fetch('/api/events', { headers: { 'X-Review-Token': token }, signal: me.ctl.signal, cache: 'no-store' }).then(function (r) {
      if (!r.ok || !r.body) { var refused = new Error('events refused'); refused.status = r.status; throw refused; }
      connected = true;
      feed({ type: 'ok' });
      retry = 0;
      // whatever happened while away, start from the server's state now
      if (isRetry || cfg.error) fetchState().then(onState, function () {});
      var reader = r.body.getReader();
      var dec = new TextDecoder();
      function pump() {
        return reader.read().then(function (x) {
          if (current !== me) return;
          if (x.done) throw new Error('events ended');
          alive();
          buf += dec.decode(x.value, { stream: true });
          var i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            var chunk = buf.slice(0, i);
            buf = buf.slice(i + 2);
            var ev = 'message';
            var data = '';
            chunk.split('\n').forEach(function (line) {
              if (line.indexOf('event: ') === 0) ev = line.slice(7);
              else if (line.indexOf('data: ') === 0) data += line.slice(6);
            });
            // the plan's files changed: the error page reloads (it has nothing to lose); any
            // other page asks for the state, and says so only if the plan really differs
            if (ev === 'reload') {
              if (cfg.error) return reload();
              fetchState().then(onState, function (e) {
                if (!e || e.status !== 503) return;
                // the server can't read the plan, so it isn't holding a copy of it either
                revision = null;
                drawBanner();
                outdated('plan', 'unreadable', e.reason ? 'The new version can\'t be shown. ' + e.reason : null);
              });
            }
            if (ev === 'state' && data) onState(JSON.parse(data));
          }
          return pump();
        });
      }
      return pump();
    }).catch(function (err) {
      if (current !== me) return;
      stop();
      if (err && err.status) feed({ type: 'fail', status: err.status });
      else feed({ type: 'drop' });
      later();
    });
  }
  function later() {
    if (conn.status === 'expired') return;
    // 1s, 2s, 4s ... up to 30s between tries
    var wait = Math.min(30000, 1000 * Math.pow(2, retry++));
    setTimeout(function () { if (!current) listen(true); }, wait);
  }
  function wake() { if (!connected) { retry = 0; listen(true); } }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { stop(); listen(true); } });
  window.addEventListener('online', function () { stop(); listen(true); });
  window.addEventListener('pageshow', function (e) { if (e.persisted) { stop(); listen(true); } });
  window.addEventListener('focus', wake);
  listen(false);

  window.reviewServer = {
    api: api,
    // The server recorded an entry the reviewer chose but did not type (a proposed answer
    // used): show it in the boxes now, over any text typed or kept there, which it replaces.
    adopt: function (entry) {
      if (!entry || typeof entry !== 'object') return;
      var id = tid(entry);
      answers[id] = entry;
      wrapsFor(id).forEach(function (w) {
        [].forEach.call(w.querySelectorAll('[data-rv-answer], [data-rv-comment]'), function (b) { b.rvDirty = false; });
      });
      draft.clear(id + '|answer');
      draft.clear(id + '|comment');
      refresh();
    },
    onState: function (f) { listeners.push(f); },
    error: !!cfg.error,
    connection: function () { return conn; },
    onConnection: function (f) { connListeners.push(f); },
    draft: draft,
    applyOffline: function () { if (applyOffline) applyOffline(); },
    isSendKey: isSendKey,
    keyHint: keyHint,
  };
  if (cfg.error) return; // the error page only waits for a reload

  // ---- The banner ----
  // Shown in every state but connected: pinned to the top of the viewport,
  // over the page (nothing moves), above the pinned headings, which step down
  // by its height (--conn-h) while it shows.
  // It also says when the planner is revising the plan (the server's state.revision).
  var banner = null;
  var tick = 0;
  var revision = null;
  listeners.push(function (s) { revision = s.revision || null; drawBanner(); });
  function drawBanner() {
    var b = cs.bannerWith(conn, Date.now(), revision);
    if (!b) {
      if (banner) { banner.hidden = true; document.documentElement.classList.remove('rv-conn-on'); document.documentElement.style.removeProperty('--conn-h'); }
      clearInterval(tick); tick = 0;
      return;
    }
    if (!banner) {
      banner = el('div', { cls: 'rv-conn' });
      document.body.appendChild(banner);
    }
    banner.hidden = false;
    banner.className = 'rv-conn rv-conn-' + b.tone;
    banner.setAttribute('role', b.role);
    if (banner.textContent !== b.text) banner.textContent = b.text;
    document.documentElement.classList.add('rv-conn-on');
    document.documentElement.style.setProperty('--conn-h', banner.offsetHeight + 'px');
    if (!tick && conn.status !== 'expired' && conn.status !== 'connected') tick = setInterval(drawBanner, 1000);
    if (tick && (conn.status === 'expired' || conn.status === 'connected')) { clearInterval(tick); tick = 0; }
  }

  // Buttons that send something are off while the server can't be reached;
  // the text boxes stay editable, so nothing typed is lost.
  var SENDERS = '.rv-field .rv-btn, .rv-row [data-verdict], .rv-check input, .rv-missing .rv-btn, .ia-submit';
  function applyOffline() {
    var ok = cs.canSave(conn);
    var why = cs.whyNot(conn);
    [].forEach.call(document.querySelectorAll(SENDERS), function (b) {
      if (b.closest('.rv-fail')) return;
      b.disabled = !ok;
      if (!ok) b.title = why; else if (b.title === cs.whyNot({ status: 'reconnecting' }) || b.title === cs.whyNot({ status: 'expired' })) b.removeAttribute('title');
    });
  }
  connListeners.push(function () { drawBanner(); applyOffline(); });

  // ---- Controls ---------------------------------------------------------------
  // Deliberately plain, and kept in one place so the page's layout can change
  // around them. Where they go comes from the server's state, which names
  // each target's element id; notes are found by their data-note attribute.
  // Everything this adds has the class "rv", so copies of it can be found.

  var state = null;
  var answers = {}; // target id -> entry
  var byTarget = {}; // target id -> questions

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
    (kids || []).forEach(function (k) { if (k) n.appendChild(k); });
    return n;
  }

  // Sends the whole entry for a target, with `change` applied. `extra` goes
  // with this request only and is never kept in the entry.
  function save(id, change, statusEl, extra) {
    var entry = Object.assign({}, answers[id] || targetOf(id), change);
    Object.keys(entry).forEach(function (k) {
      var v = entry[k];
      if (v === '' || v == null || (Array.isArray(v) && !v.length)) delete entry[k];
    });
    if (statusEl) statusEl.textContent = 'Saving…';
    // the next save builds on this one, even before the server's state comes back
    var before = answers[id];
    answers[id] = entry;
    refresh();
    return api('POST', '/api/answer', extra ? Object.assign({}, entry, extra) : entry).then(function () {
      clearFail(id);
      if (statusEl) statusEl.textContent = 'Saved';
      return true;
    }, function (err) {
      // back to what is really saved (a tick or verdict that didn't take), and say so on the control
      if (answers[id] === entry) { if (before) answers[id] = before; else delete answers[id]; refresh(); }
      if (statusEl) statusEl.textContent = 'Not saved: ' + err.message;
      showFail(id, err.message, function () { return save(id, change, statusEl, extra); });
      return false;
    });
  }

  // A failed save shows on the control it came from, with Retry.
  function wrapsFor(id) { return [].filter.call(document.querySelectorAll('[data-rv]'), function (w) { return w.getAttribute('data-rv') === id && !w.closest('template'); }); }
  function clearFail(id) { wrapsFor(id).forEach(function (w) { var f = w.querySelector(':scope > .rv-fail'); if (f) f.remove(); }); }
  function showFail(id, message, retry) {
    wrapsFor(id).forEach(function (w) {
      var f = w.querySelector(':scope > .rv-fail');
      if (f) f.remove();
      var retryBtn = el('button', { type: 'button', cls: 'rv-btn rv-small', text: 'Retry' });
      retryBtn.addEventListener('click', function () { clearFail(id); retry(); });
      w.appendChild(el('p', { cls: 'rv-fail', role: 'alert' }, [el('span', { text: 'Not saved: ' + message + '. What you entered is kept. ' }), retryBtn]));
    });
  }

  // ---- Saving from the keyboard ----
  // Ctrl+Enter (Cmd+Enter on a Mac) saves or sends from any text box; in a
  // one-line box plain Enter does too. Never while an input method is still
  // composing (Enter then picks the word), nor from a key held down.
  function isSendKey(e, single) {
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || e.repeat) return false;
    return Boolean(single || e.ctrlKey || e.metaKey);
  }
  // said beside the box being typed in; not on touch screens (see the styles)
  function keyHint(single, verb) {
    var mod = /Mac|iPhone|iPad/.test((window.navigator && window.navigator.platform) || '') ? 'Cmd' : 'Ctrl';
    return (single ? 'Enter' : mod + '+Enter') + ' to ' + verb;
  }

  // A labelled text box with a button; `onSave(text)` returns a promise.
  function textBox(label, button, onSave, opts) {
    opts = opts || {};
    var id = 'rv-' + Math.random().toString(36).slice(2);
    var box = el(opts.single ? 'input' : 'textarea', { id: id, cls: 'rv-text', rows: '3' });
    if (opts.single) box.type = 'text';
    var status = el('span', { cls: 'rv-status', 'aria-live': 'polite' });
    var btn = el('button', { type: 'button', cls: 'rv-btn', text: button });
    var hint = el('span', { cls: 'rv-hint', text: keyHint(opts.single, /^Send/.test(button) ? 'send' : 'save') });
    var sending = null; // the text on its way, so a second press doesn't send it twice
    function send() {
      if (!cs.canSave(conn)) { status.textContent = cs.whyNot(conn); return; }
      var text = box.value;
      if (sending === text) return;
      sending = text;
      Promise.resolve(onSave(text, status)).then(function (keep) {
        sending = null;
        if (keep === false) { box.rvDirty = true; return; } // not saved: the text stays, and nothing overwrites it
        if (box.value !== text) return; // typed on since: that is not saved yet
        box.rvDirty = false;
        if (opts.key) draft.clear(opts.key);
        if (opts.clear) box.value = '';
      });
    }
    btn.addEventListener('click', send);
    box.addEventListener('keydown', function (e) {
      if (!isSendKey(e, opts.single)) return;
      e.preventDefault();
      send(); // not btn.click(): the button is off while disconnected, and this says why
    });
    // "Saved" is about the text as it was
    box.addEventListener('input', function () { status.textContent = ''; });
    if (opts.key) {
      var kept = draft.get(opts.key);
      if (kept) { box.value = kept; box.rvDirty = true; }
      box.addEventListener('input', function () { draft.set(opts.key, box.value); });
    }
    return { root: el('div', { cls: 'rv-field' }, [el('label', { for: id, text: label }), box, el('div', { cls: 'rv-row' }, [btn, status, hint])]), box: box, status: status };
  }

  // The "comment" and "ask" pair every target gets.
  function commentAndAsk(id) {
    var wrap = el('div', { cls: 'rv rv-common', 'data-rv': id });
    var comment = textBox('Comment', 'Save comment', function (v, s) { return save(id, { comment: v }, s); }, { key: id + '|comment' });
    comment.box.setAttribute('data-rv-comment', '');
    var cDetails = el('details', { cls: 'rv-more' }, [el('summary', { text: 'comment' }), comment.root]);
    var ask = textBox('Ask the planner', 'Send question', function (v, s) {
      if (!v.trim()) { s.textContent = 'Write a question first'; return false; }
      s.textContent = 'Sending…';
      var body = Object.assign(targetOf(id), { text: v });
      return api('POST', '/api/question', body).then(function () { s.textContent = 'Sent'; }, function (err) { s.textContent = 'Not sent: ' + err.message + '. Your question is kept.'; return false; });
    }, { clear: true, key: id + '|ask' });
    var aDetails = el('details', { cls: 'rv-more' }, [el('summary', { text: 'ask' }), ask.root]);
    wrap.appendChild(el('div', { cls: 'rv-pair' }, [cDetails, aDetails]));
    wrap.appendChild(el('div', { cls: 'rv-questions', 'data-rv-questions': '' }));
    return wrap;
  }

  // what a target's element says an answer on it can hold (data-accepts)
  function accepts(node, field) { return (' ' + (node.getAttribute('data-accepts') || '') + ' ').indexOf(' ' + field + ' ') >= 0; }

  // A note takes an answer (when it asks a question) or a verdict.
  function noteControls(key, answerable) {
    var id = 'note:' + key;
    var wrap = el('div', { cls: 'rv rv-note', 'data-rv': id });
    if (answerable) {
      var answer = textBox('Your answer', 'Save answer', function (v, s) { return save(id, { answer: v }, s); }, { key: id + '|answer' });
      answer.box.setAttribute('data-rv-answer', '');
      wrap.appendChild(answer.root);
    } else {
      var status = el('span', { cls: 'rv-state', 'data-rv-state': '', 'aria-live': 'polite' });
      var group = el('div', { cls: 'rv-row', role: 'group', 'aria-label': 'Verdict' }, [
        el('button', { type: 'button', cls: 'rv-btn', 'data-verdict': 'accept', 'aria-pressed': 'false', text: 'Accept' }),
        el('button', { type: 'button', cls: 'rv-btn', 'data-verdict': 'overrule', 'aria-pressed': 'false', text: 'Overrule' }),
        status,
      ]);
      group.addEventListener('click', function (e) {
        var b = e.target.closest('[data-verdict]');
        if (!b) return;
        var v = b.getAttribute('data-verdict');
        var same = answers[id] && answers[id].verdict === v;
        var saving = save(id, { verdict: same ? '' : v }); // pressing it again takes the verdict back
        // an overrule says what instead: with no comment yet, its comment box opens, by the note
        if (v !== 'overrule' || same || (answers[id] || {}).comment) return;
        saving.then(function (ok) {
          var note = ok && (answers[id] || {}).verdict === 'overrule' && wrap.closest('[data-accepts]');
          var acts = note && [].find.call(note.querySelectorAll('.ia-acts'), function (a) { return a.getAttribute('data-target') === id; });
          var open = acts && [].find.call(acts.querySelectorAll('[data-ia="comment"], [data-ia="view"].ia-more'), function (x) { return x.offsetParent !== null; });
          if (!open) return;
          open.click();
          // on a touch screen the panel opens on the thread: go on to its comment box
          var write = open.classList.contains('ia-more') && document.querySelector('.ia-panel:not([hidden]) .ia-p-acts [data-mode="comment"]');
          if (write) write.click();
        });
      });
      wrap.appendChild(group);
    }
    wrap.appendChild(commentAndAsk(id));
    return wrap;
  }

  // Cases are reviewed up front only for a high requirement, so only it gets
  // the box to tick and the one for a missing case. What was saved on another
  // (it may have been high then) is still shown.
  function requirementControls(on, high) {
    var id = 'on:' + on;
    var wrap = el('div', { cls: 'rv rv-req' + (high ? '' : ' rv-req-routine'), 'data-rv': id });
    if (!high) {
      wrap.appendChild(el('p', { cls: 'rv-reviewed', 'data-rv-reviewed': '', text: 'Cases reviewed', hidden: '' }));
      wrap.appendChild(el('p', { cls: 'rv-changed', 'data-rv-changed': '', hidden: '' }));
      wrap.appendChild(el('ul', { cls: 'rv-missing', 'data-rv-missing': '', 'aria-label': 'Missing cases' }));
      wrap.appendChild(commentAndAsk(id));
      return wrap;
    }
    var cb = el('input', { type: 'checkbox', 'data-rv-cases': '' });
    // a tick records the cases as the page shows them, so it says which version that is
    cb.addEventListener('change', function () { save(id, { cases: cb.checked ? 'reviewed' : '', casesChanged: '' }, null, cb.checked ? { seen: version } : null); });
    // the label wraps the box, so the whole label is the touch target
    wrap.appendChild(el('div', { cls: 'rv-row' }, [el('label', { cls: 'rv-check' }, [cb, document.createTextNode('Cases reviewed')])]));
    wrap.appendChild(el('p', { cls: 'rv-changed', 'data-rv-changed': '', hidden: '' }));
    wrap.appendChild(el('ul', { cls: 'rv-missing', 'data-rv-missing': '' }));
    var add = textBox('Add a missing case', 'Add', function (v, s) {
      if (!v.trim()) return false;
      var list = ((answers[id] || {}).missing || []).concat([v.trim()]);
      return save(id, { missing: list }, s);
    }, { single: true, clear: true, key: id + '|missing' });
    add.root.classList.add('rv-add-case');
    // behind a disclosure, like comment and ask, so thirty requirements don't show thirty empty boxes
    wrap.appendChild(el('details', { cls: 'rv-more' }, [el('summary', { text: 'add a missing case' }), add.root]));
    wrap.appendChild(commentAndAsk(id));
    return wrap;
  }

  // ---- Putting them on the page ----

  // previews and copies of the page (marked by the page: data-preview, data-copy) get no controls
  function skip(node) { return node.closest('[data-preview], template, [data-copy]'); }

  // returns how many notes got controls
  function attachNotes(root) {
    var count = 0;
    [].forEach.call(root.querySelectorAll('[data-accepts][data-target^="note:"]'), function (aside) {
      if (skip(aside) || aside.querySelector(':scope > .rv')) return;
      var key = aside.getAttribute('data-target').slice(5);
      var n = (state.notes || []).find(function (x) { return x.note === key; });
      if (n) { aside.appendChild(noteControls(n.note, accepts(aside, 'answer'))); count++; }
    });
    return count;
  }

  function attachAll() {
    attachNotes(document);
    (state.items || []).forEach(function (it) {
      var node = document.getElementById(it.dom);
      if (!node || node.querySelector(':scope > .rv')) return;
      node.appendChild(accepts(node, 'cases') ? requirementControls(it.on, node.getAttribute('data-attention') === 'high') : commentAndAsk('on:' + it.on));
    });
    // the parts of the walkthrough the page marks as taking a comment
    var walk = {};
    (state.walkthrough || []).forEach(function (w) { walk[w.at] = true; });
    [].forEach.call(document.querySelectorAll('[data-accepts][data-target^="at:"]'), function (node) {
      var at = node.getAttribute('data-target').slice(3);
      if (!walk[at] || skip(node) || node.querySelector(':scope > .rv')) return;
      var c = commentAndAsk('at:' + at);
      // right under its heading, when it has one of its own (a section)
      var h = node.hasAttribute('data-target-head') ? null : node.querySelector(':scope > [data-target-head]');
      if (h) return h.insertAdjacentElement('afterend', c);
      node.appendChild(c);
    });
  }

  // Lazily copied card bodies and previews copy the controls' markup without
  // their behaviour: drop those copies, and give copied notes their own.
  new MutationObserver(function (records) {
    if (!state) return;
    var attached = false;
    records.forEach(function (r) {
      [].forEach.call(r.addedNodes, function (n) {
        // the controls' own changes (lists, questions) are not copies
        if (n.nodeType !== 1 || n.closest('.rv')) return;
        [].forEach.call(n.querySelectorAll('.rv'), function (x) { if (!x.rvLive) x.parentNode.removeChild(x); });
        if (!skip(n) && attachNotes(n)) attached = true;
      });
    });
    if (attached) refresh();
  }).observe(document.body, { childList: true, subtree: true });

  // ---- Showing the state ----

  function refresh() {
    [].forEach.call(document.querySelectorAll('.rv'), function (x) { x.rvLive = true; });
    [].forEach.call(document.querySelectorAll('[data-rv]'), function (wrap) {
      var id = wrap.getAttribute('data-rv');
      var a = answers[id] || {};
      [].forEach.call(wrap.querySelectorAll(':scope > .rv-row [data-verdict]'), function (b) {
        b.setAttribute('aria-pressed', String(a.verdict === b.getAttribute('data-verdict')));
      });
      var st = wrap.querySelector(':scope > .rv-row [data-rv-state]');
      if (st) st.textContent = a.verdict === 'accept' ? 'Accepted' : a.verdict === 'overrule' ? 'Overruled' : 'Not decided';
      var put = function (sel, v) { var b = wrap.querySelector(sel); if (b && b !== document.activeElement && !b.rvDirty) b.value = v || ''; };
      put(':scope > .rv-field [data-rv-answer]', a.answer);
      put(':scope > .rv-pair [data-rv-comment], :scope details [data-rv-comment]', a.comment);
      var cb = wrap.querySelector(':scope > .rv-row [data-rv-cases]');
      if (cb) cb.checked = reviewedNow(a);
      var was = wrap.querySelector(':scope > [data-rv-reviewed]');
      if (was) was.hidden = !reviewedNow(a);
      var changed = wrap.querySelector(':scope > [data-rv-changed]');
      if (changed) {
        changed.hidden = !a.casesChanged;
        changed.textContent = changedText(a);
      }
      var ul = wrap.querySelector(':scope > [data-rv-missing]');
      if (ul) {
        ul.textContent = '';
        (a.missing || []).forEach(function (m, i) {
          var rm = el('button', { type: 'button', cls: 'rv-btn rv-small', text: 'remove', 'aria-label': 'Remove missing case: ' + m });
          rm.addEventListener('click', function () {
            var list = (answers[id].missing || []).slice();
            list.splice(i, 1);
            save(id, { missing: list });
          });
          ul.appendChild(el('li', {}, [el('span', { text: m }), document.createTextNode(' '), rm]));
        });
      }
      var qs = wrap.querySelector('[data-rv-questions]');
      if (qs) {
        qs.textContent = '';
        // a copy kept out of sight (item-actions.js hides this pair): proposals without their buttons
        qs.innerHTML = window.threadView.html({ readOnly: true, questions: (byTarget[id] || []).map(function (q) { return { q: q }; }) });
      }
      // what the open-only filter hides
      var host = wrap.parentElement;
      if (wrap.classList.contains('rv-note')) toggleDone(host, Boolean(a.verdict || a.answer));
      if (wrap.classList.contains('rv-req')) toggleDone(host, reviewedNow(a));
    });
    markCases();
    progress();
    applyOffline();
  }
  // "unreviewed" goes from a cases control, wherever it is, once they are marked reviewed
  function markCases() {
    [].forEach.call(document.querySelectorAll('[data-case-state]'), function (mark) {
      var host = mark.closest('[data-accepts][data-target^="on:"]');
      var target = host ? host.getAttribute('data-target') : '';
      var known = (state.items || []).some(function (x) { return 'on:' + x.on === target; });
      var a = known ? answers[target] || {} : {};
      mark.hidden = reviewedNow(a);
      mark.textContent = a.casesChanged ? ' · changed since reviewed' : ' · unreviewed';
    });
  }
  // A tick counts only for the cases as they read when it was made; the server
  // says when they have changed since (casesChanged).
  function reviewedNow(a) { return Boolean(a && a.cases === 'reviewed' && !a.casesChanged); }
  function changedText(a) {
    return a.casesChanged === 'unrecorded'
      ? 'Marked reviewed before the page recorded what was read. Read the cases again, then tick the box.'
      : 'Changed since you marked the cases reviewed. Read them again, then tick the box.';
  }
  function toggleDone(node, done) { if (done) node.setAttribute('data-rv-done', ''); else node.removeAttribute('data-rv-done'); }

  // One line near the top: decisions so far, high ones first, and the filter.
  var line = null;
  function progress() {
    if (!line) {
      line = el('div', { cls: 'rv rv-progress' });
      // where the page says it goes (data-progress-after), else at the top
      var anchor = document.querySelector('[data-progress-after]');
      if (anchor) anchor.insertAdjacentElement('afterend', line);
      else document.body.insertBefore(line, document.body.firstChild);
    }
    var notes = state.notes || [];
    var decided = function (n) { var a = answers['note:' + n.note] || {}; return Boolean(a.verdict || a.answer); };
    var high = notes.filter(function (n) { return n.level === 'high'; });
    var waiting = (state.questions || []).filter(function (q) { return q.status !== 'answered'; }).length;
    var stale = (state.stale.answers || []).length + (state.stale.questions || []).length;
    var text = (high.length ? high.filter(decided).length + ' of ' + high.length + ' high decided, ' : '') + notes.filter(decided).length + ' of ' + notes.length + ' in all';
    if (waiting) text += ' · ' + waiting + ' question' + (waiting === 1 ? '' : 's') + ' waiting';
    var on = document.documentElement.classList.contains('rv-open-only');
    line.textContent = '';
    line.appendChild(el('span', { cls: 'rv-progress-text', text: text }));
    var f = el('button', { type: 'button', cls: 'rv-btn', 'aria-pressed': String(on), text: 'Show only what’s open' });
    f.addEventListener('click', function () {
      document.documentElement.classList.toggle('rv-open-only');
      progress();
    });
    line.appendChild(f);
    if (stale) {
      var list = el('ul');
      (state.stale.answers || []).forEach(function (s) { list.appendChild(el('li', { text: 'Answer: ' + s.reason })); });
      (state.stale.questions || []).forEach(function (s) { list.appendChild(el('li', { text: 'Question ' + s.id + ': ' + s.reason })); });
      line.appendChild(el('details', { cls: 'rv-stale' }, [el('summary', { text: stale + ' saved ' + (stale === 1 ? 'entry points' : 'entries point') + ' at things no longer in the plan' }), list]));
    }
    (state.problems || []).forEach(function (p) { line.appendChild(el('p', { cls: 'rv-problem', text: p })); });
  }

  var firstApply = true;
  function apply(s) {
    state = s;
    answers = {};
    (s.answers || []).forEach(function (e) { if (e && typeof e === 'object') answers[tid(e)] = e; });
    byTarget = {};
    (s.questions || []).forEach(function (q) { if (q && typeof q === 'object') (byTarget[tid(q)] = byTarget[tid(q)] || []).push(q); });
    attachAll();
    refresh();
    // the controls just added moved everything below them: put the reader back
    if (firstApply && window.reviewPage) window.reviewPage.restoreScroll();
    firstApply = false;
  }

  // a box typed in but not saved keeps its text when the state comes back
  document.addEventListener('input', function (e) { if (e.target.closest && e.target.closest('.rv')) e.target.rvDirty = true; });

  var style = document.createElement('style');
  style.textContent = [
    '.rv { font-size: 0.88rem; }',
    '.rv-note, .rv-req { margin-top: 0.5rem; padding-top: 0.5rem; border-top: 1px dashed var(--rule); }',
    '.rv-req-routine { margin: 0; padding: 0; border: 0; }',
    '.rv-req-routine > .rv-missing:empty { display: none; }',
    '.rv-reviewed { margin: 0.3rem 0; color: var(--muted); }',
    '.rv-changed { margin: 0.3rem 0; font-weight: 600; }',
    '.rv-common { margin: 0.3rem 0; }',
    '.rv-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; margin: 0.3rem 0; }',
    '.rv-btn { font: inherit; padding: 0.15rem 0.7rem; border: 1px solid var(--rule); border-radius: 3px; background: var(--surface); color: var(--fg); cursor: pointer; }',
    '.rv-btn[aria-pressed="true"] { background: var(--accent); border-color: var(--accent); color: var(--bg); }',
    '.rv-btn:hover { border-color: var(--accent); }',
    '.rv-small { padding: 0 0.4rem; font-size: 0.8rem; }',
    '.rv-state { display: inline-block; min-width: 7em; color: var(--muted); }',
    '.rv-status { color: var(--muted); }',
    // its space is kept, so nothing moves when a box takes focus
    '.rv-hint { color: var(--muted); font-size: 0.8rem; visibility: hidden; }',
    '.rv-field:focus-within .rv-hint { visibility: visible; }',
    '@media (hover: none), (pointer: coarse) { .rv-hint { display: none; } }',
    '.rv-field { margin: 0.3rem 0; }',
    '.rv-field label { display: block; color: var(--muted); }',
    '.rv-text { font: inherit; width: 100%; max-width: 40rem; box-sizing: border-box; background: var(--bg); color: var(--fg); border: 1px solid var(--rule); border-radius: 3px; padding: 0.3rem; }',
    '.rv-pair { display: flex; gap: 1rem; }',
    '.rv-more > summary { cursor: pointer; color: var(--accent); display: inline-block; }',
    '.rv-more[open] { flex-basis: 100%; }',
    '.rv-missing { margin: 0.2rem 0; }',
    '.rv-fail { margin: 0.3rem 0; padding: 0.3rem 0.5rem; border-left: 3px solid var(--accent); background: var(--accent-tint); font-size: 0.88rem; overflow-wrap: anywhere; }',
    '.rv-btn:disabled, .ia-btn:disabled { opacity: 0.5; cursor: not-allowed; }',
    // the banner: an overlay, so nothing moves; the pinned headings step down by its height
    '.rv-conn { position: fixed; z-index: 60; top: 0; left: 0; right: 0; box-sizing: border-box; padding: 0.45rem 16px; font: 600 0.88rem/1.4 var(--sans); text-align: center; border-bottom: 2px solid var(--accent); background: var(--surface); color: var(--fg); box-shadow: 0 2px 10px rgba(0, 0, 0, 0.25); }',
    '.rv-conn[hidden] { display: none; }',
    // the update notice sits where the banner would, under it when both show
    '.rv-update { position: fixed; z-index: 59; top: var(--conn-h, 0px); left: 0; right: 0; box-sizing: border-box; display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 0.4rem 0.8rem; padding: 0.4rem 16px; font: 600 0.88rem/1.4 var(--sans); background: var(--accent-tint); color: var(--fg); border-bottom: 2px solid var(--accent); }',
    '.rv-update[hidden] { display: none; }',
    '.rv-conn-bad { background: var(--fg); color: var(--bg); border-bottom-color: var(--accent); }',
    '.rv-conn-ok, .rv-conn-info { background: var(--accent-tint); }',
    'html.rv-conn-on main h2, html.rv-conn-on .part > h3 { top: var(--conn-h, 0px); }',
    'html.rv-conn-on main section.reference > h2 { top: auto; }',
    'html.rv-conn-on .story .card > header, html.rv-conn-on .reference .card > header, html.rv-conn-on .story article.req > h4, html.rv-conn-on .reference .group > h4 { top: calc(var(--conn-h, 0px) + var(--bar1)); }',
    'html.rv-conn-on [id] { scroll-margin-top: calc(var(--conn-h, 0px) + var(--bar1) + var(--bar2) + 0.75rem); }',
    'html.rv-conn-on article[id], html.rv-conn-on li[id], html.rv-conn-on h4[id], html.rv-conn-on .group[id] { scroll-margin-top: calc(var(--conn-h, 0px) + var(--bar1) + 0.25rem); }',
    'html.rv-conn-on .reference .group article[id] { scroll-margin-top: calc(var(--conn-h, 0px) + var(--bar1) + var(--bar2) + 0.25rem); }',
    'html.rv-conn-on section.story[id], html.rv-conn-on section.checks[id], html.rv-conn-on .part > h3[id], html.rv-conn-on #top { scroll-margin-top: var(--conn-h, 0px); }',
    '.rv-progress { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem 1rem; margin: 0.6rem 0 0; padding: 0.4rem 0.6rem; border: 1px solid var(--accent); background: var(--accent-tint); }',
    '.rv-progress-text { font-weight: 600; }',
    '.rv-stale, .rv-problem { flex-basis: 100%; margin: 0; }',
    'html.rv-open-only [data-rv-done] { display: none; }',
    '.rv-check { display: inline-flex; align-items: center; gap: 0.5rem; cursor: pointer; }',
    '.rv-check input { width: 1.2rem; height: 1.2rem; margin: 0; }',
    window.threadView.css,
    '.rv-missing li { overflow-wrap: anywhere; }',
    // touch: every control at least 44px, text boxes at 16px so focusing one doesn't zoom the page
    '@media (pointer: coarse), (max-width: 700px) {',
    '  .rv-btn, .rv-more > summary, .rv-check, .rv-stale > summary { min-height: 44px; min-width: 44px; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; }',
    '  .rv-more > summary { padding: 0 0.8rem; border: 1px solid var(--rule); border-radius: 3px; }',
    '  .rv-check { padding-right: 0.6rem; }',
    '  .rv-text { font-size: 16px; padding: 0.5rem; max-width: 100%; }',
    '  .rv-pair { gap: 0.5rem; flex-wrap: wrap; }',
    '}',
  ].join('\n');

  // On a phone the on-screen keyboard covers the bottom of the screen: once
  // it's up, scroll so the box being typed in and its button are above it.
  function keepInView() {
    var a = document.activeElement;
    var field = a && a.closest && a.closest('.rv .rv-field');
    if (!field) return;
    var vv = window.visualViewport;
    var r = field.getBoundingClientRect();
    var top = vv ? vv.offsetTop : 0;
    var bottom = top + (vv ? vv.height : window.innerHeight);
    if (r.bottom > bottom - 8) window.scrollBy(0, r.bottom - bottom + 8);
    else if (r.top < top + 8) window.scrollBy(0, r.top - top - 8);
  }
  document.addEventListener('focusin', function (e) { if (e.target.classList && e.target.classList.contains('rv-text')) setTimeout(keepInView, 350); });
  if (window.visualViewport) window.visualViewport.addEventListener('resize', function () { setTimeout(keepInView, 50); });
  document.head.appendChild(style);

  window.reviewServer.onState(apply);
  fetchState().then(onState, function () {});
})();
