// Checks the sort orders in panel.js without a browser: panel.js talks to the DOM only through
// document.getElementById and chrome.storage, so a tiny stub is enough to render the list.
// Run with: node dev/sort.test.mjs
import {readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'panel.js'), 'utf8');

// Two games swap their cd order against their id order, so a pass proves cd wins over id.
const GAMES = [
  {id: 1, t: 'Alpha', s: 'alpha', d: '2026-03-01', y: false, a: false, sc: 70, cd: '2026-01-10'},
  {id: 2, t: 'Beta', s: 'beta', d: '2026-05-01', y: false, a: false, sc: 80, cd: '2026-12-01'},
  {id: 3, t: 'Gamma', s: 'gamma', d: '2026-04-01', y: false, a: false, sc: 60, cd: '2026-11-20'},
  {id: 4, t: 'Delta', s: 'delta', d: '2026-06-01', y: false, a: false, sc: 90, cd: '2026-02-01'}
];
const POSTS = [
  {id: 1, g: 1, t: 'Alpha guide', s: 'alpha-guide', d: '2026-11-25', c: 'guides', u: 'e', ok: true},
  {id: 2, g: 2, t: 'Beta guide', s: 'beta-guide', d: '2026-06-01', c: 'guides', u: 'e', ok: true},
  {id: 3, g: 3, t: 'Gamma news', s: 'gamma-news', d: '2026-11-01', c: 'news', u: 'e', ok: true},
  // A pending guide: it shows the Guide badge but must not make the game look freshly guided.
  {id: 4, g: 4, t: 'Delta guide', s: 'delta-guide', d: '2026-11-30', c: 'guides', u: 'e', ok: false}
];
const SETTINGS = {year: 'all', when: 'all', sort: 'new', cov: 'all', scored: false, adult: false, q: '', depth: '2020-01-01', ignore: 'hardware'};

function makeEl(id) {
  return {
    id, value: '', checked: false, textContent: '', innerHTML: '', className: '', hidden: false, disabled: false,
    dataset: {}, options: [], selectedOptions: [{textContent: ''}],
    classList: {toggle() {}, add() {}, remove() {}, contains: () => false},
    addEventListener() {}, setAttribute() {}, removeAttribute() {}, focus() {}, blur() {},
    querySelector: () => makeEl(`${id}-child`),
    querySelectorAll: () => [],
    closest: () => null
  };
}

function load({games = GAMES, posts = POSTS} = {}) {
  const els = new Map();
  const document = {
    getElementById(id) {
      if (!els.has(id)) els.set(id, makeEl(id));
      return els.get(id);
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {}
  };
  const chrome = {
    storage: {
      local: {
        get: async () => ({S: {...SETTINGS}, games, posts, meta: {pt: Date.now()}}),
        set: async () => {},
        remove: async () => {}
      }
    }
  };
  const sandbox = {
    document, chrome, console,
    setTimeout, clearTimeout, Date, Math, JSON, Map, Set, Promise, RegExp, Error,
    Number, String, Object, Array, isNaN, parseInt, parseFloat
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  // The trailing line runs in the same script scope, so it can reach panel.js internals.
  vm.runInContext(`${source}
;globalThis.__panel={get S(){return S},render,rebuild,cov:()=>cov};`, sandbox);
  return {api: sandbox.__panel, rowHtml: () => els.get('list').innerHTML};
}

const tick = () => new Promise(r => setTimeout(r, 20));
const order = html => [...html.matchAll(/data-id="(\d+)"/g)].map(m => +m[1]);
const rowOf = (html, id) => html.slice(html.indexOf(`data-id="${id}"`)).split('</li>')[0];

let failed = 0;
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      expected ${JSON.stringify(expected)}\n      actual   ${JSON.stringify(actual)}`}`);
}

const {api, rowHtml} = load();
await tick();

api.S.sort = 'new';
api.render();
check('newest release', order(rowHtml()), [4, 2, 3, 1]);

api.S.sort = 'old';
api.render();
check('oldest release', order(rowHtml()), [1, 3, 2, 4]);

api.S.sort = 'listed';
api.render();
const listed = rowHtml();
check('recently listed uses created_at, not id', order(listed), [2, 3, 4, 1]);
check('listed rows show their age', /class="badge listed"[^>]*>Listed<span class="badge-count">/.test(rowOf(listed, 2)), true);

api.S.sort = 'guides';
api.render();
const guided = rowHtml();
check('newest guide first, unguided last', order(guided), [1, 2, 4, 3]);
check('guided row shows the guide age', /class="badge guide"[^>]*>Guide<span class="badge-count">/.test(rowOf(guided, 1)), true);
check('pending-only guide has no age', /class="badge guide"[^>]*>Guide<\/span>/.test(rowOf(guided, 4)), true);

// An API without created_at must fall back to the auto-increment id as listing order.
const fallback = load({games: GAMES.map(({cd, ...g}) => g)});
await tick();
fallback.api.S.sort = 'listed';
fallback.api.render();
check('listing order falls back to id', order(fallback.rowHtml()), [4, 3, 2, 1]);

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
