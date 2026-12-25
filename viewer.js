const $ = id => document.getElementById(id);
const say = t => { $('msg').textContent = t; };
const SLOT = 'bookmark-key:' + location.pathname;
const enc = new TextEncoder();
const unb64 = s => Uint8Array.from(atob(s.trim()), c => c.charCodeAt(0));

let k = /[#&]k=([\w-]{43})/.exec(location.hash)?.[1];
if (k) localStorage.setItem(SLOT, k); else k = localStorage.getItem(SLOT);

let aes, cache, current = '', checked = 0;
async function unseal(path, text) {
  const u = unb64(text);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12), additionalData: enc.encode(path) }, aes, u.subarray(12)));
}
async function thumb(n) {
  const path = 't/' + n;
  let r = await cache.match(path);
  if (!r) {
    r = await fetch(path);
    if (!r.ok) throw new Error(r.status);
    await cache.put(path, r.clone()); // 名前が同じなら中身も同じなので、一度取れば通信しない
  }
  return URL.createObjectURL(new Blob([await unseal(path, await r.text())], { type: 'image/webp' }));
}

const io = new IntersectionObserver(es => {
  for (const e of es) {
    if (!e.isIntersecting) continue;
    io.unobserve(e.target);
    thumb(e.target.dataset.n).then(src => {
      const img = new Image();
      img.alt = '';
      img.onload = () => URL.revokeObjectURL(src);
      img.src = src;
      e.target.replaceChildren(img);
    }).catch(() => { e.target.textContent = '読み込めない'; });
  }
}, { rootMargin: '600px' });

const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
const VIEW = SLOT + ':view';
let view = { folder: '', sort: 'tree' };
try { view = { ...view, ...JSON.parse(localStorage.getItem(VIEW)) }; } catch { /* 初回 */ }
let cards = [], inside = new Map(); // inside: フォルダid -> 下の階層も含めたidの集合

function makeCard(it) {
  const a = el('a'), p = el('div', it.n ? '' : '画像なし', 'p'), host = new URL(it.u).hostname;
  a.href = it.u; a.target = '_blank'; a.rel = 'noreferrer';
  a.append(p, el('b', it.t || it.u), el('small', host));
  if (it.n) { p.dataset.n = it.n; io.observe(p); }
  return { a, it, text: `${it.t} ${it.u}`.toLowerCase() };
}
function render(data) {
  const y = scrollY;
  io.disconnect();
  cards = data.items.filter(it => /^https?:/.test(it.u)).map(makeCard);
  // foldersは親→子の順に並び、depthで階層を表す
  const folders = data.folders || [], parents = [];
  inside = new Map(folders.map(f => [f.id, new Set([f.id])]));
  for (const f of folders) {
    parents.length = f.depth;
    parents.forEach(id => inside.get(id)?.add(f.id));
    parents[f.depth] = f.id;
  }
  const opts = [new Option(`すべて (${cards.length})`, '')];
  for (const f of folders) {
    const n = cards.filter(c => inside.get(f.id).has(c.it.i)).length;
    if (n) opts.push(new Option('\u3000'.repeat(f.depth) + `${f.title} (${n})`, f.id));
  }
  $('folder').replaceChildren(...opts);
  if (data.folders && !opts.some(o => o.value === view.folder)) view.folder = ''; // 消えたフォルダ
  $('folder').value = view.folder;
  $('sort').value = view.sort;
  $('bar').hidden = false;
  arrange();
  scrollTo(0, y);
}
function arrange() {
  const w = $('q').value.toLowerCase().split(/\s+/), ids = inside.get(view.folder);
  const list = cards.filter(c => (!ids || ids.has(c.it.i)) && w.every(x => c.text.includes(x)));
  const by = { new: (x, y) => y.it.a - x.it.a, old: (x, y) => x.it.a - y.it.a, title: (x, y) => x.it.t.localeCompare(y.it.t, 'ja') }[view.sort];
  if (by) list.sort(by);
  $('list').replaceChildren(...list.map(c => c.a));
  $('none').hidden = list.length > 0;
}
for (const id of ['folder', 'sort']) $(id).onchange = e => {
  view[id] = e.target.value;
  localStorage.setItem(VIEW, JSON.stringify(view)); // 次に開いたときも同じ表示にする
  arrange();
  scrollTo(0, 0);
};
$('q').oninput = () => { arrange(); scrollTo(0, 0); };

async function use(text) {
  if (text === current) return;
  const data = JSON.parse(new TextDecoder().decode(await unseal('index.bin', text)));
  current = text;
  render(data);
  use.at = `${data.items.length}件・${new Date(data.at).toLocaleString('ja')} 時点`;
  say(use.at);
  return data;
}
async function update() {
  checked = Date.now();
  let r;
  try { r = await fetch('index.bin', { cache: 'no-cache' }); if (!r.ok) throw 0; }
  catch { say(current ? `${use.at}(最新を取得できず、前回の内容)` : '読み込めません。通信状態を確認してください'); return; }
  const copy = r.clone();
  let data;
  try { data = await use(await r.text()); }
  catch { say('鍵が合いません。PCの「スマホ同期」でQRコードを読み直してください'); return; }
  await cache.put('index.bin', copy);
  if (!data) { say(use.at); return; }
  const keep = new Set(data.items.map(i => new URL('t/' + i.n, location.href).href)); // 消えた分を端末からも消す
  for (const q of await cache.keys()) if (q.url.includes('/t/') && !keep.has(q.url)) await cache.delete(q);
}

if (!k) say('鍵がありません。PCの「スマホ同期」に出るQRコードから開いてください');
else {
  aes = await crypto.subtle.importKey('raw', unb64(k.replace(/-/g, '+').replace(/_/g, '/')), 'AES-GCM', false, ['decrypt']);
  cache = await caches.open(SLOT);
  const old = await cache.match('index.bin');
  if (old) await use(await old.text()).catch(() => {}); // まず前回の内容を出し、その後で最新にする
  await update();
  addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - checked > 60000) update(); });
}
