/* =========================================================================
   模块 6：数据适配层
   让界面用一套统一的快捷字段（start/duration/pitch 曲线、exp 曲线）读写，
   底层始终是 OpenUtau 的真实 USTX 结构。
   ========================================================================= */
(function (g) {
  'use strict';
  const K = g.OU || (g.OU = {});
  const RES = 480;

  const A = {
    /* ---------- 轨道 ---------- */
    trackName: t => t.TrackName || 'Track',
    trackColor: t => K.trackColorHex(t.TrackColor),
    trackColorName: t => t.TrackColor,
    muted: t => !!t.Mute,
    singerId: t => t.singer || '',
    setTrackName(t, v) { t.TrackName = v; },
    setTrackColor(t, name) { t.TrackColor = name; },
    setMuted(t, v) { t.Mute = !!v; },
    setSinger(t, id) { t.singer = id || ''; },

    /* ---------- 分片 ---------- */
    partsOf: (p, trackNo) => p.parts.filter(pt => pt.trackNo === trackNo),
    partEnd: pt => K.partEndTick(pt),
    addPart(p, trackNo, position, duration) {
      const pt = K.newPart('New Part', trackNo, position, duration);
      p.parts.push(pt); A.sortParts(p);
      return pt;
    },
    addNote(pt, position, tone, duration, lyric) {
      const n = K.makeNote(position, duration, tone, lyric || K.DEFAULT_LYRIC);
      pt.notes.push(n);
      pt.notes.sort((a, b) => a.position - b.position);
      A.extendPart(pt);
      return n;
    },
    removeNote(pt, n) {
      const i = pt.notes.indexOf(n);
      if (i >= 0) pt.notes.splice(i, 1);
    },
    sortParts(p) { p.parts.sort((a, b) => (a.trackNo - b.trackNo) || (a.position - b.position)); },
    extendPart(pt) {
      const end = pt.notes.reduce((m, n) => Math.max(m, n.position + n.duration), 0);
      if (end > pt.duration) pt.duration = end;
    },
    trackOf(p, pt) { return p.tracks[pt.trackNo]; },

    /* ---------- 时间 ---------- */
    axis: p => K.timeAxis(p),
    tickToMs(p, tick) { return K.timeAxis(p).tickToMs(tick); },
    msToTick(p, ms) { return K.timeAxis(p).msToTick(ms); },
    barTicks: (p, bar) => K.barTicks(p, bar),

    /* ---------- 表情 ---------- */
    expMethod(desc) {
      if (!desc) return 'num';
      if (desc.type === 2) return 'curve';
      if (desc.type === 1) return 'option';
      return 'num';
    },
    /** 返回 tone（音符绝对 tick）处该表情的值 */
    expValueAt(p, pt, n, abbr, tick) {
      const desc = K.expDesc(p, abbr);
      if (!desc) return 0;
      const abs = Math.round((tick - (pt.position + n.position)));
      if (desc.type === 2) {
        const curve = pt.curves.find(c => c.abbr === abbr);
        if (!curve || !curve.xs || !curve.xs.length) return desc.defaultValue;
        const xs = curve.xs, ys = curve.ys;
        let lo = 0, hi = xs.length - 1;
        if (abs <= xs[0]) return ys[0];
        if (abs >= xs[hi]) return ys[hi];
        while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (xs[mid] <= abs) lo = mid; else hi = mid; }
        const t = (abs - xs[lo]) / Math.max(1e-6, xs[hi] - xs[lo]);
        return Math.round(ys[lo] + (ys[hi] - ys[lo]) * t);
      }
      const exps = n.phonemeExpressions || [];
      const e = exps.find(x => x.abbr === abbr && (x.index == null || x.index === 0));
      return e ? e.value : desc.defaultValue;
    },
    expValueOf: (p, n, abbr) => {
      const desc = K.expDesc(p, abbr);
      const e = (n.phonemeExpressions || []).find(x => x.abbr === abbr && (x.index == null || x.index === 0));
      return e ? e.value : (desc ? desc.defaultValue : 0);
    },
    setExp(p, n, abbr, value) {
      const desc = K.expDesc(p, abbr);
      if (!desc) return;
      let exps = n.phonemeExpressions || (n.phonemeExpressions = []);
      const v = Math.max(desc.min, Math.min(desc.max, value));
      const e = exps.find(x => x.abbr === abbr && (x.index == null));
      if (e) e.value = v;
      else exps.push({ index: null, abbr, value: v });
    },
    curveAt(pt, abbr) {
      return pt.curves.find(c => c.abbr === abbr) || null;
    },
    setCurveValue(pt, abbr, tick, value) {
      let c = A.curveAt(pt, abbr);
      if (!c) { c = { abbr, xs: [], ys: [] }; pt.curves.push(c); }
      const x = Math.round(tick);
      const y = Math.round(value);
      let i = c.xs.findIndex(v => v >= x);
      if (i >= 0 && c.xs[i] === x) { c.ys[i] = y; return; }
      if (i < 0) i = c.xs.length;
      c.xs.splice(i, 0, x); c.ys.splice(i, 0, y);
    },

    /* ---------- 画家用：分片内音高线（归一化） ---------- */
    /** 得到分片内相对 tick → 半音偏移（相对目标音符音高） */
    pitchAtTick(pt, n, relTick) {
      const relMs = 60000 / (K.RES_DEFAULT * 120) * relTick; // 粗略：导出时由调用方换算
      return K.sampleNotePitch(n, relMs) / 10;
    }
  };
  K.A = A;
})(typeof window !== 'undefined' ? window : globalThis);
