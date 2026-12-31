// 各自のスマホをつなぐ通信。親のスマホだけが全カードを持ち、相手ごとに見せてよい分だけを送る。
(function (root) {
  const ID = 'pokerchip-kakari-', ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const rnd = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), x => ABC[x % ABC.length]).join('');

  // そのハンドで降りた人は、残っている人の手札を見てよい。0点でリバイ待ちの人も同じ（持ち点があって次を待つだけの途中参加の人は不可）
  const canSee = (s, id) => { const p = s.players.find(q => q.id === id); return !!p && (p.in ? p.folded : p.stack === 0); };
  // 手札が見えている人は、ハンドが終わるまで文字を送れない（リアクションだけ）
  const muted = (s, id) => s.phase === 'play' && canSee(s, id);
  // id の人に送る状態。見てはいけない手札と、まだ開いていない共有カードは入れない
  function viewFor(s, id, board) {
    const v = JSON.parse(JSON.stringify(s));
    v.board = s.board && board;
    for (const p of v.players) if (p.id !== id && !((s.shown || canSee(s, id)) && p.in && !p.folded)) p.cards = null;
    return v;
  }
  // 受け取った文字から、画面を壊す記号を除く
  const parse = t => JSON.parse(t, (k, v) => typeof v === 'string' ? v.replace(/[<>"'&]/g, '') : v);

  // リアクションとチャット。リアクションは番号、文字は60字まで。使えるものだけ取り出し、だめなら null
  const EMOJI = ['👍', '👏', '😂', '😮', '😭', '🔥'];
  function talk(m) {
    if (Number.isInteger(m.e)) return EMOJI[m.e] ? { e: m.e } : null;
    if (typeof m.x !== 'string') return null;
    const x = m.x.replace(/[\p{Cc}\p{Zl}\p{Zp}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, ' ').replace(/[<>"'&]/g, c => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).trim();
    return x ? { x: [...x].slice(0, 60).join('') } : null;
  }
  // 連打の制限。1人あたり5秒に10回まで
  function pace() { const at = {}; return (key, now = Date.now()) => { const a = at[key] = (at[key] || []).filter(t => now - t < 5000); return a.length < 10 && !!a.push(now); }; }

  const LIBS = [['https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js', 'nlUQ8ZqCbvStErob+biJNzSgltf6urV3VGqhfIfzhmg9RXmpeRm76ELw0pYnKlTR'], ['https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js', '8FWZA6BGMXhsfO+BLtrJK0We6gg5o1JyO8xQm6peWDEUs17ACA5ziE/NIAkl9z2k']];
  let libs;
  const load = () => libs ||= Promise.all(LIBS.map(([src, h]) => new Promise((ok, ng) => {
    const e = document.createElement('script');
    Object.assign(e, { src, integrity: 'sha384-' + h, crossOrigin: 'anonymous', onload: ok, onerror: () => { libs = null; e.remove(); ng(Error('load')); } });
    document.head.append(e);
  })));

  // 親。on.msg(key, 内容, 返信用関数) と on.state(つながった/切れた) を呼ぶ
  function host(code, on) {
    const conns = new Map(); // key -> {c, seen}
    let peer, dead = false, ready = false;
    const send = (c, m) => { try { if (c.open) c.send(JSON.stringify(m)); } catch {} };
    async function open() {
      if (dead) return;
      try { await load(); } catch { return setTimeout(open, 3000); }
      if (dead) return;
      const p = peer = new root.Peer(ID + code);
      const again = () => { if (peer !== p || dead) return; peer = null; ready = false; on.state(); p.destroy(); setTimeout(open, 3000); };
      p.on('open', () => { ready = true; on.state(); });
      p.on('disconnected', () => { if (peer === p && !dead && !p.destroyed) setTimeout(() => { if (peer === p && p.disconnected && !p.destroyed) p.reconnect(); }, 1500); });
      p.on('error', e => { if (['unavailable-id', 'network', 'server-error', 'socket-error', 'socket-closed'].includes(e.type) && !conns.size) again(); });
      p.on('close', again);
      p.on('connection', c => {
        let key;
        c.on('data', t => {
          let m; try { if (typeof t !== 'string' || t.length > 500) return; m = parse(t); } catch { return; }
          if (!m || typeof m !== 'object') return;
          if (m.t === 'join' && /^[A-Z0-9]{16}$/.test(m.key)) {
            key = m.key; const old = conns.get(key);
            conns.set(key, { c, seen: Date.now() });
            if (old && old.c !== c) old.c.close();
          }
          const me = key && conns.get(key); if (!me || me.c !== c) return;
          me.seen = Date.now();
          if (m.t === 'ping') send(c, { t: 'pong' }); else on.msg(key, m);
        });
        c.on('close', () => { if (key && conns.get(key)?.c === c) { conns.delete(key); on.state(); } });
      });
    }
    const timer = setInterval(() => { let x = 0; for (const [k, v] of conns) if (Date.now() - v.seen > 12000) { conns.delete(k); v.c.close(); x = 1; } if (x) on.state(); }, 3000);
    open();
    return {
      send: (key, m) => { const v = conns.get(key); if (v) send(v.c, m); },
      online: key => conns.has(key), get ready() { return ready; },
      drop: key => { const v = conns.get(key); if (v) { send(v.c, { t: 'bye' }); setTimeout(() => v.c.close(), 300); conns.delete(key); } },
      close: () => { dead = true; clearInterval(timer); for (const v of conns.values()) send(v.c, { t: 'bye' }); setTimeout(() => peer?.destroy(), 300); }
    };
  }

  // 子。切れたら自動でつなぎ直し、同じ key なので同じ席に戻る
  function join(code, key, name, on) {
    let peer, c, dead = false, seen = 0, up = false, tried = 0;
    const set = x => { if (up !== x) { up = x; on.state(x); } };
    function dial() {
      if (dead || !peer || peer.destroyed) return;
      tried = Date.now();
      if (peer.disconnected) { peer.reconnect(); return; }
      if (!peer.open) return;
      c?.close();
      const n = c = peer.connect(ID + code, { reliable: true });
      n.on('open', () => { seen = Date.now(); n.send(JSON.stringify({ t: 'join', key, name })); });
      n.on('data', t => { if (n !== c || dead) return; seen = Date.now(); let m; try { m = parse(t); } catch { return; } set(true); if (m.t === 'bye') { stop(); on.bye(); } else if (m.t !== 'pong') on.msg(m); });
      n.on('close', () => { if (n === c) { seen = 0; set(false); } });
    }
    async function open() {
      if (dead) return;
      try { await load(); } catch { return setTimeout(open, 3000); }
      if (dead) return;
      peer = new root.Peer();
      peer.on('open', dial);
      peer.on('error', e => { if (e.type === 'peer-unavailable') on.missing(); });
    }
    const timer = setInterval(() => {
      if (Date.now() - seen < 9000 && c?.open) return c.send('{"t":"ping"}');
      set(false);
      if (Date.now() - tried > 6000) { if (peer?.destroyed) { peer = null; tried = Date.now(); open(); } else dial(); }
    }, 2500);
    function stop() { dead = true; clearInterval(timer); setTimeout(() => peer?.destroy(), 300); }
    open();
    return { send: m => { try { if (c?.open) { c.send(JSON.stringify(m)); return true; } } catch {} return false; }, close: stop, get up() { return up; } };
  }
  function qr(text) { const q = root.qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 4, margin: 12, scalable: true }); }

  const N = { rnd, EMOJI, talk, pace, canSee, muted, viewFor, host, join, load, qr };
  if (typeof module !== 'undefined') module.exports = N; else root.Net = N;
})(typeof window === 'undefined' ? globalThis : window);
