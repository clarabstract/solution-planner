// The review page's connection state, as pure functions (events in, state
// out), and the text of the banner for each state. The server inlines this
// before review-client.js, which feeds it the event stream and every API
// call. Plain browser JavaScript; nothing here touches the page.
//
// States: connected; reconnecting (the stream dropped or went silent, or a
// request failed at the network level); expired (the server answers 403 or
// 421: it was restarted with a new token, so retrying is pointless; final);
// error (5xx).
//
// Events: { type: 'ok' } (a request or the stream succeeded), { type: 'drop' }
// (the stream dropped or went silent), { type: 'fail', network: true } or
// { type: 'fail', status } (a request failed). Other 4xx answers are the
// request's own problem (a bad body), not the connection's, and change nothing.
(function () {
  var initial = { status: 'connected', since: null, recovered: false };

  function lose(s, status, now) {
    if (s.status === 'expired') return s;
    if (s.status === status) return s;
    return { status: status, since: s.since != null ? s.since : now, recovered: false };
  }

  function reduce(s, ev, now) {
    s = s || initial;
    if (s.status === 'expired') return s;
    switch (ev.type) {
      case 'ok':
        if (s.status === 'connected') return s.recovered ? { status: 'connected', since: null, recovered: false } : s;
        return { status: 'connected', since: null, recovered: true };
      case 'drop':
        return lose(s, 'reconnecting', now);
      case 'fail':
        if (ev.network) return lose(s, 'reconnecting', now);
        if (ev.status === 403 || ev.status === 421) return { status: 'expired', since: s.since != null ? s.since : now, recovered: false };
        if (ev.status >= 500) return lose(s, 'error', now);
        return s;
      default:
        return s;
    }
  }

  // Whether a save may be sent: only while connected.
  function canSave(s) { return !s || s.status === 'connected'; }

  // Why a save can't be sent, for a button's title; '' when it can.
  function whyNot(s) {
    if (canSave(s)) return '';
    return s.status === 'expired' ? 'This link no longer works: the review server now uses a new one' : 'Not connected to the review server; nothing can be saved yet';
  }

  function ago(ms) {
    var sec = Math.max(0, Math.round(ms / 1000));
    if (sec < 60) return sec + ' s';
    var min = Math.floor(sec / 60);
    return min < 60 ? min + ' min' : Math.floor(min / 60) + ' h ' + (min % 60) + ' min';
  }

  // What the banner says: { role, text, since } or null when there is none.
  // `recovered` states show a brief confirmation, which the page clears itself.
  function banner(s, now) {
    if (!s) return null;
    if (s.status === 'connected') return s.recovered ? { role: 'status', text: 'Reconnected', tone: 'ok' } : null;
    if (s.status === 'expired') return { role: 'alert', text: 'This link no longer works: the review server now uses a new one. Ask the planner for it.', tone: 'bad' };
    var since = s.since != null && now != null ? ' (lost ' + ago(now - s.since) + ' ago)' : '';
    if (s.status === 'error') return { role: 'status', text: 'The review server reports an error. Nothing you enter is being saved. Retrying…' + since, tone: 'bad' };
    return { role: 'status', text: 'Lost contact with the review server. Nothing you enter is being saved. Reconnecting…' + since, tone: 'bad' };
  }

  // One save, as the control that sends it sees it: { text, phase, error }.
  // A failed save keeps its text and says why; only a success clears it
  // (and only when the control clears after saving).
  function saveReduce(s, ev) {
    s = s || { text: '', phase: 'idle', error: '' };
    switch (ev.type) {
      case 'edit': return { text: ev.text, phase: s.phase === 'saving' ? 'saving' : 'idle', error: '' };
      case 'submit': return { text: s.text, phase: 'saving', error: '' };
      case 'fail': return { text: s.text, phase: 'failed', error: ev.message || 'Not saved' };
      case 'ok': return { text: ev.clear ? '' : s.text, phase: 'saved', error: '' };
      default: return s;
    }
  }

  // The notice that the page is out of date. The page never reloads by
  // itself: a change shows the notice, and only its Reload button reloads.
  // State: { plan, build, dismissed }, where plan and build are the newer
  // plan version or code the page has been told of (null when none).
  // Events: { type: 'plan', target } (the plan behind the page changed),
  // { type: 'build', target } (the page's own code changed), { type:
  // 'dismiss' }, and { type: 'write' } (the page sent a save while out of
  // date). A change not seen before, or a write, shows a dismissed notice
  // again, so dismissing it never leaves the page quietly stale; the same
  // change told twice doesn't.
  // A 'plan' event may carry `detail`, a sentence about the new version (it
  // can't be read, or has new check results); a new detail counts as a change.
  var noticeInitial = { plan: null, build: null, dismissed: false };
  function withDetail(o, d) { if (d) o.detail = d; return o; }
  function noticeReduce(n, ev) {
    n = n || noticeInitial;
    var t = ev.target == null ? 'changed' : String(ev.target);
    switch (ev.type) {
      case 'plan': return n.plan === t && (n.detail || null) === (ev.detail || null) ? n : withDetail({ plan: t, build: n.build, dismissed: false }, ev.detail);
      case 'build': return n.build === t ? n : withDetail({ plan: n.plan, build: t, dismissed: false }, n.detail);
      case 'dismiss': return n.plan || n.build ? withDetail({ plan: n.plan, build: n.build, dismissed: true }, n.detail) : n;
      case 'write': return n.dismissed ? withDetail({ plan: n.plan, build: n.build, dismissed: false }, n.detail) : n;
      default: return n;
    }
  }
  // What the notice says, or null when it doesn't show. A plan change, alone
  // or with a code change, has the plan's wording.
  function noticeText(n) {
    if (!n || n.dismissed || !(n.plan || n.build)) return null;
    return n.plan ? 'The plan has changed.' + (n.detail ? ' ' + n.detail : '') : 'The page has been updated. What you have typed is kept when you reload.';
  }

  // The planner's revision, as the server's state has it (`revision`):
  // null, { status: 'holding' }, { status: 'unfinished', reason } or
  // { status: 'finished', newChecks: [...] }. revisionBanner is the line the
  // banner shows for it ({ role, text, tone }, or null); revisionDetail the
  // sentence the "plan has changed" notice adds.
  function revisionBanner(r) {
    if (!r) return null;
    if (r.status === 'holding') return { role: 'status', text: 'The planner is revising the plan. You are seeing the version from before the revision.', tone: 'info' };
    if (r.status === 'unfinished') return { role: 'status', text: "The planner's revision didn't finish cleanly" + (r.reason ? ' (' + r.reason + ')' : '') + '. You are seeing the files as they are now, which may be half-revised.', tone: 'bad' };
    return null;
  }
  function revisionDetail(r) {
    if (!r || r.status !== 'finished' || !r.newChecks || !r.newChecks.length) return null;
    var n = r.newChecks.length;
    return 'The revised plan has ' + n + ' new check result' + (n === 1 ? '' : 's') + ': ' + r.newChecks.slice(0, 3).join('; ') + (n > 3 ? '; …' : '');
  }
  // The banner for both: the connection's comes first, since it says whether anything is saved.
  function bannerWith(s, now, r) {
    var a = banner(s, now);
    var b = revisionBanner(r);
    if (!a || !b) return a || b;
    return { role: a.role === 'alert' || b.role === 'alert' ? 'alert' : 'status', text: a.text + ' ' + b.text, tone: a.tone === 'ok' ? b.tone : a.tone };
  }

  window.connectionState = { noticeInitial: noticeInitial, noticeReduce: noticeReduce, noticeText: noticeText, revisionBanner: revisionBanner, revisionDetail: revisionDetail, bannerWith: bannerWith, initial: initial, reduce: reduce, canSave: canSave, whyNot: whyNot, banner: banner, saveReduce: saveReduce };
})();
