// 配札と役の判定。カードは 0〜51（数字 = c>>2: 0が2、12がA / マーク = c&3: ♠♥♦♣）
(function (root) {
  const NAMES = ['ハイカード', 'ワンペア', 'ツーペア', 'スリーカード', 'ストレート', 'フラッシュ', 'フルハウス', 'フォーカード', 'ストレートフラッシュ'];
  function below(n) { // 0〜n-1 の偏りのない乱数
    const lim = Math.floor(2 ** 32 / n) * n, a = new Uint32Array(1);
    do crypto.getRandomValues(a); while (a[0] >= lim);
    return a[0] % n;
  }
  function deck() {
    const d = Array.from({ length: 52 }, (_, i) => i);
    for (let i = 51; i > 0; i--) { const j = below(i + 1); [d[i], d[j]] = [d[j], d[i]]; }
    return d;
  }
  // 2〜7枚の強さ。大きいほど強く、同じ値なら引き分け
  function score(cards) {
    const cnt = Array(13).fill(0), suit = [[], [], [], []];
    for (const c of cards) { cnt[c >> 2]++; suit[c & 3].push(c >> 2); }
    const straight = has => { for (let h = 12; h >= 3; h--) if ([0, 1, 2, 3, 4].every(k => has(h - k < 0 ? 12 : h - k))) return h; return -1; };
    const out = (cat, ks) => [...ks, 0, 0, 0, 0, 0].slice(0, 5).reduce((t, k) => t * 13 + k, cat);
    const fl = suit.find(x => x.length >= 5);
    if (fl) { const h = straight(r => fl.includes(r)); if (h >= 0) return out(8, [h]); }
    const by = n => cnt.map((c, r) => c === n ? r : -1).filter(r => r >= 0).reverse();
    const rest = (...no) => cnt.map((c, r) => c && !no.includes(r) ? r : -1).filter(r => r >= 0).reverse();
    const four = by(4), three = by(3), two = by(2);
    if (four.length) return out(7, [four[0], ...rest(four[0]).slice(0, 1)]);
    if (three.length && three.length + two.length > 1) return out(6, [three[0], Math.max(three[1] ?? -1, two[0] ?? -1)]);
    if (fl) return out(5, fl.sort((a, b) => b - a).slice(0, 5));
    const h = straight(r => cnt[r] > 0);
    if (h >= 0) return out(4, [h]);
    if (three.length) return out(3, [three[0], ...rest(three[0]).slice(0, 2)]);
    if (two.length > 1) return out(2, [two[0], two[1], ...rest(two[0], two[1]).slice(0, 1)]);
    if (two.length) return out(1, [two[0], ...rest(two[0]).slice(0, 3)]);
    return out(0, rest().slice(0, 5));
  }
  const name = v => NAMES[Math.floor(v / 13 ** 5)];
  // 役を作っている5枚
  function best(cards) {
    const v = score(cards), n = cards.length;
    if (n <= 5) return [...cards];
    for (let m = 0; m < 1 << n; m++) { const c = cards.filter((_, i) => m >> i & 1); if (c.length === 5 && score(c) === v) return c; }
  }
  // 勝率（引き分けは頭数で割る）。dead は降りた人のカード。残りが2枚以下なら全通り、それより多ければ6000回の試行
  // 試行の乱数はカードから決めるので、どのスマホでも同じ値になる
  function equity(hands, board, dead = []) {
    const used = new Set([...hands.flat(), ...board, ...dead]), left = [], win = hands.map(() => 0), need = 5 - board.length;
    for (let c = 0; c < 52; c++) if (!used.has(c)) left.push(c);
    let n = 0;
    const count = more => {
      const v = hands.map(h => score([...h, ...board, ...more])), m = Math.max(...v), t = v.filter(x => x === m).length;
      v.forEach((x, i) => { if (x === m) win[i] += 1 / t; }); n++;
    };
    if (need === 0) count([]);
    else if (need === 1) for (const a of left) count([a]);
    else if (need === 2) for (let i = 0; i < left.length; i++) for (let j = 0; j < i; j++) count([left[i], left[j]]);
    else {
      let r = 2166136261; for (const c of [...hands.flat(), 99, ...board]) r = Math.imul(r ^ c, 16777619);
      const rnd = k => { r = r + 0x6D2B79F5 | 0; let t = Math.imul(r ^ r >>> 15, 1 | r); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) % k; };
      for (let g = 0; g < 6000; g++) { for (let i = 0; i < need; i++) { const j = i + rnd(left.length - i); [left[i], left[j]] = [left[j], left[i]]; } count(left.slice(0, need)); }
    }
    return win.map(x => x / n);
  }
  // 合計が100になるように丸める。勝ち目が残っていれば0%にも100%にもしない
  function percent(r) {
    const n = r.map(x => Math.floor(x * 100 + 1e-9)), by = r.map((x, i) => i).sort((a, b) => (r[b] * 100 - n[b]) - (r[a] * 100 - n[a]));
    for (let i = 0, m = 100 - n.reduce((t, x) => t + x, 0); i < m; i++) n[by[i % by.length]]++;
    return r.map((x, i) => x > 0 && !n[i] ? '1%未満' : (x < 1 - 1e-9 && n[i] === 100 ? 99 : n[i]) + '%');
  }
  // 勝率が a から b に変わるカードは、勝負どころか（90%を超えた、逆転した、大きく動いた）
  function tense(a, b) {
    const top = r => r.indexOf(Math.max(...r)), move = Math.max(...a.map((x, i) => Math.abs(x - b[i])));
    return move >= .25 || (Math.max(...a) < .9 && Math.max(...b) >= .9) || (top(a) !== top(b) && move >= .1);
  }
  // アウツ: 次の1枚で単独トップになるカード(win)と、並ぶカード(tie)。いま先頭の人は null
  function outs(hands, board, dead = []) {
    const rate = more => { const v = hands.map(h => score([...h, ...board, ...more])), m = Math.max(...v); return v.map(x => x === m); };
    const now = rate([]), used = new Set([...hands.flat(), ...board, ...dead]), r = now.map(x => x ? null : { win: [], tie: [] });
    for (let c = 51; c >= 0; c--) if (!used.has(c)) { const t = rate([c]), n = t.filter(Boolean).length; r.forEach((o, i) => { if (o && t[i]) (n > 1 ? o.tie : o.win).push(c); }); }
    return r;
  }
  const C = { deck, score, name, best, equity, percent, tense, outs };
  if (typeof module !== 'undefined') module.exports = C; else root.Cards = C;
})(this);
