// 動画をアプリの中に写し取り、元のまま保管庫（Dropbox）へ送る
const CH = 8 * 1024 * 1024;
let db;
const wait = r => new Promise((ok, ng) => { r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error); });
async function open() {
  if (db) return db;
  const r = indexedDB.open('nukiuchi', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('meta', { keyPath: 'vid' }); r.result.createObjectStore('part'); };
  return db = await wait(r);
}
async function tx(store, mode, fn) {
  const t = (await open()).transaction(store, mode), r = fn(t.objectStore(store));
  return new Promise((ok, ng) => { t.oncomplete = () => ok(r && r.result); t.onerror = t.onabort = () => ng(t.error || new Error('保存に失敗')); });
}
export const localVideos = () => tx('meta', 'readonly', s => s.getAll());
export const removeLocal = async vid => {
  await tx('meta', 'readwrite', s => s.delete(vid));
  await tx('part', 'readwrite', s => s.delete(IDBKeyRange.bound([vid, 0], [vid, Infinity])));
};

// Dropboxと同じ計算（4MBごとのSHA-256をつなげて、もう一度SHA-256）で、元のファイルとの一致を確かめる
const sha = b => crypto.subtle.digest('SHA-256', b), BL = 4 * 1024 * 1024;
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');

export async function keep(file, info, onProgress) {
  navigator.storage?.persist?.().catch(() => { });
  const est = await navigator.storage?.estimate?.().catch(() => null);
  if (est?.quota && est.quota - est.usage < file.size * 1.05) throw new Error('このスマホの空きが足りません。');
  const vid = [...crypto.getRandomValues(new Uint8Array(12))].map(x => x.toString(16).padStart(2, '0')).join('');
  const hs = [];
  try {
    for (let o = 0, i = 0; o < file.size; o += CH, i++) {
      const b = await file.slice(o, o + CH).arrayBuffer();
      for (let k = 0; k < b.byteLength; k += BL) hs.push(await sha(b.slice(k, k + BL)));
      await tx('part', 'readwrite', s => s.put(b, [vid, i]));
      onProgress(Math.min(1, (o + CH) / file.size));
    }
    const ext = (file.name.match(/\.[A-Za-z0-9]{2,5}$/) || ['.mov'])[0];
    const hash = hex(await sha(await new Blob(hs).arrayBuffer()));
    await tx('meta', 'readwrite', s => s.put({ vid, n: info.n, by: info.by, name: `${info.base}_${vid.slice(0, 4)}${ext}`, size: file.size, type: file.type || 'video/quicktime', hash, added: Date.now() }));
  } catch (e) { await removeLocal(vid).catch(() => { }); throw e; }
  return vid;
}
const b64 = buf => new Promise((ok, ng) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => ng(r.error); r.readAsDataURL(new Blob([buf])); });
const sleep = ms => new Promise(r => setTimeout(r, ms));

// status(vid, {p:進み具合 0〜1, note}) を呼びながら、残っている動画を1本ずつ送る
let running = false;
export async function pump(api, status, onDone) {
  if (running) return; running = true;
  const work = async lock => {
    if (lock === null) return;
    let wl; try { wl = await navigator.wakeLock?.request('screen'); } catch { }
    try {
      for (const m of (await localVideos()).sort((a, b) => a.added - b.added)) {
        try { await send(api, m, p => status(m.vid, { p })); await removeLocal(m.vid); status(m.vid, null); await onDone(m); }
        catch (e) { status(m.vid, { note: e.code === 'net' ? '電波が届くところで、自動で続きから送ります。' : '送れませんでした（' + e.message + '）。自動でもう一度送ります。' }); if (e.code === 'net') break; }
      }
    } finally { wl?.release().catch(() => { }); }
  };
  try { navigator.locks ? await navigator.locks.request('nukiuchi-pump', { ifAvailable: true }, work) : await work(); } finally { running = false; }
}
async function send(api, m, prog) {
  let bad = 0;
  for (let round = 0; round < 3; round++) {  // 3回続けて進まなかったら、あきらめて少し待つ
    let r = await api({ op: 'vstart', vid: m.vid, n: m.n, name: m.name, size: m.size, type: m.type, by: m.by });
    if (r.done) return;
    let off = r.off, restart = false;
    while (off < m.size) {
      prog(off / m.size);
      const i = Math.floor(off / CH), part = await tx('part', 'readonly', s => s.get([m.vid, i]));
      if (!part) throw new Error('アプリの中の写しが見つかりません');
      r = await api({ op: 'vchunk', vid: m.vid, off, b64: await b64(part.slice(off - i * CH)) }, true);
      if (!(r.off > off)) { restart = true; await sleep(1500); break; }  // どこまで届いたかを聞き直す
      off = r.off; round = 0;
    }
    for (let t = 0; !restart && t < 8; t++) {
      prog(1); r = await api({ op: 'vdone', vid: m.vid, hash: m.hash }, true);
      if (r.ok) return;
      if (r.err === 'restart') { restart = true; if (++bad > 2) throw new Error('元の動画と一致しませんでした'); } else await sleep(2500);
    }
    if (!restart) throw new Error('保管の確認が取れません');
  }
  throw new Error('保管庫が受け取りませんでした');
}
