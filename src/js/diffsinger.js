/* DiffSinger 推理管线（时长→音高→唱法参数→声学→声码器），参照 OpenUtau.Core/DiffSinger。
   需要全局 ort；files 提供各模型字节与配置。 */
(function (g) {
  'use strict';
  const K = g.OU || (g.OU = {});
  const T = (type, data, dims) => new ort.Tensor(type,
    type === 'int64' ? BigInt64Array.from(data, v => BigInt(Math.round(v))) :
    type === 'bool' ? Uint8Array.from(data) : Float32Array.from(data), dims || [1, data.length]);
  const I = a => T('int64', a), F = a => T('float32', a), B = a => T('bool', a);
  const fill = (n, v) => new Array(n).fill(v);
  const STEPS = () => T('int64', [20], []);

  // load(bytes) -> InferenceSession；stage = {config, phonemes, languages, sessions...}
  const ids = (stage, ph) => I(ph.map(p => {
    if (!(p in stage.phonemes)) throw new Error('模型没有音素：' + p);
    return stage.phonemes[p];
  }));
  const langs = (stage, ph) => I(ph.map(p => p.includes('/') ? stage.languages[p.split('/')[0]] : 0));

  // 假名 → 罗马字（日语词典以罗马字为键）
  const ROMA = {};
  [['あいうえお', 'a i u e o'], ['かきくけこ', 'ka ki ku ke ko'], ['さしすせそ', 'sa shi su se so'], ['たちつてと', 'ta chi tsu te to'],
   ['なにぬねの', 'na ni nu ne no'], ['はひふへほ', 'ha hi fu he ho'], ['まみむめも', 'ma mi mu me mo'], ['やゆよ', 'ya yu yo'],
   ['らりるれろ', 'ra ri ru re ro'], ['わをん', 'wa o N'], ['がぎぐげご', 'ga gi gu ge go'], ['ざじずぜぞ', 'za ji zu ze zo'],
   ['だぢづでど', 'da ji zu de do'], ['ばびぶべぼ', 'ba bi bu be bo'], ['ぱぴぷぺぽ', 'pa pi pu pe po'], ['っ', 'cl']
  ].forEach(([k, r]) => r.split(' ').forEach((x, i) => { ROMA[k[i]] = x; }));
  function romaji(lyric) {
    const h = String(lyric).replace(/[ァ-ヶ]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60));
    const small = { 'ゃ': 'a', 'ゅ': 'u', 'ょ': 'o' };
    if (h.length === 2 && small[h[1]] && ROMA[h[0]]) {
      const stem = ROMA[h[0]].slice(0, -1);
      return stem + (/^(sh|ch|j)$/.test(stem) ? '' : 'y') + small[h[1]];
    }
    return ROMA[h] || lyric;
  }

  /* notes: [{lyric, tone, ms}] 连续排列；dict: dsdict 解析后的对象 */
  function g2p(notes, dict) {
    const type = Object.fromEntries(dict.symbols.map(s => [s.symbol, s.type]));
    const map = new Map(dict.entries.map(e => [e.grapheme, e.phonemes]));
    return notes.map(n => {
      const ph = map.get(n.lyric) || map.get(romaji(n.lyric));
      if (!ph) throw new Error('词典里没有歌词：' + n.lyric);
      const v = Math.max(0, ph.findIndex(p => type[p] === 'vowel'));
      return { head: ph.slice(0, v), body: ph.slice(v), tone: n.tone, ms: n.ms };
    });
  }

  async function synthesize(m, notes, { padMs = 500 } = {}) {
    const c = m.acoustic.config;
    const frameMs = 1000 * c.hop_size / c.sample_rate;
    const sy = g2p(notes, m.dict);
    // 音节的辅音提前到前一个“词”里，让元音对准音符起点
    const words = [{ ph: ['SP', ...sy[0].head], tone: sy[0].tone, ms: padMs, rest: true }];
    sy.forEach((s, i) => words.push({ ph: [...s.body, ...(sy[i + 1] ? sy[i + 1].head : [])], tone: s.tone, ms: s.ms }));
    words.push({ ph: ['SP'], tone: sy[sy.length - 1].tone, ms: padMs, rest: true });
    let ms = 0, prev = 0;
    for (const w of words) { ms += w.ms; const end = Math.round(ms / frameMs); w.frames = end - prev; prev = end; }
    const n = prev;
    const ph = words.flatMap(w => w.ph);

    // 1) 音素时长
    const d = m.dur;
    const enc = await d.linguistic.run({ tokens: ids(d, ph), languages: langs(d, ph), word_div: I(words.map(w => w.ph.length)), word_dur: I(words.map(w => w.frames)) });
    const pred = (await d.model.run({ encoder_out: enc.encoder_out, x_masks: enc.x_masks, ph_midi: I(words.flatMap(w => w.ph.map(() => w.tone))) })).ph_dur_pred.data;
    const dur = [];
    let k = 0;
    for (const w of words) {   // 按比例缩放到词长，保证总帧数不变
      const raw = w.ph.map(() => Math.max(1, pred[k++]));
      const sum = raw.reduce((a, b) => a + b, 0);
      let acc = 0, used = 0;
      for (const r of raw) { acc += r; const end = Math.round(acc / sum * w.frames); dur.push(end - used); used = end; }
    }

    // 2) 音高（半音）
    const p = m.pitch;
    const pe = await p.linguistic.run({ tokens: ids(p, ph), languages: langs(p, ph), ph_dur: I(dur) });
    const base = words.flatMap(w => fill(w.frames, w.tone));
    const pitch = (await p.model.run({ encoder_out: pe.encoder_out, ph_dur: I(dur),
      note_midi: F(words.map(w => w.tone)), note_rest: B(words.map(w => !!w.rest)), note_dur: I(words.map(w => w.frames)),
      pitch: F(base), expr: F(fill(n, 1)), retake: B(fill(n, 1)), steps: STEPS() })).pitch_pred.data;

    // 3) 气声 / 发声
    const v = m.variance;
    const ve = await v.linguistic.run({ tokens: ids(v, ph), languages: langs(v, ph), ph_dur: I(dur) });
    const va = await v.model.run({ encoder_out: ve.encoder_out, ph_dur: I(dur), pitch: F(pitch),
      breathiness: F(fill(n, 0)), voicing: F(fill(n, 0)), retake: T('bool', fill(2 * n, 1), [1, n, 2]), steps: STEPS() });

    // 4) 声学模型 + 声码器
    const f0 = F(Array.from(pitch, x => 440 * 2 ** ((x - 69) / 12)));
    const a = m.acoustic;
    const { mel } = await a.model.run({ tokens: ids(a, ph), languages: langs(a, ph), durations: I(dur), f0,
      breathiness: va.breathiness_pred, voicing: va.voicing_pred, gender: F(fill(n, 0)), velocity: F(fill(n, 1)),
      depth: T('float32', [c.max_depth], []), steps: STEPS() });
    const { waveform } = await m.vocoder.run({ mel, f0 });
    return { samples: waveform.data, sr: c.sample_rate, pitch, dur, phones: ph, frameMs };
  }

  K.diffsinger = { synthesize, g2p };
})(typeof window !== 'undefined' ? window : globalThis);
