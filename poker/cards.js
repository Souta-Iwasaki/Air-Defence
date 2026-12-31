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
  const C = { deck, score, name };
  if (typeof module !== 'undefined') module.exports = C; else root.Cards = C;
})(this);
