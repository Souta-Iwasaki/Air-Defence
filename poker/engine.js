// 進行とチップの計算。カードの中身は判断せず、渡された山札を配るだけ（cards.js が役を判定）。
(function (root) {
  const inHand = p => p.in && !p.folded;
  const sum = (a, f) => a.reduce((t, x) => t + f(x), 0);

  const player = (id, name, stack) => ({ id, name, stack, bought: stack, sit: false, in: false, folded: false, bet: 0, total: 0, acted: false, faced: 0, last: '' });

  function create(names, cfg) {
    return { cfg: { ...cfg }, players: names.map((n, i) => player(i + 1, n, cfg.start)), nextId: names.length + 1, btn: -1, hand: 0, phase: 'setup', street: 0, turn: -1, cur: 0, result: [] };
  }
  // i の左隣から順に、条件に合う最初の席
  function after(s, i, f) {
    const n = s.players.length;
    for (let k = 1; k <= n; k++) { const j = (i + k + n) % n; if (f(s.players[j])) return j; }
    return -1;
  }
  function pay(p, x) { x = Math.min(x, p.stack); p.stack -= x; p.bet += x; p.total += x; }
  const ready = s => s.players.filter(p => p.stack > 0 && !p.sit).length;

  // ハンド履歴の元になる記録。カードは入れない。ps はボタンの人から順に [id, 開始時の持ち点]
  // acts は [id, 行動, その街での合計額, 街, オールインか]
  function logStart(s, at) {
    const n = s.players.length, ps = [];
    for (let k = 0; k < n; k++) { const p = s.players[(s.btn + k) % n]; if (p.in) ps.push([p.id, p.stack + p.total]); }
    s.gid ||= Math.random().toString(36).slice(2, 10);
    const post = (i, a) => { const p = s.players[i]; return [p.id, a, p.total, 0, p.stack === 0]; };
    s.log = { at, gid: s.gid, ps, acts: [post(s.sb, 'sb'), post(s.bb, 'bb')] };
  }
  // deck を渡すとカードも配る。渡さなければ手持ちのトランプで遊ぶ
  function start(s, deck) {
    if (ready(s) < 2) return false;
    for (const p of s.players) Object.assign(p, { in: p.stack > 0 && !p.sit, folded: false, bet: 0, total: 0, acted: false, faced: 0, last: '' });
    const isIn = p => p.in;
    s.btn = after(s, s.btn, isIn);
    s.sb = ready(s) === 2 ? s.btn : after(s, s.btn, isIn); // 2人のときはディーラーがSB
    s.bb = after(s, s.sb, isIn);
    for (const p of s.players) p.cards = deck && p.in ? [deck.pop(), deck.pop()] : null;
    s.board = deck ? deck.slice(0, 5) : null; s.shown = false;
    pay(s.players[s.sb], s.cfg.sb); pay(s.players[s.bb], s.cfg.bb);
    s.players[s.sb].last = 'SB'; s.players[s.bb].last = 'BB';
    Object.assign(s, { hand: s.hand + 1, phase: 'play', street: 0, cur: s.cfg.bb, turn: s.bb, result: [] });
    logStart(s, Date.now());
    advance(s);
    return true;
  }

  // レイズ後の最低額: 今のベット額 x の2倍（誰も賭けていなければBB）
  const least = (s, x) => Math.max(x * 2, x + s.cfg.bb);
  function options(s) {
    const p = s.players[s.turn], owe = Math.max(0, s.cur - p.bet), max = p.bet + p.stack;
    const others = s.players.some(q => q !== p && inHand(q) && q.stack > 0);
    // 最低額に届かないオールインのあとは、行動済みの人はレイズできない
    const open = !p.acted || s.cur >= least(s, p.faced);
    return { owe: Math.min(owe, p.stack), canCheck: owe === 0, canRaise: others && open && max > s.cur, min: Math.min(least(s, s.cur), max), max };
  }

  function act(s, type, to) {
    if (s.phase !== 'play') return false;
    const p = s.players[s.turn], o = options(s), was = s.cur, st = s.street;
    if (type === 'fold') { if (o.canCheck) return false; p.folded = true; p.last = 'フォールド'; }
    else if (type === 'call') { p.last = o.canCheck ? 'チェック' : 'コール'; pay(p, o.owe); }
    else if (type === 'raise') {
      if (!o.canRaise || !Number.isInteger(to) || to < o.min || to > o.max) return false;
      p.last = s.cur ? 'レイズ' : 'ベット';
      pay(p, to - p.bet);
      s.cur = to;
    } else return false;
    if (p.stack === 0 && !p.folded) p.last = 'オールイン';
    p.acted = true; p.faced = s.cur;
    const a = type === 'call' ? o.canCheck ? 'check' : 'call' : type === 'raise' && !was ? 'bet' : type;
    s.log?.acts.push([p.id, a, a === 'fold' || a === 'check' ? null : p.bet, st, p.stack === 0 && a !== 'fold']);
    advance(s);
    return true;
  }

  function advance(s) {
    const live = s.players.filter(inHand);
    if (live.length === 1) {
      refund(s);
      const x = sum(s.players, p => p.total);
      live[0].stack += x;
      return finish(s, [{ id: live[0].id, amount: x }]);
    }
    const able = live.filter(p => p.stack > 0);
    const lone = able.length === 1 && live.every(p => p.bet <= able[0].bet);
    const need = p => inHand(p) && p.stack > 0 && !lone && (p.bet < s.cur || !p.acted);
    const t = after(s, s.turn, need);
    if (t >= 0) { s.turn = t; return; }
    refund(s);
    for (const p of s.players) { p.bet = 0; p.acted = false; p.faced = 0; }
    s.cur = 0;
    if (s.street === 3 || live.filter(p => p.stack > 0).length < 2) { s.open = [0, 3, 4, 5][s.street]; s.phase = 'show'; s.shown = true; s.turn = -1; return; }
    s.street++;
    for (const p of s.players) if (inHand(p) && p.stack > 0) p.last = '';
    s.turn = after(s, s.btn, p => inHand(p) && p.stack > 0);
  }

  // 誰にもコールされなかった分は返す
  function refund(s) {
    const a = s.players.filter(p => p.in).sort((x, y) => y.bet - x.bet);
    const x = a[0].bet - a[1].bet;
    if (x > 0) { a[0].bet -= x; a[0].total -= x; a[0].stack += x; s.log?.acts.push([a[0].id, 'back', x, s.street]); }
  }

  function pots(s) {
    const live = s.players.filter(inHand), out = [];
    let prev = 0;
    for (const lv of [...new Set(live.map(p => p.total))].sort((a, b) => a - b)) {
      if (!lv) continue;
      out.push({ amount: sum(s.players, p => Math.max(0, Math.min(p.total, lv) - prev)), ids: live.filter(p => p.total >= lv).map(p => p.id) });
      prev = lv;
    }
    if (out.length) out[out.length - 1].amount += sum(s.players, p => Math.max(0, p.total - prev));
    return out;
  }

  // winners: ポットごとの勝者idの配列。端数はディーラーの左から1点ずつ
  function award(s, winners) {
    const ps = pots(s);
    if (s.phase !== 'show' || !ps.every((q, i) => winners[i]?.length && winners[i].every(id => q.ids.includes(id)))) return false;
    const got = {}, n = s.players.length;
    ps.forEach((q, i) => {
      const w = s.players.map((p, j) => ({ p, d: (j - s.btn - 1 + n) % n })).filter(x => winners[i].includes(x.p.id)).sort((a, b) => a.d - b.d);
      const each = Math.floor(q.amount / w.length), rest = q.amount % w.length;
      w.forEach(({ p }, k) => { const x = each + (k < rest ? 1 : 0); p.stack += x; got[p.id] = (got[p.id] || 0) + x; });
    });
    finish(s, Object.entries(got).map(([id, amount]) => ({ id: +id, amount })));
    return true;
  }
  // カードが残っているオールイン: open 枚まで開いた状態から、3枚・1枚・1枚と進める
  function reveal(s) { if (s.phase !== 'show' || s.open >= 5) return false; s.open = s.open < 3 ? 3 : s.open + 1; return true; }
  const board = s => s.board ? s.board.slice(0, s.shown ? s.open ?? 5 : [0, 3, 4, 5][s.street]) : [];
  function winners(s, score) {
    const v = id => score([...s.board, ...s.players.find(p => p.id === id).cards]);
    return pots(s).map(q => { const m = Math.max(...q.ids.map(v)); return q.ids.filter(id => v(id) === m); });
  }
  function finish(s, result) {
    s.phase = 'over'; s.turn = -1; s.result = result; s.cur = 0;
    for (const p of s.players) { p.bet = 0; p.total = 0; }
  }
  function add(s, name) { s.players.push(player(s.nextId++, name, s.cfg.start)); }
  // リバイ: 持ち点が0の人に最初の持ち点を足す。上限は cfg.re（-1 は無制限、0 はなし）
  const rebuysLeft = (s, p) => { const m = s.cfg.re ?? -1; return m < 0 ? Infinity : Math.max(0, m - (p.re || 0)); };
  const canRebuy = (s, p) => p.stack === 0 && !p.want && rebuysLeft(s, p) > 0 && (s.phase === 'over' || (s.phase !== 'setup' && !p.in));
  function buy(s, p) { p.stack += s.cfg.start; p.bought += s.cfg.start; p.re = (p.re || 0) + 1; p.want = false; }
  // ハンドの途中なら予約だけして、終わったときに settle で足す
  function rebuy(s, id) {
    const p = s.players.find(q => q.id === id);
    if (!p || !canRebuy(s, p)) return false;
    if (s.phase === 'over') buy(s, p); else p.want = true;
    return true;
  }
  function settle(s) { if (s.phase === 'over') for (const p of s.players) if (p.want) { p.want = false; if (canRebuy(s, p)) buy(s, p); } }
  const potTotal = s => sum(s.players, p => p.total);

  // 入力欄に最初に出す額。プリフロップはBBの2.5倍、誰かが賭けた後は3倍、フロップ以降の最初はポットの半分
  // 持ち点に届いてしまうときは、うっかりオールインにならないよう最低額にする
  function suggest(s) {
    const o = options(s), x = Math.round(!s.cur ? potTotal(s) / 2 : s.cur * (!s.street && s.cur === s.cfg.bb ? 2.5 : 3));
    return x >= o.max ? o.min : Math.max(o.min, x);
  }
  const E = { create, start, logStart, act, options, suggest, pots, award, add, reveal, board, winners, rebuysLeft, canRebuy, buy, rebuy, settle, potTotal, ready };
  if (typeof module !== 'undefined') module.exports = E; else root.Engine = E;
})(this);
