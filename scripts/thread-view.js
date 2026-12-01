// The review server's thread markup and styles: what is shown under an item
// (a comment, the planner's outcome, each question with its reply or its
// waiting state). One implementation, used by item-actions.js for the panel
// and the outcome under a note, and by review-client.js. The server inlines it
// before review-client.js in the page it serves. Plain browser JavaScript;
// html() is a pure function from data to a string, so tests can run it.
//
// html({ comment, outcomeHtml, resolved, outcomeFresh, questions, now, readOnly })
//   questions: [{ q, fresh, waiting, propStatus, propRetry }] in the order
//   asked (newest last), where q is a question as the server's state has it
//   (text, asked, replied, replyHtml, replyHead, replyFoot, proposalView) and
//   waiting is the text for no reply yet. readOnly: proposals without buttons.
// replyHtml and outcomeHtml are rendered and escaped by the server.
(function () {
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  };

  // "just now", "5 min ago", "3 h ago", "2 d ago", then a short date
  function when(iso, now) {
    var t = iso ? new Date(iso).getTime() : NaN;
    if (isNaN(t)) return '';
    var s = Math.max(0, ((now == null ? Date.now() : now) - t) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    if (s < 86400) return Math.floor(s / 3600) + ' h ago';
    if (s < 7 * 86400) return Math.floor(s / 86400) + ' d ago';
    return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function label(who, iso, now, fresh) {
    var w = when(iso, now);
    return '<p class="th-k"><span class="th-who">' + esc(who) + '</span>' + (w ? '<span class="th-when">' + esc(w) + '</span>' : '') +
      (fresh ? '<span class="th-new">new</span>' : '') + '</p>';
  }
  var meta = function (text) { return text ? '<p class="th-meta">' + esc(text) + '</p>' : ''; };

  function outcome(html, resolved, fresh, now) {
    return '<section class="th-blk th-them th-outcome">' + label('Outcome', resolved, now, fresh) + '<div class="th-body">' + html + '</div></section>';
  }

  // ---- A proposed answer, under its reply ----
  // Its text is shown exactly as it would be recorded: escaped, never
  // rendered. readOnly leaves the buttons out. item.propStatus is a line to
  // show by the buttons (a failed save), item.propRetry the action to retry.
  var FIELD = { verdict: 'Verdict', answer: 'Answer', comment: 'Comment' };
  var VERDICT = { accept: 'Accept', overrule: 'Overrule' };
  function fields(f) {
    var out = '';
    ['verdict', 'answer', 'comment'].forEach(function (k) {
      if (f && f[k]) out += '<dt>' + FIELD[k] + '</dt><dd class="th-text">' + esc(k === 'verdict' ? VERDICT[f[k]] || f[k] : f[k]) + '</dd>';
    });
    return '<dl class="th-prop-fields">' + out + '</dl>';
  }
  function propBtn(action, q, p, text, primary) {
    return '<button type="button" class="th-prop-btn' + (primary ? ' th-prop-main' : '') + '" data-prop="' + action + '" data-q="' + esc(q.id) + '" data-fp="' + esc(p.fp) + '">' + esc(text) + '</button>';
  }
  function proposal(item, now, readOnly) {
    var q = item.q;
    var p = q.proposalView;
    var status = item.propStatus ? '<span class="th-prop-status" role="alert">' + esc(item.propStatus) + '</span>' : '<span class="th-prop-status" aria-live="polite"></span>';
    if (p.status === 'dismissed') {
      return '<section class="th-prop th-prop-off" aria-label="Proposed answer, dismissed"><p class="th-prop-row">Proposed answer dismissed.' +
        (readOnly ? '' : ' ' + propBtn('restore', q, p, 'Show it again') + status) + '</p></section>';
    }
    var out = '<section class="th-prop th-prop-' + esc(p.status) + '" aria-label="Proposed answer">' + label('Proposed answer') +
      '<p class="th-prop-on">' + (p.status === 'used' || p.status === 'changed' ? 'For ' : 'Would record on ') + esc(p.targetName) +
      (p.elsewhere ? ' <strong>(not what you asked about)</strong>' : '') + ':</p>' + fields(p.fields);
    var hasRecorded = p.recorded && Object.keys(p.recorded).length;
    if (p.status === 'open' && p.replace) out += '<p class="th-prop-on">Recorded there now, which this would replace:</p>' + fields(p.recorded);
    if (p.status === 'stale') {
      out += '<p class="th-prop-warn">Out of date: ' + esc(p.reason) + '. ' + (p.gone ? 'It can no longer be used.' : 'Check it with Edit first.') + '</p>';
      if (hasRecorded) out += '<p class="th-prop-on">Recorded there now:</p>' + fields(p.recorded);
    }
    if (p.status === 'used') out += '<p class="th-prop-done">Recorded' + (p.used && when(p.used, now) ? ' ' + esc(when(p.used, now)) : '') + '. Nothing else was changed.</p>';
    if (p.status === 'changed') out += '<p class="th-prop-done">Recorded from this proposal, then changed by you.</p>';
    if (!readOnly && (p.status === 'open' || p.status === 'stale')) {
      out += '<div class="th-prop-btns">' +
        (p.status === 'open' ? propBtn('use', q, p, item.propRetry === 'use' ? 'Retry' : p.replace ? 'Replace' : 'Use this', true) : '') +
        (p.gone ? '' : propBtn('edit', q, p, 'Edit first')) +
        propBtn('dismiss', q, p, item.propRetry === 'dismiss' ? 'Retry dismiss' : 'Dismiss') + status + '</div>';
    }
    return out + '</section>';
  }

  function question(item, now, readOnly) {
    var q = item.q;
    var out = '<div class="th-qa" data-qid="' + esc(q.id) + '"><section class="th-blk th-you th-question">' + label('You asked', q.asked, now) + '<p class="th-text">' + esc(q.text) + '</p></section>';
    if (q.replyHtml) {
      out += '<section class="th-blk th-them th-reply' + (item.fresh ? ' th-fresh' : '') + '">' + label('Planner replied', q.replied, now, item.fresh) +
        meta(q.replyHead) + '<div class="th-body">' + q.replyHtml + '</div>' + meta(q.replyFoot) + '</section>';
      if (q.proposalView) out += proposal(item, now, readOnly);
      else if (q['proposal-dropped']) out += '<p class="th-prop-note">A proposed answer came with this reply and was left out: ' + esc(q['proposal-dropped']) + '.</p>';
    } else {
      out += '<p class="th-wait" role="status">' + esc(item.waiting || 'Waiting for a reply') + '</p>';
    }
    return out + '</div>';
  }

  function html(d) {
    var now = d.now;
    var out = '';
    if (d.comment || d.outcomeHtml) {
      // the comment and what was done about it are one group
      out += '<div class="th-qa">';
      if (d.comment) out += '<section class="th-blk th-you th-comment">' + label('You commented') + '<p class="th-text">' + esc(d.comment) + '</p></section>';
      if (d.outcomeHtml) out += outcome(d.outcomeHtml, d.resolved, d.outcomeFresh, now);
      out += '</div>';
    }
    (d.questions || []).forEach(function (x) { out += question(x, now, d.readOnly); });
    return out ? '<div class="th">' + out + '</div>' : '';
  }

  // ---- Where a thread's scroll goes (pure; item-actions.js applies it) ----
  // scrollPlan({ submitted, atBottom, newReply, replyToAsked }) -> what to do
  // with the reader's place in the thread after it is redrawn:
  //   'start' / 'end': show the new comment / question (or reply) in full;
  //   'cue': a reply arrived while the reader is reading higher up: leave the
  //          scroll alone and show the "new reply" cue;
  //   'keep': leave it where it is.
  // submitted: 'ask' | 'comment' | null (just sent from this panel).
  function scrollPlan(d) {
    if (d.submitted === 'comment') return 'start';
    if (d.submitted === 'ask') return 'end';
    if (d.newReply) return d.atBottom || d.replyToAsked ? 'end' : 'cue';
    return 'keep';
  }
  // The scrollTop that shows an entry (its top and bottom, in the box's own
  // scrolled coordinates) in a box of viewH starting at viewTop, moving as
  // little as it can; an entry taller than the box is lined up by its start.
  function revealTop(top, bottom, viewTop, viewH, pad) {
    pad = pad == null ? 4 : pad;
    if (bottom - top + pad * 2 > viewH || top - pad < viewTop) return Math.max(0, top - pad);
    if (bottom + pad > viewTop + viewH) return bottom + pad - viewH;
    return viewTop;
  }

  var css = [
    '.th { margin: 0.2rem 0; }',
    '.th-qa { margin: 0.6rem 0 0; padding-top: 0.6rem; border-top: 1px solid var(--rule); }',
    '.th-qa:first-child { margin-top: 0.2rem; padding-top: 0; border-top: 0; }',
    '.th-blk { box-sizing: border-box; max-width: 62ch; font-size: 0.84rem; line-height: 1.45; overflow-wrap: anywhere; }',
    '.th-them { margin: 0.35rem 0 0 1.1rem; padding: 0.35rem 0.65rem 0.45rem; background: var(--accent-tint); border-left: 3px solid var(--accent); border-radius: 0 4px 4px 0; }',
    '.th-k { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 0.5rem; margin: 0 0 0.15rem; font-family: var(--sans); font-size: 0.76rem; font-weight: 600; color: var(--muted); }',
    '.th-when { font-weight: 400; }',
    '.th-new { padding: 0 0.35rem; border-radius: 2px; background: var(--accent); color: var(--bg); font-size: 0.72rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; }',
    '.th-text { margin: 0; white-space: pre-wrap; }',
    '.th-meta { margin: 0.15rem 0; font-size: 0.76rem; font-style: italic; color: var(--muted); }',
    '.th-body > :first-child { margin-top: 0; }',
    '.th-body > :last-child { margin-bottom: 0; }',
    '.th-body p { margin: 0.3rem 0; }',
    '.th-body ul, .th-body ol { margin: 0.3rem 0; padding-left: 1.3rem; }',
    '.th-body li > ul, .th-body li > ol { margin: 0.1rem 0; }',
    '.th-body blockquote { margin: 0.3rem 0; padding-left: 0.6rem; border-left: 2px solid var(--rule); color: var(--muted); }',
    '.th-body pre { margin: 0.3rem 0; padding: 0.4rem 0.5rem; overflow-x: auto; background: var(--bg); border: 1px solid var(--rule); border-radius: 3px; font-size: 0.9em; max-width: 100%; }',
    '.th-body pre code { background: none; padding: 0; white-space: pre; overflow-wrap: normal; }',
    '.th-body a { color: var(--accent); }',
    '.th-wait { box-sizing: border-box; max-width: 62ch; margin: 0.35rem 0 0 1.1rem; padding: 0.2rem 0.65rem; border-left: 3px dashed var(--rule); font-size: 0.8rem; font-style: italic; color: var(--muted); }',
    '.th code { font-size: 0.9em; }',
    // a proposed answer: set apart from the reply, its text in boxes as it would be stored
    '.th-prop { box-sizing: border-box; max-width: 62ch; margin: 0.45rem 0 0 1.1rem; padding: 0.35rem 0.65rem 0.5rem; border: 1px dashed var(--accent); border-radius: 4px; background: var(--surface); font-size: 0.84rem; line-height: 1.45; overflow-wrap: anywhere; }',
    '.th-prop-off { padding: 0.15rem 0.65rem; border-style: dotted; border-color: var(--rule); color: var(--muted); }',
    '.th-prop-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; margin: 0; }',
    '.th-prop-on { margin: 0.15rem 0 0.1rem; color: var(--muted); }',
    '.th-prop-fields { margin: 0.1rem 0 0.3rem; }',
    '.th-prop-fields dt { font-size: 0.76rem; font-weight: 600; color: var(--muted); }',
    '.th-prop-fields dd { margin: 0 0 0.2rem; padding: 0.2rem 0.45rem; background: var(--bg); color: var(--fg); border: 1px solid var(--rule); border-radius: 3px; }',
    '.th-prop-warn { margin: 0.3rem 0; padding: 0.2rem 0.45rem; border-left: 3px solid var(--accent); background: var(--accent-tint); font-weight: 600; }',
    '.th-prop-done { margin: 0.3rem 0 0; font-weight: 600; }',
    '.th-prop-note { box-sizing: border-box; max-width: 62ch; margin: 0.35rem 0 0 1.1rem; font-size: 0.8rem; font-style: italic; color: var(--muted); }',
    '.th-prop-btns { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; margin-top: 0.4rem; }',
    '.th-prop-btn { font: inherit; padding: 0.15rem 0.7rem; border: 1px solid var(--rule); border-radius: 3px; background: var(--surface); color: var(--fg); cursor: pointer; }',
    '.th-prop-btn:hover { border-color: var(--accent); }',
    '.th-prop-main { background: var(--accent); border-color: var(--accent); color: var(--bg); }',
    '.th-prop-btn:disabled { opacity: 0.5; cursor: not-allowed; }',
    '.th-prop-status { color: var(--muted); }',
    '@media (pointer: coarse), (max-width: 700px) {',
    '  .th-prop-btn { min-height: 44px; min-width: 44px; box-sizing: border-box; }',
    '  .th-prop, .th-prop-note { margin-left: 0; }',
    '}',
  ].join('\n');

  window.threadView = { html: html, css: css, when: when, scrollPlan: scrollPlan, revealTop: revealTop };
})();
