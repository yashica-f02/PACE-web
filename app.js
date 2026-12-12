/* PACE Web — Offline-capable Adaptive Voice Dictation (Vanilla JS) */
(() => {
  "use strict";

  const STORAGE_KEY = "pace_web_state_v1";

  const SENTENCE_END_CHARS = new Set([".", "!", "?", "।"]);
  const CLAUSE_PAUSE_CHARS = new Set([",", ";", ":", "—", "–"]);
  const NON_BREAKING_ABBREVS = new Set(["mr.", "mrs.", "ms.", "dr.", "prof.", "sr.", "jr."]);
  const TRAILING_WRAPPERS = "\"'”’)]}»";
  const LEADING_WRAPPERS = "\"'“‘([{«";

  const BREAK_BEFORE_WORDS = new Set([
    "and", "but", "or", "so", "yet", "because", "although", "though", "while",
    "when", "where", "which", "that", "if", "since", "until", "unless", "as",
    "than", "to", "in", "on", "at", "for", "with", "from", "by", "into", "onto",
    "upon", "about", "after", "before", "through", "under", "over", "between",
    "against", "during", "without", "within",
  ]);

  const DETERMINERS = new Set([
    "a", "an", "the", "my", "your", "his", "her", "its", "our", "their",
    "this", "that", "these", "those",
  ]);

  const AVOID_ENDING_ON = new Set([
    ...DETERMINERS,
    "of", "in", "on", "at", "to", "for", "with", "from", "by", "into", "onto",
    "upon", "and", "or", "but", "is", "am", "are", "was", "were", "be", "been",
    "can", "could", "will", "would", "shall", "should", "may", "might", "must",
    "do", "does", "did", "have", "has", "had", "not", "very", "too",
  ]);

  const SYMBOL_NAMES = {
    ",": "comma",
    ".": "full stop",
    "?": "question mark",
    "!": "exclamation mark",
    ":": "colon",
    ";": "semicolon",
    "-": "dash",
    "–": "dash",
    "—": "dash",
    "/": "slash",
    "\\": "backslash",
    "(": "open parenthesis",
    ")": "close parenthesis",
    "[": "open bracket",
    "]": "close bracket",
    "{": "open brace",
    "}": "close brace",
    '"': "quote",
    "“": "quote",
    "”": "quote",
    "'": "quote",
    "’": "quote",
    "‘": "quote",
    "&": "ampersand",
    "@": "at sign",
    "%": "percent",
    "#": "hash",
    "$": "dollar",
    "+": "plus",
    "=": "equals",
    "*": "asterisk",
    "_": "underscore",
  };

  const VOICE_NEXT = new Set(["next", "continue", "hmm", "hm", "mm", "mhm", "okay", "ok", "done"]);
  const VOICE_PAUSE = new Set(["wait", "pause", "stop", "hold on", "stop reading"]);
  const VOICE_RESUME = new Set(["start", "resume", "start again", "continue", "go on"]);
  const VOICE_REPEAT = new Set(["repeat", "again"]);

  const SpeechRecognitionCtor =
    window.SpeechRecognition || window.webkitSpeechRecognition || null;

  // DOM References
  const el = {
    setupView: document.getElementById("setupView"),
    readingView: document.getElementById("readingView"),
    stateBadge: document.getElementById("stateBadge"),
    wakeLockBadge: document.getElementById("wakeLockBadge"),

    notesInput: document.getElementById("notesInput"),
    notesMeta: document.getElementById("notesMeta"),
    savedStatusText: document.getElementById("savedStatusText"),
    pasteBtn: document.getElementById("pasteBtn"),
    clearNotesBtn: document.getElementById("clearNotesBtn"),
    clearSessionBtn: document.getElementById("clearSessionBtn"),

    voiceSelect: document.getElementById("voiceSelect"),
    testVoiceBtn: document.getElementById("testVoiceBtn"),
    speechRateInput: document.getElementById("speechRateInput"),
    speechRateValue: document.getElementById("speechRateValue"),
    setupWpmMinus: document.getElementById("setupWpmMinus"),
    setupWpmPlus: document.getElementById("setupWpmPlus"),
    setupWpmValue: document.getElementById("setupWpmValue"),
    punctToggle: document.getElementById("punctToggle"),
    micSetupToggle: document.getElementById("micSetupToggle"),
    micSupportNote: document.getElementById("micSupportNote"),
    startBtn: document.getElementById("startBtn"),
    startOverBtn: document.getElementById("startOverBtn"),

    backBtn: document.getElementById("backBtn"),
    progressText: document.getElementById("progressText"),
    overallProgressFill: document.getElementById("overallProgressFill"),
    phraseIndexLabel: document.getElementById("phraseIndexLabel"),
    pauseTimerLabel: document.getElementById("pauseTimerLabel"),
    activePhraseDisplay: document.getElementById("activePhraseDisplay"),
    pauseBarFill: document.getElementById("pauseBarFill"),
    documentContext: document.getElementById("documentContext"),

    micDot: document.getElementById("micDot"),
    feedbackBanner: document.getElementById("feedbackBanner"),
    personalSpeedLine: document.getElementById("personalSpeedLine"),

    playPauseBtn: document.getElementById("playPauseBtn"),
    micToggleBtn: document.getElementById("micToggleBtn"),
    rewindBtn: document.getElementById("rewindBtn"),
    nextBtn: document.getElementById("nextBtn"),
    wpmMinusBtn: document.getElementById("wpmMinusBtn"),
    wpmPlusBtn: document.getElementById("wpmPlusBtn"),
  };

  // Application State
  const state = {
    mode: "READY", // READY | SPEAKING | WRITING_PAUSE | PAUSED | COMPLETED
    notesText: "",
    wordCursor: 0,
    wpm: 35,
    speechRate: 1.0,
    voiceURI: "",
    speakPunctuation: false,
    micEnabled: Boolean(SpeechRecognitionCtor),

    tokens: [],
    phrases: [],
    currentPhrase: null,
    currentPhraseNum: 0,
    turnId: 0,

    // Active timers & animation handles
    speakFallbackTimer: null,
    speakSafetyTimer: null,
    pauseRafId: null,
    pauseStartedAt: 0,
    pauseDurationMs: 0,
    pauseElapsedBeforeStopMs: 0,
    micStartTimer: null,

    recognition: null,
    recognitionRunning: false,
    wakeLockSentinel: null,
    voices: [],
  };

  // ==================== TOKENIZATION & PHRASE CHUNKING ====================

  function stripOuterWrappers(raw) {
    let s = raw;
    while (s.length && LEADING_WRAPPERS.includes(s[0])) s = s.slice(1);
    while (s.length && TRAILING_WRAPPERS.includes(s[s.length - 1])) s = s.slice(0, -1);
    return s;
  }

  function normalizeWord(raw) {
    return raw.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  }

  function tokenizeDocument(text) {
    const tokens = [];
    const regex = /\S+/g;
    let match;
    let paragraphIdx = 0;
    const rawMatches = [];
    while ((match = regex.exec(text)) !== null) {
      rawMatches.push({ raw: match[0], start: match.index, end: match.index + match[0].length });
    }
    const total = rawMatches.length;

    for (let i = 0; i < total; i++) {
      const m = rawMatches[i];
      let strippedRight = m.raw;
      while (strippedRight.length && TRAILING_WRAPPERS.includes(strippedRight[strippedRight.length - 1])) {
        strippedRight = strippedRight.slice(0, -1);
      }
      const lastChar = strippedRight ? strippedRight[strippedRight.length - 1] : "";
      const lowerCore = strippedRight.toLowerCase();
      const explicitSentenceEnd =
        SENTENCE_END_CHARS.has(lastChar) && !NON_BREAKING_ABBREVS.has(lowerCore);
      const hasClausePause = CLAUSE_PAUSE_CHARS.has(lastChar);

      let endsParagraph = i === total - 1;
      if (!endsParagraph) {
        const gap = text.slice(m.end, rawMatches[i + 1].start);
        if (gap.includes("\n")) endsParagraph = true;
      }

      tokens.push({
        index: i,
        raw: m.raw,
        normalized: normalizeWord(stripOuterWrappers(m.raw)),
        startChar: m.start,
        endChar: m.end,
        paragraphIndex: paragraphIdx,
        endsSentence: endsParagraph || explicitSentenceEnd,
        explicitSentenceEnd,
        hasClausePause,
        endsParagraph,
      });

      if (endsParagraph) paragraphIdx += 1;
    }
    return tokens;
  }

  function selectBoundaryCount(tokens, startIdx, available, target, minSize) {
    if (available <= minSize) return available;

    // 1. Complete sentence near target
    const sentenceLimit = Math.min(available, Math.max(target + 2, available));
    const sentenceCands = [];
    for (let c = minSize; c <= sentenceLimit; c++) {
      if (tokens[startIdx + c - 1].endsSentence) {
        sentenceCands.push(c);
      }
    }
    const nearSentence = sentenceCands.filter(
      (c) =>
        c <= target + 1 ||
        (c <= target + 2 && tokens[startIdx + c - 1].explicitSentenceEnd)
    );
    if (nearSentence.length > 0) {
      nearSentence.sort((a, b) => Math.abs(a - target) - Math.abs(b - target) || b - a);
      return nearSentence[0];
    }

    // 2. Clause punctuation (comma, semicolon, colon, dash)
    const clauseMin = Math.max(minSize, target - 2);
    const clauseMax = Math.min(available, target + 3);
    const clauseCands = [];
    for (let c = clauseMin; c <= clauseMax; c++) {
      if (tokens[startIdx + c - 1].hasClausePause) clauseCands.push(c);
    }
    if (clauseCands.length > 0) {
      clauseCands.sort((a, b) => Math.abs(a - target) - Math.abs(b - target) || b - a);
      return clauseCands[0];
    }

    if (available <= target) return available;

    // 3. Natural English phrase break (before prepositions/conjunctions or after determiner+noun)
    // Compute distance to end of current sentence/clause so we don't strand short tails like "and write."
    let sentenceEndOffset = available;
    for (let k = 0; k < available; k++) {
      if (tokens[startIdx + k].endsSentence || tokens[startIdx + k].hasClausePause) {
        sentenceEndOffset = k + 1;
        break;
      }
    }

    const phraseMin = Math.max(minSize, target - 2);
    const phraseMax = Math.min(available - 1, target + 3);
    let bestCount = null;
    let bestScore = -1e9;

    for (let c = phraseMin; c <= phraseMax; c++) {
      const lastTok = tokens[startIdx + c - 1];
      const nextTok = tokens[startIdx + c];
      const prevTok = c >= 2 ? tokens[startIdx + c - 2] : null;
      const rem = available - c;
      const remInClause = sentenceEndOffset >= c ? sentenceEndOffset - c : rem;

      if (AVOID_ENDING_ON.has(lastTok.normalized)) continue;

      let score = 0;
      let hasCue = false;

      if (BREAK_BEFORE_WORDS.has(nextTok.normalized)) {
        if ((nextTok.normalized === "and" || nextTok.normalized === "or") && remInClause < minSize) {
          score -= 25;
        } else {
          score += 40;
          hasCue = true;
        }
      }

      if (prevTok && DETERMINERS.has(prevTok.normalized) && remInClause >= minSize) {
        score += 32;
        hasCue = true;
      }

      if (!hasCue) continue;
      if (remInClause > 0 && remInClause < minSize) score -= 20;
      score -= Math.abs(c - target) * 2.5;

      if (score > bestScore || (score === bestScore && bestCount !== null && c > bestCount)) {
        bestScore = score;
        bestCount = c;
      }
    }

    if (bestCount !== null && bestScore > 0) return bestCount;

    // 4. Safe fallback near target avoiding dangling function words
    const fallback = Math.min(available, target);
    if (fallback < available && AVOID_ENDING_ON.has(tokens[startIdx + fallback - 1].normalized)) {
      if (fallback + 1 <= available && !AVOID_ENDING_ON.has(tokens[startIdx + fallback].normalized)) {
        return fallback + 1;
      }
      if (fallback - 1 >= minSize && !AVOID_ENDING_ON.has(tokens[startIdx + fallback - 2].normalized)) {
        return fallback - 1;
      }
    }
    return fallback;
  }

  function generatePhraseAt(tokens, sourceText, startWordIdx) {
    const total = tokens.length;
    if (startWordIdx < 0 || startWordIdx >= total) return null;

    const minSize = 3;
    const maxSize = 9;
    // Slightly scale phrase target softly with WPM (35 WPM -> 4-5 words, faster -> 6-7 words)
    const targetSize = Math.max(4, Math.min(7, Math.round((state.wpm / 60) * 7)));
    const paraIdx = tokens[startWordIdx].paragraphIndex;

    let paraEnd = startWordIdx;
    while (
      paraEnd + 1 < total &&
      tokens[paraEnd + 1].paragraphIndex === paraIdx &&
      paraEnd + 1 - startWordIdx < maxSize
    ) {
      paraEnd += 1;
    }

    const available = paraEnd - startWordIdx + 1;
    const count =
      available <= minSize
        ? available
        : selectBoundaryCount(tokens, startWordIdx, available, targetSize, minSize);

    const endWordIdx = startWordIdx + count;
    const firstTok = tokens[startWordIdx];
    const lastTok = tokens[endWordIdx - 1];
    return {
      startWordIndex: startWordIdx,
      endWordIndex: endWordIdx,
      startChar: firstTok.startChar,
      endChar: lastTok.endChar,
      text: sourceText.slice(firstTok.startChar, lastTok.endChar),
      wordCount: count,
      words: tokens.slice(startWordIdx, endWordIdx),
    };
  }

  function buildAllPhrases(tokens, sourceText) {
    const phrases = [];
    let cursor = 0;
    while (cursor < tokens.length) {
      const ph = generatePhraseAt(tokens, sourceText, cursor);
      if (!ph) break;
      phrases.push(ph);
      cursor = ph.endWordIndex;
    }
    return phrases;
  }

  // ==================== PUNCTUATION EXPANSION & HIGHLIGHT MAPPING ====================

  function expandPunctuationForSpeech(text) {
    if (!text) return { spokenText: "", mapOffsetToOrigWord: () => 0 };

    const wordRegex = /\S+/g;
    const origWords = [];
    let m;
    while ((m = wordRegex.exec(text)) !== null) {
      origWords.push({ start: m.index, end: m.index + m[0].length, idx: origWords.length });
    }

    const findOrigWordForChar = (pos) => {
      for (let k = 0; k < origWords.length; k++) {
        if (pos >= origWords[k].start && pos < origWords[k].end) return k;
      }
      for (let k = origWords.length - 1; k >= 0; k--) {
        if (origWords[k].start <= pos) return k;
      }
      return 0;
    };

    const pieces = [];
    const spans = [];
    let spokenLen = 0;
    let i = 0;
    const n = text.length;

    const pushPiece = (str, origPos) => {
      if (!str) return;
      const start = spokenLen;
      pieces.push(str);
      spokenLen += str.length;
      if (origPos >= 0) {
        spans.push({ sStart: start, sEnd: spokenLen, wordIdx: findOrigWordForChar(origPos) });
      }
    };

    const ensureSpace = () => {
      if (spokenLen > 0 && !pieces[pieces.length - 1].endsWith(" ")) {
        pushPiece(" ", -1);
      }
    };

    while (i < n) {
      const ch = text[i];
      if (/\s/.test(ch)) {
        while (i < n && /\s/.test(text[i])) i++;
        ensureSpace();
        continue;
      }
      if (text.startsWith("...", i) || ch === "…") {
        ensureSpace();
        pushPiece("ellipsis", i);
        i += text.startsWith("...", i) ? 3 : 1;
        if (i < n && !/\s/.test(text[i])) ensureSpace();
        continue;
      }
      if (
        (ch === "'" || ch === "’") &&
        i > 0 &&
        i + 1 < n &&
        /[A-Za-z]/.test(text[i - 1]) &&
        /[A-Za-z]/.test(text[i + 1])
      ) {
        pushPiece(ch, i);
        i++;
        continue;
      }
      if (ch === "." && i > 0 && i + 1 < n && /\d/.test(text[i - 1]) && /\d/.test(text[i + 1])) {
        ensureSpace();
        pushPiece("point", i);
        ensureSpace();
        i++;
        continue;
      }
      if (/[\p{L}\p{N}]/u.test(ch)) {
        const startI = i;
        while (i < n) {
          const cur = text[i];
          if (/[\p{L}\p{N}]/u.test(cur)) {
            i++;
          } else if (
            (cur === "'" || cur === "’") &&
            i > startI &&
            i + 1 < n &&
            /[A-Za-z]/.test(text[i - 1]) &&
            /[A-Za-z]/.test(text[i + 1])
          ) {
            i++;
          } else {
            break;
          }
        }
        pushPiece(text.slice(startI, i), startI);
        continue;
      }
      const symName = SYMBOL_NAMES[ch];
      if (symName) {
        ensureSpace();
        pushPiece(symName, i);
        i++;
        if (i < n && !/\s/.test(text[i])) ensureSpace();
        continue;
      }
      pushPiece(ch, i);
      i++;
    }

    const spokenText = pieces.join("").trim();
    const mapOffsetToOrigWord = (charIdx) => {
      for (let s = 0; s < spans.length; s++) {
        if (charIdx < spans[s].sEnd) return spans[s].wordIdx;
      }
      return origWords.length ? origWords.length - 1 : 0;
    };

    return { spokenText, mapOffsetToOrigWord };
  }

  // ==================== FUZZY CHECKPOINT MATCHER ====================

  function levenshteinSimilarity(a, b) {
    if (a === b) return 100;
    if (!a || !b) return 0;
    const m = a.length;
    const n = b.length;
    const dp = new Array(n + 1);
    for (let j = 0; j <= n; j++) dp[j] = j;
    for (let i = 1; i <= m; i++) {
      let prev = dp[0];
      dp[0] = i;
      for (let j = 1; j <= n; j++) {
        const temp = dp[j];
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
        prev = temp;
      }
    }
    return (1 - dp[n] / Math.max(m, n)) * 100;
  }

  function normalizeSpeechWords(transcript) {
    return transcript
      .split(/\s+/)
      .map((w) => normalizeWord(w))
      .filter(Boolean);
  }

  function matchFuzzyCheckpoint(tokens, transcript, phraseStartIdx, phraseLen) {
    const queryWords = normalizeSpeechWords(transcript);
    if (!queryWords.length || !tokens.length) return null;

    const winStart = Math.max(0, phraseStartIdx - 16);
    const winEnd = Math.min(tokens.length, phraseStartIdx + Math.max(1, phraseLen) + 2);
    const windowTokens = tokens.slice(winStart, winEnd).filter((t) => t.normalized);
    if (!windowTokens.length) return null;

    const queryStr = queryWords.join(" ");
    const m = queryWords.length;
    const minLen = Math.max(1, m - 1);
    const maxLen = Math.min(windowTokens.length, m + (m >= 3 ? 2 : 1));
    const candidates = [];

    for (let i = 0; i < windowTokens.length; i++) {
      for (let len = minLen; len <= maxLen; len++) {
        if (i + len > windowTokens.length) break;
        const slice = windowTokens.slice(i, i + len);
        const candStr = slice.map((t) => t.normalized).join(" ");
        const score = levenshteinSimilarity(queryStr, candStr);
        const docStart = slice[0].index;
        const docEnd = slice[slice.length - 1].index + 1;
        candidates.push({
          startWordIndex: docStart,
          endWordIndex: docEnd,
          score,
          wordCount: len,
          distance: Math.abs(docStart - phraseStartIdx),
        });
      }
    }

    if (!candidates.length) return null;
    const spokenEnd = phraseStartIdx + Math.max(1, phraseLen);
    candidates.sort((a, b) => {
      const aInside = a.endWordIndex <= spokenEnd ? 0 : 1;
      const bInside = b.endWordIndex <= spokenEnd ? 0 : 1;
      if (aInside !== bInside) return aInside - bInside;
      const scoreDiff = Math.round(b.score * 100) - Math.round(a.score * 100);
      if (scoreDiff !== 0) return scoreDiff;
      const lenDiff = Math.abs(a.wordCount - m) - Math.abs(b.wordCount - m);
      if (lenDiff !== 0) return lenDiff;
      return a.distance - b.distance;
    });

    const best = candidates[0];
    const threshold = m === 1 ? (queryStr.length <= 3 ? 88 : 84) : 76;
    if (best.score < threshold) return null;

    const runnerUp = candidates.find(
      (c) => c.endWordIndex <= best.startWordIndex || c.startWordIndex >= best.endWordIndex
    );
    if (
      runnerUp &&
      best.score - runnerUp.score <= 6 &&
      runnerUp.score >= threshold - 6
    ) {
      return null; // Ambiguous match: ask user cleanly instead of jumping blindly
    }

    return best;
  }

  // ==================== PERSISTENCE & WAKE LOCK ====================

  function saveState() {
    try {
      const payload = {
        notesText: state.notesText,
        wordCursor: state.wordCursor,
        wpm: state.wpm,
        speechRate: state.speechRate,
        voiceURI: state.voiceURI,
        speakPunctuation: state.speakPunctuation,
        micEnabled: state.micEnabled,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (_) {
      // Ignore storage quota errors cleanly
    }
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (typeof data.notesText === "string") state.notesText = data.notesText;
      if (Number.isFinite(data.wordCursor)) state.wordCursor = Math.max(0, Math.floor(data.wordCursor));
      if (Number.isFinite(data.wpm)) state.wpm = Math.max(15, Math.min(90, Math.round(data.wpm)));
      if (Number.isFinite(data.speechRate)) state.speechRate = Math.max(0.65, Math.min(1.6, Number(data.speechRate)));
      if (typeof data.voiceURI === "string") state.voiceURI = data.voiceURI;
      if (typeof data.speakPunctuation === "boolean") state.speakPunctuation = data.speakPunctuation;
      if (typeof data.micEnabled === "boolean" && SpeechRecognitionCtor) {
        state.micEnabled = data.micEnabled;
      }
    } catch (_) {
      // Ignore corrupt saved state cleanly
    }
  }

  async function requestWakeLock() {
    if (!("wakeLock" in navigator) || document.visibilityState !== "visible") return;
    if (state.wakeLockSentinel && !state.wakeLockSentinel.released) return;
    try {
      state.wakeLockSentinel = await navigator.wakeLock.request("screen");
      el.wakeLockBadge.classList.remove("hidden");
      state.wakeLockSentinel.addEventListener("release", () => {
        el.wakeLockBadge.classList.add("hidden");
      });
    } catch (_) {
      el.wakeLockBadge.classList.add("hidden");
    }
  }

  function releaseWakeLock() {
    if (state.wakeLockSentinel) {
      try {
        state.wakeLockSentinel.release();
      } catch (_) {}
      state.wakeLockSentinel = null;
    }
    el.wakeLockBadge.classList.add("hidden");
  }

  // ==================== VOICE ENUMERATION ====================

  function populateVoices() {
    if (!("speechSynthesis" in window)) {
      el.voiceSelect.innerHTML = '<option value="">Browser speech unavailable</option>';
      el.testVoiceBtn.disabled = true;
      return;
    }
    const rawVoices = window.speechSynthesis.getVoices() || [];
    const enVoices = rawVoices.filter((v) => v.lang && v.lang.toLowerCase().startsWith("en"));
    const display = enVoices.length ? enVoices : rawVoices;
    state.voices = display;

    el.voiceSelect.innerHTML = "";
    if (!display.length) {
      el.voiceSelect.innerHTML = '<option value="">Default System Voice</option>';
      return;
    }

    display.forEach((v) => {
      const opt = document.createElement("option");
      opt.value = v.voiceURI || v.name;
      opt.textContent = `${v.name} (${v.lang || "en"})`;
      el.voiceSelect.appendChild(opt);
    });

    if (state.voiceURI && display.some((v) => (v.voiceURI || v.name) === state.voiceURI)) {
      el.voiceSelect.value = state.voiceURI;
    } else if (display[0]) {
      state.voiceURI = display[0].voiceURI || display[0].name;
      el.voiceSelect.value = state.voiceURI;
    }
  }

  function resolveSelectedVoice() {
    if (!state.voices.length) return null;
    return (
      state.voices.find((v) => (v.voiceURI || v.name) === state.voiceURI) ||
      state.voices[0]
    );
  }

  // ==================== UI RENDERING ====================

  function setStatusBadge(mode) {
    state.mode = mode;
    el.stateBadge.className = "pill";
    if (mode === "SPEAKING") {
      el.stateBadge.textContent = "Speaking";
      el.stateBadge.classList.add("pill-speaking");
    } else if (mode === "WRITING_PAUSE") {
      el.stateBadge.textContent = "Writing Pause";
      el.stateBadge.classList.add("pill-pause-timer");
    } else if (mode === "PAUSED") {
      el.stateBadge.textContent = "Paused";
      el.stateBadge.classList.add("pill-paused");
    } else if (mode === "COMPLETED") {
      el.stateBadge.textContent = "Completed";
      el.stateBadge.classList.add("pill-pause-timer");
    } else {
      el.stateBadge.textContent = "Ready";
      el.stateBadge.classList.add("pill-ready");
    }

    if (mode === "PAUSED") {
      el.playPauseBtn.textContent = "Resume / Start";
    } else if (mode === "COMPLETED") {
      el.playPauseBtn.textContent = "Restart";
    } else {
      el.playPauseBtn.textContent = "Pause";
    }
  }

  function updateWpmDisplay() {
    el.setupWpmValue.textContent = `${state.wpm} WPM`;
    el.personalSpeedLine.textContent = `Your speed is ${state.wpm} words per min`;
  }

  function updateMicButtonUI() {
    if (!SpeechRecognitionCtor) {
      el.micToggleBtn.textContent = "Mic: Unsupported";
      el.micToggleBtn.disabled = true;
      el.micToggleBtn.classList.add("mic-off");
      el.micDot.classList.remove("listening");
      return;
    }
    el.micToggleBtn.disabled = false;
    el.micToggleBtn.setAttribute("aria-pressed", String(state.micEnabled));
    el.micToggleBtn.textContent = state.micEnabled ? "Mic: On" : "Mic: Off";
    el.micToggleBtn.classList.toggle("mic-off", !state.micEnabled);
  }

  function updateSetupMeta() {
    state.tokens = tokenizeDocument(state.notesText);
    const total = state.tokens.length;
    if (state.wordCursor > total) state.wordCursor = 0;

    el.notesMeta.textContent = `${total} word${total === 1 ? "" : "s"}`;
    el.startBtn.disabled = total === 0;

    if (total > 0 && state.wordCursor > 0 && state.wordCursor < total) {
      el.startBtn.textContent = `Resume from Word ${state.wordCursor + 1}`;
      el.startOverBtn.classList.remove("hidden");
      el.savedStatusText.textContent = `Saved at word ${state.wordCursor + 1} of ${total}`;
    } else {
      el.startBtn.textContent = "Start Dictation";
      el.startOverBtn.classList.add("hidden");
      el.savedStatusText.textContent = total > 0 ? "Auto-saved locally" : "Paste notes to begin";
    }
  }

  function updateProgressUI() {
    const total = state.tokens.length;
    const done = Math.min(state.wordCursor, total);
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    el.progressText.textContent = `${done} / ${total} words (${pct}%)`;
    el.overallProgressFill.style.width = `${pct}%`;

    const idx = findPhraseIndexForCursor(state.wordCursor);
    el.phraseIndexLabel.textContent = state.phrases.length
      ? `Phrase ${idx + 1} of ${state.phrases.length}`
      : "Phrase 0";
    renderContextDocument();
  }

  function renderContextDocument() {
    const frag = document.createDocumentFragment();
    const curStart = state.currentPhrase ? state.currentPhrase.startWordIndex : state.wordCursor;
    const curEnd = state.currentPhrase ? state.currentPhrase.endWordIndex : state.wordCursor;

    for (let i = 0; i < state.tokens.length; i++) {
      const tok = state.tokens[i];
      const span = document.createElement("span");
      span.className = "ctx-word";
      if (i >= curStart && i < curEnd) {
        span.classList.add("ctx-active");
      } else if (i < curStart) {
        span.classList.add("ctx-done");
      }
      span.textContent = tok.raw;
      span.dataset.wordIdx = String(i);
      frag.appendChild(span);

      if (i + 1 < state.tokens.length) {
        const gap = state.notesText.slice(tok.endChar, state.tokens[i + 1].startChar);
        if (gap.includes("\n")) {
          frag.appendChild(document.createElement("br"));
        } else {
          frag.appendChild(document.createTextNode(" "));
        }
      }
    }
    el.documentContext.innerHTML = "";
    el.documentContext.appendChild(frag);
    const activeEl = el.documentContext.querySelector(".ctx-active");
    if (activeEl) {
      activeEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }

  function renderPhraseYellowWord(phrase, activeLocalWordIdx) {
    if (!phrase) return;
    const frag = document.createDocumentFragment();
    for (let i = 0; i < phrase.words.length; i++) {
      const span = document.createElement("span");
      span.className = "phrase-word";
      if (i < activeLocalWordIdx) {
        span.classList.add("word-spoken-past");
      } else if (i === activeLocalWordIdx) {
        span.classList.add("word-spoken-current");
      }
      span.textContent = phrase.words[i].raw;
      frag.appendChild(span);
      if (i + 1 < phrase.words.length) {
        frag.appendChild(document.createTextNode(" "));
      }
    }
    el.activePhraseDisplay.innerHTML = "";
    el.activePhraseDisplay.appendChild(frag);
  }

  function renderPhraseGreenSweep(phrase, fraction) {
    if (!phrase) return;
    const txt = phrase.text;
    const len = txt.length;
    const greenEnd = Math.max(0, Math.min(len, Math.round(len * fraction)));

    el.activePhraseDisplay.innerHTML = "";
    if (greenEnd > 0) {
      const doneCount = Math.max(0, greenEnd - (greenEnd < len ? 1 : 0));
      if (doneCount > 0) {
        const sDone = document.createElement("span");
        sDone.className = "phrase-char-green";
        sDone.textContent = txt.slice(0, doneCount);
        el.activePhraseDisplay.appendChild(sDone);
      }
      if (greenEnd < len) {
        const sEdge = document.createElement("span");
        sEdge.className = "phrase-char-green-edge";
        sEdge.textContent = txt.slice(doneCount, greenEnd);
        el.activePhraseDisplay.appendChild(sEdge);
      }
    }
    if (greenEnd < len) {
      const sPending = document.createElement("span");
      sPending.className = "phrase-char-pending";
      sPending.textContent = txt.slice(greenEnd);
      el.activePhraseDisplay.appendChild(sPending);
    }
  }

  // ==================== TIMERS & AUDIO CLEANUP ====================

  function stopSpeechAndTimers() {
    state.turnId += 1;
    clearTimeout(state.speakFallbackTimer);
    clearTimeout(state.speakSafetyTimer);
    clearTimeout(state.micStartTimer);
    if (state.pauseRafId !== null) {
      cancelAnimationFrame(state.pauseRafId);
      state.pauseRafId = null;
    }
    if ("speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch (_) {}
    }
    stopRecognition();
  }

  // ==================== DICTATION FLOW ====================

  function findPhraseIndexForCursor(wordIdx) {
    for (let i = 0; i < state.phrases.length; i++) {
      if (wordIdx < state.phrases[i].endWordIndex) return i;
    }
    return Math.max(0, state.phrases.length - 1);
  }

  function switchView(toReading) {
    el.setupView.classList.toggle("active", !toReading);
    el.readingView.classList.toggle("active", toReading);
  }

  function beginSession(fromWordIdx) {
    state.notesText = el.notesInput.value;
    state.tokens = tokenizeDocument(state.notesText);
    if (!state.tokens.length) return;

    state.phrases = buildAllPhrases(state.tokens, state.notesText);
    state.wordCursor = Math.max(0, Math.min(fromWordIdx, state.tokens.length - 1));
    state.pauseElapsedBeforeStopMs = 0;
    saveState();

    switchView(true);
    updateWpmDisplay();
    updateMicButtonUI();
    requestWakeLock();
    speakCurrentCursorPhrase();
  }

  function speakCurrentCursorPhrase() {
    stopSpeechAndTimers();
    const myTurn = state.turnId;

    if (state.wordCursor >= state.tokens.length) {
      completeSession();
      return;
    }

    const phrase = generatePhraseAt(state.tokens, state.notesText, state.wordCursor);
    if (!phrase) {
      completeSession();
      return;
    }

    state.currentPhrase = phrase;
    state.currentPhraseNum = findPhraseIndexForCursor(phrase.startWordIndex);
    state.pauseElapsedBeforeStopMs = 0;
    el.pauseBarFill.style.width = "0%";
    el.pauseTimerLabel.textContent = "Speaking...";
    el.feedbackBanner.textContent = "Listen as words highlight...";
    setStatusBadge("SPEAKING");
    updateProgressUI();
    saveState();

    renderPhraseYellowWord(phrase, 0);

    if (!("speechSynthesis" in window)) {
      // Graceful fallback if speechSynthesis API is unavailable
      setTimeout(() => {
        if (state.turnId === myTurn) startWritingPause(myTurn, phrase);
      }, 900);
      return;
    }

    let textToSpeak = phrase.text;
    let mapOffset = null;
    if (state.speakPunctuation) {
      const plan = expandPunctuationForSpeech(phrase.text);
      if (plan.spokenText) {
        textToSpeak = plan.spokenText;
        mapOffset = plan.mapOffsetToOrigWord;
      }
    }

    const utter = new SpeechSynthesisUtterance(textToSpeak);
    const chosenVoice = resolveSelectedVoice();
    if (chosenVoice) utter.voice = chosenVoice;
    utter.lang = (chosenVoice && chosenVoice.lang) || "en-US";
    utter.rate = state.speechRate;

    let boundarySeen = false;
    let finished = false;
    const spokenWords = textToSpeak.split(/\s+/).filter(Boolean);
    const estDurationMs = Math.max(
      700,
      ((spokenWords.length / (155 * state.speechRate)) * 60 + 0.35) * 1000
    );

    const finishSpeaking = () => {
      if (finished || state.turnId !== myTurn) return;
      finished = true;
      clearTimeout(state.speakFallbackTimer);
      clearTimeout(state.speakSafetyTimer);
      startWritingPause(myTurn, phrase);
    };

    utter.onboundary = (event) => {
      if (state.turnId !== myTurn || finished) return;
      if (event.name && event.name !== "word") return;
      boundarySeen = true;
      let localWordIdx = 0;
      if (mapOffset) {
        localWordIdx = mapOffset(event.charIndex || 0);
      } else {
        const prefix = phrase.text.slice(0, event.charIndex || 0).trim();
        localWordIdx = prefix ? prefix.split(/\s+/).length : 0;
      }
      localWordIdx = Math.max(0, Math.min(phrase.words.length - 1, localWordIdx));
      renderPhraseYellowWord(phrase, localWordIdx);
    };

    utter.onend = finishSpeaking;
    utter.onerror = finishSpeaking;

    // Mobile Safari/Chrome fallback when onboundary does not fire
    const fallbackWordCount = Math.max(1, phrase.words.length);
    let fallbackIdx = 0;
    const stepMs = Math.max(140, estDurationMs / fallbackWordCount);
    const tickFallbackWord = () => {
      if (finished || state.turnId !== myTurn || boundarySeen) return;
      renderPhraseYellowWord(phrase, Math.min(fallbackIdx, fallbackWordCount - 1));
      fallbackIdx += 1;
      if (fallbackIdx < fallbackWordCount) {
        state.speakFallbackTimer = setTimeout(tickFallbackWord, stepMs);
      }
    };
    state.speakFallbackTimer = setTimeout(tickFallbackWord, Math.min(280, stepMs));

    // Safety guard if mobile browser drops onend
    state.speakSafetyTimer = setTimeout(finishSpeaking, estDurationMs + 3500);

    try {
      window.speechSynthesis.speak(utter);
    } catch (_) {
      finishSpeaking();
    }
  }

  function computePauseMs(wordCount) {
    const secs = Math.max(2.2, Math.min((Math.max(1, wordCount) / state.wpm) * 60, 25));
    return Math.round(secs * 1000);
  }

  function startWritingPause(expectedTurnId, phrase, resumeOffsetMs = 0) {
    if (state.turnId !== expectedTurnId) return;

    state.pauseDurationMs = computePauseMs(phrase.wordCount);
    state.pauseElapsedBeforeStopMs = Math.max(0, Math.min(resumeOffsetMs, state.pauseDurationMs));
    state.pauseStartedAt = performance.now() - state.pauseElapsedBeforeStopMs;

    setStatusBadge("WRITING_PAUSE");
    el.feedbackBanner.textContent = state.micEnabled
      ? 'Write now — say "next", "wait", or last written words...'
      : "Write now — auto-advances when green bar finishes.";

    const animate = (now) => {
      if (state.turnId !== expectedTurnId || state.mode !== "WRITING_PAUSE") return;
      const elapsed = now - state.pauseStartedAt;
      const fraction = Math.max(0, Math.min(1, elapsed / state.pauseDurationMs));
      const remSec = Math.max(0, (state.pauseDurationMs - elapsed) / 1000);

      el.pauseTimerLabel.textContent = `${remSec.toFixed(1)}s`;
      el.pauseBarFill.style.width = `${(fraction * 100).toFixed(1)}%`;
      renderPhraseGreenSweep(phrase, fraction);

      if (fraction >= 1) {
        state.pauseRafId = null;
        advancePastCurrentPhrase();
        return;
      }
      state.pauseRafId = requestAnimationFrame(animate);
    };
    state.pauseRafId = requestAnimationFrame(animate);

    if (state.micEnabled && SpeechRecognitionCtor) {
      state.micStartTimer = setTimeout(() => {
        if (state.turnId === expectedTurnId && state.mode === "WRITING_PAUSE" && state.micEnabled) {
          startRecognition();
        }
      }, 150);
    }
  }

  function advancePastCurrentPhrase() {
    if (!state.currentPhrase) return;
    state.wordCursor = state.currentPhrase.endWordIndex;
    saveState();
    speakCurrentCursorPhrase();
  }

  function pauseDictation(reason = "Paused") {
    if (state.mode === "PAUSED" || state.mode === "READY" || state.mode === "COMPLETED") return;
    if (state.mode === "WRITING_PAUSE") {
      state.pauseElapsedBeforeStopMs = Math.max(0, performance.now() - state.pauseStartedAt);
    }
    stopSpeechAndTimers();
    setStatusBadge("PAUSED");
    el.pauseTimerLabel.textContent = "Paused";
    el.feedbackBanner.textContent = state.micEnabled
      ? `${reason} — tap Resume / Start or say "start" / "resume".`
      : `${reason} — tap Resume / Start when ready.`;
    releaseWakeLock();

    if (state.micEnabled && SpeechRecognitionCtor) {
      const pausedTurn = state.turnId;
      state.micStartTimer = setTimeout(() => {
        if (state.turnId === pausedTurn && state.mode === "PAUSED" && state.micEnabled) {
          startRecognition();
        }
      }, 180);
    }
  }

  function resumeDictation() {
    if (state.mode !== "PAUSED") return;
    requestWakeLock();
    if (!state.currentPhrase) {
      speakCurrentCursorPhrase();
      return;
    }
    if (state.pauseElapsedBeforeStopMs > 0 && state.pauseElapsedBeforeStopMs < state.pauseDurationMs) {
      stopRecognition();
      state.turnId += 1;
      startWritingPause(state.turnId, state.currentPhrase, state.pauseElapsedBeforeStopMs);
    } else {
      speakCurrentCursorPhrase();
    }
  }

  function rewindPhrase() {
    if (!state.tokens.length) return;
    const curStart = state.currentPhrase ? state.currentPhrase.startWordIndex : state.wordCursor;
    // If paused midway or already past phrase start, rewind to previous phrase if within first 1.5s, else restart current
    const idx = findPhraseIndexForCursor(curStart);
    const targetPhraseIdx = idx > 0 ? idx - 1 : 0;
    const targetWord = state.phrases[targetPhraseIdx] ? state.phrases[targetPhraseIdx].startWordIndex : 0;
    state.wordCursor = targetWord;
    saveState();
    requestWakeLock();
    speakCurrentCursorPhrase();
  }

  function completeSession() {
    stopSpeechAndTimers();
    state.currentPhrase = null;
    state.wordCursor = state.tokens.length;
    saveState();
    setStatusBadge("COMPLETED");
    el.pauseTimerLabel.textContent = "Done";
    el.pauseBarFill.style.width = "100%";
    el.activePhraseDisplay.textContent = "All notes dictated! Great job.";
    el.feedbackBanner.textContent = "Completed — tap Restart or Clear / New Notes.";
    updateProgressUI();
    releaseWakeLock();
  }

  // ==================== VOICE COMMANDS & FUZZY RE-ANCHORING ====================

  function startRecognition() {
    if (!SpeechRecognitionCtor || !state.micEnabled || state.recognitionRunning) return;
    if (state.mode !== "WRITING_PAUSE" && state.mode !== "PAUSED") return;

    const rec = new SpeechRecognitionCtor();
    rec.lang = "en-US";
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.continuous = false;

    const sessionTurn = state.turnId;
    state.recognition = rec;
    state.recognitionRunning = true;
    el.micDot.classList.add("listening");

    rec.onresult = (event) => {
      if (state.turnId !== sessionTurn) return;
      let latestTranscript = "";
      let isFinal = false;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        latestTranscript += event.results[i][0].transcript + " ";
        if (event.results[i].isFinal) isFinal = true;
      }
      const cleaned = latestTranscript.trim();
      if (!cleaned) return;
      handleVoiceTranscript(cleaned, isFinal);
    };

    rec.onerror = (event) => {
      state.recognitionRunning = false;
      el.micDot.classList.remove("listening");
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        state.micEnabled = false;
        saveState();
        updateMicButtonUI();
        el.feedbackBanner.textContent = "Mic permission denied — use tap buttons below.";
      }
    };

    rec.onend = () => {
      state.recognitionRunning = false;
      el.micDot.classList.remove("listening");
      if (
        state.turnId === sessionTurn &&
        state.micEnabled &&
        (state.mode === "WRITING_PAUSE" || state.mode === "PAUSED")
      ) {
        state.micStartTimer = setTimeout(() => {
          if (
            state.turnId === sessionTurn &&
            state.micEnabled &&
            (state.mode === "WRITING_PAUSE" || state.mode === "PAUSED")
          ) {
            startRecognition();
          }
        }, 220);
      }
    };

    try {
      rec.start();
    } catch (_) {
      state.recognitionRunning = false;
      el.micDot.classList.remove("listening");
    }
  }

  function stopRecognition() {
    clearTimeout(state.micStartTimer);
    el.micDot.classList.remove("listening");
    if (state.recognition) {
      const rec = state.recognition;
      state.recognition = null;
      state.recognitionRunning = false;
      try {
        rec.abort();
      } catch (_) {}
    } else {
      state.recognitionRunning = false;
    }
  }

  function adjustWpm(delta) {
    state.wpm = Math.max(15, Math.min(90, state.wpm + delta));
    updateWpmDisplay();
    saveState();
  }

  function handleVoiceTranscript(transcript, isFinal) {
    const words = normalizeSpeechWords(transcript);
    if (!words.length) return;
    const phraseNorm = words.join(" ");

    // Immediate commands work cleanly on interim or final results for low latency
    if (state.mode === "PAUSED") {
      if (VOICE_RESUME.has(phraseNorm) || (words.length === 1 && VOICE_RESUME.has(words[0]))) {
        el.feedbackBanner.textContent = `Heard "${transcript}" → Resuming`;
        resumeDictation();
      }
      return;
    }

    if (state.mode !== "WRITING_PAUSE") return;

    if (VOICE_PAUSE.has(phraseNorm) || (words.length <= 2 && words.some((w) => w === "wait" || w === "pause"))) {
      el.feedbackBanner.textContent = `Heard "${transcript}" → Paused`;
      pauseDictation("Paused by voice");
      return;
    }

    if (VOICE_NEXT.has(phraseNorm)) {
      // Learn slightly faster writing WPM when user finishes early
      const elapsedS = Math.max(0.6, (performance.now() - state.pauseStartedAt) / 1000);
      const phraseWords = state.currentPhrase ? state.currentPhrase.wordCount : 4;
      const instantWpm = Math.min(90, Math.max(state.wpm, (phraseWords / elapsedS) * 60));
      const nextWpm = Math.max(state.wpm + 2, Math.round(state.wpm * 0.7 + instantWpm * 0.3));
      state.wpm = Math.min(90, nextWpm);
      updateWpmDisplay();
      el.feedbackBanner.textContent = `Heard "${transcript}" → Next (${state.wpm} WPM)`;
      advancePastCurrentPhrase();
      return;
    }

    if (VOICE_REPEAT.has(phraseNorm)) {
      el.feedbackBanner.textContent = `Heard "${transcript}" → Repeating`;
      speakCurrentCursorPhrase();
      return;
    }

    // Check spoken document words once STT finalizes phrase
    if (!isFinal) {
      el.feedbackBanner.textContent = `Listening: "${transcript}"...`;
      return;
    }

    const curStart = state.currentPhrase ? state.currentPhrase.startWordIndex : state.wordCursor;
    const curLen = state.currentPhrase ? state.currentPhrase.wordCount : 4;
    const matched = matchFuzzyCheckpoint(state.tokens, transcript, curStart, curLen);

    if (!matched) {
      el.feedbackBanner.textContent = `Heard "${transcript}" (uncertain — say a few words clearly)`;
      return;
    }

    // Re-anchor cleanly at the most recent matched word (so writer hears from where they stopped)
    const anchorWord = Math.max(matched.startWordIndex, matched.endWordIndex - 1);
    const isBehind = anchorWord < curStart || matched.endWordIndex <= curStart + curLen;
    if (isBehind) {
      state.wpm = Math.max(15, state.wpm - 3);
      updateWpmDisplay();
    }

    state.wordCursor = anchorWord;
    saveState();
    const anchoredLabel = state.tokens[anchorWord] ? state.tokens[anchorWord].raw : "";
    el.feedbackBanner.textContent = `Re-anchored to "${anchoredLabel}" (${state.wpm} WPM)`;
    speakCurrentCursorPhrase();
  }

  // ==================== EVENT LISTENERS ====================

  function bindEvents() {
    el.notesInput.addEventListener("input", () => {
      state.notesText = el.notesInput.value;
      updateSetupMeta();
      saveState();
    });

    el.pasteBtn.addEventListener("click", async () => {
      if (navigator.clipboard && navigator.clipboard.readText) {
        try {
          const clip = await navigator.clipboard.readText();
          if (clip) {
            el.notesInput.value = clip;
            state.notesText = clip;
            state.wordCursor = 0;
            updateSetupMeta();
            saveState();
            return;
          }
        } catch (_) {}
      }
      el.notesInput.focus();
      el.savedStatusText.textContent = "Tap inside box and paste";
    });

    const handleClearNotes = () => {
      stopSpeechAndTimers();
      releaseWakeLock();
      state.notesText = "";
      state.wordCursor = 0;
      state.tokens = [];
      state.phrases = [];
      state.currentPhrase = null;
      el.notesInput.value = "";
      setStatusBadge("READY");
      updateSetupMeta();
      saveState();
      switchView(false);
    };

    el.clearNotesBtn.addEventListener("click", handleClearNotes);
    el.clearSessionBtn.addEventListener("click", handleClearNotes);

    el.voiceSelect.addEventListener("change", () => {
      state.voiceURI = el.voiceSelect.value;
      saveState();
    });

    el.testVoiceBtn.addEventListener("click", () => {
      if (!("speechSynthesis" in window)) return;
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance("Pace — Adaptive Voice Dictation preview");
      const v = resolveSelectedVoice();
      if (v) utter.voice = v;
      utter.lang = (v && v.lang) || "en-US";
      utter.rate = state.speechRate;
      window.speechSynthesis.speak(utter);
    });

    el.speechRateInput.addEventListener("input", () => {
      state.speechRate = Number(el.speechRateInput.value);
      el.speechRateValue.textContent = `${state.speechRate.toFixed(2).replace(/\.00$/, ".0")}×`;
      saveState();
    });

    el.setupWpmMinus.addEventListener("click", () => adjustWpm(-5));
    el.setupWpmPlus.addEventListener("click", () => adjustWpm(5));

    el.punctToggle.addEventListener("change", () => {
      state.speakPunctuation = el.punctToggle.checked;
      saveState();
    });

    el.micSetupToggle.addEventListener("change", () => {
      state.micEnabled = el.micSetupToggle.checked && Boolean(SpeechRecognitionCtor);
      updateMicButtonUI();
      saveState();
    });

    el.startBtn.addEventListener("click", () => {
      const startAt = state.wordCursor > 0 && state.wordCursor < state.tokens.length ? state.wordCursor : 0;
      beginSession(startAt);
    });

    el.startOverBtn.addEventListener("click", () => {
      beginSession(0);
    });

    el.backBtn.addEventListener("click", () => {
      stopSpeechAndTimers();
      releaseWakeLock();
      setStatusBadge("READY");
      updateSetupMeta();
      switchView(false);
    });

    el.playPauseBtn.addEventListener("click", () => {
      if (state.mode === "PAUSED") {
        resumeDictation();
      } else if (state.mode === "COMPLETED") {
        beginSession(0);
      } else {
        pauseDictation("Paused");
      }
    });

    el.micToggleBtn.addEventListener("click", () => {
      if (!SpeechRecognitionCtor) return;
      state.micEnabled = !state.micEnabled;
      el.micSetupToggle.checked = state.micEnabled;
      updateMicButtonUI();
      saveState();
      if (state.micEnabled && (state.mode === "WRITING_PAUSE" || state.mode === "PAUSED")) {
        startRecognition();
      } else if (!state.micEnabled) {
        stopRecognition();
      }
    });

    el.rewindBtn.addEventListener("click", rewindPhrase);
    el.nextBtn.addEventListener("click", () => {
      if (!state.tokens.length) return;
      requestWakeLock();
      advancePastCurrentPhrase();
    });

    el.wpmMinusBtn.addEventListener("click", () => adjustWpm(-5));
    el.wpmPlusBtn.addEventListener("click", () => adjustWpm(5));

    // Tap any word in the Full Notes panel to re-anchor manually
    el.documentContext.addEventListener("click", (event) => {
      const target = event.target.closest(".ctx-word");
      if (!target) return;
      const idx = Number(target.dataset.wordIdx);
      if (!Number.isFinite(idx)) return;
      state.wordCursor = Math.max(0, Math.min(idx, state.tokens.length - 1));
      saveState();
      requestWakeLock();
      el.feedbackBanner.textContent = `Jumped to "${target.textContent}"`;
      speakCurrentCursorPhrase();
    });

    document.addEventListener("visibilitychange", () => {
      if (
        document.visibilityState === "visible" &&
        (state.mode === "SPEAKING" || state.mode === "WRITING_PAUSE")
      ) {
        requestWakeLock();
      }
    });

    window.addEventListener("pagehide", saveState);
    window.addEventListener("beforeunload", saveState);
  }

  // ==================== INITIALIZATION ====================

  function init() {
    loadState();

    el.notesInput.value = state.notesText;
    el.speechRateInput.value = String(state.speechRate);
    el.speechRateValue.textContent = `${state.speechRate.toFixed(2).replace(/\.00$/, ".0")}×`;
    el.punctToggle.checked = state.speakPunctuation;
    el.micSetupToggle.checked = state.micEnabled;

    if (!SpeechRecognitionCtor) {
      el.micSetupToggle.checked = false;
      el.micSetupToggle.disabled = true;
      el.micSupportNote.textContent =
        "Voice mic not supported on this browser — tap Pause, Rewind, Next & WPM buttons work fully.";
    }

    updateWpmDisplay();
    updateMicButtonUI();
    updateSetupMeta();
    setStatusBadge("READY");

    populateVoices();
    if ("speechSynthesis" in window && "onvoiceschanged" in window.speechSynthesis) {
      window.speechSynthesis.addEventListener("voiceschanged", populateVoices);
    }

    bindEvents();
  }

  init();
})();
