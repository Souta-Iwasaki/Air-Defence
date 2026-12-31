// 効果音。音源ファイルは使わず、その場で合成する。
(function (root) {
  // 状態の変化を見つけるための要点だけの写し
  const snap = (s, tick) => ({ tick, hand: s.hand, phase: s.phase, shown: !!s.shown, open: s.shown ? s.open ?? 5 : 0, slow: s.slow, street: s.street, turn: s.phase === 'play' ? s.players[s.turn].id : null, won: s.result.map(r => r.id),
    ps: Object.fromEntries(s.players.map(p => [p.id, { t: p.total, f: p.folded, z: p.stack === 0, b: p.bought }])) });

  // a から b になったときに鳴らす音 [名前, 遅れ(秒), 音量]。me は自分の席（1台で回すときは null）
  function diff(a, b, me) {
    if (!a || b.phase === 'setup' || b.hand < a.hand) return [];
    const out = [], ids = Object.keys(b.ps).filter(i => a.ps[i]);
    if (b.hand === a.hand && b.phase === 'play' && (b.street < a.street || ids.some(i => b.ps[i].t < a.ps[i].t || (a.ps[i].f && !b.ps[i].f)))) return []; // 1つ戻したとき
    const vol = id => me == null || +id === me ? 1 : .4; // ほかの人の操作は小さく
    const turn = at => { if (me != null && b.turn === me && (a.turn !== me || a.hand !== b.hand)) out.push(['turn', at, 1]); };
    if (b.hand > a.hand) { out.push(['deal', 0, 1]); turn(.75); return out; }
    if (ids.some(i => b.ps[i].b > a.ps[i].b)) out.push(['rebuy', 0, vol(ids.find(i => b.ps[i].b > a.ps[i].b))]);
    if (a.phase === 'play' && b.tick !== a.tick) {
      const folded = ids.find(i => b.ps[i].f && !a.ps[i].f), paid = ids.find(i => b.ps[i].t > a.ps[i].t);
      if (folded) out.push(['fold', 0, vol(folded)]);
      else if (paid) out.push([b.ps[paid].z ? 'allin' : 'chip', 0, vol(paid)]);
      else if (b.phase !== 'over' && (b.turn !== a.turn || b.street !== a.street)) out.push(['check', 0, vol(a.turn)]);
    }
    const opened = a.phase === 'play' && (b.phase === 'show' || (b.phase === 'over' && b.shown));
    if (opened) out.push(['flip', .3, 1]);
    else if (b.phase === 'play' && b.street > a.street) out.push(['flip', .2, 1], ...(a.street ? [] : [['slide', .5, 1]]));
    if (a.phase === 'show' && b.phase === 'show' && b.open > a.open) {
      // ゆっくりめくるカードは、太鼓の後に開く音
      const flop = a.open < 3; // 3枚は束を返してから横に広げる
      if (flop) out.push(['flip', .2, 1], ['slide', .5, 1]);
      if (b.slow === b.open - 1) out.push(['roll', flop ? 1.5 : .5, .7], ['flip', flop ? 2.9 : 1.9, 1]); else if (!flop) out.push(['flip', .1, 1]);
    }
    if (b.phase === 'over' && a.phase !== 'over') out.push([me == null || b.won.includes(me) ? 'win' : 'collect', opened ? 1 : .2, 1]);
    turn(out.length ? .6 : 0);
    return out;
  }

  let ctx, noiseBuf;
  function noise(c) {
    if (noiseBuf && noiseBuf.sampleRate === c.sampleRate) return noiseBuf;
    noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return noiseBuf;
  }
  function env(c, out, t, vol, len) { const g = c.createGain(); g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + .004); g.gain.exponentialRampToValueAtTime(.0001, t + len); g.connect(out); return g; }
  function tone(c, out, t, f, len, vol, type = 'sine') { const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); o.connect(env(c, out, t, vol, len)); o.start(t); o.stop(t + len + .02); return o; }
  function hiss(c, out, t, f, q, len, vol) { const s = c.createBufferSource(), b = c.createBiquadFilter(); s.buffer = noise(c); b.type = 'bandpass'; b.frequency.value = f; b.Q.value = q; s.connect(b); b.connect(env(c, out, t, vol, len)); s.start(t, Math.random() * .5); s.stop(t + len + .02); }
  const clink = (c, o, t, v = 1) => { const f = 2500 + Math.random() * 700; tone(c, o, t, f, .07, .16 * v); tone(c, o, t, f * 1.53, .045, .09 * v); hiss(c, o, t, 4200, 1.5, .03, .25 * v); };
  const card = (c, o, t) => { hiss(c, o, t, 2300, .8, .075, .5); hiss(c, o, t + .045, 900, 1, .05, .3); };
  const PLAY = {
    chip: (c, o, t) => [0, .055, .12].forEach(d => clink(c, o, t + d)),
    allin: (c, o, t) => { for (let i = 0; i < 9; i++) clink(c, o, t + i * .042 + Math.random() * .012); },
    collect: (c, o, t) => { for (let i = 0; i < 6; i++) clink(c, o, t + i * .05, .7); },
    check: (c, o, t) => [0, .13].forEach(d => { tone(c, o, t + d, 190, .08, .5).frequency.exponentialRampToValueAtTime(95, t + d + .07); hiss(c, o, t + d, 700, 1, .03, .3); }),
    fold: (c, o, t) => hiss(c, o, t, 1300, .6, .2, .4),
    slide: (c, o, t) => { hiss(c, o, t, 3000, .7, .38, .3); hiss(c, o, t + .12, 1700, .7, .3, .25); },
    flip: (c, o, t) => card(c, o, t),
    deal: (c, o, t) => { for (let i = 0; i < 6; i++) card(c, o, t + i * .09); },
    roll: (c, o, t) => { for (let i = 0; i < 30; i++) hiss(c, o, t + i * .05, 230 + i * 4, 1.2, .07, .12 + i * .022); },
    pop: (c, o, t) => tone(c, o, t, 520, .11, .3).frequency.exponentialRampToValueAtTime(980, t + .07),
    turn: (c, o, t) => { tone(c, o, t, 784, .35, .3); tone(c, o, t + .14, 1047, .5, .3); },
    rebuy: (c, o, t) => { for (let i = 0; i < 5; i++) clink(c, o, t + i * .06); tone(c, o, t + .3, 659, .3, .2); },
    win: (c, o, t) => { [523, 659, 784, 1047].forEach((f, i) => { tone(c, o, t + i * .11, f, i === 3 ? .7 : .25, .26, 'triangle'); }); for (let i = 0; i < 5; i++) clink(c, o, t + .45 + i * .05, .6); }
  };
  function put(c, name, at, vol) { const g = c.createGain(); g.gain.value = vol * .8; g.connect(c.destination); PLAY[name](c, g, at); }

  // 端末の決まりで、画面に一度触れるまで音は出せない
  function unlock() { try { ctx ||= new (root.AudioContext || root.webkitAudioContext)(); if (ctx.state !== 'running') ctx.resume().catch(() => {}); } catch {} }
  function play(list) { if (ctx?.state === 'running') for (const [n, d, v] of list) put(ctx, n, ctx.currentTime + .01 + d, v); }

  const S = { snap, diff, unlock, play, put, names: Object.keys(PLAY) };
  if (typeof module !== 'undefined') module.exports = S; else root.Sound = S;
})(typeof window === 'undefined' ? globalThis : window);
