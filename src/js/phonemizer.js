/* =========================================================================
   模块 2：UTO 解析与日本语 VCV 音素化
   对应内核：VoicebankLoader.ParseOtoSet（oto.ini 数值语义）、
   DiffSingerJapanese / UTAU 日语音素器（元音、拗音、拨音、促音、VCV 连音）
   ========================================================================= */
(function (g) {
  'use strict';
  const K = g.OU || (g.OU = {});

  /* ---------------- 文字工具 ---------------- */
  const hiraToKana = s => s.replace(/[\u3041-\u3096]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x60));
  const kataToHira = s => s.replace(/[\u30A1-\u30F6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
  K.hiraToKana = hiraToKana;
  K.kataToHira = kataToHira;

  // 歌词 → かな（平假名）与是否促音
  const NUMBER_KANA = {
    '0': 'ゼロ', '1': 'いち', '2': 'に', '3': 'さん', '4': 'よん', '5': 'ご',
    '6': 'ろく', '7': 'なな', '8': 'はち', '9': 'きゅう'
  };
  function lyricToKana(lyric) {
    let s = (lyric || '').trim();
    if (!s) return null;
    if (s === '-') return { rest: true, kana: '' };
    // 罗马字歌词：能整体解析成假名就按假名走（ka → か），否则当拉丁词处理
    if (/^[A-Za-z]+$/.test(s)) {
      const rk = romajiToKana(s);
      if (rk) return { kana: rk };
      return { latin: s.toLowerCase() };
    }
    if (/^[0-9]$/.test(s)) s = NUMBER_KANA[s];
    s = hiraToKana(s);
    // 长音标记：ー 在日语中变成前一元音
    let out = '';
    let prevVowel = '';
    for (const ch of kataToHira(s)) {
      if (ch === 'ー') { out += prevVowel || 'ー'; continue; }
      const v = VOWEL_OF[ch];
      if (v) prevVowel = v;
      out += ch;
    }
    return { kana: out };
  }
  K.lyricToKana = lyricToKana;

  const VOWELS = 'aiueon';
  const VOWEL_OF = {
    あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o', ん: 'n',
    か: 'a', き: 'i', く: 'u', け: 'e', こ: 'o', が: 'a', ぎ: 'i', ぐ: 'u', げ: 'e', ご: 'o',
    さ: 'a', し: 'i', す: 'u', せ: 'e', そ: 'o', ざ: 'a', じ: 'i', ず: 'u', ぜ: 'e', ぞ: 'o',
    た: 'a', ち: 'i', つ: 'u', て: 'e', と: 'o', だ: 'a', ぢ: 'i', づ: 'u', で: 'e', ど: 'o',
    な: 'a', に: 'i', ぬ: 'u', ね: 'e', の: 'o',
    は: 'a', ひ: 'i', ふ: 'u', へ: 'e', ほ: 'o', ば: 'a', び: 'i', ぶ: 'u', べ: 'e', ぼ: 'o',
    ぱ: 'a', ぴ: 'i', ぷ: 'u', ぺ: 'e', ぽ: 'o',
    ま: 'a', み: 'i', む: 'u', め: 'e', も: 'o',
    や: 'a', ゆ: 'u', よ: 'o', ら: 'a', り: 'i', る: 'u', れ: 'e', ろ: 'o',
    わ: 'a', を: 'o', ゔ: 'u', ゐ: 'i', ゑ: 'e',
    ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o',
    ゃ: 'a', ゅ: 'u', ょ: 'o', ゎ: 'a', ゕ: 'a', ゖ: 'e'
  };
  K.VOWEL_OF = VOWEL_OF;

  const SMALL = 'ゃゅょぁぃぅぇぉゎ';
  const YOON_BASE = 'きぎしじちぢにひびぴみり'.split('');
  const YOON_TABLE = {
    き: 'きゃきゅきょ', ぎ: 'ぎゃぎゅぎょ', し: 'しゃしゅしょ', じ: 'じゃじゅじょ',
    ち: 'ちゃちゅちょ', ぢ: 'ぢゃぢゅぢょ', に: 'にゃにゅにょ', ひ: 'ひゃひゅひょ',
    び: 'びゃびゅびょ', ぴ: 'ぴゃぴゅぴょ', み: 'みゃみゅみょ', り: 'りゃりゅりょ'
  };

  /* ---------------- 罗马字 ⇄ 假名（支持用罗马字打歌词） ---------------- */
  // 假名 → 罗马字（单音节）
  const KANA_ROMAJI = {
    あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o', ん: 'n',
    か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko', が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go',
    さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so', ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo',
    た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to', だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do',
    な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no',
    は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho', ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo',
    ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po',
    ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo',
    や: 'ya', ゆ: 'yu', よ: 'yo', ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro',
    わ: 'wa', を: 'o', ゔ: 'vu', ゐ: 'wi', ゑ: 'we',
    ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o',
    ゃ: 'ya', ゅ: 'yu', ょ: 'yo', ゎ: 'wa'
  };
  // 拗音 → 罗马字
  const YOON_ROMAJI = {
    きゃ: 'kya', きゅ: 'kyu', きょ: 'kyo', ぎゃ: 'gya', ぎゅ: 'gyu', ぎょ: 'gyo',
    しゃ: 'sha', しゅ: 'shu', しょ: 'sho', じゃ: 'ja', じゅ: 'ju', じょ: 'jo',
    ちゃ: 'cha', ちゅ: 'chu', ちょ: 'cho', ぢゃ: 'dya', ぢゅ: 'dyu', ぢょ: 'dyo',
    にゃ: 'nya', にゅ: 'nyu', にょ: 'nyo', ひゃ: 'hya', ひゅ: 'hyu', ひょ: 'hyo',
    びゃ: 'bya', びゅ: 'byu', びょ: 'byo', ぴゃ: 'pya', ぴゅ: 'pyu', ぴょ: 'pyo',
    みゃ: 'mya', みゅ: 'myu', みょ: 'myo', りゃ: 'rya', りゅ: 'ryu', りょ: 'ryo'
  };
  // 罗马字 → 假名（含常见别名拼写）
  const ROMAJI_TO_KANA = {};
  (function () {
    const add = (rom, kana) => { if (!ROMAJI_TO_KANA[rom]) ROMAJI_TO_KANA[rom] = kana; };
    Object.keys(KANA_ROMAJI).forEach(k => add(KANA_ROMAJI[k], k));
    Object.keys(YOON_ROMAJI).forEach(k => add(YOON_ROMAJI[k], k));
    // 常见别名拼写
    [['si', 'し'], ['shi', 'し'], ['ti', 'ち'], ['chi', 'ち'], ['tu', 'つ'], ['tsu', 'つ'],
     ['hu', 'ふ'], ['fu', 'ふ'], ['zi', 'じ'], ['ji', 'じ'], ['di', 'ぢ'], ['du', 'づ'],
     ['zi', 'じ'], ['sya', 'しゃ'], ['syu', 'しゅ'], ['syo', 'しょ'],
     ['zya', 'じゃ'], ['zyu', 'じゅ'], ['zyo', 'じょ'], ['tya', 'ちゃ'], ['tyu', 'ちゅ'], ['tyo', 'ちょ'],
     ['dya', 'ぢゃ'], ['dyu', 'ぢゅ'], ['dyo', 'ぢょ'], ['jya', 'じゃ'], ['jyu', 'じゅ'], ['jyo', 'じょ'],
     ['fa', 'ふぁ'], ['fi', 'ふぃ'], ['fe', 'ふぇ'], ['fo', 'ふぉ'], ['she', 'しぇ'], ['je', 'じぇ'], ['che', 'ちぇ'],
     ['wi', 'うぃ'], ['we', 'うぇ'], ['wo', 'うぉ'], ['va', 'ゔぁ'], ['vi', 'ゔぃ'], ['vu', 'ゔ'], ['ve', 'ゔぇ'], ['vo', 'ゔぉ']
    ].forEach(([r, k]) => add(r, k));
  })();
  const ROMAJI_KEYS = Object.keys(ROMAJI_TO_KANA).sort((a, b) => b.length - a.length);

  /** 罗马字 → 假名；整串无法解析时返回 null */
  function romajiToKana(text) {
    const s = String(text || '').toLowerCase();
    if (!s || !/^[a-z\-']+$/.test(s)) return null;
    const out = [];
    let i = 0;
    while (i < s.length) {
      const rest = s.slice(i);
      // 促音：双写辅音（nn 视作 ん）
      if (rest.length > 1 && rest[0] === rest[1] && /[bcdfghjklmpqrstvwxyz]/.test(rest[0]) && rest[0] !== 'n') {
        out.push('っ'); i += 1; continue;
      }
      // 拨音：n 后接非元音且不是 y（nya 等由后面的音拍匹配）
      if (rest[0] === 'n' && !/^(?:n|ny)/.test(rest) && !/^n[aiueo]/.test(rest)) {
        out.push('ん'); i += 1; continue;
      }
      if (rest.startsWith('nn')) { out.push('ん'); i += 2; continue; }
      let hit = null;
      for (const k of ROMAJI_KEYS) {
        if (rest.startsWith(k)) { hit = k; break; }
      }
      if (!hit) return null;
      out.push(ROMAJI_TO_KANA[hit]);
      i += hit.length;
    }
    return out.join('');
  }
  K.romajiToKana = romajiToKana;

  /** 假名 → 罗马字（拗音、单音节）；不支持返回 null */
  function kanaToRomaji(kana) {
    if (KANA_ROMAJI[kana]) return KANA_ROMAJI[kana];
    if (YOON_ROMAJI[kana]) return YOON_ROMAJI[kana];
    return null;
  }
  K.kanaToRomaji = kanaToRomaji;


  /* ---------------- oto.ini 解析（与内核一致） ---------------- */
  function parseOto(text) {
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
    const otos = [];
    for (let lineNo = 0; lineNo < lines.length; lineNo++) {
      const line = lines[lineNo].trim();
      if (!line) continue;
      const eq = line.indexOf('=');
      if (eq < 0) continue;
      const wav = line.slice(0, eq).trim();
      const parts = line.slice(eq + 1).split(',');
      const num = i => {
        const s = (parts[i] ?? '').trim();
        if (s === '') return 0;
        const v = Number(s);
        return isNaN(v) ? null : v;
      };
      const offset = num(1), consonant = num(2), cutoff = num(3), preutter = num(4), overlap = num(5);
      if ([offset, consonant, cutoff, preutter, overlap].some(v => v === null)) continue;
      const alias = (parts[0] || '').trim() || wav.replace(/\.[^.]+$/, '');
      otos.push({ wav, alias, offset, consonant, cutoff, preutter, overlap, lineNo });
    }
    return otos;
  }
  K.parseOto = parseOto;
  // 内核：别名为空的用去掉扩展名的文件名；同时按文件名补充别名
  function otoIndex(otos) {
    const map = new Map();
    const byFilename = new Map();
    for (const o of otos) {
      const key = normalizeAlias(o.alias);
      if (!map.has(key)) map.set(key, o);
      const fn = normalizeAlias(o.wav.replace(/\.[^.]+$/, ''));
      if (!byFilename.has(fn)) byFilename.set(fn, o);
    }
    return {
      get(alias) {
        const key = normalizeAlias(alias);
        return map.get(key) || byFilename.get(key) || null;
      },
      has(alias) { return !!this.get(alias); },
      list: otos
    };
  }
  function normalizeAlias(a) {
    let s = (a || '').trim();
    // 别名里可能带参数（如 "a,B0,,,100"），去掉逗号后的参数
    const c = s.indexOf(',');
    if (c >= 0) s = s.slice(0, c);
    return s;
  }
  K.normalizeAlias = normalizeAlias;
  K.otoIndex = otoIndex;

  /* ---------------- 音素化：歌词 → 音素序列 ---------------- */
  // 返回 { phonemes: [{symbol, start(0..1 相对起点), len(0..1)}], error }
  function splitKana(kana) {
    const units = [];
    for (let i = 0; i < kana.length; i++) {
      const ch = kana[i];
      const nx = kana[i + 1];
      if (ch === 'っ') { units.push({ type: 'sokuon', syl: 'っ' }); continue; }
      if (ch === 'ん') { units.push({ type: 'n', syl: 'ん' }); continue; }
      if (VOWEL_OF[ch] && nx && SMALL.includes(nx) && YOON_BASE.includes(ch)) {
        units.push({ type: 'yoon', syl: ch + nx, vowel: VOWEL_OF[nx] });
        i++;
        continue;
      }
      if (VOWEL_OF[ch]) { units.push({ type: 'normal', syl: ch, vowel: VOWEL_OF[ch] }); continue; }
      units.push({ type: 'unknown', syl: ch });
    }
    return units;
  }
  K.splitKana = splitKana;
  // 歌词 → 用于拼接的前后文信息（元音 / 假名）
  K.kanaVowel = function (lyric) {
    const l = lyricToKana(lyric);
    if (!l || !l.kana) return 'a';
    const units = splitKana(l.kana);
    for (let i = units.length - 1; i >= 0; i--) if (units[i].vowel) return units[i].vowel;
    return 'a';
  };
  K.lyricSyllable = function (lyric) {
    const l = lyricToKana(lyric);
    if (!l || !l.kana) return null;
    const units = splitKana(l.kana);
    return units.length ? units[units.length - 1].syl : null;
  };

  function phonemeStretch(syl) {
    // 与 UTAU 一致：元音后的辅音固定长度比例（CONSONANT 由 oto 决定，这里按 0.35 截取）
    return syl.length >= 2 ? 0.35 : 0;
  }

  /**
   * 为一段歌词生成音素（相对音符的 start/len，0..1）。
   * @param {string} lyric
   * @param {object|null} prev  前一个音的文字信息
   * @param {boolean} first     是否是分片第一个音
   * @param {object} ctx { bank }
   */
  function phonemize(lyric, prev, first, ctx) {
    // 歌词本身就是带空格的 oto 别名（如 "a か"、"- あ"）时直接使用，不再拆分
    const raw = String(lyric || '').trim();
    if (/\s/.test(raw) && ctx && ctx.bank && ctx.bank.includes(normalizeAlias(raw))) {
      const syl = raw.split(/\s+/).pop();
      const k = lyricToKana(syl);
      const us = k && k.kana ? splitKana(k.kana) : [];
      const last = us[us.length - 1];
      const vowel = (last && last.vowel) || 'a';
      return { phonemes: [{ symbol: raw, start: 0, len: 1, vowel }], vowel, syllable: (last && last.syl) || syl };
    }
    const l = lyricToKana(lyric);
    if (!l) return { phonemes: [] };
    if (l.rest) return { phonemes: [] };
    if (l.latin) {
      const v = VOWEL_OFISH(l.latin) || (prev && prev.vowel) || 'a';
      return { phonemes: [{ symbol: l.latin, start: 0, len: 1, vowel: v }], vowel: v, latin: true };
    }
    const units = splitKana(l.kana);
    if (!units.length) return { phonemes: [] };
    const out = [];
    let prevSyl = first || !prev ? null : prev.syllable;
    let prevVowel = prev ? prev.vowel : null;
    let pendingSokuon = false;
    const bank = ctx && ctx.bank;
    const hasSym = sym => {
      if (!bank) return true;
      return bank.includes(normalizeAlias(sym));
    };
    for (let ui = 0; ui < units.length; ui++) {
      const u = units[ui];
      if (u.type === 'sokuon') { pendingSokuon = true; continue; }
      if (u.type === 'unknown') {
        out.push({ symbol: u.syl, start: 0, len: 1, vowel: prevVowel || 'a', missing: true });
        prevSyl = u.syl; prevVowel = VOWEL_OF[u.syl] || prevVowel; pendingSokuon = false;
        continue;
      }
      const v = u.vowel;
      const firstInNote = ui === 0;
      // 布局：促音 → (VCV 连音 或 CV) → (元音或 n)
      const plan = [];
      if (pendingSokuon) plan.push({ kind: 'sokuon' });
      const wantVCV = (firstInNote && prevSyl) || (!firstInNote);
      const prevV = firstInNote ? prevVowel : (prevVowel || 'a');
      const pv = prevV || 'a';
      const romaji = kanaToRomaji(u.syl);
      let placed = false;
      if (wantVCV) {
        // VCV：优先带空格的 "a か"，兼容无空格写法
        for (const a of [pv + ' ' + u.syl, pv + u.syl]) {
          if (hasSym(a)) { plan.push({ kind: 'vcv', sym: a }); placed = true; break; }
        }
      } else if (firstInNote) {
        // 分片第一个音：银行有 "- か" 时用 VCV 头
        for (const a of ['- ' + u.syl, '-' + u.syl]) {
          if (hasSym(a)) { plan.push({ kind: 'vcv', sym: a }); placed = true; break; }
        }
      }
      if (!placed) {
        if (u.type === 'n' && (hasSym('ん') || hasSym('n'))) {
          plan.push({ kind: 'cv', sym: hasSym('ん') ? 'ん' : 'n' });
        } else if (hasSym(u.syl)) {
          plan.push({ kind: 'cv', sym: u.syl });
        } else if (romaji && hasSym(romaji)) {
          // 只有罗马字别名的声库（ka / sha 等）
          plan.push({ kind: 'cv', sym: romaji });
        } else if (u.syl.length > 1) {
          plan.push({ kind: 'cons', sym: u.syl[0] });
          plan.push({ kind: 'vowel', sym: v });
        } else if (hasSym(v)) {
          plan.push({ kind: 'vowel', sym: v });
        } else {
          plan.push({ kind: 'cv', sym: u.syl, missing: true });
        }
      }
      const K0 = plan.length;
      let slot = 0, acc = 0;
      const weights = plan.map(p => p.kind === 'vowel' || p.kind === 'cv' ? 2 : 1);
      const total = weights.reduce((a, b) => a + b, 0);
      plan.forEach((p, i) => {
        const len = weights[i] / total;
        out.push({ symbol: p.sym || (p.kind === 'sokuon' ? 'cl' : ''), start: acc, len, vowel: v, kind: p.kind, missing: p.sym ? !hasSym(p.sym) : false });
        acc += len;
      });
      prevSyl = u.syl; prevVowel = v; pendingSokuon = false;
    }
    return { phonemes: out.filter(p => p.symbol), vowel: prevVowel, syllable: prevSyl };
  }
  function VOWEL_OFISH(s) {
    const m = { a: 1, i: 1, u: 1, e: 1, o: 1 };
    for (const ch of s) if (m[ch]) return ch;
    return null;
  }
  K.phonemize = phonemize;

  function checkPhoneme(ctx, sym) {
    const bank = ctx.bank;
    if (!bank) return sym.length > 0;
    // 中音区（C4）命中即认为音库有这个音
    return bank.hasAlias(sym, 60) || bank.hasAlias(sym, 48) || bank.hasAlias(sym, 72);
  }
  function aiconfigLookup(aiconfig, prevSym, syl) { return null; }

  /* ---------------- 音库别名 → oto 查找（含音区） ---------------- */
  // bank: { otos: [{ alias, pitch(可选), ... }], index }
  K.makeBankLookup = function (bank) {
    const byAlias = new Map();
    for (const o of bank.otos) {
      const key = normalizeAlias(o.alias);
      if (!byAlias.has(key)) byAlias.set(key, []);
      byAlias.get(key).push(o);
    }
    function toneOf(aliasOrWav) {
      const m = /([A-G]#?b?)(-?\d)/.exec(aliasOrWav);
      if (!m) return null;
      const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1][0]];
      const acc = m[1][1] === '#' ? 1 : m[1][1] === 'b' ? -1 : 0;
      return (parseInt(m[2], 10) + 1) * 12 + base + acc;
    }
    for (const arr of byAlias.values()) {
      arr.forEach(o => { if (o.tone == null) o.tone = toneOf(o.wav) ?? toneOf(o.alias); });
    }
    return {
      byAlias,
      hasAlias(alias, tone) { return !!this.find(alias, tone); },
      find(alias, tone) {
        let arr = byAlias.get(normalizeAlias(alias));
        if (!arr) {
          // 去掉音高后缀再找一次（"a_う" 等）
          const base = normalizeAlias(alias).replace(/[_-](?:[A-G]#?b?-?\d|[0-9])$/, '');
          arr = byAlias.get(base);
        }
        if (!arr || !arr.length) return null;
        const withTone = arr.filter(o => o.tone != null);
        if (!withTone.length) return arr[0];
        withTone.sort((a, b) => Math.abs(a.tone - tone) - Math.abs(b.tone - tone));
        return withTone[0];
      }
    };
  };
})(typeof window !== 'undefined' ? window : globalThis);
