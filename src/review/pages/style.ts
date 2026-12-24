export const STYLE = `
:root {
  color-scheme: light dark;
  --page: light-dark(#f6f7f9, #0f1216);
  --card: light-dark(#fff, #1a1f26);
  --ink: light-dark(#14181f, #eceff4);
  --soft-ink: light-dark(#525b69, #aab3c0);
  --line: light-dark(#7c8594, #758091);
  --hairline: light-dark(#e3e6eb, #2a313b);
  --yes: light-dark(#146c43, #6fd29b);
  --on-yes: light-dark(#fff, #06220f);
  --yes-soft: light-dark(#e5f2eb, #17342a);
  --yes-line: light-dark(#5f9d7e, #478767);
  --no: light-dark(#a3271b, #ffb4ab);
  --on-no: light-dark(#fff, #3a0b05);
  --no-line: light-dark(#c9817a, #a5665e);
  --link: light-dark(#1d5fbf, #8ab8ff);
  --change: light-dark(#5c3b00, #ffdf9e);
  --change-soft: light-dark(#fff3d6, #3a2d0c);
  --risk: light-dark(#8c1d13, #ffcfc8);
  --risk-soft: light-dark(#fdecea, #43170f);
  --changed-word: light-dark(#ffe7a8, #5e4810);
  --speech: light-dark(#e5eaf2, #2d3643);
  --band: light-dark(#ebeef2, #20262f);
  --hover: light-dark(rgb(20 24 31 / .06), rgb(236 239 244 / .08));
  --shadow: 0 1px 2px light-dark(rgb(20 24 31 / .05), rgb(0 0 0 / .4)), 0 10px 28px -14px light-dark(rgb(20 24 31 / .18), transparent);
}
* { box-sizing: border-box; }
/* What has the focus is never under the bars that stay on the screen. */
html { height: 100%; scroll-padding-top: 116px; -webkit-text-size-adjust: 100%; }
html:has(.tray) { scroll-padding-bottom: 92px; }
body {
  background: var(--page); color: var(--ink); display: flex; flex-direction: column; margin: 0; min-height: 100dvh; overflow-x: clip;
  font: 1rem/1.5 -apple-system, "Segoe UI Variable Text", "Segoe UI", system-ui, Roboto, "Helvetica Neue", sans-serif;
  -webkit-font-smoothing: antialiased;
}
h1, h2, h3, p, ul, dl, dd, blockquote, fieldset { border: 0; font-weight: inherit; margin: 0; min-width: 0; padding: 0; }
ul { list-style: none; }
a { color: inherit; text-decoration: none; }
button, input, textarea { color: inherit; font: inherit; letter-spacing: inherit; }
button { background: none; border: 0; cursor: pointer; padding: 0; text-align: inherit; }
a, button, summary, label { -webkit-tap-highlight-color: transparent; touch-action: manipulation; }
summary { cursor: pointer; list-style: none; }
summary::-webkit-details-marker { display: none; }
small, em { font-size: inherit; font-style: normal; }
.icons { position: absolute; }
.icon { display: block; fill: none; flex: none; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 2; }
.sr-only { clip-path: inset(50%); height: 1px; overflow: hidden; position: absolute; white-space: nowrap; width: 1px; }
:focus-visible { outline: 3px solid var(--link); outline-offset: 2px; }
/* Focus goes there by itself, only to say where reading starts. */
[tabindex="-1"]:focus-visible { outline: none; }

/* The top of every page */
.bar { align-items: center; background: var(--page); display: flex; flex: none; gap: 2px; padding: 6px 8px 6px 12px; position: sticky; top: 0; z-index: 5; }
.bar nav { display: flex; flex: 1; gap: 2px; min-width: 0; }
.tab { align-items: center; border-radius: 12px; color: var(--soft-ink); display: flex; font-size: 17px; font-weight: 600; gap: 8px; letter-spacing: -.005em; min-height: 48px; padding: 0 10px; }
.tab[aria-current] { color: var(--ink); }
.tab[aria-current] .name { background: linear-gradient(var(--ink), var(--ink)) 0 100% / 100% 2.5px no-repeat; margin-bottom: -3px; padding-bottom: 3px; }
.tab .count { background: var(--band); border-radius: 11px; color: var(--ink); font-size: 13px; font-variant-numeric: tabular-nums; line-height: 22px; min-width: 22px; padding: 0 6px; text-align: center; }
.tab[aria-current] .count { background: var(--ink); color: var(--page); }
.icon-button { border-radius: 12px; color: var(--soft-ink); display: grid; height: 48px; place-items: center; width: 48px; }
.icon-button .icon { stroke-width: 3; }
.menu { background: var(--card); border: 0; border-radius: 16px; box-shadow: 0 0 0 1px var(--hairline), 0 18px 40px -12px rgb(0 0 0 / .35); color: var(--ink); inset: 56px 8px auto auto; margin: 0; padding: 6px; position: fixed; width: 236px; }
.menu a, .menu button { align-items: center; border-radius: 11px; display: flex; font-weight: 500; gap: 12px; min-height: 48px; padding: 0 12px; width: 100%; }
.menu .icon { color: var(--soft-ink); }
.menu span { color: var(--soft-ink); font-variant-numeric: tabular-nums; margin-left: auto; }

/* What was just decided. It stays until the next decision. */
.banner { align-items: center; background: var(--band); display: flex; font-size: 15px; gap: 10px; min-height: 50px; padding: 0 6px 0 16px; }
.banner .says { display: flex; flex: 1; gap: 6px; min-width: 0; white-space: nowrap; }
.banner b { align-self: center; flex: none; font-weight: 600; }
.banner .says span, .banner .says a { color: var(--soft-ink); overflow: hidden; text-overflow: ellipsis; }
.banner .says a { line-height: 48px; text-decoration: underline; text-decoration-color: var(--line); text-underline-offset: 3px; }
.banner .hidden-mark { background: none; color: var(--no); font-size: 1em; padding: 0; }
.banner .note { color: var(--soft-ink); padding-right: 12px; }
.banner.yes > .icon { color: var(--yes); }
.banner.no > .icon { color: var(--no); }
.banner.plain > .icon { color: var(--soft-ink); }
.top { position: sticky; top: 60px; z-index: 4; }
.top .remark { background: var(--page); padding: 10px 20px; }

/* Buttons */
.b { align-items: center; border: 1.5px solid transparent; border-radius: 14px; display: inline-flex; font-weight: 600; gap: 8px; justify-content: center; line-height: 1.25; min-height: 48px; padding: 0 18px; text-align: center; transition: background-color .12s, transform .08s; white-space: nowrap; }
.b:active { transform: scale(.985); }
.b.big { border-radius: 16px; font-size: 17px; min-height: 56px; }
.b.yes { background: var(--yes); color: var(--on-yes); }
.b.yes-line { background: var(--card); border-color: var(--yes-line); color: var(--yes); }
.b.no { background: var(--card); border-color: var(--no-line); color: var(--no); }
.b.no-solid { background: var(--no); color: var(--on-no); }
.b.strong { background: var(--ink); color: var(--page); }
.b.outline { background: var(--card); border-color: var(--line); }
.b.quiet { color: var(--soft-ink); font-weight: 550; padding: 0 12px; }
.b.link { color: var(--link); padding: 0 10px; }
/* The buttons of the next proposal come up right where the finger is, so for a moment they do not answer. */
.lock { animation: lock .4s; }
@keyframes lock { 0%, 99.9% { pointer-events: none; } 100% { pointer-events: auto; } }

/* The page itself */
main { display: flex; flex: 1; flex-direction: column; }
.side { display: flex; flex: 1; flex-direction: column; min-width: 0; }
.scroll { display: flex; flex: 1; flex-direction: column; }
.inner, .page { display: flex; flex: 1 0 auto; flex-direction: column; margin: 0 auto; max-width: 640px; padding: 4px 16px 22px; width: 100%; }
.side form { display: flex; flex: 1; flex-direction: column; }
.push { flex: 1 1 0; min-height: 14px; }
.step { align-items: center; color: var(--soft-ink); display: flex; font-size: 15px; font-variant-numeric: tabular-nums; gap: 12px; min-height: 48px; padding-left: 4px; }
.step .b { font-size: 15px; margin: 0 -6px 0 auto; }
progress { appearance: none; background: var(--hairline); border: 0; border-radius: 2px; flex: 1; height: 4px; max-width: 120px; overflow: hidden; }
progress::-webkit-progress-bar { background: var(--hairline); }
progress::-webkit-progress-value { background: var(--soft-ink); border-radius: 2px; }
progress::-moz-progress-bar { background: var(--soft-ink); border-radius: 2px; }
.go-back { align-self: flex-start; margin: 2px 0; }

/* A fact. Text from outside stays inside its box, whatever it is made of. */
.card { background: var(--card); border-radius: 22px; box-shadow: var(--shadow); overflow: clip; overflow-wrap: anywhere; padding: 20px; }
.meta { align-items: center; color: var(--soft-ink); display: flex; flex-wrap: wrap; font-size: 15px; gap: 10px; justify-content: space-between; min-height: 24px; }
.kind, .deadline { align-items: center; display: inline-flex; gap: 7px; }
.deadline { color: var(--ink); font-weight: 600; }
.title { font-size: 22px; font-weight: 650; letter-spacing: -.014em; line-height: 1.27; margin-top: 8px; text-wrap: pretty; }
.text { font-size: 18px; line-height: 1.52; margin-top: 10px; text-wrap: pretty; white-space: pre-line; }
.proof { margin-top: 20px; }
.who { color: var(--soft-ink); font-size: 15px; }
.speech { background: var(--speech); border-radius: 4px 18px 18px 18px; font-size: 16px; line-height: 1.45; margin-top: 7px; max-width: 100%; padding: 9px 15px 10px; width: fit-content; }
.proof.plain { align-items: flex-start; display: flex; font-size: 16px; gap: 9px; line-height: 1.45; }
.proof.plain .icon { color: var(--soft-ink); margin-top: 2px; }
.proof b { font-weight: 600; }
.card > .note { color: var(--soft-ink); font-size: 15px; margin-top: 14px; }
.foot { color: var(--soft-ink); font-size: 15px; margin-top: 12px; }
.details { color: var(--soft-ink); font-size: 15px; margin: 12px 0 -12px; }
.details summary { align-items: center; border-radius: 10px; display: inline-flex; gap: 6px; margin: 0 -8px; max-width: calc(100% + 16px); min-height: 48px; padding: 0 8px; }
.open { align-items: center; color: var(--link); display: inline-flex; font-weight: 550; gap: 3px; }
details[open] > summary .icon { transform: rotate(180deg); }
.details dl { display: grid; gap: 6px 18px; grid-template-columns: auto 1fr; padding: 2px 0 6px; }
.details dd { color: var(--ink); }
.hidden-mark { background: var(--no); border-radius: 5px; color: var(--on-no); font-size: .78em; font-weight: 600; margin: 0 1px; padding: 1px 5px; white-space: nowrap; }
.foreign-mark { background: var(--risk-soft); border-radius: 4px; box-shadow: inset 0 0 0 1.5px var(--risk); color: var(--risk); font-weight: 700; margin: 0 1px; padding: 1px 4px; }
mark { background: var(--changed-word); border-radius: 4px; -webkit-box-decoration-break: clone; box-decoration-break: clone; color: inherit; font-weight: 700; margin: 0 -1px; padding: 1px 3px; }

/* What the page itself says, always outside the card */
.notice { border-radius: 18px; display: flex; gap: 13px; line-height: 1.42; margin-bottom: 12px; padding: 14px 16px 15px; }
.notice .icon { margin-top: 2px; }
.notice h2 { font-size: 19px; font-weight: 650; letter-spacing: -.008em; line-height: 1.3; }
.notice p { margin-top: 2px; }
.notice.change { background: var(--change-soft); color: var(--change); }
.notice.risk { background: var(--risk-soft); color: var(--risk); }
.notice.calm { background: var(--band); }
.remark { color: var(--soft-ink); display: flex; gap: 10px; line-height: 1.45; padding: 14px 6px 0; }
.remark.problem { color: var(--no); font-weight: 600; }
.remark .icon { margin-top: 2px; }
.step + .remark { padding: 0 6px 14px; }
.hint { color: var(--soft-ink); font-size: 15px; padding: 14px 6px 0; }
.empty { color: var(--soft-ink); padding: 28px 12px; text-align: center; }

/* The ways out */
.minor { display: flex; gap: 8px; justify-content: center; margin: 6px 0 10px; }
.pair { display: grid; gap: 16px; grid-template-columns: 1fr 1fr; }
.stack { display: grid; gap: 10px; }
.sides { display: grid; gap: 12px; }
.sides h3 { color: var(--soft-ink); font-size: 15px; font-weight: 550; margin: 0 0 6px 4px; }
.sides .card { padding: 16px 18px; }
.sides .card + .card { margin-top: 10px; }
.sides .saved { background: transparent; box-shadow: inset 0 0 0 1.5px var(--hairline); }
.sides .title { font-size: 19px; margin-top: 0; }
.sides .text { font-size: 17px; margin-top: 6px; }
.sides .proof { margin-top: 14px; }
.sides .foot, .sides .details { margin-top: 6px; }
.three { display: grid; gap: 12px; }
.choice { align-items: center; background: var(--card); border: 1.5px solid var(--line); border-radius: 18px; display: flex; gap: 14px; line-height: 1.35; min-height: 68px; padding: 11px 16px; width: 100%; }
.choice b { display: block; font-size: 17px; font-weight: 650; }
.choice small { color: var(--soft-ink); display: block; font-size: 15px; }

/* Typing */
.card > .field, .card > .kinds, .card > .more { margin-top: 18px; }
.card > .field:first-child { margin-top: 0; }
.field { display: grid; }
.field label, legend { font-weight: 600; padding: 0 0 9px 4px; }
.field input, textarea { background: var(--page); border: 1.5px solid var(--line); border-radius: 13px; font-size: 17px; line-height: 1.45; min-height: 50px; padding: 11px 13px; width: 100%; }
.field :focus-visible, .search :focus-visible { outline-offset: -1px; }
textarea { field-sizing: content; max-height: 420px; min-height: 112px; resize: vertical; }
[aria-invalid="true"] { border-color: var(--no); }
.wrong { color: var(--no); font-size: 15px; font-weight: 600; padding: 7px 4px 0; }
.kinds { margin-top: 18px; }
.chips { display: flex; flex-wrap: wrap; gap: 8px; }
.chips label { cursor: pointer; position: relative; }
.chips input { cursor: pointer; height: 100%; inset: 0; margin: 0; opacity: 0; position: absolute; width: 100%; }
.chips span { align-items: center; background: var(--card); border: 1.5px solid var(--line); border-radius: 24px; display: flex; font-weight: 550; gap: 7px; min-height: 48px; padding: 0 14px; }
.chips input:checked + span { background: var(--ink); border-color: var(--ink); color: var(--page); }
.chips input:focus-visible + span { outline: 3px solid var(--link); outline-offset: 2px; }
.more summary { align-items: center; border-radius: 10px; color: var(--link); display: inline-flex; font-weight: 550; gap: 4px; margin: -8px; min-height: 48px; padding: 0 8px; }
.more > div { display: grid; gap: 18px; padding-top: 10px; }
.more .kinds { margin-top: 0; }

/* Lists */
.queue { display: flex; flex: 1; flex-direction: column; margin: 0 auto; max-width: 640px; min-width: 0; padding: 4px 16px 0; width: 100%; }
.queue .scroll { padding-bottom: 22px; }
.head { align-items: center; display: flex; gap: 4px; min-height: 52px; }
.head h2, .page h1, .confirm h1 { font-size: 22px; font-weight: 650; letter-spacing: -.014em; line-height: 1.25; padding-left: 4px; }
.head .b { flex: none; margin-left: auto; }
.rows { display: grid; gap: 2px; grid-template-columns: minmax(0, 1fr); }
.row { align-items: center; border-radius: 14px; display: flex; gap: 13px; min-height: 62px; padding: 9px 12px; position: relative; }
.row > .icon { color: var(--soft-ink); }
.what { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.what b { display: block; font-weight: 600; line-height: 1.35; }
.what small { color: var(--soft-ink); display: block; font-size: 14.5px; line-height: 1.4; }
.what em { color: var(--ink); font-weight: 600; }
.row.risk > .icon, .row.risk em { color: var(--no); }
.row.change > .icon, .row.change em { color: var(--change); }
.what .two-lines { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
label.row { cursor: pointer; }
.row input { accent-color: var(--no); flex: none; height: 22px; margin: 0; width: 22px; }
.row:has(:checked) { background: var(--card); }
.row:has(:focus-visible) { outline: 3px solid var(--link); outline-offset: -2px; }
.tray { background: var(--card); bottom: 0; box-shadow: 0 -1px 0 var(--hairline), 0 -14px 30px -22px rgb(0 0 0 / .5); display: flex; gap: 12px; justify-content: center; margin: 0 -16px; padding: 12px 16px calc(12px + env(safe-area-inset-bottom)); position: sticky; }
.tray .b { flex: 1; max-width: 308px; }
/* Counts the marked ones without a script. */
.picking { counter-reset: picked; }
.picking :checked { counter-increment: picked; }
.picking:has(:checked) .picked::after { content: counter(picked); }
.picking:not(:has(:checked)) .no-solid { background: var(--band); color: var(--soft-ink); pointer-events: none; }
.search { margin: 2px 0 6px; position: relative; }
.search > .icon { color: var(--soft-ink); left: 15px; pointer-events: none; position: absolute; top: 15px; }
.search input { appearance: none; background: var(--card); border: 1.5px solid var(--line); border-radius: 15px; font-size: 17px; min-height: 50px; padding: 0 14px 0 45px; width: 100%; }
::placeholder { color: var(--soft-ink); opacity: 1; }
.filters { display: flex; gap: 4px; margin: 4px 0 8px; }
.filters a { align-items: center; border-radius: 12px; color: var(--soft-ink); display: flex; font-size: 15px; font-weight: 600; gap: 5px; min-height: 48px; padding: 0 12px; }
.filters span { font-variant-numeric: tabular-nums; font-weight: 500; }
.filters [aria-current] { background: var(--band); color: var(--ink); }
.missing { background: var(--change-soft); border-radius: 14px; color: var(--change); font-size: 15px; line-height: 1.42; margin-bottom: 8px; padding: 12px 12px 2px; }
.missing .b { font-size: 15px; margin-left: -10px; }

/* One thing on the whole page */
.confirm { display: flex; flex: 1; flex-direction: column; }
.confirm h1 { margin-top: 14px; }
.confirm > p { color: var(--soft-ink); font-size: 17px; padding: 4px 4px 12px; }
.confirm .rows { flex: 1; align-content: start; padding-bottom: 22px; }
.confirm .row { font-weight: 500; line-height: 1.35; min-height: 48px; }
.page:has(.confirm) { padding-bottom: 0; }
.page > h1 { align-items: center; display: flex; min-height: 52px; }
.made { display: grid; gap: 8px; grid-template-columns: minmax(0, 1fr); }
.made .banner { border-radius: 16px; min-height: 52px; padding: 0 4px 0 18px; }
.state { margin: auto; max-width: 380px; padding: 24px 8px 40px; text-align: center; width: 100%; }
.circle { background: var(--band); border-radius: 50%; color: var(--soft-ink); display: grid; height: 68px; margin: 0 auto 20px; place-items: center; width: 68px; }
.circle.good { background: var(--yes-soft); color: var(--yes); }
.page .state h1 { font-size: 25px; font-weight: 650; letter-spacing: -.018em; line-height: 1.25; padding: 0; }
.state p { color: var(--soft-ink); font-size: 17px; margin-top: 8px; }
.state .score { color: var(--ink); display: flex; font-size: 1rem; font-weight: 600; gap: 22px; justify-content: center; margin-top: 20px; }
.score span { align-items: center; display: inline-flex; gap: 7px; }
.score .yes .icon { color: var(--yes); }
.score .no .icon { color: var(--no); }
.state .stack { margin-top: 28px; }

/* From one page to the next: the new card comes up, and in the browsers that know how, the old one leaves. An approved one
   goes up to the memory. */
.enter { animation: enter .22s cubic-bezier(.2, .7, .2, 1); }
@keyframes enter { from { opacity: 0; transform: translateY(14px); } }
@view-transition { navigation: auto; }
.moving { view-transition-name: card; }
::view-transition-group(root), ::view-transition-new(root), ::view-transition-group(card), ::view-transition-new(card) { animation: none; }
::view-transition-old(root) { display: none; }
::view-transition-old(card) { animation: leave .2s cubic-bezier(.45, 0, .8, .4) both; mix-blend-mode: normal; z-index: 1; }
.was-yes::view-transition-old(card) { animation: approve .34s cubic-bezier(.45, 0, .8, .4) both; }
.was-no::view-transition-old(card) { animation-name: reject; }
@keyframes leave { to { opacity: 0; } }
@keyframes approve { to { opacity: .25; transform: translateY(-50vh) scale(.08); } }
@keyframes reject { to { opacity: 0; transform: translate(-26px, 20px) scale(.96); } }

@media (max-width: 819px) {
  /* The list and the proposal take turns. */
  .one .queue, .all .side { display: none; }
}
@media (max-width: 374px) {
  .tab { font-size: 16px; padding: 0 7px; }
  .inner, .page, .queue { padding-left: 12px; padding-right: 12px; }
  .tray { margin: 0 -12px; }
  .b.big { padding: 0 12px; }
  /* With large letters there is no room for a label in one line. */
  .b { white-space: normal; }
  .pair { grid-template-columns: repeat(auto-fit, minmax(min(100%, 8.5rem), 1fr)); }
  .bar nav, .minor, .tray { flex-wrap: wrap; }
}
@media (min-width: 820px) {
  .bar { padding: 10px 20px; }
  .menu { inset: 60px 20px auto auto; }
  .split { height: 100dvh; }
  .split main { display: grid; grid-template: auto minmax(0, 1fr) / 316px minmax(0, 1fr); min-height: 0; }
  .split .top { grid-area: 1 / 2; position: static; }
  .split .queue { grid-area: 1 / 1 / 3 / 2; margin: 0; max-width: none; min-height: 0; padding: 0 0 0 12px; }
  .split .side { grid-area: 2 / 2; min-height: 0; }
  .split .scroll { display: block; min-height: 0; overflow: auto; scrollbar-width: thin; }
  .split .side .scroll { display: flex; scrollbar-gutter: stable both-edges; }
  .split .queue .scroll { padding: 2px 8px 16px 0; scrollbar-gutter: stable; }
  .queue .go-back, .side .go-back, .step .b { display: none; }
  .split .head { padding: 0 8px 0 12px; }
  .split .head h2 { color: var(--soft-ink); font-size: 15px; font-weight: 600; letter-spacing: 0; padding: 0; }
  .split .head .b { font-size: 15px; }
  .row[aria-current] { background: var(--card); box-shadow: var(--shadow); }
  .split .row { min-height: 56px; }
  .split .row b { font-size: 15px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .split .row small { font-size: 14px; }
  .split .memory .row > .icon { display: none; }
  .split .tray { border-radius: 16px; box-shadow: var(--shadow); margin: 0 8px 12px 0; padding: 10px; position: static; }
  .split .tray .b { padding: 0 10px; }
  .split .search { margin: 2px 14px 6px 4px; }
  .split .filters { margin: 4px 14px 8px 4px; }
  .split .missing { margin-right: 14px; }
  .inner, .page { padding: 8px 24px 32px; }
  .inner:has(.sides) { max-width: 860px; }
  .card { padding: 28px 32px; }
  .inner:not(:has(.sides)) .card:has(.text) { display: flex; flex-direction: column; min-height: 316px; }
  .inner:not(:has(.sides)) .card > .details { margin-top: auto; padding-top: 14px; }
  .push { flex: none; height: 18px; min-height: 0; }
  .actions { align-items: center; display: flex; flex-wrap: wrap; gap: 10px 16px; justify-content: flex-end; }
  .actions form { flex: none; }
  .actions .minor { gap: 0; margin: 0 auto 0 -8px; }
  .actions .minor .b { padding: 0 8px; }
  .actions .pair { grid-template-columns: repeat(2, minmax(140px, max-content)); }
  .actions .stack { display: flex; gap: 16px; }
  .actions .stack .b { padding: 0 22px; }
  /* On a large screen the main button is the last one, at the right. */
  .actions .stack .quiet { order: -1; }
  .lock:has(.three) .minor { justify-content: flex-start; margin: 0 0 10px -12px; }
  .sides { gap: 20px; grid-template-columns: 1fr 1fr; }
  .sides .card { flex: 1; padding: 20px 22px; }
  .sides > div { display: flex; flex-direction: column; }
  .three { grid-template-columns: repeat(3, 1fr); }
  .choice { align-items: flex-start; padding: 15px 16px; }
  .top .banner { border-radius: 14px; margin: 4px auto 6px; max-width: 592px; width: calc(100% - 48px); }
  .confirm .tray { margin: 0 calc(50% - 50vw); }
  .state { padding-top: 40px; }
  .state .stack .b { justify-self: center; min-width: 260px; }
}
@media (hover: hover) {
  .tab:hover { color: var(--ink); }
  .icon-button:hover, .menu a:hover, .menu button:hover, .b.quiet:hover, .b.link:hover, .row:not(.confirm .row, [aria-current]):hover { background: var(--hover); }
  .choice:hover { background: var(--band); }
}
/* Takes away what moves. What holds the buttons for a moment stays. */
@media (prefers-reduced-motion: reduce) {
  @view-transition { navigation: none; }
  .enter { animation: none; }
  .b { transition: none; }
  .b:active { transform: none; }
}
`;

/** Changes with the text of the style sheet, so a browser can keep each version for good. */
function fingerprint(text: string): string {
  let hash = 0;
  for (let index = 0; index < text.length; index++) hash = (Math.imul(hash, 31) + text.charCodeAt(index)) | 0;
  return (hash >>> 0).toString(36);
}
export const STYLE_ADDRESS = `/style.css?v=${fingerprint(STYLE)}`;
