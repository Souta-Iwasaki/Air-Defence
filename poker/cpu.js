// CPUの考え方。渡された局面（自分の手札・開いている共有カード・公開された行動）だけで決める。ほかの人の手札は使わない。
// 1=弱: 何でもコールしがちで、めったに攻めない　2=中: 手堅く、強い手で賭ける　3=強: 相手の行動から手札を絞り、ブラフも混ぜる
(function (root) {
  const LEVEL = { 1: '弱', 2: '中', 3: '強' };

  // 役の強さ（速い版）。大小の順は Cards.score と同じ
  const TOP = new Int8Array(8192), STR = new Int8Array(8192);
  for (let m = 0; m < 8192; m++) {
    TOP[m] = m ? 31 - Math.clz32(m) : -1; STR[m] = -1;
    for (let h = 12; h >= 3; h--) { const w = h === 3 ? 0x100f : 31 << (h - 4); if ((m & w) === w) { STR[m] = h; break; } }
  }
  const high = (m, n) => { let v = 0; for (let i = 0; i < n; i++) { const t = TOP[m]; v = v * 16 + t + 1; if (t >= 0) m ^= 1 << t; } return v; };
  function power(a, x, y) { // a: 共有カード、x,y: 手札
    let one = 0, two = 0, three = 0, four = 0, s0 = 0, s1 = 0, s2 = 0, s3 = 0;
    for (let i = a.length + 1; i >= 0; i--) {
      const c = i === a.length ? x : i > a.length ? y : a[i], b = 1 << (c >> 2);
      if (three & b) four |= b; else if (two & b) three |= b; else if (one & b) two |= b; else one |= b;
      switch (c & 3) { case 0: s0 = s0 * 1 + b; break; case 1: s1 += b; break; case 2: s2 += b; break; default: s3 += b; }
    }
    let f = 0; for (const m of [s0, s1, s2, s3]) if (bits(m) >= 5) f = m;
    if (f && STR[f] >= 0) return 8 * 2 ** 20 + STR[f];
    if (four) { const t = TOP[four]; return 7 * 2 ** 20 + t * 16 + high(one & ~(1 << t), 1); }
    if (three) { const t = TOP[three], p = TOP[two & ~(1 << t)]; if (p >= 0) return 6 * 2 ** 20 + t * 16 + p; }
    if (f) return 5 * 2 ** 20 + high(f, 5);
    if (STR[one] >= 0) return 4 * 2 ** 20 + STR[one];
    if (three) { const t = TOP[three]; return 3 * 2 ** 20 + t * 256 + high(one & ~(1 << t), 2); }
    if (two) {
      const t = TOP[two], r = two & ~(1 << t);
      if (r) { const u = TOP[r]; return 2 * 2 ** 20 + t * 256 + u * 16 + high(one & ~(1 << t) & ~(1 << u), 1); }
      return 2 ** 20 + t * 4096 + high(one & ~(1 << t), 3);
    }
    return high(one, 5);
  }
  const bits = m => { m -= m >> 1 & 0x5555; m = (m & 0x3333) + (m >> 2 & 0x3333); m = m + (m >> 4) & 0x0f0f; return m + (m >> 8) & 31; };

  // 2枚の組み合わせ1326通りと、配られた時点の強さの順位（0が最強、1が最弱）
  const A = new Uint8Array(1326), B = new Uint8Array(1326), PRE = new Float32Array(1326);
  const idx = (x, y) => x > y ? x * (x - 1) / 2 + y : y * (y - 1) / 2 + x;
  {
    const v = [];
    for (let x = 1; x < 52; x++) for (let y = 0; y < x; y++) {
      const i = idx(x, y), h = x >> 2, l = y >> 2, pt = r => [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6, 7, 8, 10][r], g = h - l - 1;
      A[i] = x; B[i] = y;
      v[i] = (h === l ? Math.max(5, pt(h) * 2) + .5 : pt(h) + ((x & 3) === (y & 3) ? 2 : 0) - (h === 12 && l < 4 ? 4.5 : [0, 1, 2, 4][g] ?? 5) + (g < 2 && h < 10 ? 1 : 0)) + (h + l) / 100;
    }
    v.map((x, i) => [x, i]).sort((a, b) => b[0] - a[0]).forEach(([, i], k) => { PRE[i] = k / 1326; });
  }

  // 公開された行動を順にたどり、そのときのポットに対する賭けの大きさなどを付ける
  function story(s) {
    const bet = {}, out = [], ps = s.log.ps.map(p => p[0]), stack = Object.fromEntries(s.log.ps); let pot = 0, cur = 0, st = 0, k = 0;
    for (const [id, a, v, t, all] of s.log.acts) {
      if (a === 'back') { pot -= v; continue; }
      if (t !== st) { st = t; cur = 0; k = 0; for (const i in bet) bet[i] = 0; }
      const add = v == null ? 0 : v - (bet[id] || 0), owe = Math.max(0, cur - (bet[id] || 0));
      if (a !== 'sb' && a !== 'bb') out.push({ id, a, st: t, k, all, f: a === 'call' ? owe / Math.max(1, pot - owe) : add / Math.max(1, pot), to: v, deep: stack[id] / s.cfg.bb });
      pot += add; if (v != null) { bet[id] = v; if (v > cur) { cur = v; if (a === 'bet' || a === 'raise') k++; } }
    }
    return { list: out, ps, k: st === s.street ? k : 0 };
  }
  // 後ろに残っている人数ごとの、最初にレイズする手の割合
  const behind = (i, n) => n === 2 ? 1 : i === 0 ? 2 : i === 1 ? 1 : i === 2 ? 0 : n - i + 2;
  const opens = (b, n) => b <= 1 ? n === 2 ? .8 : .45 : [.45, .28, .21, .175, .15][b - 2] ?? .12;

  // そのボードでの1326通りの順位と、フラッシュ・ストレートまであと1枚か
  function rankAll(bd) {
    const on = new Set(bd), q = new Float32Array(1326), d = new Uint8Array(1326), v = [];
    for (let i = 0; i < 1326; i++) if (!on.has(A[i]) && !on.has(B[i])) v.push([power(bd, A[i], B[i]), i]);
    v.sort((a, b) => b[0] - a[0]);
    for (let i = 0; i < v.length;) { let j = i; while (j < v.length && v[j][0] === v[i][0]) j++; for (let m = i; m < j; m++) q[v[m][1]] = (i + j) / 2 / v.length; i = j; }
    if (bd.length < 5) for (const [, i] of v) d[i] = draw(bd, A[i], B[i]);
    return { q, d };
  }
  function draw(bd, x, y) {
    const n = [0, 0, 0, 0]; let m = 0, b = 0;
    for (const c of bd) { n[c & 3]++; m |= 1 << (c >> 2); } b = m;
    n[x & 3]++; n[y & 3]++; m |= 1 << (x >> 2) | 1 << (y >> 2);
    if ((n[x & 3] === 4) || (n[y & 3] === 4)) return 1;
    if (STR[m] >= 0) return 0;
    let k = 0; for (let r = 0; r < 13; r++) if (!(m >> r & 1) && STR[m | 1 << r] >= 0 && STR[b | 1 << r] !== STR[m | 1 << r]) k++;
    return k > 1 ? 1 : 0;
  }
  // 相手の手札の候補に重みを付ける。full なら、フロップ以降の行動からも絞る
  function range(s, id, st, ranks, full) {
    const w = new Float32Array(1326).fill(1), i0 = st.ps.indexOf(id), n = st.ps.length;
    let lo = 0, hi = 1, seen = false;
    for (const e of st.list) {
      if (e.id !== id || e.st) continue;
      seen = true;
      if (e.a === 'raise' || e.a === 'bet') { lo = 0; hi = [opens(behind(i0, n), n), .065, .03][e.k] ?? .02; if (e.all) hi = Math.max(hi, e.deep < 12 ? .3 : e.deep < 25 ? .13 : .04); }
      else if (e.a === 'call') { lo = [.08, .03, .01][e.k] ?? 0; hi = e.k === 0 ? .6 : e.k === 1 ? i0 === 2 ? .42 : .24 : e.k === 2 ? .1 : .045; }
      else if (e.a === 'check') { lo = .08; hi = 1; }
    }
    if (seen) for (let i = 0; i < 1326; i++) w[i] = PRE[i] < lo ? .3 : PRE[i] <= hi ? 1 : PRE[i] < hi * 1.4 ? .3 : .05;
    if (full) for (const e of st.list) {
      if (e.id !== id || !e.st) continue;
      const { q, d } = ranks[e.st];
      for (let i = 0; i < 1326; i++) {
        const x = q[i];
        if (e.a === 'check') w[i] *= x < .15 ? .5 : 1;
        else if (e.a === 'call') { const m = Math.min(.8, 1.05 / (1 + e.f * 1.3) ); w[i] *= x < m * .6 ? 1 : x < m ? .6 : d[i] ? .8 : .07; }
        else if (e.k > 0) w[i] *= x < .07 ? 1 : x < .15 ? .55 : d[i] ? .35 : .05;
        else { const v = e.f > .8 ? .14 : .22; w[i] *= x < v ? 1 : x < v * 1.8 ? .6 : d[i] ? .6 : x > .7 ? .25 : .15; }
      }
    }
    return w;
  }
  // 相手の候補から手札を引いて、最後まで配ったときの勝率（引き分けは頭数で割る）
  function winRate(me, bd, ws, tries, rnd) {
    const used = new Uint8Array(52), dead = [...me, ...bd]; for (const c of dead) used[c] = 1;
    const pick = ws.map(w => { const c = new Float64Array(1326); let t = 0; for (let i = 0; i < 1326; i++) c[i] = t += used[A[i]] || used[B[i]] ? 0 : w[i]; return c; });
    let win = 0, n = 0; const full = bd.slice(), hs = [];
    for (let g = 0; g < tries; g++) {
      const mine = []; hs.length = 0; let ok = true;
      for (const c of pick) {
        let i, k = 0;
        do { const r = rnd() * c[1325]; let a = 0, b = 1325; while (a < b) { const m = a + b >> 1; if (c[m] > r) b = m; else a = m + 1; } i = a; } while ((used[A[i]] || used[B[i]]) && ++k < 20);
        if (k >= 20) { ok = false; break; }
        used[A[i]] = used[B[i]] = 1; mine.push(A[i], B[i]); hs.push(i);
      }
      if (ok) {
        full.length = bd.length;
        while (full.length < 5) { const c = Math.floor(rnd() * 52); if (!used[c]) { used[c] = 1; mine.push(c); full.push(c); } }
        const v = power(full, me[0], me[1]); let t = 1;
        for (const i of hs) { const x = power(full, A[i], B[i]); if (x > v) { t = 0; break; } if (x === v) t++; }
        if (t) win += 1 / t; n++;
      }
      for (const c of mine) used[c] = 0;
    }
    return n ? win / n : .5;
  }

  // s: Net.viewFor で作った、id の人に見えている局面。o: Engine.options。返すのは [行動, 合計額]
  function decide(s, id, level, o, rnd = Math.random) {
    const me = s.players.find(p => p.id === id), bb = s.cfg.bb, st = story(s), n = st.ps.length, at = st.ps.indexOf(id);
    const live = s.players.filter(p => p.in && !p.folded && p.id !== id), owe = o.owe, k = st.k, p = PRE[idx(...me.cards)];
    // 勝ったときに取れるポット（自分より多く出した分は取れない）
    const cap = me.total + owe, pot = s.players.reduce((t, q) => t + Math.min(q.total, cap), 0), po = owe / (pot + owe || 1), real = pot || 1;
    const order = i => (i + n - 1) % n, last = live.every(q => order(st.ps.indexOf(q.id)) < order(at));
    const deep = Math.max(...live.map(q => q.stack + q.bet)), stack = Math.min(me.stack + me.bet, Math.max(deep, s.cur)); // 実際に取り合える額
    const pass = () => [o.canCheck ? 'call' : 'fold'], call = () => ['call'];
    const raise = to => {
      if (!o.canRaise) return call();
      const unit = Math.max(1, s.cfg.sb >= 10 ? Math.round(s.cfg.sb / 2) : 1);
      to = Math.round(to / unit) * unit;
      if (to > me.bet + (stack - me.bet) * .45 && level > 1 || to >= o.max) to = Math.max(to, Math.min(stack, o.max));
      return ['raise', Math.max(o.min, Math.min(o.max, Math.round(to)))];
    };
    const bet = f => raise(real * f);
    const noise = x => (rnd() + rnd() - 1) * x;

    if (level === 1) { // 弱
      if (!s.street) {
        const size = s.cur / bb;
        if (p < .06 && k < 2 && rnd() < .6) return raise(s.cur * (2 + rnd() * 2));
        if (o.canCheck) return call();
        const q = p + noise(.08);
        return q < (size <= 1 ? .7 : size <= 4 ? .5 : size <= 12 ? .22 : size <= 40 ? .08 : .035) ? call() : pass();
      }
      const e = winRate(me.cards, s.board, live.map(() => new Float32Array(1326).fill(1)), 200, rnd) + noise(.12);
      if (!owe) return e > .62 && rnd() < .55 || rnd() < .06 ? bet([.33, .5, .5, .75][Math.floor(rnd() * 4)]) : call();
      if (e > .88 && k < 2 && rnd() < .5) return raise(s.cur * 2.5);
      return e > po + .02 + .22 * Math.min(1, owe / (stack || 1) * 2) ? call() : pass();
    }

    const strong = level === 3;
    const ranges = () => {
      const ranks = {}; for (let t = 1; strong && t <= s.street; t++) ranks[t] = rankAll(s.board.slice(0, t + 2));
      return { ranks, ws: live.map(q => range(s, q.id, st, ranks, strong)) };
    };
    if (!s.street) {
      const pre = st.list.filter(e => !e.st), callers = pre.filter(e => e.a === 'call').length, size = s.cur / bb;
      const wide = strong ? 1 : .8, mix = p + noise(strong ? .01 : .02);
      // 持ち点の大きな割合がかかるときは、相手の候補との勝率で決める
      if (k && owe > stack * .22) {
        const e = winRate(me.cards, [], ranges().ws, 500, rnd);
        if (e > po + (strong ? .02 : .05)) return e > .58 && o.canRaise ? raise(stack) : call();
        return pass();
      }
      if (!k) {
        const b = behind(at, n);
        if (b === 0) return p < (callers > 1 ? .08 : .14) ? raise(bb * (3 + callers)) : call();
        const lim = (strong ? opens(b, n) : opens(Math.max(b, 3), n)) * wide * (callers ? .7 : 1);
        if (mix < lim) return raise(bb * ((b === 1 && n > 2 ? 3 : 2.5) + callers));
        return b === 1 && mix < (n > 2 ? .65 : .95) && !callers || callers && mix < .3 && last ? call() : pass();
      }
      const opener = pre.filter(e => e.a === 'raise').at(-1), oi = st.ps.indexOf(opener.id), or = opens(behind(oi, n), n), tight = Math.min(1.2, (2.5 / size) ** .6);
      if (k === 1) {
        if (mix < or * .2 + .01) return raise(s.cur * (last ? 3 : 3.8) + bb * callers);
        const lim = (at === 2 || n === 2 ? or * .75 + .12 : last ? or * .5 + .03 : or * .3 + .02) * tight * wide + Math.min(2, callers) * .02;
        if (strong && mix > lim && mix < lim + .06 && rnd() < .3 && me.stack > 40 * bb) return raise(s.cur * (last ? 3 : 3.8));
        return mix < lim ? call() : pass();
      }
      if (mix < (k === 2 ? .022 : .01)) return raise(s.cur * 2.3);
      if (strong && k === 2 && p > .03 && p < .07 && rnd() < .1 && me.stack > 100 * bb) return raise(s.cur * 2.3);
      return mix < (k === 2 ? (last ? .1 : .07) : .03) * wide ? call() : pass();
    }

    const { ws } = ranges(), left = me.stack - owe, river = s.street === 3, hot = river ? 0 : draw(s.board, ...me.cards);
    const e = winRate(me.cards, s.board, ws, strong ? 700 : 400, rnd) + (strong ? 0 : noise(.06)), fair = 1 / (live.length + 1), up = x => fair + (1 - fair) * x;
    const led = st.list.filter(x => x.a === 'raise' || x.a === 'bet').at(-1)?.id === id;
    if (owe) {
      if (strong) {
        if (e > up(river ? .56 : .48) && k < 3 && rnd() < .85) { const to = s.cur * (2.6 + rnd() * .6); if (to < stack * .45 || e > up(.62)) return raise(to); }
        if (hot && live.length === 1 && k === 1 && left > 2 * pot && rnd() < .16) return raise(s.cur * 3);
        const worth = left <= 0 || river ? 1 : last ? .97 : .9;
        return e * worth + (hot && left > pot ? .04 : 0) > po + .01 ? call() : pass();
      }
      const x = e - .1 * Math.min(1.5, owe / Math.max(1, pot - owe)) - .06 * (k - 1); // 賭けられたら少し弱気に見積もる
      if (x > up(.55) && k < 3) { const to = s.cur * 2.7; if (to < stack * .45 || x > up(.72)) return raise(to); }
      return x + (hot && left > pot ? .04 : 0) > po + .03 ? call() : pass();
    }
    if (strong) {
      const r = rnd();
      if (e > up(.24)) {
        if (r < (last ? .1 : led ? .15 : .4)) return call(); // ときどき強い手を隠す
        return bet(e > up(.6) ? river && rnd() < .3 ? 1.2 : .6 + rnd() * .35 : .33 + rnd() * .25);
      }
      if (e > up(.02) && last && r < .35 && !river) return bet(.33);
      if (hot && r < (led || last ? .5 : .2)) return bet(.5 + rnd() * .25);
      if (e < up(-.2) && live.length === 1 && r < (led ? river ? .3 : .35 : last ? .22 : .06)) return bet(river ? .75 + rnd() * .35 : .33 + rnd() * .3);
      return call();
    }
    if (e > up(.3) && rnd() < .85) return bet(e > up(.6) ? .66 : .5);
    return (hot && rnd() < .2 || led && live.length === 1 && s.street === 1 && rnd() < .35) ? bet(.5) : call();
  }
  const P = { decide, power, draw, LEVEL };
  if (typeof module !== 'undefined') module.exports = P; else root.Cpu = P;
})(typeof window === 'undefined' ? globalThis : window);
