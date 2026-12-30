/* =========================================================================
   模块 1：USTX 工程模型 + 真实读写
   字段结构对齐 OpenUtau.Core 的 UProject / UTrack / UVoicePart / UNote，
   数值语义（tick、ms、音高单位 0.1 半音、表情范围）与内核一致。
   ========================================================================= */
(function (g) {
  'use strict';

  const K = g.OU || (g.OU = {});

  K.RES_DEFAULT = 480;
  K.USTX_VERSION = '0.7';

  /* ---- 表情描述符（与 Format/Ustx.cs AddDefaultExpressions 一致） ---- */
  const EXPS = {
    dyn: { name: 'dynamics (curve)', abbr: 'dyn', type: 2, min: -240, max: 120, defaultValue: 0 },
    pitd: { name: 'pitch deviation (curve)', abbr: 'pitd', type: 2, min: -1200, max: 1200, defaultValue: 0 },
    clr: { name: 'voice color', abbr: 'clr', type: 1, min: 0, max: -1, defaultValue: 0, isFlag: true, options: [] },
    eng: { name: 'resampler engine', abbr: 'eng', type: 1, min: 0, max: 1, defaultValue: 0, isFlag: true, options: ['', 'worldline'] },
    vel: { name: 'velocity', abbr: 'vel', type: 0, min: 0, max: 200, defaultValue: 100 },
    vol: { name: 'volume', abbr: 'vol', type: 0, min: 0, max: 200, defaultValue: 100 },
    atk: { name: 'attack', abbr: 'atk', type: 0, min: 0, max: 200, defaultValue: 100 },
    dec: { name: 'decay', abbr: 'dec', type: 0, min: 0, max: 100, defaultValue: 0 },
    gen: { name: 'gender', abbr: 'gen', type: 0, min: -100, max: 100, defaultValue: 0, isFlag: true, flag: 'g' },
    genc: { name: 'gender (curve)', abbr: 'genc', type: 2, min: -100, max: 100, defaultValue: 0 },
    bre: { name: 'breath', abbr: 'bre', type: 0, min: 0, max: 100, defaultValue: 0, isFlag: true, flag: 'B' },
    brec: { name: 'breathiness (curve)', abbr: 'brec', type: 2, min: -100, max: 100, defaultValue: 0 },
    lpf: { name: 'lowpass', abbr: 'lpf', type: 0, min: 0, max: 100, defaultValue: 0, isFlag: true, flag: 'H' },
    norm: { name: 'normalize', abbr: 'norm', type: 0, min: 0, max: 100, defaultValue: 86, isFlag: true, flag: 'P' },
    mod: { name: 'modulation', abbr: 'mod', type: 0, min: 0, max: 100, defaultValue: 0 },
    'mod+': { name: 'modulation plus', abbr: 'mod+', type: 0, min: 0, max: 100, defaultValue: 0 },
    alt: { name: 'alternate', abbr: 'alt', type: 0, min: 0, max: 16, defaultValue: 0 },
    dir: { name: 'direct', abbr: 'dir', type: 1, min: 0, max: 1, defaultValue: 0, isFlag: true, options: ['off', 'on'] },
    shft: { name: 'tone shift', abbr: 'shft', type: 0, min: -36, max: 36, defaultValue: 0 },
    shfc: { name: 'tone shift (curve)', abbr: 'shfc', type: 2, min: -1200, max: 1200, defaultValue: 0 },
    tenc: { name: 'tension (curve)', abbr: 'tenc', type: 2, min: -100, max: 100, defaultValue: 0 },
    voic: { name: 'voicing (curve)', abbr: 'voic', type: 2, min: 0, max: 100, defaultValue: 100 }
  };
  K.EXP = EXPS;
  const EXP_SELECTORS = ['dyn', 'pitd', 'clr', 'eng', 'vel', 'vol', 'atk', 'dec', 'gen', 'bre'];

  K.TRACK_COLORS = {
    Pink: '#F06292', Red: '#EF5350', Orange: '#FF8A65', Yellow: '#FBC02D',
    'Light Green': '#CDDC39', Green: '#66BB6A', 'Light Blue': '#4FC3F7', Blue: '#4EA6EA',
    Purple: '#BA68C8', Pink2: '#E91E63', Red2: '#D32F2F', Orange2: '#FF5722',
    Yellow2: '#FF8F00', 'Light Green2': '#AFB42B', Green2: '#2E7D32', 'Light Blue2': '#1976D2',
    Blue2: '#3949AB', Purple2: '#7B1FA2'
  };

  /* ---- 默认音高/颤音（与 NotePresets.Default 一致） ---- */
  // 默认弯音控制点放在音符内部（0..80ms），不能伸到上一个音符的尾部，
  // 否则相邻音符的尾音会被提前“拉”到下一个音符的音高（听感像尾音突然升调）
  K.PORTAMENTO = { length: 80, start: 0 };
  // OpenUtau 的 UVibrato 默认 length = 0（新建音符默认没有颤音）
  K.VIBRATO = { length: 0, period: 175, depth: 25, in: 10, out: 10, shift: 0, drift: 0, volLink: 0 };
  K.VIBRATO_ON = 75;
  K.DEFAULT_LYRIC = 'a';

  /* ---- 时间轴：tick ↔ ms，按曲速标记分段 ---- */
  function TimeAxis(tempos) {
    this.list = (tempos && tempos.length ? tempos : [{ position: 0, bpm: 120 }])
      .slice().sort((a, b) => a.position - b.position);
    this.segs = [];
    for (let i = 0; i < this.list.length; i++) {
      const t = this.list[i];
      const next = this.list[i + 1];
      const from = i === 0 ? 0 : t.position;
      const to = next ? next.position : Infinity;
      const msAtFrom = this.msToTickCache = null;
      this.segs.push({ from, to, bpm: t.bpm, ms: 0 });
    }
    // 预计算每段起始 ms
    let ms = 0;
    for (let i = 0; i < this.segs.length; i++) {
      this.segs[i].ms = ms;
      const s = this.segs[i];
      if (isFinite(s.to)) ms += (s.to - s.from) * 60000 / (s.bpm * K.RES_DEFAULT);
    }
  }
  TimeAxis.prototype.segAt = function (tick) {
    let s = this.segs[0];
    for (const seg of this.segs) { if (tick >= seg.from) s = seg; else break; }
    return s;
  };
  TimeAxis.prototype.tickToMs = function (tick) {
    const s = this.segAt(tick);
    return s.ms + (tick - s.from) * 60000 / (s.bpm * K.RES_DEFAULT);
  };
  TimeAxis.prototype.msToTick = function (ms) {
    let s = this.segs[0];
    for (const seg of this.segs) { if (ms >= seg.ms) s = seg; else break; }
    return s.from + (ms - s.ms) * s.bpm * K.RES_DEFAULT / 60000;
  };
  TimeAxis.prototype.bpmAt = function (tick) { return this.segAt(tick).bpm; };
  K.TimeAxis = TimeAxis;

  /* ---- 工程工厂 ---- */
  function makeNote(pos, dur, tone, lyric) {
    const p = K.PORTAMENTO, v = K.VIBRATO;
    return {
      position: pos, duration: dur, tone, lyric: lyric || K.DEFAULT_LYRIC,
      pitch: {
        snapFirst: true,
        data: [{ X: p.start, Y: 0, shape: 'io' }, { X: p.start + p.length, Y: 0, shape: 'io' }]
      },
      vibrato: Object.assign({}, v),
      phonemeExpressions: [],
      phonemeOverrides: []
    };
  }
  K.makeNote = makeNote;

  // 把内核里的 note.pitch（时间以 ms 计）应用到钢琴卷帘的显示/编辑
  K.notePitchPoints = function (note, axisMs) {
    const pts = (note.pitch && note.pitch.data) || [];
    return pts.slice().sort((a, b) => a.X - b.X);
  };
  K.sampleNotePitch = function (note, relMs) {
    const pts = K.notePitchPoints(note);
    if (!pts.length) return 0;
    if (relMs <= pts[0].X) return pts[0].Y;
    if (relMs >= pts[pts.length - 1].X) return pts[pts.length - 1].Y;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      if (relMs >= a.X && relMs <= b.X) {
        const t = (relMs - a.X) / Math.max(1e-6, b.X - a.X);
        let f;
        if (a.shape === 'io') f = 0.5 - 0.5 * Math.cos(Math.PI * t);
        else if (a.shape === 'i') f = 1 - Math.cos(t * Math.PI / 2);
        else if (a.shape === 'o') f = Math.sin(t * Math.PI / 2);
        else f = t;
        return a.Y + (b.Y - a.Y) * f;
      }
    }
    return 0;
  };

  K.partsView = partsView;
  K.newProject = function () {
    return K.partsView({
      name: 'New Project', comment: '', outputDir: 'Vocal', cacheDir: 'UCache',
      ustxVersion: K.USTX_VERSION, resolution: K.RES_DEFAULT,
      expressions: JSON.parse(JSON.stringify(EXPS)),
      expSelectors: EXP_SELECTORS.slice(),
      expPrimary: 0, expSecondary: 1, key: 0,
      timeSignatures: [{ barPosition: 0, beatPerBar: 4, beatUnit: 4 }],
      tempos: [{ position: 0, bpm: 120 }],
      tracks: [{
        singer: '', phonemizer: 'JapaneseVCV', RendererSettings: { renderer: 'CLASSIC', resampler: 'worldline', wavtool: 'worldline' },
        TrackName: 'Track1', TrackColor: 'Blue', Mute: false, Solo: false, Volume: 0, Pan: 0,
        TrackExpressions: [], VoiceColorNames: ['']
      }],
      voiceParts: []
    });
  };

  K.newTrack = function (n) {
    const names = Object.keys(K.TRACK_COLORS);
    return {
      singer: '', phonemizer: 'JapaneseVCV', RendererSettings: { renderer: 'CLASSIC', resampler: 'worldline', wavtool: 'worldline' },
      TrackName: 'Track' + n, TrackColor: names[(n - 1) % names.length] || 'Blue',
      Mute: false, Solo: false, Volume: 0, Pan: 0, TrackExpressions: [], VoiceColorNames: ['']
    };
  };
  K.newPart = function (name, trackNo, position, duration) {
    return {
      name: name || 'New Part', comment: '', trackNo, position, duration,
      notes: [], curves: []
    };
  };

  /* ---- 载入：补齐缺省字段 ---- */
  function normalizeProject(p) {
    p = p || {};
    p.expressions = p.expressions || JSON.parse(JSON.stringify(EXPS));
    for (const k in EXPS) if (!p.expressions[k]) p.expressions[k] = JSON.parse(JSON.stringify(EXPS[k]));
    p.expSelectors = p.expSelectors && p.expSelectors.length ? p.expSelectors : EXP_SELECTORS.slice();
    p.timeSignatures = p.timeSignatures && p.timeSignatures.length ? p.timeSignatures : [{ barPosition: 0, beatPerBar: 4, beatUnit: 4 }];
    p.tempos = p.tempos && p.tempos.length ? p.tempos : [{ position: 0, bpm: 120 }];
    p.tracks = (p.tracks || []).map(t => {
      t.RendererSettings = t.RendererSettings || {};
      t.TrackExpressions = t.TrackExpressions || [];
      t.VoiceColorNames = t.VoiceColorNames || [''];
      if (typeof t.Volume !== 'number') t.Volume = 0;
      if (typeof t.Pan !== 'number') t.Pan = 0;
      return t;
    });
    // 旧版网页默认给每个音符写了 length=75 的颤音（原版默认 length=0）；老工程迁移一次
    const migVib = !p._vibFixed;
    p.voiceParts = (p.voiceParts || []).map(part => {
      part.notes = (part.notes || []).map(n => {
        n = Object.assign({}, n);
        n.pitch = n.pitch || {};
        if (!Array.isArray(n.pitch.data) || !n.pitch.data.length) {
          const pp = K.PORTAMENTO;
          n.pitch = { snapFirst: true, data: [{ X: pp.start, Y: 0, shape: 'io' }, { X: pp.start + pp.length, Y: 0, shape: 'io' }] };
        }
        n.pitch.data = n.pitch.data.map(d => ({ X: d.X ?? 0, Y: d.Y ?? 0, shape: d.shape ?? 'io' }));
        // 旧版网页给新音符写的默认点 (-40..40, 0) 会伸进上一个音符尾部；迁移到音符内 0..80
        if (n.pitch.data.length === 2 && n.pitch.data[0].X === -40 && n.pitch.data[1].X === 40
          && !n.pitch.data[0].Y && !n.pitch.data[1].Y) {
          n.pitch.data[0].X = 0; n.pitch.data[1].X = 80;
        }
        n.vibrato = Object.assign({}, K.VIBRATO, n.vibrato || {});
        if (migVib && n.vibrato.length === 75 && n.vibrato.period === 175 && n.vibrato.depth === 25
          && n.vibrato.in === 10 && n.vibrato.out === 10 && !n.vibrato.shift && !n.vibrato.drift && !n.vibrato.volLink) {
          n.vibrato.length = 0;
        }
        n.phonemeExpressions = n.phonemeExpressions || [];
        n.phonemeOverrides = n.phonemeOverrides || [];
        return n;
      }).sort((a, b) => a.position - b.position);
      part.curves = part.curves || [];
      return part;
    });
    if (!p.voiceParts.length) {
      const t = p.tracks[0] || null;
      if (t) p.voiceParts.push(K.newPart('New Part', 0, 0, 4 * (p.timeSignatures[0].beatPerBar) * K.RES_DEFAULT));
    }
    if (!p.tracks.length) p.tracks.push(K.newTrack(1));
    p._vibFixed = true;
    // 轨道号补齐
    p.voiceParts.forEach(pt => { pt.trackNo = Math.min(Math.max(0, pt.trackNo | 0), p.tracks.length - 1); });
    return partsView(p);
  }
  // 兼容：内核用 parts（合并了分片轨道号），这里同样暴露 parts 便于界面读写
  function partsView(p) {
    if (g.__debugPV) console.log('PV', p && Object.keys(p).join(','), p && p.voiceParts && p.voiceParts.length);
    if (p) Object.defineProperty(p, 'parts', {
      configurable: true,
      get() { return p.voiceParts; }
    });
    return p;
  }
  K.normalizeProject = p => normalizeProject(p);

  /* ---- 序列化：键顺序尽量贴近 YamlDotNet 的输出 ---- */
  function serializeProject(p) {
    const out = {
      name: p.name, comment: p.comment || '', outputDir: p.outputDir || 'Vocal', cacheDir: p.cacheDir || 'UCache',
      _vibFixed: true,
      ustxVersion: K.USTX_VERSION, resolution: p.resolution || K.RES_DEFAULT,
      expressions: {}, expSelectors: p.expSelectors.slice(), expPrimary: p.expPrimary, expSecondary: p.expSecondary,
      key: p.key | 0,
      timeSignatures: p.timeSignatures.map(t => ({ barPosition: t.barPosition, beatPerBar: t.beatPerBar, beatUnit: t.beatUnit })),
      tempos: p.tempos.map(t => ({ position: t.position, bpm: t.bpm })),
      tracks: p.tracks.map(t => {
        const o = {
          singer: t.singer || '',
          phonemizer: t.phonemizer || 'JapaneseVCV',
          RendererSettings: {
            renderer: t.RendererSettings.renderer || 'CLASSIC',
            resampler: t.RendererSettings.resampler || 'worldline',
            wavtool: t.RendererSettings.wavtool || 'worldline'
          },
          TrackName: t.TrackName, TrackColor: t.TrackColor
        };
        if (t.Mute) o.Mute = true;
        if (t.Solo) o.Solo = true;
        if (t.Volume) o.Volume = t.Volume;
        if (t.Pan) o.Pan = t.Pan;
        if (t.TrackExpressions && t.TrackExpressions.length) o.TrackExpressions = t.TrackExpressions;
        if (t.VoiceColorNames && t.VoiceColorNames.length > 1) o.VoiceColorNames = t.VoiceColorNames;
        return o;
      }),
      voiceParts: p.voiceParts.map(part => ({
        name: part.name, comment: part.comment || '', trackNo: part.trackNo, position: part.position, duration: part.duration,
        notes: part.notes.map(n => {
          const o = { position: n.position, duration: n.duration, tone: n.tone, lyric: n.lyric };
          o.pitch = { data: n.pitch.data.map(d => ({ X: round4(d.X), Y: round4(d.Y), shape: d.shape })), snapFirst: !!n.pitch.snapFirst };
          o.vibrato = {
            length: n.vibrato.length, period: n.vibrato.period, depth: n.vibrato.depth,
            'in': n.vibrato.in, out: n.vibrato.out, shift: n.vibrato.shift, drift: n.vibrato.drift, volLink: n.vibrato.volLink
          };
          if (n.phonemeExpressions && n.phonemeExpressions.length) {
            o.phonemeExpressions = n.phonemeExpressions.map(e => ({ index: e.index, abbr: e.abbr, value: e.value }));
          }
          if (n.phonemeOverrides && n.phonemeOverrides.length) {
            o.phonemeOverrides = n.phonemeOverrides.map(e => ({ index: e.index, remapped: e.remapped, phoneme: e.phoneme }));
          }
          return o;
        }),
        curves: (part.curves || []).map(c => ({ xs: c.xs, ys: c.ys, abbr: c.abbr }))
      }))
    };
    // 注意：expressions 不写入，由内核加载时 AddDefaultExpressions 补齐（与内核一致）
    return out;
  }
  function round4(v) { return Math.round(v * 10000) / 10000; }
  K.serializeProject = serializeProject;

  K.toYaml = function (p) { return g.jsyaml ? g.jsyaml.dump(serializeProject(p), { lineWidth: -1, noRefs: true }) : ''; };
  K.fromYaml = function (text) {
    const raw = g.jsyaml.load(text);
    return normalizeProject(raw || {});
  };

  /* ---- 便捷访问 ---- */
  K.partsOfTrack = (p, trackNo) => p.voiceParts.filter(pt => pt.trackNo === trackNo);
  K.timeAxis = p => new TimeAxis(p.tempos);
  K.barTicks = (p, bar) => {
    let tick = 0;
    const sigs = (p.timeSignatures || []).slice().sort((a, b) => a.barPosition - b.barPosition);
    let cur = sigs[0] || { barPosition: 0, beatPerBar: 4, beatUnit: 4 };
    let barIdx = 0;
    while (barIdx < bar) {
      const nextSig = sigs.find(s2 => s2.barPosition > barIdx && s2.barPosition <= bar);
      const endBar = nextSig ? nextSig.barPosition : bar;
      const perBar = Math.round(K.RES_DEFAULT * 4 * cur.beatPerBar / cur.beatUnit);
      tick += (endBar - barIdx) * perBar;
      barIdx = endBar;
      if (nextSig) cur = nextSig;
      else break;
    }
    const perBar = Math.round(K.RES_DEFAULT * 4 * cur.beatPerBar / cur.beatUnit);
    return tick + (bar - barIdx) * perBar;
  };
  K.barLengthTicks = (p, bar) => {
    const sigs = (p.timeSignatures || []).slice().sort((a, b) => a.barPosition - b.barPosition);
    let cur = sigs[0] || { barPosition: 0, beatPerBar: 4, beatUnit: 4 };
    for (const s2 of sigs) if (s2.barPosition <= bar) cur = s2;
    return Math.round(K.RES_DEFAULT * 4 * cur.beatPerBar / cur.beatUnit);
  };
  K.expDesc = (p, abbr) => p.expressions[abbr] || EXPS[abbr];
  K.trackColorHex = name => K.TRACK_COLORS[name] || 'transparent';
  K.endTick = p => p.voiceParts.reduce((m, pt) => Math.max(m, pt.position + pt.duration, ...pt.notes.map(n => pt.position + n.position + n.duration)), 0);
  K.partEndTick = pt => Math.max(pt.position + pt.duration, ...pt.notes.map(n => pt.position + n.position + n.duration));
})(typeof window !== 'undefined' ? window : globalThis);
