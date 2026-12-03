// The page's inline stylesheet and script. No external resources.

import { readFileSync } from 'node:fs';

export const CSS = `
:root {
  color-scheme: light dark;
  --bg: #faf9fc;
  --surface: #ffffff;
  --fg: #1e1c24;
  --muted: #5e5a69;
  --rule: #d9d5e0;
  --accent: #5b34a8;
  --accent-tint: #efeaf8;
  --bar1: 2.6rem;
  --bar2: 2.2rem;
  --mono: ui-monospace, "Cascadia Mono", "SFMono-Regular", Consolas, "Liberation Mono", monospace;
  --sans: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --serif: Georgia, "Iowan Old Style", "Times New Roman", serif;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #16141a;
    --surface: #1e1b24;
    --fg: #e6e3ec;
    --muted: #a29db0;
    --rule: #3b3646;
    --accent: #b9a2f0;
    --accent-tint: #2b2440;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.55 var(--sans); }
code, .mono { font-family: var(--mono); font-size: 0.92em; }
a { color: var(--accent); text-underline-offset: 2px; }
a.ref { text-decoration: none; }
a.ref:hover { text-decoration: underline; }
a.ref code { color: inherit; }
/* a name stays whole on a line: pg-tenant-guard, not pg- / tenant-guard (a phone may still break it) */
@media (min-width: 701px) { .order a.ref code, .links a.ref code, a.ref.conn { white-space: nowrap; } }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin: 0 0 0.5rem; }
h1 { font: 700 2rem/1.2 var(--serif); }
h2 { font: 700 1.35rem/1.25 var(--serif); margin-top: 0; }
h3 { font-size: 1.15rem; }
h4 { font-size: 1rem; }
h5 { font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); margin: 0.9rem 0 0.3rem; }
h6 { font-size: 0.8rem; margin: 0.5rem 0 0.2rem; color: var(--muted); }
p { margin: 0.5rem 0; }
ul, ol { margin: 0.3rem 0; padding-left: 1.3rem; }

.page { max-width: 1500px; margin: 0 auto; padding: 1.5rem 1rem 4rem; }
.top { margin-bottom: 1.5rem; padding-bottom: 1rem; border-bottom: 1px solid var(--rule); }
.top .summary p { font-size: 1.1rem; }
.status { display: inline-block; font: 600 0.75rem/1 var(--sans); letter-spacing: 0.06em; text-transform: uppercase; padding: 0.3rem 0.5rem; border: 1.5px solid var(--accent); color: var(--accent); vertical-align: middle; margin-left: 0.5rem; }
.status.draft { border-style: dashed; }
.counts { color: var(--muted); font-size: 0.9rem; margin: 0.75rem 0 0; }

/* attention */
.lvl-mark { display: inline-block; font: 700 0.68rem/1 var(--sans); letter-spacing: 0.06em; text-transform: uppercase; background: var(--accent); color: var(--bg); padding: 0.22rem 0.4rem; border-radius: 2px; vertical-align: middle; margin-left: 0.4rem; }
.why { margin: 0.3rem 0; padding-left: 0.6rem; border-left: 3px solid var(--accent); font-size: 0.93rem; }
.first { margin: 1rem 0 0.4rem; padding: 0.6rem 0.9rem; background: var(--accent-tint); border: 1px solid var(--accent); }
.first-title { margin: 0 0 0.3rem; font-weight: 700; }
.first-title .count { font-weight: 400; color: var(--muted); }
.first ul { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 28rem), 1fr)); gap: 0.45rem 1.5rem; }
.first li { margin: 0; max-width: none; }
.first .tag { margin-left: 0; margin-right: 0.3rem; }
.first-more { margin-top: 0.5rem; }
.first-more > summary { cursor: pointer; display: inline-block; border: 1px solid var(--accent); color: var(--accent); border-radius: 1rem; padding: 0.05rem 0.7rem; font-size: 0.85rem; margin-bottom: 0.4rem; }
.first-count { color: var(--muted); font-size: 0.88rem; }
.first-why { display: block; color: var(--muted); font-size: 0.88rem; margin-left: 0.1rem; }
.first ul.first-lines { display: block; margin: 0.15rem 0 0 0.9rem; }
.line-flag > .lvl-mark { margin: 0 0.3rem 0 0; }
.line-flag .line-text { font-weight: 700; }
.line-list { color: var(--muted); }
/* a routine line: the muted colour, which still meets AA, never opacity */
.line-low { color: var(--muted); position: relative; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.line-why { display: block; padding-left: 0.6rem; border-left: 3px solid var(--accent); font-size: 0.9rem; }
.to-check { display: inline-block; margin-left: 1.1rem; font-size: 0.85rem; font-weight: 700; text-decoration: underline; }
.card-flags { margin: 0.4rem 0 0; padding-left: 1.1rem; list-style: none; }
.card-flags li { margin: 0.3rem 0; }
/* an open card marks the lines in its lists; a copy not yet filled has none */
.card-more[open][data-filled] + .card-flags, .card-more[open]:not(.lazy) + .card-flags { display: none; }
.fold { grid-column: 1 / -1; margin: 0.5rem 0; }
/* a fold's summary is a disclosure row, not a heading: a triangle that turns, over the items it hides or shows */
.fold > summary { display: block; list-style: none; cursor: pointer; padding: 0.35rem 0 0.35rem 1.3rem; border-top: 1px dashed var(--rule); font-size: 0.85rem; color: var(--muted); position: relative; }
.fold > summary::-webkit-details-marker { display: none; }
.fold > summary::before { content: ""; position: absolute; left: 0.25rem; top: 0.72rem; border: 0.32rem solid transparent; border-left: 0.42rem solid currentColor; transform-origin: 0.14rem 0.32rem; transition: transform 0.15s; }
.fold[open] > summary::before { transform: rotate(90deg); }
.fold[open] > summary { color: var(--accent); }
@media (prefers-reduced-motion: reduce) { .fold > summary::before { transition: none; } }
.fold-body { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 34rem), 1fr)); gap: 0.75rem; align-items: start; margin-top: 0.5rem; }
.fold-body > ul, .fold-body > .cards { grid-column: 1 / -1; }
.fold-quiet { display: contents; }
.fold-quiet > summary { display: none; }
.quiet-body { display: contents; }
html[data-view="high"] .fold-quiet { display: block; margin: 0.5rem 0; }
html[data-view="high"] .fold-quiet > summary { display: block; }
.card-more > summary, .req-more > summary { cursor: pointer; }
.card-more > summary.brief { list-style: none; display: block; padding: 0.1rem 0; }
.card-more > summary.brief::-webkit-details-marker { display: none; }
.card-more > summary.brief::before { content: "+"; display: inline-block; width: 1.1rem; color: var(--accent); font-weight: 700; }
.card-more[open] > summary.brief::before { content: "-"; }
.brief .purpose { font-weight: 600; }
.brief .counts { display: block; margin-left: 1.1rem; color: var(--muted); font-size: 0.85rem; font-weight: 400; }
.card-body { margin-top: 0.4rem; }
.req-more > summary { color: var(--accent); font-size: 0.88rem; }
.req-more[open] > summary { margin-bottom: 0.4rem; }
.case-state { color: var(--muted); }
.case-state[hidden] { display: none; }
.view-ctl { display: flex; border: 1px solid var(--rule); border-radius: 6px; overflow: hidden; margin-bottom: 0.8rem; font-size: 0.8rem; }
.view-ctl[hidden] { display: none; }
.view-ctl button { flex: 1; background: var(--surface); color: var(--fg); border: 0; border-right: 1px solid var(--rule); padding: 0.4rem 0.3rem; font: inherit; cursor: pointer; }
.view-ctl button:last-child { border-right: 0; }
.view-ctl button[aria-checked="true"] { background: var(--accent); color: var(--bg); font-weight: 700; }
.folded-line { color: var(--muted); font-size: 0.9rem; }

/* contents */
.layout { display: block; }
.toc { border: 1px solid var(--rule); background: var(--surface); padding: 0.5rem 0.9rem; margin-bottom: 1.5rem; font-size: 0.9rem; }
.toc summary { cursor: pointer; font-weight: 600; }
.toc ol, .toc ul { list-style: none; padding-left: 0; margin: 0.4rem 0; }
.toc ul { padding-left: 0.5rem; }
.toc li { margin: 0.1rem 0; }
.toc a { display: block; padding: 0.15rem 0.5rem; text-decoration: none; }
.toc a:hover { text-decoration: underline; }
.toc a[aria-current] { font-weight: 600; background: var(--accent-tint); box-shadow: inset 3px 0 0 var(--accent); }
.toc .num { color: var(--muted); font-variant-numeric: tabular-nums; margin-right: 0.35rem; }
.toc .group { margin: 0.7rem 0 0; padding-left: 0.5rem; color: var(--muted); font-size: 0.75rem; letter-spacing: 0.06em; text-transform: uppercase; }
@media (min-width: 61em) {
  .layout { display: grid; grid-template-columns: 15rem minmax(0, 1fr); gap: 2.5rem; align-items: start; }
  .toc-nav { position: sticky; top: 1rem; max-height: calc(100vh - 2rem); overflow-y: auto; border-right: 1px solid var(--rule); padding-right: 0.8rem; }
  .toc { border: 0; background: transparent; padding: 0; margin: 0; }
  .toc summary { display: none; }
}

main section.story, main section.reference, main section.checks { margin: 0 0 3rem; }
/* wide containers, narrow text: running prose keeps a readable measure wherever it sits */
main p, main .statement, .top .summary p, .prose, .caption, .note, ul.plain > li, dl.facts dd { max-width: 68ch; }
.note p { max-width: none; }
.block { margin: 1.5rem 0; }
.placed-notes { margin: -0.5rem 0 1.5rem; }
.caption { color: var(--muted); font-size: 0.9rem; margin-top: 0.4rem; }
.empty { color: var(--muted); font-style: italic; }

/* pinned headings: the section title, then the item being read under it */
main h2, .part > h3 {
  position: sticky; top: 0; z-index: 4;
  height: var(--bar1); line-height: var(--bar1); margin: 0 0 0.75rem; padding: 0;
  background: var(--bg); border-bottom: 1px solid var(--rule);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.part > h3 { font-size: 1.2rem; }
.part > h3 small { font-weight: 400; color: var(--muted); font-size: 0.8rem; }
main section.reference > h2 { position: static; height: auto; line-height: 1.25; border: 0; overflow: visible; white-space: normal; }
.story .card > header, .reference .card > header, .story article.req > h4, .reference .group > h4 {
  position: sticky; top: var(--bar1); z-index: 3;
  height: var(--bar2); line-height: var(--bar2); margin: 0 0 0.5rem; padding: 0;
  background: var(--surface); border-bottom: 1px solid var(--rule);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.story .card > header, .reference .card > header, .story article.req > h4 { margin: -0.9rem -1rem 0.5rem; padding: 0 1rem; }
.reference .group > h4 { background: var(--bg); }
/* in the reference, a requirement's key stays pinned under its group while its cases scroll */
.reference .group article.req > h4 {
  position: sticky; top: calc(var(--bar1) + var(--bar2)); z-index: 2;
  min-height: var(--bar2); line-height: var(--bar2); margin: 0 0 0.3rem; padding: 0;
  background: var(--bg); border-bottom: 1px solid var(--rule);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.reference .group article.req [id] { scroll-margin-top: calc(var(--bar1) + 2 * var(--bar2) + 0.5rem); }
.card > header { display: flex; align-items: center; gap: 0.2rem; }
.card > header h4 { margin: 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 1.02rem; line-height: inherit; }
.card > header .tag { flex: none; }
/* on a narrow screen the pinned bar keeps the name whole: the kind and action
   tags give way (the map's boxes and the card's left edge still say them) */
@media (max-width: 700px) { .card > header .tag { display: none; } }

/* every anchor target lands below the pinned headings */
[id] { scroll-margin-top: calc(var(--bar1) + var(--bar2) + 0.75rem); }
section.story[id], section.checks[id], .part > h3[id], #top { scroll-margin-top: 0; }
article[id], li[id], h4[id], .group[id] { scroll-margin-top: calc(var(--bar1) + 0.25rem); }
/* a requirement in the reference sits under two pinned bars: its part's and its group's */
.reference .group article[id] { scroll-margin-top: calc(var(--bar1) + var(--bar2) + 0.25rem); }

dl.facts { display: grid; grid-template-columns: 8rem 1fr; gap: 0.5rem 1rem; max-width: 70ch; }
dl.facts dt { font-weight: 600; color: var(--muted); }
dl.facts dd { margin: 0; }

.tag { display: inline-block; font: 0.72rem/1 var(--sans); letter-spacing: 0.04em; text-transform: uppercase; border: 1px solid var(--rule); color: var(--muted); padding: 0.2rem 0.4rem; margin-left: 0.4rem; vertical-align: middle; }
.tag-action { color: var(--fg); border-color: var(--fg); }

/* cards: one column, so there is one pinned name at a time */
.cards { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1rem; align-items: start; }
.block-requirements, .group, .block-notes { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 34rem), 1fr)); gap: 0.75rem; align-items: start; }
.group > h4, .group > .marker { grid-column: 1 / -1; }
.block-notes > .empty { grid-column: 1 / -1; }
.card, article.req { background: var(--surface); border: 1px solid var(--rule); padding: 0.9rem 1rem; }
.card { border-left-width: 4px; }
.card.action-build { border-left-style: solid; border-left-color: var(--accent); }
.card.action-modify { border-left-style: double; border-left-width: 6px; border-left-color: var(--accent); }
.card.action-reuse { border-left-style: solid; border-left-color: var(--muted); border-left-width: 2px; }
.card.action-external { border-left-style: dashed; border-left-color: var(--muted); }
.purpose { font-weight: 600; margin-top: 0; }
.cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: 0 1.5rem; }
.field ul { padding-left: 1.1rem; }
.uses { color: var(--muted); font-size: 0.88rem; }
.conn { font-family: var(--mono); font-size: 0.75rem; color: var(--muted); }
.req-list { list-style: none; padding: 0; }
.req-list li { margin: 0.7rem 0; }
.req-list .statement { margin: 0 0 0.2rem; }
/* an entry that has a key and prose: a header row (key, badge, marks; the actions at the right), then the statement on its own line */
.ent-head { display: flex; flex-wrap: wrap; align-items: center; gap: 0.1rem 0.5rem; min-height: 1.7rem; }
.ent-key { flex: 0 1 auto; min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.ent-head .lvl-mark { flex: none; }
ul.plain > li.ent, .req-list > li.ent { padding: 0.15rem 0 0.35rem; }
li.ent > .statement { margin: 0.1rem 0 0.2rem; }
article.req { margin: 0; }
.story > .block-requirements, .block-requirements { row-gap: 0.75rem; }
article.req h4 { margin: 0 0 0.3rem; }
.statement { margin: 0.3rem 0; }
.owners { font-size: 0.9rem; color: var(--muted); margin: 0.3rem 0; }
.owners a { color: var(--accent); }
details.cases > summary { cursor: pointer; color: var(--accent); font-size: 0.9rem; }
details.cases[open] > summary { margin-bottom: 0.4rem; }
.case, .rule { border-left: 2px solid var(--rule); padding: 0.1rem 0 0.1rem 0.8rem; margin: 0.6rem 0; }
.rule { border-left-color: var(--accent); }
.rule .case { margin-left: 0; }
ol.steps { list-style: none; padding-left: 0; margin: 0.2rem 0; }
ol.steps li { margin: 0.1rem 0; }
.kw { font-weight: 600; margin-right: 0.15rem; }
pre { font: 0.85rem/1.4 var(--mono); background: var(--bg); padding: 0.5rem; overflow-x: auto; margin: 0.3rem 0; }
table.data { border-collapse: collapse; margin: 0.4rem 0 0.4rem 1rem; font-size: 0.9rem; display: block; overflow-x: auto; max-width: 100%; }
table.data th, table.data td { border: 1px solid var(--rule); padding: 0.2rem 0.6rem; text-align: left; vertical-align: top; }
table.data th { background: var(--accent-tint); }
table.data caption { text-align: left; font-size: 0.8rem; color: var(--muted); padding-bottom: 0.2rem; }

/* notes */
.marker { display: block; margin: 0.4rem 0; font-size: 0.85rem; }
.marker > summary { display: inline-block; cursor: pointer; border: 1px solid var(--accent); color: var(--accent); padding: 0.05rem 0.5rem; border-radius: 1rem; list-style-position: inside; }
.marker[open] > summary { background: var(--accent-tint); }
.marker-body { margin-top: 0.4rem; }
.note { background: var(--surface); border: 1px solid var(--fg); border-left-width: 5px; padding: 0.5rem 0.8rem; margin: 0.5rem 0; font-size: 0.93rem; }
.note p { margin: 0.25rem 0; }
.note-head { font-size: 0.82rem; color: var(--muted); }
.note-kind { font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--fg); margin-right: 0.3rem; }
.note-choice { border-style: solid; }
.note-inferred { border-style: dashed; }
.note-provisional { border-style: dotted; border-left-style: dotted; }
.note-unresolved { border-style: double; border-width: 3px; border-left-width: 7px; }
.note-left-out { border-style: solid; border-color: var(--rule); border-left-color: var(--muted); border-left-width: 2px; }
.note-alt { border-top: 1px dotted var(--rule); padding-top: 0.3rem; }

/* the popover that shows a marker's notes beside it */
.note-pop { position: absolute; z-index: 30; max-width: min(30rem, calc(100vw - 16px)); max-height: min(26rem, calc(100vh - 16px)); overflow: auto; background: var(--surface); border: 1px solid var(--accent); border-radius: 4px; box-shadow: 0 4px 18px rgba(0, 0, 0, 0.28); padding: 0.1rem 0.7rem 0.3rem; }
.note-pop[hidden] { display: none; }
.note-pop .note { max-width: none; }
.note-pop p { max-width: 62ch; }
.map-note-group h6 { margin: 0.8rem 0 0; }
.note-pop .peek-head { margin: 0.3rem 0; }
.note-pop .peek .cols { grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); }
.note-pop .peek ul { margin: 0.1rem 0; }
.note-pop .peek h5 { margin: 0.5rem 0 0.1rem; }

/* order */
ol.order { padding-left: 0; list-style: none; counter-reset: step; max-width: 70ch; }
ol.order > li { counter-increment: step; border-left: 2px solid var(--accent); padding: 0.1rem 0 0.1rem 1rem; margin: 0.8rem 0; position: relative; }
ol.order > li::before { content: counter(step); position: absolute; left: -0.9rem; top: 0; background: var(--bg); color: var(--accent); font-weight: 700; width: 1.6rem; text-align: center; }
ol.order h4 { margin: 0; }
ol.order .comps a { margin-right: 0.6rem; }

/* diagrams */
.diagram { overflow-x: auto; border: 1px solid var(--rule); background: var(--surface); padding: 0.5rem; }
.diagram svg { display: block; width: 100%; height: auto; color: var(--fg); font-family: var(--sans); }
.scroll-hint { margin: 0 0 0.3rem; font-size: 0.82rem; color: var(--muted); }
.scroll-hint[hidden] { display: none; }
/* narrow screens: a diagram fits the width whatever its text size; a tap opens it full-screen */
.tap-hint { display: none; }
@media (max-width: 700px) {
  .diagram svg { min-width: 0 !important; }
  .diagram { cursor: zoom-in; }
  .scroll-hint { display: none; }
  .tap-hint { display: block; margin: 0 0 0.3rem; font-size: 0.82rem; color: var(--muted); }
}
html.viewer-open { overflow: hidden; }
.diagram-viewer[hidden] { display: none; }
.diagram-viewer { position: fixed; inset: 0; z-index: 50; background: var(--surface); display: flex; flex-direction: column; }
.viewer-bar { display: flex; gap: 0.5rem; justify-content: flex-end; padding: 0.5rem; border-bottom: 1px solid var(--rule); }
.viewer-bar button { font: inherit; min-width: 2.75rem; min-height: 2.75rem; border: 1px solid var(--rule); background: var(--bg); color: var(--fg); border-radius: 4px; }
.viewer-pane { flex: 1; overflow: auto; padding: 0.5rem; -webkit-overflow-scrolling: touch; }
.viewer-pane svg { display: block; max-width: none; color: var(--fg); font-family: var(--sans); }
svg .shape { fill: var(--surface); stroke: currentColor; stroke-width: 1.5; }
svg .shape-build { stroke-width: 2.5; fill: var(--accent-tint); }
svg .shape-modify { stroke-width: 2; fill: var(--accent-tint); }
svg .shape-inner { fill: none; stroke: currentColor; stroke-width: 1; }
svg .shape-reuse { stroke-width: 1; }
svg .shape-external { stroke-dasharray: 6 4; }
svg .shape-head { fill: var(--accent-tint); }
svg .shape-plain { stroke-dasharray: 3 3; }
svg .shape-plain.shape-state { stroke-dasharray: none; }
svg .box { cursor: pointer; }
svg .box:hover .shape, svg .box:focus .shape { stroke: var(--accent); }
svg .box-key { font: 600 13px var(--mono); fill: var(--accent); }
svg .plain-name { font: italic 13px var(--sans); fill: currentColor; }
svg .box-kind { font: 11px var(--sans); fill: var(--muted); }
svg .edge path { stroke: currentColor; stroke-width: 1.4; }
svg .head { fill: currentColor; }
svg .edge-label { font: 12px var(--sans); fill: currentColor; }
svg .label-bg { fill: var(--surface); stroke: var(--rule); stroke-width: 0.8; }
svg .box-sub { font: 11.5px var(--sans); fill: var(--fg); }
svg .step-no { font: 11px var(--mono); fill: var(--muted); }
svg .lifeline { stroke: var(--muted); stroke-dasharray: 4 4; }
svg.flow .edge-label { paint-order: stroke; stroke: var(--surface); stroke-width: 5px; stroke-linejoin: round; }
/* not in focus: faded, and drawn as a thin dotted outline with no fill, so it
   doesn't read as low attention (faded only) */
svg .dim { opacity: 0.4; }
svg .dim .shape, svg.legend-dim .shape { fill: none; stroke-width: 1; stroke-dasharray: 2 3; }
.legend-arrow path { stroke: currentColor; stroke-width: 1.4; fill: none; }
.legend-arrow .head { fill: currentColor; stroke: none; }
.legend-frame rect { fill: var(--bg); stroke: var(--muted); stroke-width: 1.2; }
svg .frame rect { fill: var(--bg); stroke: var(--muted); stroke-width: 1.2; }
svg .frame text { font: 600 11px var(--sans); letter-spacing: 0.05em; text-transform: uppercase; fill: var(--muted); paint-order: stroke; stroke: var(--bg); stroke-width: 5px; stroke-linejoin: round; }
svg .lvl-low { opacity: 0.6; }
svg .lvl-high .shape { stroke-width: 3.5; }
svg .high-flag circle { fill: var(--fg); }
svg .high-flag text, .legend-flag text { font: 700 12px var(--sans); fill: var(--bg); }
.legend-flag circle { fill: var(--fg); }
.legend-note circle { fill: var(--accent); }
.legend-low { opacity: 0.6; }
.legend-dim { opacity: 0.4; }
svg .badge { cursor: pointer; }
svg .badge:focus-visible circle { stroke: var(--fg); stroke-width: 2.5; }
svg .badge circle { fill: var(--accent); stroke: var(--surface); stroke-width: 1.5; }
svg .badge text { font: 700 11px var(--sans); fill: var(--surface); }
.legend { display: flex; flex-wrap: wrap; gap: 0.4rem 1.2rem; font-size: 0.82rem; color: var(--muted); margin: 0 0 0.4rem; padding: 0; list-style: none; }
/* the key is a fold only below 700px (page-script.js closes it there); wider, it is just the list */
.legend-key { margin: 0 0 0.4rem; }
.legend-key > summary { display: none; }
@media (max-width: 700px) {
  .legend-key > summary { display: flex; align-items: center; min-height: 44px; cursor: pointer; color: var(--accent); font-size: 0.9rem; }
  .legend-key[open] > summary { margin-bottom: 0.2rem; }
}
.return-place { display: flex; align-items: center; gap: 0.25rem; margin: 0.25rem 0 0.75rem; font-size: 0.92rem; }
.return-place[hidden] { display: none; }
.return-place .rp-go { display: inline-flex; align-items: center; min-height: 44px; padding: 0 0.75rem; border: 1px solid var(--rule); border-radius: 6px; background: var(--accent-tint); color: var(--accent); text-decoration: none; line-height: 1.3; }
.return-place .rp-go:hover { text-decoration: underline; }
.return-place .rp-x { min-width: 44px; min-height: 44px; border: 0; background: none; color: var(--muted); font: inherit; font-size: 1.4rem; cursor: pointer; }
.legend li { display: flex; align-items: center; gap: 0.4rem; }
.legend svg { color: var(--fg); }
.map-notes { margin-top: 0.5rem; }
.map-notes:target > summary { background: var(--accent-tint); }

/* reference */
.part { margin: 0 0 2rem; }
.part > h3 { margin-top: 1rem; }
.group { margin: 1rem 0; }
ul.plain { list-style: none; padding: 0; }
ul.plain > li { padding: 0.6rem 0; border-bottom: 1px solid var(--rule); }
.checks h3 { margin-top: 1.5rem; }
.checks li { margin: 0.3rem 0; }
.checks ul { max-width: 100ch; }
@media (max-width: 40em) {
  :root { --bar1: 2.1rem; --bar2: 1.8rem; }
  h1 { font-size: 1.6rem; }
  main h2 { font-size: 1.1rem; }
  .part > h3 { font-size: 1rem; }
  .card > header h4 { font-size: 0.95rem; }
  dl.facts { grid-template-columns: 1fr; gap: 0.1rem; }
  dl.facts dd { margin-bottom: 0.6rem; }
  table.data { margin-left: 0; }
}
article:target, li:target { outline: 2px solid var(--accent); outline-offset: 3px; }

/* the phone menu: where the sidebar is not a sidebar (below 61em) a button pinned top left opens
   the contents nav as a panel (page-script.js moves the nav into it). Only with the script
   (html.menu-on); wide screens never show either. */
.menu-btn, .menu-dialog:not([open]) { display: none; }
html.menu-open { overflow: hidden; scrollbar-gutter: stable; }
@media not all and (min-width: 61em) {
  html.menu-on { --bar1: 44px; }
  html.menu-on .page { padding-top: calc(44px + 0.5rem); }
  /* under the connection banner (--conn-h), over the pinned headings, under everything that opens over the page */
  html.menu-on .menu-btn { display: flex; align-items: center; justify-content: center; position: fixed; z-index: 5; top: var(--conn-h, 0px); left: 0; width: 44px; height: 44px; margin: 0; padding: 0; border: 0; border-right: 1px solid var(--rule); border-bottom: 1px solid var(--rule); background: var(--bg); color: var(--fg); cursor: pointer; }
  html.menu-on main h2, html.menu-on .part > h3 { padding-left: 36px; }
  html.menu-on main section.reference > h2, html.menu-on main .chg-strip h2 { padding-left: 0; }
  .menu-dialog[open] { display: flex; flex-direction: column; position: fixed; inset: 0 auto auto 0; box-sizing: border-box; width: min(22rem, 88vw); max-width: none; height: 100vh; height: var(--menu-h, 100dvh); max-height: none; margin: 0; padding: 0; border: 0; border-right: 1px solid var(--accent); background: var(--bg); color: var(--fg); box-shadow: 4px 0 24px rgba(0, 0, 0, 0.35); overscroll-behavior: contain; animation: menu-in 0.2s ease-out; }
  .menu-dialog::backdrop { background: rgba(0, 0, 0, 0.5); }
  .menu-head { display: flex; flex-wrap: wrap; align-items: center; padding: 0 0 0 1rem; border-bottom: 1px solid var(--rule); }
  .menu-title { flex: 1; font-weight: 700; }
  .menu-close { min-width: 44px; min-height: 44px; border: 0; background: none; color: var(--fg); font: inherit; font-size: 1.6rem; line-height: 1; cursor: pointer; }
  .menu-effect { flex-basis: 100%; margin: 0; padding: 0 1rem 0.5rem 0; color: var(--muted); font-size: 0.85rem; }
  .menu-effect:empty { display: none; }
  .menu-body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 0.75rem 1rem 1.5rem; }
  .menu-body .toc { border: 0; background: transparent; padding: 0; margin: 0; }
  .menu-body .toc summary { display: none; }
  .menu-body .toc a { display: flex; align-items: baseline; min-height: 44px; align-content: center; padding-top: 0.6rem; padding-bottom: 0.6rem; box-sizing: border-box; }
  .menu-body .view-ctl button, .menu-body .chg-ctl select, .menu-body .chg-ctl input, .menu-body .chg-ctl button { min-height: 44px; }
  .menu-body .chg-ctl input, .menu-body .chg-ctl select { font-size: 16px; }
  .menu-btn:focus-visible, .menu-close:focus-visible { outline-offset: -3px; }
}
@keyframes menu-in { from { transform: translateX(-100%); } to { transform: none; } }
@media (prefers-reduced-motion: reduce) { .menu-dialog[open] { animation: none; } }
`;

// The page's script is a file of its own (page-script.js), inlined here so
// the static page stays one self-contained file.
export const SCRIPT = readFileSync(new URL('./page-script.js', import.meta.url), 'utf8');
