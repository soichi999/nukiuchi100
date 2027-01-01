import { drawCard, pieces } from './card.js';
import { keep, pump, localVideos } from './vault.js';
const $ = s => document.querySelector(s), esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const store = { get: (k, d) => { try { const v = localStorage.getItem('n100.' + k); return v ? JSON.parse(v) : d; } catch { return d; } }, set: (k, v) => localStorage.setItem('n100.' + k, JSON.stringify(v)), del: k => localStorage.removeItem('n100.' + k) };
const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname), KANJI = ' 一二三四五六七八', KANA = 'アイウエ';
let shift = 0; { const t = LOCAL && new URLSearchParams(location.search).get('t'); if (t) shift = new Date(t + '+09:00') - Date.now(); }
const now = () => Date.now() + shift;
// 制限時間。問題を読み終えたら押す。0になったら音と振動で知らせる（記録は人が押す）
const LIMIT = (LOCAL && +new URLSearchParams(location.search).get('limit')) || 60;
let tEnd = 0, tInt, ac, lock;
const tLeft = () => Math.max(0, Math.ceil((tEnd - Date.now()) / 1000));
const timer = () => !tEnd ? `<button class="btn main" data-act="timer">読み終えたら押す（制限時間${LIMIT === 60 ? '1分' : LIMIT + '秒'}）</button>`
  : tLeft() ? `<div class="time"><span>残り</span><b>${tLeft()}</b><span>秒</span></div>` : `<div class="time over"><b>時間切れ</b></div><p class="sub">答えが出ていなければ、不正解です。</p>`;
function tStop(reset) { clearInterval(tInt); lock?.release().catch(() => { }); lock = null; if (reset) tEnd = 0; }
function tStart() {
  tStop(); tEnd = Date.now() + LIMIT * 1000; let shown = -1;
  try { ac ||= new AudioContext(); ac.resume(); } catch { }
  navigator.wakeLock?.request('screen').then(l => tEnd && tLeft() ? lock = l : l.release(), () => { });
  const show = () => { const e = $('#timer'), n = tLeft(); if (n !== shown && e) { shown = n; e.innerHTML = timer(); } if (!n) { tStop(); beep(); navigator.vibrate?.(600); } };
  show(); tInt = setInterval(show, 100);
}
function beep() { if (!ac) return; const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = 880; g.gain.setValueAtTime(.35, ac.currentTime); g.gain.exponentialRampToValueAtTime(.001, ac.currentTime + .9); o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + .9); }
let D, role, S = store.get('state', { q: {}, v: {} }), outbox = store.get('outbox', []), me = store.get('me', ''), draw = store.get('draw', null);
let view = { tab: 'home' }, showAns = false, offline = false, free, local = [], up = {}, copying = null, pickFor = null;
const Q = n => D.questions[n - 1], sec = n => Math.floor((n - 1) / 25);

const ja = t => pieces(t).map(esc).join('<wbr>');  // 言葉の途中で改行しない

// ── 合言葉で中身を開く ──
const un64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function unlock(pass) {
  const e = await (await fetch('content.json', { cache: 'no-cache' })).json();
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass.trim().toLowerCase()), 'PBKDF2', false, ['deriveKey']);
  for (const w of e.wraps) {
    try {
      const k = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: un64(w.salt), iterations: e.iter }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
      const o = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(w.iv) }, k, un64(w.data))));
      const ck = await crypto.subtle.importKey('raw', un64(o.ck), 'AES-GCM', false, ['decrypt']);
      D = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(e.iv) }, ck, un64(e.data)))); role = o.role; return true;
    } catch { }
  }
  return false;
}

// ── 保管係とのやり取り ──
async function api(body, soft) {
  let r;
  try {
    const res = await fetch(LOCAL ? '/api' : D.api, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ k: D.key, ...body }), signal: AbortSignal.timeout(180000) });
    r = await res.json();
  } catch (e) { const x = new Error('通信できません'); x.code = 'net'; throw x; }
  if (r.q) { S = { q: r.q, v: r.v }; store.set('state', S); }
  if (!r.ok && !soft) { const x = new Error({ key: '合言葉が古くなっています', server: '保管係のエラー ' + (r.msg || '') }[r.err] || r.err); x.code = r.err; throw x; }
  return r;
}
async function refresh(space) { try { const r = await api({ op: 'state', space }); offline = false; if (space) free = r.free; } catch { offline = true; } }
// 記録は先にスマホへ書き、送れたら消す。電波がなくても失われない
let flushing = false;
async function flush() {
  if (flushing) return; flushing = true;
  try {
    while (outbox.length) {
      const o = outbox[0];
      try { await api(o); } catch (e) {
        if (e.code === 'net' || e.code === 'server' || e.code === 'key') { offline = true; if (e.code !== 'net') toast(e.message); break; }
        toast(({ asked: `問${o.n}は、ほかの人が先に記録していました。`, section: o.op === 'undo' ? '次の25問が始まっているので、取り消せません。正解・不正解の変更はできます。' : '前の25問がまだ終わっていません。', video: '動画が入っている問題は取り消せません。', period: '期間の外なので記録できません。' })[e.code] || '記録できませんでした。');
      }
      outbox.shift(); store.set('outbox', outbox);
    }
  } finally { flushing = false; }
}
async function sync(space) { await flush(); if (!outbox.length || space) await refresh(space); if (draw && merged()[draw]) { draw = null; store.del('draw'); } paint(); send(); }
function queue(o) { outbox.push(o); store.set('outbox', outbox); paint(); sync(); }
function merged() {
  const q = { ...S.q };
  for (const o of outbox) { if (o.op === 'record' && !q[o.n]) q[o.n] = { right: o.right, by: o.by, at: o.at, wait: true }; if (o.op === 'fix' && q[o.n]) q[o.n] = { ...q[o.n], right: o.right }; if (o.op === 'memo' && q[o.n]) q[o.n] = { ...q[o.n], memo: o.memo }; if (o.op === 'undo') delete q[o.n]; }
  return q;
}
async function send() {
  local = await localVideos().catch(() => []);
  if (role !== 'asker' || !local.length) return paintUp();
  paintUp();
  await pump(api, (vid, s) => { if (s) up[vid] = s; else delete up[vid]; paintUp(); }, async m => { local = await localVideos(); toast((m.n ? `問${m.n}の` : 'ためしの') + '動画を保管しました。スマホから消しても大丈夫です。'); await refresh(); paint(); });
}

// ── 時間 ──
const P = (t, o) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', ...o }).format(t);
const hm = t => P(t, { hour: 'numeric', minute: '2-digit' }), md = t => P(t, { month: 'numeric', day: 'numeric', weekday: 'short' });
const span = x => `${hm(x[0])}〜${hm(x[1])}`, left = ms => { const m = Math.ceil(ms / 60000); return m < 60 ? `${m}分` : `${Math.floor(m / 60)}時間${m % 60 ? m % 60 + '分' : ''}`; };
const nowBox = st => `<section class="now ${st.ok ? '' : 'ng'}"><b>${st.t}</b><span class="what">${esc(st.s)}</span>${st.next ? `<span class="sub">${esc(st.next)}</span>` : ''}</section>`;
function status() {
  const t = now(), [a, b] = D.period;
  if (t < a) return { ok: false, out: true, t: '1月5日から始まります', s: '0時ちょうどから' + (role === 'asker' ? '、問題を引いて出題できます。動画の保管は、いまためせます。' : '出題されます。'), next: `最初の予定：${md(D.blocked[0][0])} ${span(D.blocked[0])}　${D.blocked[0][2]}` };
  if (t >= b) return { ok: false, out: true, t: '期間は終わりました', s: '2月5日まででした。' };
  const c = D.blocked.find(x => x[0] <= t && t < x[1]), n = D.blocked.find(x => x[0] > t);
  const next = n ? `次の予定：${md(n[0]) === md(t) ? '' : md(n[0]) + ' '}${span(n)}　${n[2]}` : 'このあとの予定：なし';
  if (c) return { ok: false, t: 'いまは出題できません', s: `いまの予定：${c[2]}\n${span(c)}（あと${left(c[1] - t)}）`, next };
  return { ok: true, t: 'いま出題できます', s: 'いまの予定：なし', next };
}

// ── 画面 ──
const mark = (ok, s = 24) => ok ? `<svg width="${s}" height="${s}" viewBox="0 0 24 24" role="img" aria-label="正解"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2.8"/></svg>` : `<svg width="${s}" height="${s}" viewBox="0 0 24 24" role="img" aria-label="不正解"><path d="M4.5 4.5l15 15M19.5 4.5l-15 15" fill="none" stroke="currentColor" stroke-width="2.8"/></svg>`;
function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('on'), 5000); }
// メモは打つだけで保存する。打っている途中で画面を作り直すと文字が消えるので、終わるまで待つ
let late = false, memoT;
function saveMemo() { clearTimeout(memoT); if (view.memo === undefined || view.memo === view.sent || !merged()[view.n]) return; view.sent = view.memo; queue({ op: 'memo', n: view.n, memo: view.memo.trim() }); const e = $('#saved'); if (e) e.textContent = '保存しました。'; }
document.addEventListener('input', e => { if (e.target.id !== 'memo') return; view.memo = e.target.value; $('#saved').textContent = ''; clearTimeout(memoT); memoT = setTimeout(saveMemo, 2000); });
document.addEventListener('focusout', e => { if (e.target.id !== 'memo') return; saveMemo(); if (late) setTimeout(paint, 400); });
// 30分以内にだれかが出題していたら、その人と何分前かを返す
function recent(q) { const r = Object.values(q).sort((a, b) => b.at - a.at)[0], m = r ? Math.max(0, Math.floor((now() - r.at) / 60000)) : 99; return m < 30 ? { m, by: r.by } : null; }
const agoText = r => `${r.m ? r.m + '分前' : 'たったいま'}に${r.by}が出題しました。`;
function go(v) { saveMemo(); view = v; showAns = false; paint(); scrollTo(0, 0); }
function paint() {
  if (!D) return;
  if (document.activeElement?.id === 'memo') { late = true; return paintUp(); } late = false;
  if (role === 'asker' && !D.askers.includes(me)) return who();
  if (view.open && (!draw || status().out)) view = { tab: 'draw' };  // 期間の外では問題を見せない
  const q = merged(), f = { home, draw: view.open ? drawing : asking, log, one, plan, help }[view.tab];
  $('#main').innerHTML = f(q);
  $('#nav').hidden = false;
  const cur = { one: 'log', help: 'draw' }[view.tab] || view.tab;
  $('#nav').innerHTML = [['home', 'ホーム'], ...(role === 'asker' ? [['draw', '出題']] : []), ['log', '記録'], ['plan', '予定']].map(([k, t]) => `<button data-go="${k}" ${k === cur ? 'aria-current="page"' : ''}>${t}</button>`).join('');
  if (view.tab === 'one' && view.cards) paintCards();
  paintUp();
}
// 今日の予定を横向きの時間軸で。縦線が「いま」。始まる前は、今日と最初の日の2本を出す
function dayBar() {
  const t = now(), [a, b] = D.period; if (t >= b) return '';
  return bar(a + Math.floor((t - a) / 864e5) * 864e5, t) + (t < a ? bar(a, 0) : '');
}
function bar(day, t) {  // ふだんは10時〜24時。それより前に開いた時は、その時刻から24時まで
  const H = 36e5, h0 = t ? Math.min(10, Math.floor((t - day) / H)) : 10, from = day + h0 * H, len = (24 - h0) * H, before = day < D.period[0];
  const pc = v => (v / len * 100).toFixed(2) + '%', ev = D.blocked.filter(x => x[0] >= day && x[0] < day + 864e5), step = h0 < 6 ? 3 : 2;
  const ticks = Array.from({ length: 25 }, (_, h) => h).filter(h => h >= h0 && h % step === 0 && (!t || Math.abs(day + h * H - t) > len * .04));
  const edge = t && t - from > len * .9 ? 'r' : t && t - from < len * .1 ? 'l' : '';
  const name = x => { const n = esc(short(x[2])); return n !== 'セミナー' ? n : (x[1] - x[0]) / len < .05 ? 'セミ' : 'セミ<br>ナー'; };
  const c = ev.map(x => ((x[0] + x[1]) / 2 - from) / len * 100), gap = 10.8;  // 時刻の文字が近すぎたら、少しずつ左右へ離す
  for (let n = 0; n < 30; n++) for (let i = 1; i < c.length; i++) { const d = gap - c[i] + c[i - 1]; if (d > 0) { c[i - 1] -= d / 2; c[i] += d / 2; } }
  return `<button class="bar1${h0 < 10 ? ' long' : ''}" data-go="plan" aria-label="${md(day)}の予定。${ev.length ? ev.map(x => `${span(x)} ${esc(x[2])}`).join('、') : before ? '始まる前' : '予定なし'}">
  <span class="cap"><b>${t ? '今日' : '最初の日'} ${md(day)}</b><span>${ev.length ? '<i></i>予定あり（出題できない）' : before ? 'まだ始まっていません' : '予定なし'}</span></span>
  <span class="tk">${ticks.map(h => `<span style="left:${pc((h - h0) * H)}">${h}</span>`).join('')}</span>
  <span class="ax">${ev.map(x => `<span class="ev" style="left:${pc(x[0] - from)};width:${pc(x[1] - x[0])}"><span>${name(x)}</span></span>`).join('')}${t ? `<span class="pin ${edge}" style="left:${pc(t - from)}"><em>いま ${hm(t)}</em></span>` : ''}</span>
  ${ev.length ? `<span class="se">${ev.map((x, i) => `<span style="left:${c[i].toFixed(2)}%">${hm(x[0])}<br>${hm(x[1])}</span>`).join('')}</span>` : ''}</button>`;
}
function curSec(q) { for (let s = 0; s < 4; s++) for (let n = s * 25 + 1; n <= s * 25 + 25; n++) if (!q[n]) return s; return 4; }
function rules() {
  const R = [['勝ち負け', '<b>90問以上正解</b>で、そういちの勝ち。<br><b>90問に届かない</b>と、そういちが焼肉をおごる。<br>期間中に100問を<b>出し切れなければ</b>、そういちの勝ち。'],
    ['期間', `${md(D.period[0])}〜${md(D.period[1] - 1)}`], ['出し方', '朝でも夜でも不意打ち。続けて2問は出さない。'], ['制限時間', '1問<b>1分</b>。時間切れは不正解。'],
    ['順番', '25問ずつ4つに分ける。前の25問が終わるまで、次の25問は出ない。'], ['出さない時', `${[...new Set(D.blocked.map(x => x[2].replace(/（.*/, '')))].map(esc).join('・')}の間。電車の中や公の場。`], ['撮影', 'スマホを横向きにして撮る。YouTubeにのせる。']];
  return `<h2>ルール</h2><dl class="rule">${R.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
}
function asking(q) {  // 「出題」の最初の画面
  const st = status(), cs = curSec(q), re = recent(q), n = cs < 4 ? Array.from({ length: 25 }, (_, i) => cs * 25 + i + 1).filter(i => !q[i]).length : 0;
  return `<h1>出題</h1>${nowBox(st)}
  ${n && !st.out && re ? `<div class="warn"><b>${esc(agoText(re))}</b><span>続けての出題はしない決まりです。あと${30 - re.m}分あけてください。</span></div>` : ''}
  ${n ? `<p style="margin-top:16px">いま出せるのは、問${cs * 25 + 1}〜${cs * 25 + 25}のうち、残りの<b>${n}問</b>です。</p>` : '<p style="margin-top:16px">100問すべて出題しました。</p>'}
  ${n && !st.out ? `<button class="btn main big" data-act="draw">${draw ? `引いた問題を開く（問${draw}）` : '問題を引く'}</button>` : ''}
  <button class="btn" style="margin-top:12px" data-go="help">出題のしかた・動画の入れ方</button>
  <p class="sub" style="margin-top:14px">出題する人：${esc(me || '未設定')} <button class="link" data-act="who">変える</button></p>`;
}
function home(q) {
  const st = status(), a = Object.values(q), ok = a.filter(x => x.right).length, ng = a.length - ok, left = 100 - a.length, cs = curSec(q), t = now();
  const days = Math.max(1, Math.ceil((D.period[1] - Math.max(t, D.period[0])) / 864e5));
  const end = t >= D.period[1] || !left;
  const line = end ? (!left && ng > 10 ? '不正解が11問以上。そういちの負け、焼肉です。' : left ? `${left}問が出題されずに終了。そういちの勝ちです。` : '90問以上正解。そういちの勝ちです。')
    : ng > 10 ? `不正解が11問をこえました。あと${left}問すべて出題できれば、焼肉です。` : `焼肉まで、不正解があと${11 - ng}問。`;
  return `<h1>抜き打ちテスト100連発</h1>
  <div id="clock">${nowBox(st)}${dayBar()}</div>
  ${offline ? `<p class="sub" style="margin-top:12px">いま通信できません。${outbox.length ? '記録はこのスマホに残してあり、つながると自動で送ります。' : '前に読みこんだ内容を表示しています。'}</p>` : ''}
  <div class="score"><div><span>正解</span><b>${ok}</b></div><div><span>不正解</span><b>${ng}</b></div><div><span>残り</span><b>${left}</b></div></div>
  <p>${line}${end ? '' : `<br><span class="sub">残り${days}日。1日${(left / days).toFixed(1)}問で、100問を出し切れます。</span>`}</p>
  <div id="ups"></div>
  ${rules()}
  <h2>100問の進み具合</h2>
  <p class="key"><span><i class="m ok">1</i>正解</span><span><i class="m ng">1</i>不正解</span><span><i class="m">1</i>まだ</span></p>
  ${[0, 1, 2, 3].map(s => { const ns = Array.from({ length: 25 }, (_, i) => s * 25 + i + 1), d = ns.filter(n => q[n]).length;
    return `<section class="sec ${s > cs ? 'wait' : ''}"><header><b>${[1, 2].map(i => esc(D.chapters[s * 2 + i])).join('<br>')}</b><span>${s > cs ? 'このあと' : d + '／25'}</span></header><div class="marks">${ns.map(n => `<span class="m ${q[n] ? (q[n].right ? 'ok' : 'ng') : ''}">${n}</span>`).join('')}</div></section>`; }).join('')}
  ${role === 'asker' ? '' : '<p class="sub">回答者の画面です。まだ出ていない問題は表示しません。</p>'}`;
}
const ask = (x, ans) => `<p class="q">${ja(x.q)}</p>${x.c ? `<ul class="cs ${ans ? 'done' : ''}">${x.c.map((c, i) => `<li class="${ans && i === x.a ? 'a' : ''}"><i>${KANA[i]}</i><span>${esc(c)}</span></li>`).join('')}</ul>` : ''}`;
const answer = x => `<div class="ans"><span class="sub">答え</span><strong>${x.c ? KANA[x.a] + '　' + esc(x.c[x.a]) : esc(x.a)}</strong>${x.alt?.length ? `<p>次の言い方でも正解：${x.alt.map(esc).join('、')}</p>` : ''}<p class="ex">${ja(x.ex)}</p></div>`;
const head = x => `<div class="num"><b>問${x.n}</b><span>第${KANJI[x.ch]}章　${esc(D.chapters[x.ch])}</span></div>`;
function drawing() {
  const x = Q(draw), st = status(), y = Object.entries(x.yomi);
  return `${st.ok ? '' : `<section class="now ng" style="margin-bottom:20px"><b>${st.t}</b><span class="sub">${esc(st.s)}\n問題の用意だけできます。</span></section>`}
  ${head(x)}<p class="sub">${x.c ? '4択' : '一問一答'}。カメラは横向きで、撮影を始めてから読み上げる。</p>${ask(x, showAns)}
  ${y.length ? `<dl class="yomi">${y.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : ''}
  ${showAns ? '' : `<div id="timer">${timer()}</div>`}
  ${showAns ? answer(x) : `<button class="btn" style="margin-top:12px" data-act="ans">答えを見る</button>`}
  <h2>結果を記録する</h2>
  <div class="judge"><button data-act="ok">${mark(true, 34)}正解</button><button data-act="ng">${mark(false, 34)}不正解</button></div>
  <button class="link" data-act="redraw">別の問題にする</button>`;
}
function log(q) {
  const a = Object.entries(q).map(([n, r]) => [+n, r]).sort((x, y) => y[1].at - x[1].at);
  return `<h1>記録</h1><div id="ups"></div>${a.length ? `<ul class="list">${a.map(([n, r]) => { const v = Object.values(S.v).filter(v => v.n === n && v.done).length, w = local.filter(m => m.n === n).length;
    return `<li><button data-one="${n}">${mark(r.right)}<span>問${n}　${esc(Q(n).q)}</span><small>${md(r.at)} ${hm(r.at)}　${esc(r.by)}　${v ? `動画${v}本を保管ずみ` : w ? '動画を送っています' : '動画なし'}${r.wait ? '　記録は未送信' : ''}${r.memo ? `<span class="memo">${esc(r.memo)}</span>` : ''}</small></button></li>`; }).join('')}</ul>` : '<p>まだ出題されていません。</p>'}`;
}
function one(q) {
  const n = view.n, x = Q(n), r = q[n]; if (!r) { view = { tab: 'log' }; return log(q); }
  const vs = Object.entries(S.v).filter(([, v]) => v.n === n && v.done).map(([vid, v]) => ({ vid, ...v }));
  return `${head(x)}${ask(x, true)}${answer(x)}
  <p class="sub">${md(r.at)} ${hm(r.at)}に${esc(r.by)}が出題</p>
  ${role === 'asker' ? `<div class="judge"><button data-act="fixok" aria-pressed="${r.right}">${mark(true, 30)}正解</button><button data-act="fixng" aria-pressed="${!r.right}">${mark(false, 30)}不正解</button></div>` : `<p><b>${r.right ? '正解' : '不正解'}</b></p>`}
  ${role === 'asker' ? `<h2><label for="memo">メモ</label></h2><textarea class="field" id="memo" rows="2" maxlength="200" placeholder="例：寝起き。迷って外した">${esc(view.memo ?? r.memo ?? '')}</textarea><p class="sub">面白かったところや場所を一言。打つと自動で保存します。<b id="saved">${view.sent !== undefined && view.sent === view.memo ? '保存しました。' : ''}</b></p>` : r.memo ? `<h2>メモ</h2><p>${esc(r.memo)}</p>` : ''}
  <h2>動画</h2>
  ${vs.map(v => `<div class="up"><b>${esc(v.name)}</b>保管ずみ・${size(v.size)}${role === 'soichi' ? `<br><button class="link" data-link="${esc(v.vid)}">元の動画を開く準備をする</button>` : '。スマホから消しても大丈夫です。'}</div>`).join('')}
  <div id="ups" data-n="${n}"></div>
  ${role === 'asker' ? `<button class="btn ${vs.length ? '' : 'main'}" data-act="file" style="margin-top:12px">動画を入れる</button><p class="sub" style="margin-top:10px">iPhoneは「写真」から選ぶと、画質が変わることがあります。先に写真アプリの共有から「“ファイル”に保存」をして、「ファイルを選択」で入れると元のままです。</p>` : vs.length ? '' : '<p class="sub">まだ入っていません。</p>'}
  <h2>YouTube用の画像</h2>
  ${view.cards ? `<div class="cards">${[['q', '問題'], ['a', '答えと解説'], ['band', '動画に重ねる帯（背景は透明）']].map(([m, t]) => `<div><canvas data-m="${m}"></canvas><button class="btn" data-save="${m}">${t}を保存</button></div>`).join('')}</div>` : `<button class="btn" data-act="cards">画像を表示する</button>`}
  ${role === 'asker' ? `<button class="link" data-act="undo" style="margin-top:20px">この出題の記録を取り消す</button>` : ''}`;
}
function paintCards() { document.querySelectorAll('canvas[data-m]').forEach(c => drawCard(c, Q(view.n), D.chapters[Q(view.n).ch], c.dataset.m)); }
const size = b => b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.max(.1, b / 1e6).toFixed(b < 1e7 ? 1 : 0) + ' MB';
function paintUp() {
  const e = $('#ups'); if (!e || role !== 'asker') return;
  const n = e.dataset.n, L = local.filter(m => n === undefined || m.n === +n);
  e.innerHTML = (copying && (n === undefined || copying.n === +n) ? `<div class="up"><b>アプリに写しています</b><progress value="${copying.p}"></progress>この画面のまま待ってください。</div>` : '')
    + L.map(m => { const u = up[m.vid] || {}; return `<div class="up"><b>${esc(m.name)}</b>${u.note ? esc(u.note) : `保管庫へ送っています（${size(m.size)}）<progress value="${u.p || 0}"></progress>`}<br>まだスマホから消さないでください。</div>`; }).join('');
}
const short = t => /バイト/.test(t) ? 'バイト' : /個別/.test(t) ? '個別' : /セミナー/.test(t) ? 'セミナー' : t.replace(/（.*/, '');
function plan() {
  const t = now(), [a, b] = D.period, D1 = 864e5, top = a - 4 * D1, today = Math.floor((t - top) / D1) + 1, last = Math.round((b - top) / D1);  // top = 1月1日の0時。2月1日は32日目と数える
  const day = view.day || (t >= a && t < b ? today : t < a ? 5 : last), of = d => D.blocked.filter(x => x[0] >= top + (d - 1) * D1 && x[0] < top + d * D1);
  const months = [[1, 1, 31], [2, 32, last]]; if (today > 31) months.reverse();  // 2月に入ったら2月を上に
  const from = top + (day - 1) * D1, rows = []; let c = from;
  for (const x of of(day)) { if (x[0] > c) rows.push([c, x[0]]); rows.push(x); c = x[1]; } if (c < from + D1) rows.push([c, from + D1]);
  const end = v => v === from + D1 ? '24:00' : hm(v);
  const detail = `<h2>${md(from)}${day === today ? '　今日' : ''}</h2>
  <table class="day">${rows.map(x => `<tr class="${x[1] <= t ? 'past' : ''} ${x[2] ? 'busy' : ''}"><td>${hm(x[0])}〜${end(x[1])}</td><td>${x[2] ? esc(x[2]) : '予定なし'}${x[0] <= t && t < x[1] ? '<b>いま</b>' : ''}</td></tr>`).join('')}</table>`;
  return `<h1>そういちの予定</h1>${nowBox(status())}
  ${months.map(([mo, d1, d2]) => `<h2>2027年${mo}月</h2><div class="cal">${['日', '月', '火', '水', '木', '金', '土'].map(w => `<span class="w">${w}</span>`).join('')}${'<span></span>'.repeat(new Date(top + (d1 - 1) * D1 + 9 * 36e5).getUTCDay())}${Array.from({ length: d2 - d1 + 1 }, (_, i) => d1 + i).map(d => { const e = of(d), dd = d - d1 + 1;
    return d < 5 ? `<span class="d off"><em>${dd}</em></span>` : `<button class="d ${d < today ? 'past' : ''} ${d === today ? 'today' : ''}" data-day="${d}" aria-pressed="${d === day}" aria-label="${mo}月${dd}日、${e.length ? '予定' + e.length + '件' : '予定なし'}"><em>${dd}</em>${e.map(x => `<i class="${x[0] <= t && t < x[1] ? 'live' : ''}">${esc(short(x[2]))}</i>`).join('')}</button>`; }).join('')}</div>${day >= d1 && day <= d2 ? detail : ''}`).join('')}
  <p class="sub" style="margin-top:12px">「予定なし」の時間は、朝でも夜でも出題できます。電車の中や公の場では出題しません。</p>`;
}
function help() {
  return `<h1>出題のしかた</h1><ol><li>「出題」の「問題を引く」で、いま出せる25問の中から1問が決まります。引いただけでは記録されません。</li><li>そういちに近づき、横向きで撮影を始めてから読み上げます。1人のときは、問題を出すスマホと撮るスマホを分けると楽です。</li><li>読み終えたら「読み終えたら押す」を押します。制限時間は1分で、時間切れは不正解です。</li><li>「正解」か「不正解」を押すと記録されます。あとから直せます。</li><li>場所や面白かったところを、メモに一言残します。あとで動画を探しやすくなります。</li><li>続けて動画を入れます。「スマホから消しても大丈夫です」と出るまでは、消さないでください。</li></ol>
  <h2>動画を元の画質のまま入れる</h2><p>撮ったままのファイルを、変換せずに保管します。iPhoneだけは「写真」から選ぶと、iPhoneが変換することがあります。次の順で入れてください。</p><ol><li>写真アプリで動画を開き、共有から「“ファイル”に保存」</li><li>このアプリの「動画を入れる」から「ファイルを選択」</li></ol><p>Androidは、そのまま選んでかまいません。送っている間は、この画面を開いたままにします。目安は60 MB（フルHDで約1分）で2分ほど、4Kはその何倍もかかります。途中で閉じても、次に開いたときに続きから送ります。</p>
  <h2>動画の保管をためす</h2><p>始まる前に、短い動画を1本送って確かめられます。問題の記録には影響しません。</p><div id="ups" data-n="0"></div>
  ${Object.values(S.v).filter(v => v.n === 0 && v.done).map(v => `<div class="up"><b>${esc(v.name)}</b>保管ずみ・${size(v.size)}</div>`).join('')}
  <button class="btn" data-act="try">ためしに動画を入れる</button>${free != null ? `<p class="sub" style="margin-top:12px">保管庫の空き：${size(free)}</p>` : ''}
  <h2>ホーム画面に置く</h2><p>iPhoneはSafariの共有から「ホーム画面に追加」、AndroidはChromeのメニューから「ホーム画面に追加」。置いたあとは、そちらから開いてください。最初だけ合言葉をもう一度入れます。</p>`;
}

// ── 操作 ──
function who() {
  $('#nav').hidden = true;
  $('#main').innerHTML = `<h1>抜き打ちテスト100連発</h1><p class="q">あなたはだれ？</p>${D.askers.map(a => `<button class="btn" data-me="${esc(a)}">${esc(a)}</button>`).join('')}`;
}
function pick(n) { pickFor = n; $('#file').value = ''; $('#file').click(); }
$('#file').addEventListener('change', async e => {
  const files = [...e.target.files], n = pickFor; if (!files.length) return;
  const at = n ? merged()[n].at : now(), stamp = P(at, { month: '2-digit', day: '2-digit' }).replace('/', '') + '-' + hm(at).replace(':', '').padStart(4, '0');
  for (const f of files) {
    copying = { n, p: 0 }; paintUp();
    try { await keep(f, { n, by: me, base: n ? `問${String(n).padStart(3, '0')}_${me}_${stamp}` : `ためし_${me}_${stamp}` }, p => { copying.p = p; paintUp(); }); }
    catch (err) { toast('アプリに写せませんでした。' + (err.message || '') + ' 動画は消さずに残してください。'); }
  }
  copying = null; send();
});
document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return; $('#memo')?.blur(); const d = b.dataset, q = D && merged();
  if (d.go) { go({ tab: d.go }); if (d.go === 'help' && free === undefined) { await refresh(true); if (view.tab === 'help') paint(); } return; }
  if (d.me) { me = d.me; store.set('me', me); return go({ tab: 'home' }); }
  if (d.day) { view.day = +d.day; paint(); $('.day').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); return; }
  if (d.one) return go({ tab: 'one', n: +d.one });
  if (d.link) {
    b.disabled = true; b.textContent = '準備しています';
    try { const l = await api({ op: 'vlink', vid: d.link }), a = document.createElement('a'); a.className = 'link'; a.href = l.url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = '元の動画を開く（4時間だけ有効）'; b.replaceWith(a); }
    catch (e) { b.disabled = false; b.textContent = '元の動画を開く準備をする'; toast(e.code === 'gone' ? 'Dropboxにファイルが見つかりません。' : '準備できませんでした。' + e.message); }
    return;
  }
  if (d.save) {
    const c = b.previousElementSibling, name = `問${String(view.n).padStart(3, '0')}_${{ q: '問題', a: '答え', band: '帯' }[d.save]}.png`;
    const f = new File([await new Promise(r => c.toBlob(r, 'image/png'))], name, { type: 'image/png' });
    if (/iPhone|iPad|Android/.test(navigator.userAgent) && navigator.canShare?.({ files: [f] })) return navigator.share({ files: [f] }).catch(() => { });
    const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = name; a.click(); return setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  const pickQ = (q = merged()) => { const s = curSec(q) * 25, c = Array.from({ length: 25 }, (_, i) => s + i + 1).filter(n => !q[n] && n !== draw); if (c.length) { draw = c[crypto.getRandomValues(new Uint32Array(1))[0] % c.length]; store.set('draw', draw); } else toast('この25問で残っているのは、この1問だけです。'); };
  const rec = right => {
    const st = status(); if (st.out) return toast('期間の外なので記録できません。');
    if (!st.ok && !confirm('いまは出題できない時間です。それでも記録しますか？')) return;
    tStop(true); const n = draw; draw = null; store.del('draw'); view = { tab: 'one', n }; showAns = false;
    queue({ op: 'record', n, right, by: me, at: now(), id: crypto.randomUUID() }); scrollTo(0, 0); toast('記録しました。続けて動画を入れてください。');
  };
  ({ async draw() {
      if (status().out) return paint();
      b.disabled = true; await Promise.race([refresh(), new Promise(r => setTimeout(r, 4000))]);  // ほかの人の直前の出題も見る
      const q2 = merged(), re = recent(q2); if (draw && q2[draw]) { draw = null; store.del('draw'); }
      if (view.tab !== 'draw' || view.open) return; paint();
      if (re && !confirm(`${agoText(re)}\n続けての出題はしない決まりです。それでも問題を開きますか？`)) return;
      if (!draw) pickQ(q2); if (draw) go({ tab: 'draw', open: true }); }, timer: tStart, redraw() { tStop(true); pickQ(); go({ tab: 'draw', open: true }); }, ans() { tStop(true); showAns = true; paint(); }, ok: () => rec(true), ng: () => rec(false), who() { me = ''; paint(); },
    fixok: () => q[view.n].right || queue({ op: 'fix', n: view.n, right: true }), fixng: () => q[view.n].right && queue({ op: 'fix', n: view.n, right: false }),
    undo() { if (confirm(`問${view.n}の記録を取り消して、まだ出していない状態に戻しますか？`)) { const n = view.n; go({ tab: 'log' }); queue({ op: 'undo', n }); } },
    cards() { view.cards = true; paint(); }, file: () => pick(view.n), try: () => pick(0) })[d.act]?.();
});
async function start(pass) {
  if (!await unlock(pass)) return false;
  store.set('pass', pass); if (LOCAL) D.api = '/api';
  paint(); sync();
  setInterval(() => document.visibilityState === 'visible' && !view.open && view.tab !== 'one' && $('#nav').hidden === false && sync(), 60000);
  setInterval(() => { const e = $('#clock'); if (e) e.innerHTML = nowBox(status()) + dayBar(); }, 10000);  // 縦線を時間どおりに動かす（通信なしでも）
  setInterval(() => document.visibilityState === 'visible' && local.length && !copying && send(), 20000);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && saveMemo());
  const wake = () => document.visibilityState === 'visible' && $('#nav').hidden === false && sync();
  document.addEventListener('visibilitychange', wake); addEventListener('online', wake);
  return true;
}
function gate(msg = '') {
  $('#main').innerHTML = `<h1>抜き打ちテスト100連発</h1><form id="gate"><label for="pass">合言葉</label><input class="field" id="pass" autocomplete="off" autocapitalize="off" spellcheck="false"><p role="alert">${msg}</p><button class="btn main">開く</button></form>`;
  $('#gate').onsubmit = async e => { e.preventDefault(); const p = $('#pass').value, b = $('#gate button'); b.disabled = true; b.textContent = '開いています'; try { if (!await start(p)) gate('合言葉が違います。'); } catch { gate('読みこめませんでした。電波を確かめてください。'); } };
}
if ('serviceWorker' in navigator && !LOCAL) navigator.serviceWorker.register('sw.js');
const inv = decodeURIComponent((location.hash.match(/^#p=(.+)/) || [])[1] || ''); if (inv) history.replaceState(null, '', location.pathname + location.search);
const saved = inv || store.get('pass', '');
if (saved) start(saved).then(ok => ok || gate(inv ? '招待リンクの合言葉が違います。' : ''), () => gate('読みこめませんでした。電波を確かめてください。')); else gate();
