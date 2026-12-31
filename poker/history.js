// ハンド履歴。その端末に見えていたカードだけを記録し、AIにそのまま貼れる文章にする。
(function (root) {
  const RANK = '2 3 4 5 6 7 8 9 10 J Q K A'.split(' '), card = c => RANK[c >> 2] + '♠♥♦♣'[c & 3], cards = a => a.map(card).join(' ');
  const STREET = ['プリフロップ', 'フロップ', 'ターン', 'リバー'];

  // 終わったハンドの記録を作る。see(p) は、その人の手札を見てよいか
  function record(s, me, see, open) {
    if (s.phase !== 'over' || !s.log) return null;
    const won = Object.fromEntries(s.result.map(r => [r.id, r.amount]));
    return { at: s.log.at, gid: s.log.gid, old: s.log.old, hand: s.hand, sb: s.cfg.sb, bb: s.cfg.bb, me, shown: !!s.shown, cards: !!s.board, board: s.board ? open : [], acts: s.log.acts,
      ps: s.log.ps.map(([id, st]) => { const p = s.players.find(q => q.id === id); return { id, st, name: p ? p.name + (p.cpu ? `［CPU・${'弱中強'[p.cpu - 1]}］` : '') : '抜けた人', folded: !!p?.folded, won: won[id] || 0, cards: p?.cards && see(p) ? p.cards : null }; }) };
  }

  // ボタンから見た位置の名前。ps はボタンの人が先頭
  function positions(n) {
    if (n === 2) return ['BTN/SB', 'BB'];
    const k = n - 3, mid = k <= 0 ? [] : k === 1 ? ['UTG'] : k === 2 ? ['UTG', 'CO'] : k === 3 ? ['UTG', 'HJ', 'CO'] : [...Array.from({ length: k - 3 }, (_, i) => i ? 'UTG+' + i : 'UTG'), 'LJ', 'HJ', 'CO'];
    return ['BTN', 'SB', 'BB', ...mid];
  }

  function text(r, name) {
    const pos = positions(r.ps.length), who = {}, L = [], n = r.ps.length;
    r.ps.forEach((p, i) => { who[p.id] = `${p.name}(${pos[i]})`; });
    const me = r.ps.find(p => p.id === r.me), bb = x => `${+(x / r.bb).toFixed(1)}BB`;
    L.push(`■ ハンド${r.hand}　ノーリミット・テキサスホールデム　${n}人　ブラインド ${r.sb}/${r.bb}${r.old ? '' : '　' + new Date(r.at).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' })}`);
    if (me) L.push(`自分: ${who[me.id]}${me.cards ? `　手札 ${cards(me.cards)}` : ''}`);
    L.push('', '【席と開始時の持ち点】');
    r.ps.forEach(p => L.push(`${who[p.id]}: ${p.st}（${bb(p.st)}）`));
    const put = {}, bet = {}; let pot = 0, st = 0, cur = 0;
    const add = (id, to) => { const x = to - (bet[id] || 0); bet[id] = to; put[id] = (put[id] || 0) + x; pot += x; cur = Math.max(cur, to); };
    const next = to => { while (st < to) { st++; const k = [0, 3, 4, 5][st], b = r.board.slice(0, k); L.push('', `【${STREET[st]}】${b.length === k ? (st > 1 ? `${cards(b.slice(0, k - 1))} + ${card(b[k - 1])}` : cards(b)) + '　' : ''}ポット ${pot}`); for (const i in bet) delete bet[i]; cur = 0; } };
    L.push('', '【プリフロップ】');
    for (const [id, a, v, t, all] of r.acts) {
      if (a === 'back') { pot -= v; put[id] -= v; L.push(`（コールされなかった ${v} は ${who[id]} に戻る）`); continue; }
      next(t);
      const was = cur, tail = all ? '（オールイン）' : '';
      if (v != null) add(id, v);
      L.push(`${who[id]}: ${{ sb: `SB ${v}`, bb: `BB ${v}`, fold: 'フォールド', check: 'チェック', call: `コール ${v}`, bet: `ベット ${v}`, raise: `レイズ ${was}→${v}` }[a]}${tail}`);
    }
    if (r.shown && r.cards) next(3);
    L.push('', `【結果】ポット ${pot}`);
    r.ps.forEach(p => {
      const d = p.won - (put[p.id] || 0), hand = p.cards && r.board.length === 5 && r.shown ? `（${name([...r.board, ...p.cards])}）` : '';
      const c = p.id === r.me ? '' : p.cards ? `${p.folded ? '降りた手札' : '手札'} ${cards(p.cards)}${hand}　` : '';
      L.push(`${who[p.id]}: ${p.id === r.me && p.cards ? `手札 ${cards(p.cards)}${hand}　` : c}${p.folded ? 'フォールド　' : ''}${p.won ? `${p.won} を獲得　` : ''}収支 ${d > 0 ? '+' : ''}${d}`);
    });
    if (!r.shown) L.push('（ショーダウンなしで終了）');
    return L.join('\n');
  }
  const ASK = '友達とのポーカー（チップは点数だけ）のハンド履歴です。自分のプレーについて、良かった点と改善点を、ストリートごとに理由も付けて教えてください。\nこの卓のルール: レイズは直前のベット額の2倍以上。金額はそのストリートでの合計額です。\n降りた人の手札など、プレー中の自分には見えていなかった情報も含まれています。判断の良し悪しは、その時点で見えていた情報だけで評価してください。';

  // 記録のなかった版の「1つ戻す」用データ（操作前の状態の列）から、行動を計算し直して履歴を作る
  function rebuild(E, score, states, me) {
    const out = [], money = s => s.players.map(p => [p.id, p.stack, p.folded, p.total].join()).join('|') + s.phase + s.street;
    for (let i = 0; i < states.length; i++) {
      const a = states[i];
      if (a.phase !== 'play' || a.log || (states[i - 1]?.phase === 'play' && states[i - 1].hand === a.hand)) continue;
      const s = JSON.parse(JSON.stringify(a)), acts = [], P = s.players;
      // ハンドの最初の状態でなければ、途中からなので作れない
      if (s.street || P.some((p, j) => p.in && (p.folded || p.acted || (p.total && j !== s.sb && j !== s.bb)))) continue;
      E.logStart(s, i); s.log.old = true; s.log.gid = 'old';
      let ok = true, cur = s;
      for (let j = i + 1; ok && cur.phase === 'play'; j++) {
        const b = states[j]; if (!b || b.hand !== a.hand) { ok = false; break; }
        const id = cur.players[cur.turn].id, q = cur.players[cur.turn], o = E.options(cur), z = b.players.find(p => p.id === id); ok = false; if (!z) break;
        for (const [t, v] of [['fold'], ['call'], ['raise', q.bet + z.total - q.total], ['raise', z.bet], ['raise', o.max], ['raise', q.bet + q.stack - z.stack]]) {
          const c = JSON.parse(JSON.stringify(cur)); if (!E.act(c, t, v)) continue;
          if (c.phase === 'show' && b.phase === 'over') { if (!c.board) break; c.open = 5; E.award(c, E.winners(c, score)); }
          if (money(c) === money(b)) { cur = c; ok = true; break; }
        }
      }
      if (ok && cur.phase === 'over') out.push(cur);
    }
    return out;
  }
  const H = { record, text, positions, rebuild, cards, ASK };
  if (typeof module !== 'undefined') module.exports = H; else root.Hist = H;
})(typeof window === 'undefined' ? globalThis : window);
