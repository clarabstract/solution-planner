// The review page's own script, inlined into the page by style.mjs. Plain
// browser JavaScript, no modules or build step, so the static page stays one
// self-contained file.
//
// It keeps the reader's place: the detail view lives in localStorage, and
// which <details> are open plus the scroll position live in sessionStorage,
// restored when the page is reloaded (by hand or by the review server's live
// reload) or reached with back/forward. A fresh visit starts from the defaults.
// Every in-page jump is a history entry: Back returns to where the reader was
// when they made it, and Forward to where they went.
(function () {
  var toc = document.querySelector('details.toc');
  if (toc && window.matchMedia && !window.matchMedia('(min-width: 61em)').matches) toc.removeAttribute('open');
  // the map key: folded below 700px, always open wider (its summary is hidden there)
  var keys = document.querySelectorAll('details.legend-key');
  if (keys.length && window.matchMedia) {
    var wide = window.matchMedia('(min-width: 701px)');
    var foldKeys = function () { for (var i = 0; i < keys.length; i++) keys[i].open = wide.matches; };
    foldKeys();
    if (wide.addEventListener) wide.addEventListener('change', foldKeys);
  }
  function openTarget() {
    var id = decodeURIComponent(location.hash.slice(1));
    var el = id ? document.getElementById(id) : null;
    for (var n = el; n; n = n.parentElement) if (n.tagName === 'DETAILS') n.open = true;
    if (el && el.tagName === 'DETAILS') el.scrollIntoView();
  }
  var copySeq = 0;
  function fillLazy(d) {
    if (!d.open || d.getAttribute('data-filled')) return;
    var card = d.getAttribute('data-card');
    var src = document.getElementById(card ? 'component-' + card : 'requirement-' + d.getAttribute('data-req'));
    var cls = card ? '.card-body' : '.req-body';
    var from = src && src.querySelector(cls);
    var to = d.querySelector(cls);
    if (!from || !to) return;
    to.innerHTML = from.innerHTML;
    // ids in the copy get a suffix, and previews inside it follow them, so
    // no id appears twice on the page
    copySeq += 1;
    var renamed = {};
    [].forEach.call(to.querySelectorAll('[id]'), function (el) {
      var next = el.id + '-copy' + copySeq;
      renamed[el.id] = next;
      el.id = next;
    });
    [].forEach.call(to.querySelectorAll('[data-peek]'), function (el) {
      var t = el.getAttribute('data-peek');
      if (renamed[t]) el.setAttribute('data-peek', renamed[t]);
    });
    d.setAttribute('data-filled', '1');
  }
  document.addEventListener('toggle', function (e) {
    if (e.target.classList && e.target.classList.contains('lazy')) fillLazy(e.target);
  }, true);
  [].forEach.call(document.querySelectorAll('details.lazy'), fillLazy);

  // The detail control: High only, Default, Everything. It only opens and
  // closes things; nothing leaves the page.
  var ctl = document.querySelector('.view-ctl');
  function savedView() {
    try { var v = localStorage.getItem('review-view'); if (v === 'high' || v === 'default' || v === 'all') return v; } catch (e) {}
    return 'default';
  }
  function applyView(v) {
    document.documentElement.setAttribute('data-view', v);
    forgetOpened(); // the folds are now as the view says, not as a jump left them
    [].forEach.call(document.querySelectorAll('details[data-body]'), function (d) { d.open = d.getAttribute('data-body') === 'high' || v === 'all'; });
    [].forEach.call(document.querySelectorAll('details[data-fold="low"]'), function (d) { d.open = v === 'all'; });
    [].forEach.call(document.querySelectorAll('details[data-fold="normal"]'), function (d) { d.open = v !== 'high'; });
    if (ctl) [].forEach.call(ctl.querySelectorAll('button'), function (b) {
      var on = b.getAttribute('data-view') === v;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
  }
  function chooseView(v) {
    try { localStorage.setItem('review-view', v); } catch (err) {}
    applyView(v);
  }
  if (ctl) {
    ctl.hidden = false;
    ctl.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (b) chooseView(b.getAttribute('data-view'));
    });
    // a radio group: arrows move the choice, Tab leaves the group
    ctl.addEventListener('keydown', function (e) {
      var step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      var bs = [].slice.call(ctl.querySelectorAll('button'));
      var i = bs.indexOf(document.activeElement);
      if (i < 0) i = bs.findIndex(function (b) { return b.getAttribute('aria-checked') === 'true'; });
      var next = bs[(i + step + bs.length) % bs.length];
      chooseView(next.getAttribute('data-view'));
      next.focus();
    });
    applyView(savedView());
  }

  // ---- The reader's place ---------------------------------------------------
  // A <details> is named by what it is (its classes, what it opens, its
  // summary) and its nearest ancestor with an id, plus a count among
  // details with the same name, so the name survives content above it
  // changing.
  var PLACE = 'review-place:' + location.pathname + ':' + document.title;
  function detailsKeys() {
    var seen = {};
    return [].map.call(document.querySelectorAll('details'), function (d) {
      var holder = d.parentElement && d.parentElement.closest('[id]');
      var s = d.querySelector(':scope > summary');
      var name = [holder ? holder.id.replace(/-copy\d+$/, '') : '', d.className, d.getAttribute('data-card') || d.getAttribute('data-req') || d.getAttribute('data-fold') || '', s ? s.textContent.trim().slice(0, 60) : ''].join('|');
      seen[name] = (seen[name] || 0) + 1;
      return { d: d, key: name + '#' + seen[name] };
    });
  }
  // Ids that name the same thing after a reload: not the ones generated for the
  // server's controls or for the copy in a lazily filled body.
  function stableId(id) { return Boolean(id) && !/^(rv|ia)-|-copy\d+$/.test(id); }
  // closed details hide their content without taking its box away
  function shown(el) { return el.checkVisibility ? el.checkVisibility() : el.getClientRects().length > 0; }
  // The scroll position is kept as the element with an id nearest above the
  // top of the window and how far past it the reader is, so it survives
  // content above it changing height (such as controls added after load).
  // A pinned heading is no use: it stays at the top however far the reader goes.
  function scrollAnchor() {
    var best = null;
    var all = document.querySelectorAll('main [id], .top [id]');
    for (var i = 0; i < all.length; i++) {
      var r = all[i].getBoundingClientRect();
      if (!r.height || r.top > 1 || (best && r.top <= best.top)) continue;
      if (!stableId(all[i].id) || !shown(all[i]) || getComputedStyle(all[i]).position === 'sticky') continue;
      best = { id: all[i].id, top: r.top };
    }
    return best ? { id: best.id, offset: -best.top } : null;
  }
  function here() { return { y: window.scrollY, anchor: scrollAnchor() }; }
  function savePlace() {
    var open = {};
    detailsKeys().forEach(function (x) { open[x.key] = x.d.open; });
    var at = here();
    if (entries[cur]) entries[cur].place = at;
    keepEntries();
    try { sessionStorage.setItem(PLACE, JSON.stringify({ y: at.y, anchor: at.anchor, open: open, at: cur })); } catch (e) {}
  }
  function scrollToPlace(place) {
    var el = place.anchor && document.getElementById(place.anchor.id);
    if (el && shown(el)) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY + place.anchor.offset);
    else window.scrollTo(0, place.y || 0);
  }
  var restoredPlace = null;
  function restoreScroll() { if (restoredPlace) scrollToPlace(restoredPlace); }

  // ---- History: one entry per jump ------------------------------------------
  // An entry is { id, n, prev, opened, place }: its number, the entry it was
  // reached from, the folds the jump to it opened, and where the reader was
  // when they last left it. It goes into history.state as it is made and left.
  // Back and Forward can't write to the entry being left, so the same records
  // are kept in sessionStorage too, and those are the newer ones.
  var HISTORY = 'review-history:' + location.pathname + ':' + document.title;
  var entries = {};
  try { entries = JSON.parse(sessionStorage.getItem(HISTORY) || '{}') || {}; } catch (e) { entries = {}; }
  var cur = null; // the id of the entry on screen
  var jumping = false;
  function keepEntries() { try { sessionStorage.setItem(HISTORY, JSON.stringify(entries)); } catch (e) {} }
  function stamp() { try { history.replaceState(Object.assign({}, history.state, { review: entries[cur] }), ''); } catch (e) {} }
  function newEntry(opened) {
    var from = entries[cur];
    var id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    entries[id] = { id: id, n: from ? from.n + 1 : 0, prev: from ? cur : null, opened: opened || [] };
    cur = id;
    stamp();
    keepEntries();
  }
  // takes up the entry the browser is on; false if it isn't one of ours
  function adopt(state) {
    var s = state && state.review;
    if (!s) return false;
    if (!entries[s.id]) entries[s.id] = s;
    cur = s.id;
    return true;
  }
  function closedAround(el) {
    var out = [];
    for (var n = el; n; n = n.parentElement) if (n.tagName === 'DETAILS' && !n.open) out.push(n);
    return out;
  }
  function keysOf(ds) {
    return ds.length ? detailsKeys().filter(function (x) { return ds.indexOf(x.d) >= 0; }).map(function (x) { return x.key; }) : [];
  }
  function setFolds(keys, open) {
    if (!keys.length) return;
    detailsKeys().forEach(function (x) {
      if (keys.indexOf(x.key) < 0) return;
      x.d.open = open;
      if (open && x.d.classList.contains('lazy')) fillLazy(x.d);
    });
  }
  // going back closes what the jumps being undone had opened; going forward opens it again
  function moveFolds(fromId, toId) {
    var from = entries[fromId];
    var to = entries[toId];
    if (!from || !to) return;
    for (var a = from; a && a.n > to.n; a = entries[a.prev]) setFolds(a.opened, false);
    var again = [];
    for (var b = to; b && b.n > from.n; b = entries[b.prev]) again.unshift(b);
    again.forEach(function (x) { setFolds(x.opened, true); });
  }
  // A fold the reader works themselves is no longer a jump's to open or close.
  // With no keys, none of them is. (The view is first applied before there is
  // any history.)
  function forgetOpened(keys) {
    if (!entries) return;
    Object.keys(entries).forEach(function (id) {
      entries[id].opened = keys ? entries[id].opened.filter(function (k) { return keys.indexOf(k) < 0; }) : [];
    });
    keepEntries();
  }
  function decoded(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }
  function hashId() { return decoded(location.hash.slice(1)); }
  // Goes to `el`, with `id` as the hash, as one history entry. The place being
  // left is saved on its entry first. Going where the reader already is adds none.
  // `fold` is something at `el` to open too, as part of the same jump
  function jump(el, id, block, fold) {
    var from = here();
    if (entries[cur]) { entries[cur].place = from; stamp(); keepEntries(); }
    restoredPlace = null;
    var closed = closedAround(fold || el);
    closed.forEach(function (d) { d.open = true; if (d.classList.contains('lazy')) fillLazy(d); });
    var opened = keysOf(closed);
    var pushed = Boolean(id) && id !== hashId();
    if (pushed) {
      jumping = true;
      location.hash = id; // the browser's own jump, so :target follows
      jumping = false;
    }
    if (block === 'center' || !pushed) el.scrollIntoView({ block: block });
    if (block === 'start') unstick(el);
    // the same hash again, but from somewhere else: an entry to come back to
    if (!pushed && (opened.length || Math.abs(window.scrollY - from.y) > 2)) {
      try { history.pushState(null, ''); pushed = true; } catch (e) {}
    }
    if (pushed) newEntry(opened);
    follow();
  }
  // A heading pinned at the top counts as in view to the browser, however far
  // into its part the reader is: go to where the part starts.
  function unstick(el) {
    if (getComputedStyle(el).position !== 'sticky') return;
    var top = el.parentElement.getBoundingClientRect().top;
    if (el.getBoundingClientRect().top - top > 1) window.scrollBy(0, top - (parseFloat(getComputedStyle(el).scrollMarginTop) || 0));
  }
  // a script's jump, to something that may have no id of its own
  function jumpTo(el, block, fold) {
    var n = el;
    while (n && !stableId(n.id)) n = n.parentElement;
    jump(el, n ? n.id : '', block || 'center', fold);
  }
  // after a move, the sidebar highlight goes with the reader at once
  function follow() { locked = 0; update(); }
  window.addEventListener('popstate', function (e) {
    var s = e.state && e.state.review;
    // our own jump, still being made or just made
    var now = history.state && history.state.review;
    if (jumping || (s ? s.id === cur : now && now.id === cur)) return;
    // the page hasn't moved yet: this is still where the reader was
    if (entries[cur]) entries[cur].place = here();
    restoredPlace = null;
    hidePop();
    closeViewer();
    var from = cur;
    if (adopt(e.state)) {
      moveFolds(from, cur);
      var to = entries[cur];
      var target = document.getElementById(hashId());
      if (to.place) scrollToPlace(to.place);
      else if (target) target.scrollIntoView();
      else window.scrollTo(0, 0);
      keepEntries();
    } else {
      // a hash the browser followed by itself, such as one typed in the address bar
      var el = document.getElementById(hashId());
      newEntry(el ? keysOf(closedAround(el)) : []);
      openTarget();
    }
    follow();
  });
  // A link to something on this page. Listened for on window, so anything that
  // takes the click for itself (a first tap that previews) has done so.
  window.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    var a = e.target.closest && e.target.closest('a[href^="#"]');
    if (!a || a.getAttribute('target')) return;
    var id = decoded(a.getAttribute('href').slice(1));
    var el = id && document.getElementById(id);
    if (!el) return;
    e.preventDefault();
    jump(el, id, 'start');
  });
  document.addEventListener('click', function (e) {
    var s = e.target.closest && e.target.closest('summary');
    if (s && !e.target.closest('a[href]')) forgetOpened(keysOf([s.parentElement]));
  }, true);
  function restorePlace() {
    var nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
    var again = Boolean(nav) && (nav.type === 'reload' || nav.type === 'back_forward');
    var known = adopt(history.state);
    if (!known) newEntry([]);
    if (!again) return false;
    var place;
    try { place = JSON.parse(sessionStorage.getItem(PLACE) || 'null'); } catch (e) { place = null; }
    if (!place || !place.open) return false;
    // opening a lazy body adds details inside it, so go round until nothing changes
    for (var pass = 0; pass < 4; pass++) {
      var changed = false;
      detailsKeys().forEach(function (x) {
        if (!Object.prototype.hasOwnProperty.call(place.open, x.key) || x.d.open === place.open[x.key]) return;
        x.d.open = place.open[x.key];
        if (x.d.classList.contains('lazy')) fillLazy(x.d);
        changed = true;
      });
      if (!changed) break;
    }
    // the folds were saved on the entry last on screen, which may not be this one
    if (known) moveFolds(place.at, cur);
    restoredPlace = (known && entries[cur].place) || place;
    restoreScroll();
    return true;
  }
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  window.addEventListener('pagehide', savePlace);
  var saveTimer = 0;
  function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(savePlace, 300); }
  document.addEventListener('toggle', saveSoon, true);
  window.addEventListener('scroll', saveSoon, { passive: true });
  // restoreScroll puts the reader back again after something (the review
  // server's controls) changed the page's height above them
  window.reviewPage = { savePlace: savePlace, restoreScroll: restoreScroll, fillLazy: fillLazy, jumpTo: jumpTo };
  // a reload at a hash may scroll to it after this script has run
  window.addEventListener('load', function () { setTimeout(restoreScroll, 0); });

  // ---- Diagrams on a narrow screen ------------------------------------------
  // Below 700px a diagram is scaled to fit the width (see style.mjs), and a
  // tap on it opens it full-screen at its own size, to pan by scrolling and
  // zoom with the buttons. Inside the viewer, boxes are links as usual.
  var narrow = window.matchMedia ? window.matchMedia('(max-width: 700px)') : { matches: false };
  // one viewer, made on first use and hidden when closed
  var viewer = null;
  var viewerOpen = false;
  var returnTo = null;
  var zoom = 1;
  var baseW = 0;
  function sizeCopy() {
    var copy = viewer.querySelector('.viewer-pane svg');
    if (copy) { copy.style.width = Math.round(baseW * zoom) + 'px'; copy.style.height = 'auto'; }
  }
  function closeViewer() {
    if (!viewerOpen) return;
    viewerOpen = false;
    viewer.hidden = true;
    viewer.querySelector('.viewer-pane').textContent = '';
    document.documentElement.classList.remove('viewer-open');
    if (returnTo && returnTo.focus) returnTo.focus({ preventScroll: true });
  }
  function openViewer(diagram) {
    var svg = diagram.querySelector('svg');
    if (!svg) return;
    if (!viewer) {
      viewer = document.createElement('div');
      viewer.className = 'diagram-viewer';
      viewer.setAttribute('data-copy', ''); // the review scripts' marker: a copy of the page, with no controls of its own
      viewer.setAttribute('role', 'dialog');
      viewer.setAttribute('aria-modal', 'true');
      viewer.innerHTML = '<div class="viewer-bar"><button type="button" data-zoom="-1" aria-label="Zoom out">−</button><button type="button" data-zoom="1" aria-label="Zoom in">+</button><button type="button" data-close>Close</button></div><div class="viewer-pane"></div>';
      viewer.addEventListener('click', function (e) {
        var z = e.target.closest('[data-zoom]');
        if (z) { zoom = Math.max(0.25, Math.min(3, zoom * (z.getAttribute('data-zoom') === '1' ? 1.25 : 0.8))); sizeCopy(); return; }
        if (e.target.closest('[data-close]')) return closeViewer();
        if (e.target.closest('a[href^="#"]')) closeViewer(); // following a box's link leaves the viewer
      });
      document.body.appendChild(viewer);
    }
    viewer.setAttribute('aria-label', svg.getAttribute('aria-label') || 'Diagram');
    var copy = svg.cloneNode(true);
    copy.removeAttribute('style');
    [].forEach.call(copy.querySelectorAll('[id]'), function (el) { el.removeAttribute('id'); });
    var pane = viewer.querySelector('.viewer-pane');
    pane.textContent = '';
    pane.appendChild(copy);
    baseW = svg.viewBox.baseVal.width;
    zoom = 1;
    sizeCopy();
    returnTo = diagram;
    viewerOpen = true;
    viewer.hidden = false;
    document.documentElement.classList.add('viewer-open');
    viewer.querySelector('[data-close]').focus();
  }
  document.addEventListener('click', function (e) {
    if (!narrow.matches || viewerOpen) return;
    var d = e.target.closest && e.target.closest('.diagram');
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    openViewer(d);
  }, true);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && viewerOpen) closeViewer(); });

  function hints() {
    var ds = document.querySelectorAll('.diagram');
    for (var i = 0; i < ds.length; i++) {
      var h = ds[i].previousElementSibling;
      if (h && h.classList.contains('scroll-hint')) h.hidden = ds[i].scrollWidth <= ds[i].clientWidth + 1;
    }
  }
  window.addEventListener('resize', hints);
  hints();
  var links = [].slice.call(document.querySelectorAll('.toc a[href^="#"]'));
  var targets = links.map(function (a) { return document.getElementById(a.getAttribute('href').slice(1)); });
  var locked = 0;
  function mark(i) {
    links.forEach(function (a, j) {
      if (j === i) a.setAttribute('aria-current', 'location'); else a.removeAttribute('aria-current');
    });
  }
  function update() {
    if (locked) return;
    var cur = 0;
    targets.forEach(function (t, i) { if (t && t.getBoundingClientRect().top <= 140) cur = i; });
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) cur = targets.length - 1;
    mark(cur);
  }
  var ticking = false;
  window.addEventListener('scroll', function () {
    if (!ticking) { ticking = true; requestAnimationFrame(function () { ticking = false; update(); }); }
  }, { passive: true });
  links.forEach(function (a, i) {
    a.addEventListener('click', function () {
      mark(i);
      locked = 1;
      setTimeout(function () { locked = 0; update(); }, 900);
    });
  });
  // Peek: any element with data-peek="<id>" shows a copy of the element with
  // that id in one shared popover, on hover, focus or tap. Links to entries
  // preview the entry; note markers preview their notes.
  var pop = document.createElement('div');
  pop.className = 'note-pop';
  pop.setAttribute('data-preview', ''); // the review scripts' marker: a preview of a target, which gets its own actions
  pop.hidden = true;
  pop.setAttribute('role', 'region');
  pop.setAttribute('aria-label', 'Preview');
  document.body.appendChild(pop);
  var popFor = null;
  var openTimer = 0;
  var hideTimer = 0;
  var pointer = 'mouse';
  var refocusing = false;
  var openAtPress = null; // focus opens the preview mid-tap, before the click
  var lastPoint = null;
  function peekContent(t) {
    var src = document.getElementById(t.getAttribute('data-peek'));
    if (!src) return null;
    var copy = src.tagName === 'TEMPLATE' ? src.content.cloneNode(true) : src.cloneNode(true);
    var inner = copy.querySelectorAll ? copy.querySelectorAll('[data-peek], [id]') : [];
    for (var i = 0; i < inner.length; i++) { inner[i].removeAttribute('data-peek'); inner[i].removeAttribute('id'); }
    if (copy.removeAttribute) copy.removeAttribute('id');
    return copy;
  }
  function place(t) {
    var r = t.getBoundingClientRect();
    // beside a big target (a wide box), place by the pointer rather than by the box
    if ((r.width > 260 || r.height > 80) && lastPoint) r = { left: lastPoint.x, right: lastPoint.x + 1, top: lastPoint.y, bottom: lastPoint.y + 1, width: 1, height: 1 };
    var vw = document.documentElement.clientWidth;
    var vh = window.innerHeight;
    pop.style.left = '0px';
    pop.style.top = '0px';
    pop.style.maxHeight = '';
    var w = pop.offsetWidth;
    var h = pop.offsetHeight;
    var cy = Math.max(8, Math.min(r.top, vh - h - 8));
    var mid = r.left + r.width / 2 - w / 2;
    var options = [[r.right + 8, cy], [mid, r.bottom + 8], [mid, r.top - h - 8], [r.left - w - 8, cy]];
    var pick = options[1];
    for (var i = 0; i < options.length; i++) {
      var o = options[i];
      if (o[0] >= 8 && o[0] + w <= vw - 8 && o[1] >= 8 && o[1] + h <= vh - 8) { pick = o; break; }
    }
    var x = Math.max(8, Math.min(pick[0], vw - w - 8));
    var y = Math.max(8, Math.min(pick[1], vh - h - 8));
    // nowhere beside it is tall enough: take the roomier side of it and scroll inside the popover
    var covers = y < r.bottom && y + h > r.top && x < r.right && x + w > r.left;
    if (covers) {
      var below = vh - r.bottom - 16;
      var above = r.top - 16;
      var room = Math.max(120, Math.min(Math.max(below, above), h));
      pop.style.maxHeight = room + 'px';
      h = pop.offsetHeight;
      y = below >= above ? Math.min(r.bottom + 8, vh - h - 8) : Math.max(8, r.top - h - 8);
    }
    pop.style.left = x + window.scrollX + 'px';
    pop.style.top = y + window.scrollY + 'px';
  }
  function showPop(t) {
    var c = peekContent(t);
    if (!c) return;
    clearTimeout(hideTimer);
    clearTimeout(openTimer);
    pop.textContent = '';
    pop.appendChild(c);
    pop.hidden = false;
    popFor = t;
    place(t);
  }
  function hidePop() { clearTimeout(openTimer); pop.hidden = true; popFor = null; }
  function hideSoon() { clearTimeout(openTimer); clearTimeout(hideTimer); hideTimer = setTimeout(hidePop, 250); }
  function triggerOf(el) { return el.closest ? el.closest('[data-peek]') : null; }
  function inPlace(t) { return t.parentElement && t.parentElement.open; }
  document.addEventListener('pointerdown', function (e) { pointer = e.pointerType; openAtPress = popFor; }, true);
  document.addEventListener('pointermove', function (e) { lastPoint = { x: e.clientX, y: e.clientY }; }, true);
  document.addEventListener('pointerover', function (e) {
    var t = triggerOf(e.target);
    if (!t || e.pointerType !== 'mouse' || pop.contains(t)) return;
    if (popFor === t) { clearTimeout(hideTimer); return; }
    if (inPlace(t)) return;
    clearTimeout(openTimer);
    openTimer = setTimeout(function () { showPop(t); }, 300);
  });
  document.addEventListener('pointerout', function (e) {
    var t = triggerOf(e.target);
    if (!t || t.contains(e.relatedTarget)) return;
    clearTimeout(openTimer);
    if (popFor === t) hideSoon();
  });
  pop.addEventListener('pointerenter', function () { clearTimeout(hideTimer); });
  pop.addEventListener('pointerleave', hideSoon);
  document.addEventListener('focusin', function (e) {
    if (refocusing) return;
    var t = triggerOf(e.target);
    if (t && !inPlace(t) && !pop.contains(t)) showPop(t);
    else if (!pop.contains(e.target)) hidePop();
  });
  document.addEventListener('focusout', function (e) {
    var t = triggerOf(e.target);
    if (t && !pop.contains(e.relatedTarget)) hideSoon();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !pop.hidden) { var t = popFor; hidePop(); if (t && t.focus) { refocusing = true; t.focus({ preventScroll: true }); refocusing = false; } }
  });
  document.addEventListener('click', function (e) {
    var t = triggerOf(e.target);
    if (t && !pop.contains(t) && t.classList.contains('badge')) {
      e.preventDefault();
      if (popFor === t && pointer !== 'mouse') hidePop(); else showPop(t);
    } else if (t && !pop.contains(t) && t.tagName === 'A' && pointer !== 'mouse' && openAtPress !== t && document.getElementById(t.getAttribute('data-peek'))) {
      e.preventDefault(); // first tap previews, the second follows the link
      showPop(t);
    } else if (!pop.contains(e.target)) {
      hidePop();
    }
  });
  window.addEventListener('scroll', function () { if (!pop.hidden && popFor) place(popFor); }, { passive: true });
  window.addEventListener('resize', function () { if (!pop.hidden && popFor) place(popFor); });

  // ---- Back to where you were ------------------------------------------------
  // Per device and per solution, in localStorage: the nearest element id above
  // the top of the window, the title of its section and the time. Saved (debounced)
  // only once the reader has scrolled in this visit, and when the page is hidden,
  // so opening the page and leaving never overwrites the place with the top. A
  // visit that opens with no hash, near the top, at least 20 seconds after the
  // saved place, offers a link to it under the title. The link is an ordinary
  // in-page link (the click handler above opens its folds and adds the history
  // entry); nothing scrolls until it is tapped. It goes when the reader has
  // scrolled a screen on their own, or dismisses it.
  var nameEl = document.querySelector('header.top h1 code');
  var RETURN = 'review-return:' + (nameEl ? nameEl.textContent.trim() : document.title);
  var RETURN_AFTER = 20000;
  function readReturn() {
    try {
      var r = JSON.parse(localStorage.getItem(RETURN) || 'null');
      return r && typeof r.id === 'string' && typeof r.at === 'number' ? r : null;
    } catch (e) { return null; }
  }
  function sectionTitle(el) {
    var s = el.closest ? el.closest('section') : null;
    var h = s && s.querySelector('h2');
    if (!h) return '';
    // the heading's own words: not the note marker or buttons that were added to it
    var t = [].filter.call(h.childNodes, function (n) { return n.nodeType === 3 || (n.classList && n.classList.contains('num')); }).map(function (n) { return n.textContent; }).join('');
    return t.replace(/\s+/g, ' ').trim().slice(0, 80);
  }
  var readerMoved = false;
  function rememberPlace() {
    if (!readerMoved) return;
    var a = scrollAnchor();
    var el = a && document.getElementById(a.id);
    if (!el) return;
    try { localStorage.setItem(RETURN, JSON.stringify({ id: a.id, title: sectionTitle(el), y: window.scrollY, at: Date.now() })); } catch (e) {}
  }
  var rememberTimer = 0;
  var offer = null;
  var offerFrom = 0;
  function dropOffer(collapse) {
    if (!offer) return;
    // scrolled away: keep its space so nothing shifts; dismissed or followed: close up
    if (collapse) offer.hidden = true; else offer.style.visibility = 'hidden';
    offer = null;
  }
  window.addEventListener('scroll', function () {
    readerMoved = true;
    clearTimeout(rememberTimer);
    rememberTimer = setTimeout(rememberPlace, 500);
    if (offer && Math.abs(window.scrollY - offerFrom) > window.innerHeight) dropOffer(false);
  }, { passive: true });
  window.addEventListener('pagehide', rememberPlace);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') rememberPlace(); });
  function offerReturn() {
    if (location.hash || window.scrollY > window.innerHeight / 2 || !nameEl) return;
    var r = readReturn();
    var el = r && document.getElementById(r.id);
    if (!el || Date.now() - r.at < RETURN_AFTER || !(r.y > window.innerHeight)) return;
    var a = document.createElement('a');
    a.className = 'rp-go';
    a.href = '#' + encodeURIComponent(r.id);
    a.textContent = 'Back to where you were' + (r.title ? ': ' + r.title : '');
    var x = document.createElement('button');
    x.type = 'button';
    x.className = 'rp-x';
    x.setAttribute('aria-label', 'Dismiss: back to where you were');
    x.textContent = '×';
    var box = document.createElement('p');
    box.className = 'return-place';
    box.appendChild(a);
    box.appendChild(x);
    var h1 = nameEl.closest('h1');
    h1.parentNode.insertBefore(box, h1.nextSibling);
    offer = box;
    offerFrom = window.scrollY;
    x.addEventListener('click', function () { dropOffer(true); });
    a.addEventListener('click', function () { dropOffer(true); });
  }
  window.addEventListener('load', function () { setTimeout(offerReturn, 60); });

  // ---- The menu (below 61em, where the sidebar is not a sidebar) ------------------
  // The contents nav (attention control, Changes control, contents) is one element.
  // On a narrow screen it moves into a modal panel opened by a button pinned at the
  // top left; on a wide one it goes back to the sidebar. So there is one set of
  // controls: their state, saved settings and URL handling are the same in both.
  var menuBtn = document.querySelector('.menu-btn');
  var menuDlg = document.querySelector('dialog.menu-dialog');
  var navEl = document.querySelector('nav.toc-nav');
  var menuReopen = false;
  if (menuBtn && menuDlg && navEl && navEl.parentNode && typeof menuDlg.showModal === 'function') (function () {
    var root = document.documentElement;
    var home = navEl.parentNode;
    var body = menuDlg.querySelector('.menu-body');
    var effect = menuDlg.querySelector('.menu-effect');
    var side = window.matchMedia ? window.matchMedia('(min-width: 61em)') : { matches: true };
    var REOPEN = 'review-menu-reopen:' + location.pathname + ':' + document.title;
    function placeNav() {
      if (!side.matches) {
        if (navEl.parentNode !== body) body.appendChild(navEl);
        var t = navEl.querySelector('details.toc');
        if (t) t.open = true;
      } else {
        closeMenu();
        if (navEl.parentNode !== home) home.insertBefore(navEl, home.firstChild);
      }
    }
    // what the controls did, in a line: the attention view, and the comparison if there is one
    function showEffect() {
      var v = root.getAttribute('data-view') || 'default';
      var n = document.querySelector('.first .count');
      var out = [v === 'high' ? 'High only' + (n ? ': ' + n.textContent.trim() + ' to look at first' : '') : v === 'all' ? 'Everything shown' : 'Default detail'];
      var c = document.querySelector('.chg-strip .chg-counts');
      if (c && !root.classList.contains('chg-off')) out.push('Changes: ' + c.textContent.trim().replace(/^(.{70}).{3,}$/, '$1...') + (root.classList.contains('chg-only') ? ' (changed only)' : ''));
      effect.textContent = out.join(' · ');
    }
    // with the on-screen keyboard up the panel shrinks to what is left, so its text boxes stay in reach
    function sizeMenu() {
      var vv = window.visualViewport;
      var keyboard = vv && vv.scale <= 1.01 && window.innerHeight - vv.height > 120;
      if (keyboard) menuDlg.style.setProperty('--menu-h', Math.round(vv.height) + 'px'); else menuDlg.style.removeProperty('--menu-h');
    }
    function tidy() {
      if (!root.classList.contains('menu-open')) return;
      root.classList.remove('menu-open');
      menuBtn.setAttribute('aria-expanded', 'false');
      if (menuBtn.offsetParent !== null || getComputedStyle(menuBtn).display !== 'none') menuBtn.focus({ preventScroll: true });
    }
    function closeMenu() { if (menuDlg.open) menuDlg.close(); tidy(); }
    function openMenu() {
      if (side.matches || menuDlg.open) return;
      hidePop();
      follow(); // the highlight is where the reader is now
      showEffect();
      sizeMenu();
      root.classList.add('menu-open');
      menuBtn.setAttribute('aria-expanded', 'true');
      menuDlg.showModal();
      menuDlg.querySelector('.menu-close').focus({ preventScroll: true });
      var cur = navEl.querySelector('a[aria-current]');
      if (cur) body.scrollTop += cur.getBoundingClientRect().top - body.getBoundingClientRect().top - (body.clientHeight - cur.offsetHeight) / 2;
    }
    root.classList.add('menu-on');
    placeNav();
    if (side.addEventListener) side.addEventListener('change', placeNav);
    menuBtn.addEventListener('click', openMenu);
    menuDlg.addEventListener('close', tidy); // Escape
    menuDlg.addEventListener('click', function (e) {
      if (e.target === menuDlg) { // the backdrop, or the panel's own padding
        var r = menuDlg.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeMenu();
        return;
      }
      if (e.target.closest('.menu-close')) return closeMenu();
      // a contents entry: close first, so the page can scroll; the link handler above then makes the jump
      var a = e.target.closest('a[href^="#"]');
      if (a && !a.getAttribute('target')) closeMenu();
    });
    // a control used in the panel leaves it open and says what happened
    body.addEventListener('click', function () { setTimeout(showEffect, 0); });
    body.addEventListener('change', function () { setTimeout(showEffect, 0); });
    window.addEventListener('popstate', closeMenu);
    window.addEventListener('load', function () { if (menuDlg.open) showEffect(); }); // the comparison's counts are added after this script
    if (window.visualViewport) window.visualViewport.addEventListener('resize', function () { if (menuDlg.open) sizeMenu(); });
    // choosing a comparison reloads the page: the panel comes back open
    window.reviewPage.keepMenu = function () { if (menuDlg.open) try { sessionStorage.setItem(REOPEN, String(Date.now())); } catch (e) {} };
    try {
      var at = Number(sessionStorage.getItem(REOPEN));
      sessionStorage.removeItem(REOPEN);
      menuReopen = Boolean(at) && Date.now() - at < 15000;
    } catch (e) {}
    window.reviewPage.openMenu = openMenu;
    window.reviewPage.closeMenu = closeMenu;
  })();

  if (!restorePlace()) openTarget();
  update();
  if (menuReopen && window.reviewPage.openMenu) window.reviewPage.openMenu();
})();
