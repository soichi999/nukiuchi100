// 問題の画像（1920×1080）を描く。アプリの「画像を保存」と、Macでのまとめ書き出しの両方で使う
// mode: 'q' 問題 / 'a' 答え / 'band' 動画に重ねる帯（背景は透明）
const INK = '#16181d', BLUE = '#2b62b0', PALE = '#b9cbe4', GRAY = '#8a919c';
const FONT = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Noto Sans CJK JP",sans-serif';
const KANA = 'アイウエ', KANJI = ['', '一', '二', '三', '四', '五', '六', '七', '八'];
const seg = new Intl.Segmenter('ja', { granularity: 'word' });

export function pieces(text) {
  const out = [];
  for (const { segment: s } of seg.segment(text)) {
    const prev = out[out.length - 1];
    const glue = prev !== undefined && (/^[、。？！」』）)，．,.%・ーっゃゅょはがのをにへとでもやか]/.test(s) || /[「『（(−±#第何約]$/.test(prev)
      || (/^[\x21-\x7e²³₂]+$/.test(s) && /[\x21-\x7e²³₂]$/.test(prev))
      || (/[0-9]$/.test(prev) && !/^\s/.test(s))                       // 数字と単位は離さない
      || /^\s*[=＝+×÷−→\/]/.test(s) || /[=＝+×÷−\/]\s*$/.test(prev)     // 式は途中で折り返さない
      || (/^\s+$/.test(s)) );
    if (glue) out[out.length - 1] += s; else out.push(s);
  }
  return out;
}
const width = (ctx, t) => ctx.measureText(t.trim()).width;
// 改行してよい場所の中から、文や読点の切れ目を優先し、行の長さもそろう組み合わせを選ぶ
function wrap(ctx, text, w) {
  const ps = pieces(text), N = ps.length;
  let n = 1, cur = ''; for (const p of ps) { if (cur && width(ctx, cur + p) > w) { n++; cur = p; } else cur += p; }
  if (n === 1) return [text];
  const pen = p => /。\s*$/.test(p) ? 0 : /、\s*$/.test(p) ? .03 : /[はがをにで]\s*$/.test(p) ? .1 : /[ぁ-ん）」\s]$/.test(p) ? .2 : .45;
  const best = Array.from({ length: n + 1 }, () => Array(N + 1).fill(null)); best[0][0] = { c: 0 };
  for (let k = 1; k <= n; k++) for (let j = 1; j <= N; j++) for (let i = j - 1; i >= 0; i--) {
    if (!best[k - 1][i]) continue; const lw = width(ctx, ps.slice(i, j).join('')); if (lw > w && i < j - 1) break;
    const c = best[k - 1][i].c + ((w - lw) / w) ** 2 * .6 + (j < N ? pen(ps[j - 1]) : 0);
    if (!best[k][j] || c < best[k][j].c) best[k][j] = { c, i };
  }
  const L = []; for (let k = n, j = N; k > 0; j = best[k][j].i, k--) L.unshift(ps.slice(best[k][j].i, j).join('').trim());
  return L;
}
function fit(ctx, text, w, lines, size, min, weight = 700) {
  for (let s = size; ; s -= 2) {
    ctx.font = `${weight} ${s}px ${FONT}`;
    const L = wrap(ctx, text, w);
    if ((L.length <= lines && L.every(l => ctx.measureText(l).width <= w)) || s <= min) return { s, L };
  }
}
function put(ctx, f, x, y, lh, color, weight = 700) {
  ctx.font = `${weight} ${f.s}px ${FONT}`; ctx.fillStyle = color; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  f.L.forEach((l, i) => ctx.fillText(l, x, y + f.s * lh * (i + .5)));
  return y + f.s * lh * f.L.length;
}
function oval(ctx, x, cy, h, ch, on, faded) {
  const w = h * .68;
  ctx.beginPath(); ctx.ellipse(x + w / 2, cy, w / 2, h / 2, 0, 0, 7);
  if (on) { ctx.fillStyle = INK; ctx.fill(); }
  ctx.lineWidth = h * .045; ctx.strokeStyle = on ? INK : faded ? PALE : BLUE; ctx.stroke();
  ctx.font = `600 ${h * .44}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = on ? '#fff' : faded ? PALE : BLUE; ctx.fillText(ch, x + w / 2, cy + h * .02);
  return w;
}
export function drawCard(canvas, q, chapter, mode) {
  canvas.width = 1920; canvas.height = 1080;
  const c = canvas.getContext('2d'); c.clearRect(0, 0, 1920, 1080);
  return mode === 'band' ? band(c, q) : sheet(c, q, chapter, mode === 'a');
}
function sheet(c, q, chapter, ans) {
  c.fillStyle = '#fff'; c.fillRect(0, 0, 1920, 1080);
  // マークシートの左端にある読み取り用の黒い印
  c.fillStyle = INK; for (let y = 60; y < 1030; y += 48) c.fillRect(0, y, 44, 15);
  const L = 140, R = 1800, W = R - L;
  c.textBaseline = 'alphabetic'; c.textAlign = 'left'; c.fillStyle = INK;
  c.font = `700 54px ${FONT}`; c.fillText('問', L, 142); c.font = `800 92px ${FONT}`; c.fillText(String(q.n), L + 68, 146);
  c.textAlign = 'right'; c.fillStyle = BLUE; c.font = `600 36px ${FONT}`;
  c.fillText(`第${KANJI[q.ch]}章　${chapter}`, R, 102);
  c.font = `500 28px ${FONT}`; c.fillText('応用情報　抜き打ちテスト100連発', R, 148);
  c.fillStyle = BLUE; c.fillRect(L, 182, W, 3);
  const qf = fit(c, q.q, W, ans ? 2 : 3, ans ? 60 : 80, 44);
  const exH = ans ? 200 : 0, bottom = 1010 - exH, top = 232;
  const qh = qf.s * 1.5 * qf.L.length;
  if (q.c) {
    const fs = Math.min(...q.c.map(t => fit(c, t, W - 130, 1, ans ? 50 : 62, 34, 600).s));
    const rowH = Math.min(ans ? 92 : 124, (bottom - top - qh - 30) / 4);
    const free = bottom - top - qh - rowH * 4, y0 = put(c, qf, L, top + Math.max(0, free * .3), 1.5, INK) + Math.max(24, free * .3);
    q.c.forEach((t, i) => {
      const cy = y0 + rowH * (i + .5), on = ans && i === q.a;
      oval(c, L + 8, cy, Math.min(rowH * .82, 92), KANA[i], on, ans && !on);
      put(c, { s: fs, L: [t] }, L + 118, cy - fs * .5, 1, ans && !on ? GRAY : INK, on ? 800 : 600);
    });
  } else {
    const boxH = ans ? 180 : 210, free = bottom - top - qh - boxH;
    const y0 = put(c, qf, L, top + free * .35, 1.5, INK) + Math.max(36, free * .3);
    c.strokeStyle = BLUE; c.lineWidth = 3; c.strokeRect(L, y0, W, boxH); c.beginPath(); c.moveTo(L + 190, y0); c.lineTo(L + 190, y0 + boxH); c.stroke();
    c.fillStyle = BLUE; c.font = `600 44px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('答え', L + 95, y0 + boxH / 2);
    if (ans) { const f = fit(c, q.a, W - 270, 1, 96, 50, 800); put(c, f, L + 240, y0 + boxH / 2 - f.s / 2, 1, INK, 800); }
  }
  if (ans) {
    c.fillStyle = BLUE; c.fillRect(L, bottom + 22, W, 2);
    const f = fit(c, q.ex, W, 3, 42, 32, 500); put(c, f, L, bottom + 44, 1.5, INK, 500);
  }
}
function band(c, q) {
  const X = 90, W = 1740, P = 44, y1 = 1020;
  const qf = fit(c, q.q, W - P * 2 - 164, 2, 50, 36), qh = qf.s * 1.42 * qf.L.length;
  let ch = 0, cols = 4, fs = 38;
  if (q.c) {
    const w = k => (W - P * 2) / k - 84;
    const s4 = Math.min(...q.c.map(t => fit(c, t, w(4), 1, 40, 20, 600).s)), s2 = Math.min(...q.c.map(t => fit(c, t, w(2), 1, 40, 24, 600).s));
    cols = s4 >= 34 ? 4 : 2; fs = cols === 4 ? s4 : s2; ch = (cols === 4 ? 1 : 2) * 72 + 14;
  }
  const H = qh + ch + 64, y0 = y1 - H;
  c.fillStyle = '#fff'; c.fillRect(X, y0, W, H); c.fillStyle = BLUE; c.fillRect(X, y0, W, 8);
  c.fillStyle = INK; c.textAlign = 'left'; c.textBaseline = 'middle'; c.font = `800 46px ${FONT}`; c.fillText('問' + q.n, X + P, y0 + 36 + qf.s * .71);
  const y = put(c, qf, X + P + 164, y0 + 36, 1.42, INK) + 14;
  if (q.c) q.c.forEach((t, i) => {
    const cw = (W - P * 2) / cols, x = X + P + cw * (i % cols), cy = y + 72 * (Math.floor(i / cols) + .5);
    oval(c, x, cy, 58, KANA[i], false, false); put(c, { s: fs, L: [t] }, x + 54, cy - fs / 2, 1, INK, 600);
  });
}
