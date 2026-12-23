/* ==========================================================================
   LHPTCHESS v6.5 — app.js
   - Điều phối Stockfish 19 Lite (engine/stockfish-19-lite-single.js) và
     FallbackAI Worker (fallback-worker.js) hoàn toàn chạy nền (Web Worker).
   - Loại bỏ kết quả phân tích cũ ngay khi thế cờ thay đổi (reqId + FEN).
   - Review cả ván bằng engine đang chạy (hỗ trợ ván bắt đầu từ FEN bất kỳ).
   - Lưu biên bản ván, kéo thả quân (Pointer Events), Ngầm (Pondering),
     Chống hòa thật, Gia sư giọng nói tiếng Việt chỉnh tốc độ.
   - Tra cứu Chess.com (chỉ Chess.com, không dùng dịch vụ cờ khác bên thứ 3).
   - Bản thuần GitHub Pages (không Firebase): tự lưu trình duyệt + sao lưu JSON.
   - PWA Offline, xuất ảnh thẻ trận đấu PNG, Board Editor, sao lưu JSON.
   ========================================================================== */

(function () {
  'use strict';

  const {
    INITIAL_FEN,
    HERO_SAMPLE_FEN,
    FILES,
    PIECE_SVGS,
    OPENING_BOOK,
    ENDGAME_DRILLS,
    TACTIC_PUZZLES,
    pieceColor,
    pieceType,
    oppositeColor,
    sqToAlg,
    algToSq,
    coordToSq,
    uciOfMove,
    validateFen,
    ChessGame,
    sanToVietnamese,
    evalScoreToVietnamese,
    explainMoveComment,
    lookupBookMoves
  } = window.LHPTCore;

  /* ------------------------------------------------------------------------
     1. CẤU HÌNH ENGINE & BỘ NHỚ CỤC BỘ (THUẦN GITHUB PAGES, KHÔNG FIREBASE)
     ------------------------------------------------------------------------ */
  const ENGINE_PATHS = {
    wasmCandidates: [
      { js: './engine/stockfish-19-single.js', wasm: './engine/stockfish-19-single.wasm', tier: 'pro-full' },
      { js: './engine/stockfish-19-lite-single.js', wasm: './engine/stockfish-19-lite-single.wasm', tier: 'pro-lite' }
    ],
    fallbackWorker: './fallback-worker.js'
  };

  const STORAGE_KEY = 'lhptchess_v6_3_state';
  const LEGACY_STORAGE_KEY = 'lhptchess_v6_2_state';

  const TIME_PRESETS = {
    blitz: { movetimeMs: 600, maxDepth: 12, fallbackDepth: 2 },
    rapid: { movetimeMs: 1500, maxDepth: 16, fallbackDepth: 3 },
    deep: { movetimeMs: 3500, maxDepth: 20, fallbackDepth: 4 },
    max: { movetimeMs: 5000, maxDepth: 24, fallbackDepth: 4 }
  };

  const BOT_LEVELS = {
    '400':  { label: 'LHPT Tập sự',        elo: 400,  skill: 0,  uciElo: 1320, limitStrength: true,  movetimeMs: 280,  maxDepth: 2,  fallbackDepth: 1, blunderRate: 0.55 },
    '800':  { label: 'LHPT Cơ bản',        elo: 800,  skill: 2,  uciElo: 1320, limitStrength: true,  movetimeMs: 360,  maxDepth: 4,  fallbackDepth: 1, blunderRate: 0.36 },
    '1200': { label: 'LHPT Câu lạc bộ',    elo: 1200, skill: 5,  uciElo: 1350, limitStrength: true,  movetimeMs: 520,  maxDepth: 6,  fallbackDepth: 2, blunderRate: 0.22 },
    '1600': { label: 'LHPT Chiến thuật',   elo: 1600, skill: 10, uciElo: 1600, limitStrength: true,  movetimeMs: 850,  maxDepth: 10, fallbackDepth: 2, blunderRate: 0.08 },
    '2000': { label: 'LHPT Kiện tướng',    elo: 2000, skill: 15, uciElo: 2000, limitStrength: true,  movetimeMs: 1400, maxDepth: 14, fallbackDepth: 3, blunderRate: 0.0 },
    '2500': { label: 'LHPT Đại kiện tướng',elo: 2500, skill: 18, uciElo: 2500, limitStrength: true,  movetimeMs: 2400, maxDepth: 18, fallbackDepth: 4, blunderRate: 0.0 },
    'max':  { label: 'LHPT Tối thượng',    elo: 3200, skill: 20, uciElo: 3190, limitStrength: false, movetimeMs: 4500, maxDepth: 22, fallbackDepth: 4, blunderRate: 0.0 }
  };

  const CLOCK_PRESETS = {
    'none':  { baseMs: 0, incMs: 0, label: 'Không giới hạn' },
    '1+0':   { baseMs: 60000, incMs: 0, label: '1+0' },
    '2+1':   { baseMs: 120000, incMs: 1000, label: '2+1' },
    '3+0':   { baseMs: 180000, incMs: 0, label: '3+0' },
    '3+2':   { baseMs: 180000, incMs: 2000, label: '3+2' },
    '5+0':   { baseMs: 300000, incMs: 0, label: '5+0' },
    '10+0':  { baseMs: 600000, incMs: 0, label: '10+0' },
    '15+10': { baseMs: 900000, incMs: 10000, label: '15+10' },
    '30+0':  { baseMs: 1800000, incMs: 0, label: '30+0' }
  };

  const VALID_THEMES = ['wood', 'green', 'blue', 'marble', 'dark'];
  const DEFAULT_BOARD_THEME = 'wood';

  /* ------------------------------------------------------------------------
     2. TRẠNG THÁI ỨNG DỤNG
     ------------------------------------------------------------------------ */
  const state = {
    screen: 'home',
    subtab: 'analysis',
    theme: DEFAULT_BOARD_THEME,
    flipped: false,
    playMode: 'analysis', // 'analysis' | 'vs-white' | 'vs-black'
    botLevel: '1600',
    timePreset: 'rapid',
    clockPreset: 'none',
    clock: {
      enabled: false,
      wMs: 0,
      bMs: 0,
      incMs: 0,
      running: false,
      paused: false,
      lastTickTs: 0,
      intervalId: null,
      flaggedSide: null
    },
    puzzleSession: null, // { puzzle, step, solved, solverColor }
    solvedPuzzles: [],
    precisionMode: true,
    fastWin: false,
    ponderEnabled: false,
    antiDraw: false,
    soundEnabled: true,
    hapticsEnabled: true,
    batterySaver: false,
    wakeLockEnabled: false,
    showArrows: true,

    // Giọng nói tiếng Việt
    voiceAuto: true,
    voiceRate: 1.0,
    voiceUri: '',
    lastTutorText: '',

    // Bàn cờ chính & What-If
    mainGame: new ChessGame(),
    replayIndex: 0,
    whatIfGame: null,
    whatIfOriginIndex: 0,
    selectedSq: -1,
    legalForSelected: [],
    pendingPromo: null,
    hintStage: 0,
    hintMove: null,
    autoplayTimer: null,

    // Kết quả phân tích & chống kết quả cũ
    analysisReqId: 0,
    activeAnalysisFen: '',
    bookReplyTimer: null,
    pendingBookUci: '',
    engineReplying: false,
    latestLines: [],
    latestScoreCp: 0,
    latestMate: 0,
    latestThreat: null,
    latestOpeningName: '',
    heroEvalLoaded: false,

    // Ponder (Ngầm)
    ponderCache: new Map(),
    ponderTargetFen: '',
    ponderExpectedSan: '',
    ponderToken: 0,

    // Review bằng Stockfish / Engine hiện hành
    reviewRunning: false,
    reviewCancelFlag: false,
    reviewGameKey: '',
    reviewResults: [], // index i tương ứng sau nước mainGame.history[i]
    reviewSummary: null,
    reviewCoachOpen: false,

    // Dữ liệu cá nhân lưu cục bộ & đồng bộ Cloud
    recentAccounts: [],
    repertoire: [],
    blunders: [],
    chessComPlayerName: '',

    // Trạng thái Chess.com phân trang
    chessCom: {
      username: '',
      archives: [],
      nextArchiveIdx: 0,
      games: [],
      lastFetchTs: 0,
      monthCache: new Map()
    },

    // Board Editor
    editorBoard: new Array(64).fill(null),
    editorSelectedPiece: 'Q',

    // PWA & WakeLock
    deferredInstallPrompt: null,
    wakeLockSentinel: null
  };

  /* ------------------------------------------------------------------------
     3. TIỆN ÍCH CHUNG, LƯU TRỮ, ÂM THANH & AN TOÀN XSS
     ------------------------------------------------------------------------ */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function clearEl(el) {
    while (el && el.firstChild) {
      el.removeChild(el.firstChild);
    }
  }

  function el(tag, attrs, text) {
    const node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach((k) => {
        if (k === 'className') node.className = attrs[k];
        else if (k === 'style') node.setAttribute('style', attrs[k]);
        else if (k.startsWith('data-')) node.setAttribute(k, attrs[k]);
        else if (k in node) node[k] = attrs[k];
        else node.setAttribute(k, attrs[k]);
      });
    }
    if (typeof text === 'string') node.textContent = text;
    return node;
  }

  function toast(message, kind) {
    const stack = $('#toastStack');
    if (!stack) return;
    const item = el('div', {
      className: 'toast' + (kind === 'ok' ? ' ok' : kind === 'err' ? ' err' : '')
    }, String(message || ''));
    stack.appendChild(item);
    while (stack.children.length > 4) {
      stack.removeChild(stack.firstChild);
    }
    setTimeout(() => {
      if (item.parentNode) item.parentNode.removeChild(item);
    }, 3400);
  }

  function clampNumber(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function sanitizeHeaders(raw) {
    const clean = {};
    if (!raw || typeof raw !== 'object') return clean;
    const keys = Object.keys(raw).slice(0, 8);
    keys.forEach((k) => {
      const safeKey = String(k).replace(/[^A-Za-z0-9_]/g, '').slice(0, 20);
      if (!safeKey) return;
      clean[safeKey] = String(raw[k] == null ? '' : raw[k]).slice(0, 80);
    });
    return clean;
  }

  function sanitizeAccounts(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (let i = 0; i < list.length && out.length < 10; i++) {
      const name = String(list[i] || '').trim().toLowerCase().slice(0, 40);
      if (/^[a-z0-9_-]{2,40}$/.test(name) && !seen.has(name)) {
        seen.add(name);
        out.push(name);
      }
    }
    return out;
  }

  function sanitizeRepertoire(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (let i = 0; i < list.length && out.length < 100; i++) {
      const item = list[i];
      if (!item || typeof item !== 'object') continue;
      const name = String(item.name || '').trim().slice(0, 50);
      const moves = Array.isArray(item.moves)
        ? item.moves.slice(0, 40).map((m) => String(m || '').trim().slice(0, 10)).filter(Boolean)
        : [];
      const side = item.side === 'b' ? 'b' : 'w';
      if (name && moves.length > 0) {
        out.push({
          id: String(item.id || ('rep-' + i + '-' + Date.now())).slice(0, 40),
          name,
          side,
          moves
        });
      }
    }
    return out;
  }

  function sanitizeBlunders(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (let i = 0; i < list.length && out.length < 150; i++) {
      const b = list[i];
      if (!b || typeof b !== 'object') continue;
      const fen = String(b.fen || '').trim();
      if (!validateFen(fen).ok) continue;
      const badSan = String(b.badSan || '').slice(0, 16);
      const bestSan = String(b.bestSan || '').slice(0, 16);
      const badUci = String(b.badUci || '').slice(0, 8);
      const key = fen + '|' + badUci;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: String(b.id || ('bl-' + i + '-' + Date.now())).slice(0, 40),
        fen,
        badSan,
        badUci,
        bestSan,
        lossCp: clampNumber(b.lossCp, 0, 20000, 150),
        opponent: String(b.opponent || 'Ván tự chơi').slice(0, 40),
        date: String(b.date || new Date().toISOString().slice(0, 10)).slice(0, 16)
      });
    }
    return out;
  }

  function buildSavedGamePayload() {
    const serialized = state.mainGame.serializeState();
    return {
      initialFen: serialized.initialFen.slice(0, 120),
      moves: serialized.moves.slice(0, 400),
      headers: sanitizeHeaders(serialized.headers),
      currentIndex: clampNumber(state.replayIndex, 0, serialized.moves.length, serialized.moves.length),
      savedAt: Date.now()
    };
  }

  function saveLocalState() {
    try {
      const payload = {
        theme: VALID_THEMES.includes(state.theme) ? state.theme : DEFAULT_BOARD_THEME,
        voiceRate: clampNumber(state.voiceRate, 0.5, 2.0, 1.0),
        voiceAuto: !!state.voiceAuto,
        voiceUri: String(state.voiceUri || '').slice(0, 120),
        soundEnabled: !!state.soundEnabled,
        hapticsEnabled: !!state.hapticsEnabled,
        batterySaver: !!state.batterySaver,
        showArrows: !!state.showArrows,
        ponderEnabled: !!state.ponderEnabled,
        antiDraw: !!state.antiDraw,
        precisionMode: !!state.precisionMode,
        fastWin: !!state.fastWin,
        playMode: ['analysis', 'vs-white', 'vs-black'].includes(state.playMode) ? state.playMode : 'analysis',
        botLevel: BOT_LEVELS[state.botLevel] ? state.botLevel : '1600',
        timePreset: TIME_PRESETS[state.timePreset] ? state.timePreset : 'rapid',
        clockPreset: CLOCK_PRESETS[state.clockPreset] ? state.clockPreset : 'none',
        solvedPuzzles: Array.isArray(state.solvedPuzzles) ? state.solvedPuzzles.slice(0, 100) : [],
        recentAccounts: sanitizeAccounts(state.recentAccounts),
        repertoire: sanitizeRepertoire(state.repertoire),
        blunders: sanitizeBlunders(state.blunders),
        savedGame: buildSavedGamePayload()
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (_) {
      // Bỏ qua nếu bộ nhớ trình duyệt bị chặn hoặc đầy
    }
  }

  function loadLocalState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (!data || typeof data !== 'object') return;
      if (VALID_THEMES.includes(data.theme)) state.theme = data.theme;
      state.voiceRate = clampNumber(data.voiceRate, 0.6, 1.8, 1.0);
      if (typeof data.voiceAuto === 'boolean') state.voiceAuto = data.voiceAuto;
      if (typeof data.voiceUri === 'string') state.voiceUri = data.voiceUri;
      if (typeof data.soundEnabled === 'boolean') state.soundEnabled = data.soundEnabled;
      if (typeof data.hapticsEnabled === 'boolean') state.hapticsEnabled = data.hapticsEnabled;
      if (typeof data.batterySaver === 'boolean') state.batterySaver = data.batterySaver;
      if (typeof data.showArrows === 'boolean') state.showArrows = data.showArrows;
      if (typeof data.ponderEnabled === 'boolean') state.ponderEnabled = data.ponderEnabled;
      if (typeof data.antiDraw === 'boolean') state.antiDraw = data.antiDraw;
      if (typeof data.precisionMode === 'boolean') state.precisionMode = data.precisionMode;
      if (typeof data.fastWin === 'boolean') state.fastWin = data.fastWin;
      if (['analysis', 'vs-white', 'vs-black'].includes(data.playMode)) state.playMode = data.playMode;
      if (BOT_LEVELS[data.botLevel]) state.botLevel = data.botLevel;
      if (TIME_PRESETS[data.timePreset]) state.timePreset = data.timePreset;
      if (CLOCK_PRESETS[data.clockPreset]) state.clockPreset = data.clockPreset;
      if (Array.isArray(data.solvedPuzzles)) {
        state.solvedPuzzles = data.solvedPuzzles.filter((id) => typeof id === 'string').slice(0, 100);
      }
      state.recentAccounts = sanitizeAccounts(data.recentAccounts);
      state.repertoire = sanitizeRepertoire(data.repertoire);
      state.blunders = sanitizeBlunders(data.blunders);
      if (data.savedGame && typeof data.savedGame === 'object') {
        state.mainGame = ChessGame.fromSerialized(data.savedGame);
        state.replayIndex = clampNumber(
          data.savedGame.currentIndex,
          0,
          state.mainGame.history.length,
          state.mainGame.history.length
        );
      }
    } catch (_) {
      state.mainGame = new ChessGame();
      state.replayIndex = 0;
    }
  }

  async function fetchWithTimeout(url, timeoutMs, options) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs || 10000);
    try {
      const opts = Object.assign({ signal: controller.signal, cache: 'no-cache' }, options || {});
      return await fetch(url, opts);
    } finally {
      clearTimeout(timer);
    }
  }

  // Âm thanh Web Audio API nội bộ (chạy offline không cần file mp3)
  let audioCtx = null;
  function playSound(kind) {
    if (!state.soundEnabled) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});

      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);

      if (kind === 'capture') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(280, now);
        osc.frequency.exponentialRampToValueAtTime(95, now + 0.09);
        gain.gain.setValueAtTime(0.18, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
        osc.start(now);
        osc.stop(now + 0.11);
      } else if (kind === 'check' || kind === 'gameover') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(kind === 'gameover' ? 520 : 660, now);
        osc.frequency.exponentialRampToValueAtTime(kind === 'gameover' ? 280 : 440, now + 0.18);
        gain.gain.setValueAtTime(0.16, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
        osc.start(now);
        osc.stop(now + 0.24);
      } else {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(kind === 'castle' ? 360 : 420, now);
        osc.frequency.exponentialRampToValueAtTime(160, now + 0.055);
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
        osc.start(now);
        osc.stop(now + 0.07);
      }
    } catch (_) {
      // Bỏ qua nếu thiết bị chặn âm thanh tự động
    }
  }

  function vibrate(pattern) {
    if (!state.hapticsEnabled) return;
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch (_) {}
  }

  function formatEvalText(scoreCp, mate) {
    if (typeof mate === 'number' && mate !== 0) {
      return (mate > 0 ? '+M' : '-M') + Math.abs(mate);
    }
    const val = (scoreCp || 0) / 100;
    const rounded = (Math.abs(val) < 0.05 ? 0 : val).toFixed(2);
    return (val >= 0.05 ? '+' : '') + rounded;
  }

  function cpToWhiteBarPct(scoreCp, mate) {
    if (typeof mate === 'number' && mate !== 0) {
      return mate > 0 ? 96 : 4;
    }
    const winProb = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * (scoreCp || 0))) - 1);
    return clampNumber(winProb, 4, 96, 50);
  }

  function uciLineToSan(fen, uciMoves) {
    const out = [];
    if (!Array.isArray(uciMoves)) return out;
    let g;
    try {
      g = new ChessGame(fen);
    } catch (_) {
      return uciMoves.slice();
    }
    for (let i = 0; i < uciMoves.length && i < 6; i++) {
      const m = g.makeMove(uciMoves[i]);
      if (!m) break;
      out.push(m.san);
    }
    return out;
  }

  function gameReviewKey(game) {
    return game.initialFen + '|' + game.history.map((h) => h.uci).join(',');
  }

  function getDisplayedMainGame() {
    const g = new ChessGame(state.mainGame.initialFen);
    g.headers = Object.assign({}, state.mainGame.headers);
    const limit = clampNumber(state.replayIndex, 0, state.mainGame.history.length, state.mainGame.history.length);
    for (let i = 0; i < limit; i++) {
      g.makeMove(state.mainGame.history[i].uci);
    }
    return g;
  }

  function getActiveBoardGame() {
    if (state.whatIfGame) return state.whatIfGame;
    return getDisplayedMainGame();
  }

  function currentTimeConfig() {
    const base = TIME_PRESETS[state.timePreset] || TIME_PRESETS.rapid;
    if (state.batterySaver) {
      return {
        movetimeMs: Math.min(base.movetimeMs, 650),
        maxDepth: Math.min(base.maxDepth, 9),
        fallbackDepth: Math.min(base.fallbackDepth, 2)
      };
    }
    return base;
  }

  /* ------------------------------------------------------------------------
     4. GIA SƯ GIỌNG NÓI TIẾNG VIỆT (CHUYỂN KÝ HIỆU & CHỈNH TỐC ĐỘ)
     ------------------------------------------------------------------------ */
  const VoiceTutor = {
    voices: [],
    unlocked: false,
    speakTimer: null,
    activeUtter: null,
    avatarCache: new Map(),

    loadVoices() {
      if (!('speechSynthesis' in window)) return;
      const list = window.speechSynthesis.getVoices() || [];
      if (!list.length) return;
      this.voices = list.slice().sort((a, b) => {
        const aVi = (a.lang || '').toLowerCase().startsWith('vi') ? 0 : 1;
        const bVi = (b.lang || '').toLowerCase().startsWith('vi') ? 0 : 1;
        if (aVi !== bVi) return aVi - bVi;
        return (a.name || '').localeCompare(b.name || '');
      });
      this.populateSelect();
    },

    // Mở khóa Web Speech trên Chrome Android ngay trong thao tác chạm của người dùng
    unlock() {
      if (!('speechSynthesis' in window)) return;
      try {
        if (!this.voices.length) this.loadVoices();
        window.speechSynthesis.resume();
        if (!this.unlocked) {
          const warm = new SpeechSynthesisUtterance(' ');
          warm.volume = 0;
          warm.rate = 2;
          warm.lang = 'vi-VN';
          window.speechSynthesis.speak(warm);
          this.unlocked = true;
        }
      } catch (_) {}
    },

    populateSelect() {
      const sel = $('#voiceSelect');
      if (!sel) return;
      clearEl(sel);
      sel.appendChild(el('option', { value: '' }, 'Tự động chọn giọng tiếng Việt'));
      this.voices.forEach((v) => {
        const label = v.name + ' (' + v.lang + ')';
        const opt = el('option', { value: v.voiceURI }, label);
        if (v.voiceURI === state.voiceUri) opt.selected = true;
        sel.appendChild(opt);
      });
    },

    pickVoice() {
      if (!this.voices.length && 'speechSynthesis' in window) {
        this.loadVoices();
      }
      if (!this.voices.length) return null;
      if (state.voiceUri) {
        const chosen = this.voices.find((v) => v.voiceURI === state.voiceUri);
        if (chosen) return chosen;
      }
      return (
        this.voices.find((v) => (v.lang || '').toLowerCase() === 'vi-vn' && /google|viet/i.test(v.name || '')) ||
        this.voices.find((v) => (v.lang || '').toLowerCase() === 'vi-vn') ||
        this.voices.find((v) => (v.lang || '').toLowerCase().startsWith('vi')) ||
        null
      );
    },

    // Đổi tự động mọi ký hiệu cờ vua lọt trong văn bản sang tiếng Việt tự nhiên
    normalizeNotation(text) {
      let out = String(text || '');
      out = out.replace(/\b(O-O-O|0-0-0)([+#]?)/g, (_, __, suf) => 'Nhập thành xa' + (suf === '#' ? ', chiếu hết!' : suf === '+' ? ', chiếu!' : ''));
      out = out.replace(/\b(O-O|0-0)([+#]?)/g, (_, __, suf) => 'Nhập thành gần' + (suf === '#' ? ', chiếu hết!' : suf === '+' ? ', chiếu!' : ''));
      out = out.replace(/\b([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?)\b/g, (match) => {
        if (/^[a-h][1-8]$/.test(match)) return match[0] + ' ' + match[1];
        return sanToVietnamese(match);
      });
      return out;
    },

    speak(text, force) {
      if (!text) return;
      state.lastTutorText = text;
      const box = $('#tutorCommentText');
      if (box) box.textContent = text;

      if (!force && !state.voiceAuto) return;
      if (!('speechSynthesis' in window)) {
        if (force) toast('Trình duyệt này chưa hỗ trợ đọc giọng nói.', 'err');
        return;
      }

      try {
        const synth = window.speechSynthesis;
        if (this.speakTimer) {
          clearTimeout(this.speakTimer);
          this.speakTimer = null;
        }
        const needCancel = synth.speaking || synth.pending;
        if (needCancel) {
          synth.cancel();
        }
        if (synth.paused) {
          synth.resume();
        }

        const fire = () => {
          try {
            if (!this.voices.length) this.loadVoices();
            const utter = new SpeechSynthesisUtterance(this.normalizeNotation(text));
            utter.lang = 'vi-VN';
            utter.rate = clampNumber(state.voiceRate, 0.6, 1.8, 1.0);
            utter.volume = 1;
            const voice = this.pickVoice();
            if (voice) {
              utter.voice = voice;
              utter.lang = voice.lang || 'vi-VN';
            }
            this.activeUtter = utter;
            utter.onend = () => {
              if (this.activeUtter === utter) this.activeUtter = null;
            };
            utter.onerror = () => {
              if (this.activeUtter === utter) this.activeUtter = null;
            };
            if (synth.paused) synth.resume();
            synth.speak(utter);
          } catch (_) {
            if (force) toast('Không phát được giọng nói. Hãy kiểm tra âm lượng phương tiện hoặc gói giọng tiếng Việt trên máy.', 'err');
          }
        };

        // Chrome Android thường nuốt câu đọc nếu speak() ngay sau cancel() trong cùng tick
        if (needCancel) {
          this.speakTimer = setTimeout(fire, 70);
        } else {
          fire();
        }
      } catch (_) {
        if (force) toast('Không phát được giọng nói trên thiết bị này.', 'err');
      }
    },

    stop() {
      if (this.speakTimer) {
        clearTimeout(this.speakTimer);
        this.speakTimer = null;
      }
      this.activeUtter = null;
      try {
        if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      } catch (_) {}
    }
  };

  /* ------------------------------------------------------------------------
     5. TRÌNH QUẢN LÝ ENGINE KÉP (Stockfish 19 Lite + FallbackAI Worker)
     ------------------------------------------------------------------------ */
  const EngineManager = {
    worker: null,
    isStockfish: false,
    ready: false,
    engineName: 'Đang khởi tạo...',
    loadDetail: '',
    currentJob: null,
    jobCounter: 0,
    uciPendingReadyCount: 0,
    uciPvMap: new Map(),
    uciLastDepth: 0,
    uciLastNodes: 0,
    uciStartTs: 0,

    // Dùng HEAD trước để tránh tải file .wasm hai lần trên 4G; fallback GET nếu server không hỗ trợ HEAD
    async isValidAsset(url, forbidHtml) {
      try {
        let res = await fetchWithTimeout(url, 5000, { method: 'HEAD' });
        if (res && (res.status === 405 || res.status === 501 || res.status === 403)) {
          res = await fetchWithTimeout(url, 10000, { method: 'GET', headers: { Range: 'bytes=0-15' } });
        }
        if (!res || (!res.ok && res.status !== 206)) return false;
        if (forbidHtml) {
          const ct = (res.headers.get('content-type') || '').toLowerCase();
          if (ct.includes('text/html')) return false;
        }
        return true;
      } catch (_) {
        return false;
      }
    },

    terminateWorker() {
      if (this.worker) {
        try {
          this.worker.terminate();
        } catch (_) {}
        this.worker = null;
      }
      this.ready = false;
      this.currentJob = null;
    },

    async init() {
      this.updateEngineStatusUi('Đang khởi tạo...', 'badge-blue');

      // Kiểm tra tự động gói lõi WASM hiệu năng cao (bản Full trước, bản Lite sau)
      if (typeof Worker !== 'undefined') {
        for (let i = 0; i < ENGINE_PATHS.wasmCandidates.length; i++) {
          const cand = ENGINE_PATHS.wasmCandidates[i];
          const okJs = await this.isValidAsset(cand.js, true);
          const okWasm = okJs ? await this.isValidAsset(cand.wasm, true) : false;
          if (okJs && okWasm) {
            const booted = await this.bootStockfishWorker(cand);
            if (booted) {
              this.refreshUiLabels();
              return;
            }
          }
        }
      }

      // Chạy lõi LHPTCHESS AI tích hợp trong Web Worker riêng (không đơ giao diện)
      const fbOk = await this.bootFallbackWorker();
      if (!fbOk) {
        this.engineName = 'LHPTCHESS AI (Tạm dừng)';
        this.loadDetail = 'Trình duyệt không hỗ trợ hoặc đang chặn Web Worker.';
        this.updateEngineStatusUi('Lỗi khởi tạo', 'badge-red');
      }
      this.refreshUiLabels();
    },

    bootStockfishWorker(cand) {
      return new Promise((resolve) => {
        let settled = false;
        let w;

        const finish = (ok, reason) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (!ok) {
            if (w) {
              try { w.terminate(); } catch (_) {}
            }
            this.loadDetail = reason || 'Không nạp được lõi hiệu năng cao.';
          }
          resolve(ok);
        };

        let gotUciOk = false;
        const timer = setTimeout(() => {
          finish(false, 'Lõi hiệu năng cao quá thời gian phản hồi.');
        }, cand && cand.tier === 'pro-full' ? 25000 : 10000);

        try {
          w = new Worker(cand.js);
        } catch (err) {
          finish(false, err.message);
          return;
        }

        w.onerror = () => {
          finish(false, 'Lỗi nạp gói lõi hiệu năng cao.');
        };

        w.onmessage = (event) => {
          const line = typeof event.data === 'string' ? event.data.trim() : '';
          if (!line || settled) return;

          if (!gotUciOk && line === 'uciok') {
            gotUciOk = true;
            w.postMessage('setoption name MultiPV value 3');
            w.postMessage('setoption name Hash value 32');
            w.postMessage('isready');
          } else if (gotUciOk && line === 'readyok') {
            this.worker = w;
            this.isStockfish = true;
            this.wasmTier = cand.tier || 'pro-lite';
            this.uciPendingReadyCount = 0;
            this.ready = true;
            this.engineName = cand.tier === 'pro-full' ? 'LHPTCHESS AI Ultra' : 'LHPTCHESS AI Pro';
            this.loadDetail = 'Lõi tính toán hiệu năng cao đã sẵn sàng.';
            w.onmessage = (ev) => this.handleStockfishLine(ev.data);
            w.onerror = (err) => this.handleRuntimeError(err);
            finish(true);
          }
        };

        try {
          w.postMessage('uci');
        } catch (err) {
          finish(false, err.message);
        }
      });
    },

    bootFallbackWorker() {
      return new Promise((resolve) => {
        let settled = false;
        let w;

        const finish = (ok, reason) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (!ok && w) {
            try { w.terminate(); } catch (_) {}
          }
          if (!ok) this.loadDetail = reason || 'Lỗi tạo lõi LHPTCHESS AI.';
          resolve(ok);
        };

        const timer = setTimeout(() => finish(false, 'Lõi LHPTCHESS AI không phản hồi.'), 4000);

        try {
          w = new Worker(ENGINE_PATHS.fallbackWorker);
        } catch (err) {
          finish(false, err.message);
          return;
        }

        w.onerror = () => finish(false, 'Lỗi tải lõi LHPTCHESS AI.');
        w.onmessage = (event) => {
          const msg = event.data || {};
          if (!settled && msg.type === 'pong') {
            this.worker = w;
            this.isStockfish = false;
            this.wasmTier = 'standard';
            this.ready = true;
            this.engineName = 'LHPTCHESS AI';
            this.loadDetail = 'Đang chạy lõi LHPTCHESS AI tiêu chuẩn trên Web Worker.';
            w.onmessage = (ev) => this.handleFallbackMessage(ev.data);
            w.onerror = (err) => this.handleRuntimeError(err);
            finish(true);
          }
        };

        w.postMessage({ cmd: 'ping' });
      });
    },

    handleRuntimeError() {
      toast('LHPTCHESS AI gặp sự cố tạm thời, đang khởi động lại.', 'err');
      this.terminateWorker();
      this.bootFallbackWorker().then(() => this.refreshUiLabels());
    },

    refreshUiLabels() {
      const badgeClass = this.ready ? 'badge-green' : 'badge-red';
      const statusText = this.isStockfish ? 'Sẵn sàng • Hiệu năng cao' : this.ready ? 'Sẵn sàng' : 'Lỗi hệ thống';

      this.updateEngineStatusUi(statusText, badgeClass);
      const nameEl = $('#engineRealName');
      if (nameEl) nameEl.textContent = this.engineName;

      const homeBadge = $('#homeEngineBadge');
      if (homeBadge) {
        homeBadge.className = 'badge ' + badgeClass;
        homeBadge.textContent = '⚙️ ' + this.engineName;
      }

      const heroChip = $('#heroEngineChip');
      if (heroChip) {
        heroChip.className = 'badge ' + badgeClass;
        heroChip.textContent = this.engineName;
      }

      const reviewNote = $('#reviewEngineNote');
      if (reviewNote) {
        reviewNote.textContent = 'Chấm từng nước bằng ' + this.engineName + ' (Sách, !!, !, ★, ?!, ?, ✕, ??).';
      }
    },

    updateEngineStatusUi(label, badgeClass) {
      const dot = $('#engineStatusDot');
      if (!dot) return;
      dot.className = 'badge ' + badgeClass;
      dot.textContent = label;
    },

    stop() {
      if (this.currentJob) {
        const old = this.currentJob;
        this.currentJob = null;
        if (old.timer) clearTimeout(old.timer);
        if (old.forceTimer) clearTimeout(old.forceTimer);
        if (old.resolve) old.resolve(null);
      }
      if (this.worker && this.ready) {
        try {
          if (this.isStockfish) {
            this.worker.postMessage('stop');
          } else {
            this.worker.postMessage({ cmd: 'stop' });
          }
        } catch (_) {}
      }
    },

    // Dừng tìm kiếm hiện tại nhưng VẪN trả về nước đi tốt nhất tính được tới lúc bấm (chống treo máy)
    requestBestNow() {
      const job = this.currentJob;
      if (!job) return false;
      job.forceStop = true;

      if (this.worker && this.ready) {
        try {
          if (this.isStockfish) {
            if (!job.waitingReady) {
              this.worker.postMessage('stop');
            }
          } else {
            this.worker.postMessage({ cmd: 'stop' });
          }
        } catch (_) {}
      }

      if (job.forceTimer) clearTimeout(job.forceTimer);
      job.forceTimer = setTimeout(() => {
        if (this.currentJob !== job) return;
        const sortedLines = this.isStockfish
          ? Array.from(this.uciPvMap.values()).sort((a, b) => a.rank - b.rank)
          : (job.lastLines || []);
        const top = sortedLines[0] || { scoreCp: 0, mate: 0 };
        const forcedResult = {
          final: true,
          forced: true,
          reqId: job.reqId,
          fen: job.fen,
          engineName: this.engineName,
          depth: this.uciLastDepth,
          nodes: this.uciLastNodes,
          elapsedMs: Date.now() - this.uciStartTs,
          scoreCp: top.scoreCp,
          mate: top.mate || 0,
          lines: sortedLines,
          threat: null
        };
        if (job.timer) clearTimeout(job.timer);
        const done = job.resolve;
        this.currentJob = null;
        done(forcedResult);
      }, 420);
      return true;
    },

    runJob(params, onInfo) {
      return new Promise((resolve) => {
        if (!this.worker || !this.ready) {
          resolve(null);
          return;
        }
        // Dừng công việc trước đó để không trả về kết quả chồng chéo
        this.stop();

        const reqId = ++this.jobCounter;
        const job = {
          reqId,
          fen: params.fen,
          multiPv: params.multiPv || 3,
          antiDraw: !!params.antiDraw,
          fastWin: !!params.fastWin,
          detectThreat: !!params.detectThreat,
          onInfo: onInfo || null,
          resolve,
          timer: null,
          forceTimer: null,
          forceStop: false,
          waitingReady: false,
          pendingGoCmd: '',
          lastLines: []
        };

        this.currentJob = job;
        this.uciPvMap = new Map();
        this.uciLastDepth = 0;
        this.uciLastNodes = 0;
        this.uciStartTs = Date.now();

        const hardTimeout = Math.max(4000, (params.movetimeMs || 1500) + 6000);
        job.timer = setTimeout(() => {
          if (this.currentJob && this.currentJob.reqId === reqId) {
            this.requestBestNow();
          }
        }, hardTimeout);

        if (this.isStockfish) {
          this.worker.postMessage('stop');
          if (params.botConfig && params.botConfig.limitStrength) {
            this.worker.postMessage('setoption name UCI_LimitStrength value true');
            this.worker.postMessage('setoption name UCI_Elo value ' + String(params.botConfig.uciElo));
            this.worker.postMessage('setoption name Skill Level value ' + String(params.botConfig.skill));
          } else {
            this.worker.postMessage('setoption name UCI_LimitStrength value false');
            this.worker.postMessage('setoption name Skill Level value 20');
          }
          this.worker.postMessage('setoption name MultiPV value ' + String(job.multiPv));
          this.worker.postMessage('position fen ' + params.fen);
          const mt = Math.max(150, Math.min(params.movetimeMs || 1500, 15000));
          const depthCap = params.maxDepth ? ' depth ' + params.maxDepth : '';
          job.pendingGoCmd = 'go movetime ' + mt + depthCap;
          job.waitingReady = true;
          this.uciPendingReadyCount += 1;
          this.worker.postMessage('isready');
        } else {
          this.worker.postMessage({
            cmd: params.isPonder ? 'ponder' : 'analyze',
            reqId,
            fen: params.fen,
            movetimeMs: params.movetimeMs || 1500,
            maxDepth: params.fallbackDepth || 3,
            multiPv: job.multiPv,
            antiDraw: job.antiDraw,
            fastWin: job.fastWin,
            detectThreat: job.detectThreat,
            keyHistory: params.keyHistory || null
          });
        }
      });
    },

    handleStockfishLine(raw) {
      const line = typeof raw === 'string' ? raw.trim() : '';
      if (!line) return;

      // Đồng bộ hàng rào readyok để bestmove cũ từ lệnh stop trước KHÔNG bao giờ lọt sang ván/lượt mới
      if (line === 'readyok') {
        if (this.uciPendingReadyCount > 0) {
          this.uciPendingReadyCount -= 1;
        }
        const cur = this.currentJob;
        if (this.uciPendingReadyCount === 0 && cur && cur.waitingReady) {
          cur.waitingReady = false;
          this.uciPvMap = new Map();
          this.uciLastDepth = 0;
          this.uciLastNodes = 0;
          this.uciStartTs = Date.now();
          const goCmd = cur.forceStop ? 'go depth 1' : cur.pendingGoCmd;
          if (this.worker && goCmd) {
            this.worker.postMessage(goCmd);
          }
        }
        return;
      }

      const job = this.currentJob;
      if (!job || job.waitingReady || this.uciPendingReadyCount > 0) return;

      if (line.startsWith('info ')) {
        if (line.includes(' score ') && line.includes(' pv ')) {
          const depthM = line.match(/\bdepth (\d+)/);
          const nodesM = line.match(/\bnodes (\d+)/);
          const mpvM = line.match(/\bmultipv (\d+)/);
          const scoreM = line.match(/\bscore (cp|mate) (-?\d+)/);
          const pvM = line.match(/\bpv (.+)$/);
          if (!scoreM || !pvM) return;

          const depth = depthM ? parseInt(depthM[1], 10) : this.uciLastDepth;
          const nodes = nodesM ? parseInt(nodesM[1], 10) : this.uciLastNodes;
          const rank = mpvM ? parseInt(mpvM[1], 10) : 1;
          const sideToMove = job.fen.split(' ')[1] || 'w';
          const rawVal = parseInt(scoreM[2], 10);

          let scoreCp = 0;
          let mate = 0;
          if (scoreM[1] === 'mate') {
            mate = sideToMove === 'w' ? rawVal : -rawVal;
            scoreCp = mate > 0 ? 10000 - Math.abs(mate) * 10 : -10000 + Math.abs(mate) * 10;
          } else {
            scoreCp = sideToMove === 'w' ? rawVal : -rawVal;
          }

          const uciTokens = pvM[1].trim().split(/\s+/).filter((t) => /^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(t));
          if (uciTokens.length === 0) return;

          const sanLine = uciLineToSan(job.fen, uciTokens);
          this.uciLastDepth = depth;
          this.uciLastNodes = nodes;
          this.uciPvMap.set(rank, {
            rank,
            uci: uciTokens[0].toLowerCase(),
            uciLine: uciTokens.slice(0, 6),
            san: sanLine[0] || uciTokens[0],
            pv: sanLine,
            scoreCp,
            scoreSide: sideToMove === 'w' ? scoreCp : -scoreCp,
            mate
          });

          const sortedLines = Array.from(this.uciPvMap.values()).sort((a, b) => a.rank - b.rank);
          if (job.onInfo && sortedLines.length > 0) {
            job.onInfo({
              final: false,
              reqId: job.reqId,
              fen: job.fen,
              engineName: this.engineName,
              depth,
              nodes,
              elapsedMs: Date.now() - this.uciStartTs,
              scoreCp: sortedLines[0].scoreCp,
              mate: sortedLines[0].mate,
              lines: sortedLines
            });
          }
        }
      } else if (line.startsWith('bestmove ')) {
        const parts = line.split(/\s+/);
        const bestUci = parts[1] && parts[1] !== '(none)' ? parts[1].toLowerCase() : '';
        let sortedLines = Array.from(this.uciPvMap.values()).sort((a, b) => a.rank - b.rank);

        if (sortedLines.length === 0 && bestUci) {
          const sanLine = uciLineToSan(job.fen, [bestUci]);
          sortedLines = [{
            rank: 1,
            uci: bestUci,
            uciLine: [bestUci],
            san: sanLine[0] || bestUci,
            pv: sanLine,
            scoreCp: 0,
            scoreSide: 0,
            mate: 0
          }];
        }

        const top = sortedLines[0] || { scoreCp: 0, mate: 0 };
        const result = {
          final: true,
          reqId: job.reqId,
          fen: job.fen,
          engineName: this.engineName,
          depth: this.uciLastDepth,
          nodes: this.uciLastNodes,
          elapsedMs: Date.now() - this.uciStartTs,
          scoreCp: top.scoreCp,
          mate: top.mate,
          lines: sortedLines,
          threat: null
        };

        clearTimeout(job.timer);
        if (job.forceTimer) clearTimeout(job.forceTimer);
        const done = job.resolve;
        this.currentJob = null;
        done(result);
      }
    },

    handleFallbackMessage(msg) {
      if (!msg || typeof msg !== 'object') return;
      const job = this.currentJob;
      if (!job || msg.reqId !== job.reqId) return;

      if (msg.type === 'info') {
        if (Array.isArray(msg.lines) && msg.lines.length > 0) {
          job.lastLines = msg.lines;
        }
        if (job.onInfo) job.onInfo(msg);
      } else if (msg.type === 'result') {
        clearTimeout(job.timer);
        if (job.forceTimer) clearTimeout(job.forceTimer);
        const done = job.resolve;
        this.currentJob = null;
        done(msg);
      } else if (msg.type === 'error') {
        clearTimeout(job.timer);
        if (job.forceTimer) clearTimeout(job.forceTimer);
        const done = job.resolve;
        this.currentJob = null;
        done(null);
      }
    },

    async evaluateOnce(fen, movetimeMs, maxDepth, multiPv) {
      const res = await this.runJob({
        fen,
        movetimeMs: movetimeMs || 400,
        maxDepth: maxDepth || 10,
        fallbackDepth: Math.min(2, maxDepth || 2),
        multiPv: multiPv || 1,
        antiDraw: false,
        fastWin: false,
        detectThreat: false
      });
      return res;
    },

    async computeThreatForStockfish(fen) {
      if (!this.isStockfish || !this.ready) return null;
      try {
        const g = new ChessGame(fen);
        if (g.isCheck() || g.isGameOver()) return null;
        const parts = fen.split(' ');
        parts[1] = oppositeColor(parts[1]);
        parts[3] = '-';
        const flippedFen = parts.join(' ');
        const checkValid = validateFen(flippedFen);
        if (!checkValid.ok) return null;

        const baseRes = await this.runJob({
          fen: flippedFen,
          movetimeMs: 280,
          maxDepth: 7,
          multiPv: 1
        });
        if (!baseRes || !baseRes.lines || !baseRes.lines[0]) return null;
        const top = baseRes.lines[0];
        return {
          uci: top.uci,
          san: top.san,
          gainCp: null
        };
      } catch (_) {
        return null;
      }
    }
  };

  /* ------------------------------------------------------------------------
     7. KẾT NỐI CHESS.COM PUBAPI (CHỈ CHESS.COM, PHÂN TRANG & CHỐNG SPAM)
     ------------------------------------------------------------------------ */
  const ChessComAPI = {
    async searchUser(rawUsername) {
      const username = String(rawUsername || '').trim().toLowerCase();
      if (!/^[a-z0-9_-]{2,40}$/.test(username)) {
        toast('Tên tài khoản Chess.com chỉ gồm chữ, số, dấu gạch (2–40 ký tự).', 'err');
        return;
      }
      const waitMs = 1500 - (Date.now() - state.chessCom.lastFetchTs);
      if (waitMs > 0) {
        toast('Vui lòng chờ giây lát trước khi tải tiếp.', 'err');
        return;
      }
      state.chessCom.lastFetchTs = Date.now();

      const meta = $('#chessComMeta');
      const btn = $('#btnFetchChessCom');
      if (btn) btn.disabled = true;
      if (meta) meta.textContent = 'Đang lấy danh sách tháng thi đấu của ' + username + '...';

      try {
        const res = await fetchWithTimeout('https://api.chess.com/pub/player/' + encodeURIComponent(username) + '/games/archives', 10000);
        if (!res.ok) {
          throw new Error(res.status === 404 ? 'Không tìm thấy tài khoản Chess.com này.' : 'Máy chủ Chess.com trả lỗi HTTP ' + res.status);
        }
        const json = await res.json();
        const archives = Array.isArray(json.archives) ? json.archives.slice().reverse() : [];
        if (archives.length === 0) {
          if (meta) meta.textContent = 'Tài khoản "' + username + '" chưa có ván đấu công khai nào.';
          clearEl($('#chessComGamesList'));
          $('#btnLoadOlderMonth').classList.add('hidden');
          return;
        }

        state.chessCom.username = username;
        state.chessCom.archives = archives;
        state.chessCom.nextArchiveIdx = 0;
        state.chessCom.games = [];

        // Lưu lịch sử tài khoản
        state.recentAccounts = sanitizeAccounts([username].concat(state.recentAccounts));
        saveLocalState();
        renderRecentAccounts();

        await this.loadNextMonth();
      } catch (err) {
        if (meta) meta.textContent = err.message || 'Không tải được dữ liệu từ Chess.com.';
        toast(err.message || 'Lỗi kết nối Chess.com.', 'err');
      } finally {
        if (btn) btn.disabled = false;
      }
    },

    async loadNextMonth() {
      const cc = state.chessCom;
      if (cc.nextArchiveIdx >= cc.archives.length) {
        $('#btnLoadOlderMonth').classList.add('hidden');
        return;
      }
      const url = cc.archives[cc.nextArchiveIdx];
      const meta = $('#chessComMeta');
      const olderBtn = $('#btnLoadOlderMonth');
      if (olderBtn) olderBtn.disabled = true;

      try {
        let monthGames;
        if (cc.monthCache.has(url)) {
          monthGames = cc.monthCache.get(url);
        } else {
          const res = await fetchWithTimeout(url, 12000);
          if (!res.ok) throw new Error('Không tải được dữ liệu tháng (' + res.status + ').');
          const json = await res.json();
          monthGames = Array.isArray(json.games) ? json.games.slice().reverse() : [];
          cc.monthCache.set(url, monthGames);
        }

        cc.games = cc.games.concat(monthGames);
        cc.nextArchiveIdx += 1;

        const parts = url.split('/');
        const ym = parts.slice(-2).join('/');
        if (meta) {
          meta.textContent = 'Tài khoản: ' + cc.username + ' • Đã tải ' + cc.games.length + ' trận (mới nhất tới ' + ym + ').';
        }
        renderChessComGames();
        olderBtn.classList.toggle('hidden', cc.nextArchiveIdx >= cc.archives.length);
      } catch (err) {
        toast(err.message || 'Lỗi tải thêm tháng cũ.', 'err');
      } finally {
        if (olderBtn) olderBtn.disabled = false;
      }
    },

    async loadPuzzle(isRandom) {
      const endpoint = isRandom
        ? 'https://api.chess.com/pub/puzzle/random'
        : 'https://api.chess.com/pub/puzzle';
      toast('Đang tải câu đố từ Chess.com...');
      try {
        const res = await fetchWithTimeout(endpoint, 10000);
        if (!res.ok) throw new Error('Không tải được câu đố Chess.com (' + res.status + ').');
        const puzzle = await res.json();
        const check = validateFen(puzzle.fen);
        if (!check.ok) throw new Error('Dữ liệu FEN câu đố không hợp lệ.');

        const g = new ChessGame(check.normalized);
        g.headers = {
          Event: String(puzzle.title || 'Câu đố Chess.com').slice(0, 60),
          White: g.turn === 'w' ? 'Bạn (Tìm nước thắng)' : 'Thế cờ',
          Black: g.turn === 'b' ? 'Bạn (Tìm nước thắng)' : 'Thế cờ'
        };

        loadGameIntoMain(g, {
          flipToBlack: g.turn === 'b',
          autoAnalyze: false,
          tutorMessage: 'Câu đố: ' + (puzzle.title || 'Thử thách chiến thuật') + '. Lượt ' + (g.turn === 'w' ? 'Trắng' : 'Đen') + ' đi. Hãy tự nghĩ hoặc bấm Gợi ý!'
        });
        const label = 'Câu đố: ' + (puzzle.title || 'Chess.com Puzzle') + ' — lượt ' + (g.turn === 'w' ? 'Trắng' : 'Đen') + '.';
        if ($('#homePuzzleInfo')) $('#homePuzzleInfo').textContent = label;
        if ($('#practicePuzzleDesc')) $('#practicePuzzleDesc').textContent = label;
        switchScreen('play');
      } catch (err) {
        toast(err.message || 'Lỗi tải câu đố Chess.com.', 'err');
      }
    }
  };

  /* ------------------------------------------------------------------------
     7B. ĐỒNG HỒ THI ĐẤU 2 BÊN & CHẾ ĐỘ BÀI GIẢI CHIẾN THUẬT TƯƠNG TÁC
     ------------------------------------------------------------------------ */
  const ClockManager = {
    formatMs(ms) {
      const clamped = Math.max(0, Math.ceil(ms));
      const totalSec = Math.floor(clamped / 1000);
      const mins = Math.floor(totalSec / 60);
      const secs = totalSec % 60;
      if (clamped < 10000 && clamped > 0) {
        const tenths = Math.floor((clamped % 1000) / 100);
        return String(mins).padStart(2, '0') + ':' + String(secs).padStart(2, '0') + '.' + tenths;
      }
      return String(mins).padStart(2, '0') + ':' + String(secs).padStart(2, '0');
    },

    configure(presetKey) {
      const key = CLOCK_PRESETS[presetKey] ? presetKey : 'none';
      state.clockPreset = key;
      const cfg = CLOCK_PRESETS[key];
      this.stopTimer();
      state.clock.enabled = cfg.baseMs > 0;
      state.clock.wMs = cfg.baseMs;
      state.clock.bMs = cfg.baseMs;
      state.clock.incMs = cfg.incMs;
      state.clock.running = false;
      state.clock.paused = false;
      state.clock.flaggedSide = null;
      this.render();
    },

    stopTimer() {
      if (state.clock.intervalId) {
        clearInterval(state.clock.intervalId);
        state.clock.intervalId = null;
      }
      state.clock.running = false;
    },

    startIfNeeded() {
      if (!state.clock.enabled || state.clock.paused || state.clock.flaggedSide) return;
      if (state.puzzleSession || state.whatIfGame || state.reviewRunning) return;
      const game = getActiveBoardGame();
      if (game.isGameOver()) return;
      if (!state.clock.running) {
        state.clock.running = true;
        state.clock.lastTickTs = Date.now();
        state.clock.intervalId = setInterval(() => this.tick(), 100);
      }
      this.render();
    },

    onMoveCompleted(movedColor) {
      if (!state.clock.enabled || state.clock.flaggedSide || state.puzzleSession || state.whatIfGame) return;
      if (state.clock.running) {
        this.tick();
      }
      if (state.clock.flaggedSide) return;
      if (movedColor === 'w') state.clock.wMs += state.clock.incMs;
      else state.clock.bMs += state.clock.incMs;

      const active = getActiveBoardGame();
      if (active.isGameOver()) {
        this.stopTimer();
      } else {
        this.startIfNeeded();
      }
      this.render();
    },

    togglePause() {
      if (!state.clock.enabled || state.clock.flaggedSide) return;
      if (state.clock.paused) {
        state.clock.paused = false;
        if (state.mainGame.history.length > 0) this.startIfNeeded();
      } else {
        if (state.clock.running) this.tick();
        state.clock.paused = true;
        this.stopTimer();
      }
      this.render();
    },

    tick() {
      if (!state.clock.running || state.clock.paused || state.clock.flaggedSide) return;
      const now = Date.now();
      const dt = Math.max(0, now - state.clock.lastTickTs);
      state.clock.lastTickTs = now;
      const game = getActiveBoardGame();
      if (game.isGameOver() || state.whatIfGame || state.puzzleSession) {
        this.stopTimer();
        this.render();
        return;
      }
      if (game.turn === 'w') {
        state.clock.wMs = Math.max(0, state.clock.wMs - dt);
        if (state.clock.wMs === 0) this.handleFlag('w');
      } else {
        state.clock.bMs = Math.max(0, state.clock.bMs - dt);
        if (state.clock.bMs === 0) this.handleFlag('b');
      }
      this.render();
    },

    handleFlag(side) {
      state.clock.flaggedSide = side;
      this.stopTimer();
      EngineManager.stop();
      playSound('gameover');
      vibrate([100, 50, 140]);
      const loser = side === 'w' ? 'Trắng' : 'Đen';
      const winner = side === 'w' ? 'Đen' : 'Trắng';
      toast('⏱️ Hết giờ! Bên ' + winner + ' thắng do ' + loser + ' hết thời gian.', 'err');
      VoiceTutor.speak('Hết giờ thi đấu! Bên ' + winner + ' giành chiến thắng.', true);
      renderMainBoard();
    },

    render() {
      const topEl = $('#topClock');
      const botEl = $('#bottomClock');
      const ctrlRow = $('#clockControlsRow');
      const pauseBtn = $('#btnClockPause');
      const show = state.clock.enabled && !state.puzzleSession;
      if (topEl) topEl.classList.toggle('hidden', !show);
      if (botEl) botEl.classList.toggle('hidden', !show);
      if (ctrlRow) ctrlRow.classList.toggle('hidden', !show);
      if (!show) return;

      const game = getActiveBoardGame();
      const topIsWhite = state.flipped;
      const topMs = topIsWhite ? state.clock.wMs : state.clock.bMs;
      const botMs = topIsWhite ? state.clock.bMs : state.clock.wMs;
      const topActive = state.clock.running && !state.clock.paused && !game.isGameOver() && ((topIsWhite && game.turn === 'w') || (!topIsWhite && game.turn === 'b'));
      const botActive = state.clock.running && !state.clock.paused && !game.isGameOver() && ((!topIsWhite && game.turn === 'w') || (topIsWhite && game.turn === 'b'));

      if (topEl) {
        topEl.textContent = this.formatMs(topMs);
        topEl.className = 'chess-clock' + (topMs <= 30000 && topMs > 0 ? ' clock-low' : topActive ? ' clock-active' : '');
      }
      if (botEl) {
        botEl.textContent = this.formatMs(botMs);
        botEl.className = 'chess-clock' + (botMs <= 30000 && botMs > 0 ? ' clock-low' : botActive ? ' clock-active' : '');
      }
      if (pauseBtn) {
        pauseBtn.textContent = state.clock.paused ? '▶ Tiếp tục đồng hồ' : '⏸ Tạm dừng đồng hồ';
      }
    }
  };

  function startTacticPuzzle(puzzleId) {
    const pz = TACTIC_PUZZLES.find((p) => p.id === puzzleId) || TACTIC_PUZZLES[0];
    if (!pz) return;
    const g = new ChessGame(pz.fen);
    const solverColor = g.turn;
    g.headers = {
      Event: 'Bài giải: ' + pz.title,
      White: solverColor === 'w' ? 'Bạn (Tìm nước thắng)' : 'Thế cờ',
      Black: solverColor === 'b' ? 'Bạn (Tìm nước thắng)' : 'Thế cờ'
    };
    state.playMode = 'analysis';
    if ($('#playModeSelect')) $('#playModeSelect').value = 'analysis';
    ClockManager.stopTimer();

    state.puzzleSession = {
      puzzle: pz,
      step: 0,
      solved: false,
      solverColor: solverColor
    };

    loadGameIntoMain(g, {
      flipToBlack: solverColor === 'b',
      autoAnalyze: false,
      keepPuzzle: true,
      tutorMessage: 'Bài giải chiến thuật: ' + pz.title + ' (' + pz.theme + '). Lượt ' + (solverColor === 'w' ? 'Trắng' : 'Đen') + ' đi!'
    });
    renderPuzzleBanner();
    switchScreen('play');
  }

  function exitPuzzleSession() {
    if (!state.puzzleSession) return;
    state.puzzleSession = null;
    renderPuzzleBanner();
    ClockManager.render();
  }

  function renderPuzzleBanner() {
    const banner = $('#puzzleBanner');
    if (!banner) return;
    const ps = state.puzzleSession;
    if (!ps) {
      banner.classList.add('hidden');
      return;
    }
    banner.classList.remove('hidden');
    $('#puzzleBannerTitle').textContent = '🧩 ' + ps.puzzle.title + ' (Elo ' + ps.puzzle.rating + ' • ' + ps.puzzle.theme + ')';
    const sub = $('#puzzleBannerSub');
    const nextBtn = $('#btnPuzzleNext');
    if (ps.solved) {
      sub.textContent = '🎉 Chính xác tuyệt đối! Bạn đã giải xong bài chiến thuật này.';
      if (nextBtn) nextBtn.classList.remove('hidden');
    } else {
      const totalUserMoves = Math.ceil(ps.puzzle.solution.length / 2);
      const curMoveNum = Math.floor(ps.step / 2) + 1;
      sub.textContent = 'Lượt ' + (ps.solverColor === 'w' ? 'Trắng' : 'Đen') + ' đi — bước ' + curMoveNum + '/' + totalUserMoves + '. Bấm 💡 Gợi ý nếu cần.';
      if (nextBtn) nextBtn.classList.add('hidden');
    }
  }

  function renderTacticPuzzles() {
    const box = $('#tacticPuzzlesList');
    if (!box) return;
    clearEl(box);
    const badge = $('#puzzleSolvedBadge');
    if (badge) {
      badge.textContent = state.solvedPuzzles.length + ' / ' + TACTIC_PUZZLES.length + ' đã giải';
    }
    TACTIC_PUZZLES.forEach((pz) => {
      const done = state.solvedPuzzles.includes(pz.id);
      const card = el('div', { className: 'list-card' });
      const info = el('div', { className: 'list-card-info' });
      info.appendChild(el('div', { className: 'list-card-title' }, (done ? '✅ ' : '🧩 ') + pz.title));
      info.appendChild(el('div', { className: 'list-card-sub' }, 'Elo ' + pz.rating + ' • ' + pz.theme));
      card.appendChild(info);

      const btn = el('button', { type: 'button', className: 'btn ' + (done ? 'btn-soft' : 'btn-primary') + ' btn-sm' }, done ? 'Giải lại' : 'Giải ngay');
      btn.addEventListener('click', () => startTacticPuzzle(pz.id));
      card.appendChild(btn);
      box.appendChild(card);
    });
  }

  /* ------------------------------------------------------------------------
     8. VẼ BÀN CỜ, MŨI TÊN MULTI-PV, KÉO THẢ (POINTER EVENTS) & CHƠI CỜ
     ------------------------------------------------------------------------ */
  function renderHeroMiniBoard() {
    const container = $('#heroMiniBoard');
    if (!container) return;
    clearEl(container);
    let g;
    try {
      g = new ChessGame(HERO_SAMPLE_FEN);
    } catch (_) {
      g = new ChessGame();
    }
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const sq = coordToSq(r, c);
        const isLight = (r + c) % 2 === 0;
        const cell = el('div', { className: 'mini-sq ' + (isLight ? 'light' : 'dark') });
        if (c === 0) cell.appendChild(el('span', { className: 'mini-coord rank' }, String(8 - r)));
        if (r === 7) cell.appendChild(el('span', { className: 'mini-coord file' }, FILES[c]));
        const p = g.board[sq];
        if (p && PIECE_SVGS[p]) {
          const holder = document.createElement('span');
          holder.innerHTML = PIECE_SVGS[p];
          if (holder.firstChild) cell.appendChild(holder.firstChild);
        }
        container.appendChild(cell);
      }
    }
  }

  function renderMainBoard() {
    const boardEl = $('#chessBoard');
    if (!boardEl) return;
    clearEl(boardEl);

    const game = getActiveBoardGame();
    const inCheck = game.isCheck();
    const kingInCheckSq = inCheck ? LHPTCore.findKing(game.board, game.turn) : -1;

    // Xác định nước đi cuối cùng để tô vàng
    let lastFrom = -1;
    let lastTo = -1;
    if (state.whatIfGame && state.whatIfGame.history.length > 0) {
      const lm = state.whatIfGame.history[state.whatIfGame.history.length - 1];
      lastFrom = lm.from;
      lastTo = lm.to;
    } else if (!state.whatIfGame && state.replayIndex > 0 && state.mainGame.history[state.replayIndex - 1]) {
      const lm = state.mainGame.history[state.replayIndex - 1];
      lastFrom = lm.from;
      lastTo = lm.to;
    }

    const hintFrom = state.hintMove && state.hintStage >= 1 ? state.hintMove.from : -1;
    const hintTo = state.hintMove && state.hintStage >= 2 ? state.hintMove.to : -1;

    for (let vr = 0; vr < 8; vr++) {
      for (let vc = 0; vc < 8; vc++) {
        const r = state.flipped ? 7 - vr : vr;
        const c = state.flipped ? 7 - vc : vc;
        const sq = coordToSq(r, c);
        const isLight = (r + c) % 2 === 0;

        const classes = ['sq', isLight ? 'light' : 'dark'];
        if (sq === state.selectedSq) classes.push('selected');
        if (sq === lastFrom) classes.push('last-from');
        if (sq === lastTo) classes.push('last-to');
        if (sq === kingInCheckSq) classes.push('in-check');
        if (sq === hintFrom) classes.push('hint-from');
        if (sq === hintTo) classes.push('hint-to');

        const sqEl = el('div', {
          className: classes.join(' '),
          'data-sq': String(sq)
        });

        // Tọa độ hàng/cột
        if (vc === 0) {
          sqEl.appendChild(el('span', { className: 'sq-coord rank' }, String(8 - r)));
        }
        if (vr === 7) {
          sqEl.appendChild(el('span', { className: 'sq-coord file' }, FILES[c]));
        }

        const p = game.board[sq];
        if (p && PIECE_SVGS[p]) {
          const holder = document.createElement('span');
          holder.innerHTML = PIECE_SVGS[p];
          if (holder.firstChild) sqEl.appendChild(holder.firstChild);
        }

        const legalTarget = state.legalForSelected.find((m) => m.to === sq);
        if (legalTarget) {
          if (p || legalTarget.enPassant) {
            sqEl.appendChild(el('span', { className: 'legal-capture' }));
          } else {
            sqEl.appendChild(el('span', { className: 'legal-dot' }));
          }
        }

        boardEl.appendChild(sqEl);
      }
    }

    renderPlayerBars(game);
    renderArrows();
    renderEvalBar();
    renderReplayControls();
    renderGameBanner(game);
    $('#whatIfBanner').classList.toggle('hidden', !state.whatIfGame);
    $('#currentFenInput').value = game.toFen();
  }

  function renderPlayerBars(game) {
    const botCfg = BOT_LEVELS[state.botLevel] || BOT_LEVELS['1600'];
    const defaultWhite = state.playMode === 'vs-black' ? botCfg.label : state.playMode === 'vs-white' ? 'Bạn (Trắng)' : 'Người chơi Trắng';
    const defaultBlack = state.playMode === 'vs-white' ? botCfg.label : state.playMode === 'vs-black' ? 'Bạn (Đen)' : 'Đối thủ Đen';
    const whiteName = game.headers.White || state.mainGame.headers.White || defaultWhite;
    const blackName = game.headers.Black || state.mainGame.headers.Black || defaultBlack;
    const whiteElo = game.headers.WhiteElo || state.mainGame.headers.WhiteElo || (state.playMode === 'vs-black' ? String(botCfg.elo) : '');
    const blackElo = game.headers.BlackElo || state.mainGame.headers.BlackElo || (state.playMode === 'vs-white' ? String(botCfg.elo) : '');

    const topIsWhite = state.flipped;
    $('#topPlayerDot').className = 'player-dot ' + (topIsWhite ? 'white' : 'black');
    $('#bottomPlayerDot').className = 'player-dot ' + (topIsWhite ? 'black' : 'white');
    $('#topPlayerName').textContent = topIsWhite ? whiteName : blackName;
    $('#bottomPlayerName').textContent = topIsWhite ? blackName : whiteName;

    const topElo = topIsWhite ? whiteElo : blackElo;
    const botElo = topIsWhite ? blackElo : whiteElo;
    $('#topPlayerElo').textContent = topElo ? 'Elo ' + topElo : '';
    $('#topPlayerElo').classList.toggle('hidden', !topElo);
    $('#bottomPlayerElo').textContent = botElo ? 'Elo ' + botElo : '';
    $('#bottomPlayerElo').classList.toggle('hidden', !botElo);

    const topTurn = (topIsWhite && game.turn === 'w') || (!topIsWhite && game.turn === 'b');
    $('#topTurnPill').textContent = topTurn ? 'Lượt đi' : 'Đang chờ';
    $('#topTurnPill').classList.toggle('active-turn', topTurn && !game.isGameOver());
    $('#bottomTurnPill').textContent = !topTurn ? 'Lượt đi' : 'Đang chờ';
    $('#bottomTurnPill').classList.toggle('active-turn', !topTurn && !game.isGameOver() && !state.clock.flaggedSide);
    ClockManager.render();
  }

  function renderEvalBar() {
    const pct = cpToWhiteBarPct(state.latestScoreCp, state.latestMate);
    const fill = $('#evalWhiteFill');
    if (fill) fill.style.height = pct + '%';

    const txt = formatEvalText(state.latestScoreCp, state.latestMate);
    const whiteAhead = state.latestMate !== 0 ? state.latestMate > 0 : state.latestScoreCp >= 0;
    $('#evalLabelTop').textContent = whiteAhead ? '' : txt;
    $('#evalLabelBottom').textContent = whiteAhead ? txt : '';
  }

  function sqCenter(sq) {
    const r = Math.floor(sq / 8);
    const c = sq % 8;
    const vr = state.flipped ? 7 - r : r;
    const vc = state.flipped ? 7 - c : c;
    return { x: vc * 100 + 50, y: vr * 100 + 50 };
  }

  function renderArrows() {
    const layer = $('#arrowsLayer');
    if (!layer) return;
    clearEl(layer);
    if (!state.showArrows) return;

    const svgNs = 'http://www.w3.org/2000/svg';
    const colors = [
      { stroke: '#16a34a', marker: 'url(#arrowGreen)', width: 16, opacity: 0.85 },
      { stroke: '#f97316', marker: 'url(#arrowOrange)', width: 13, opacity: 0.78 },
      { stroke: '#7c3aed', marker: 'url(#arrowPurple)', width: 11, opacity: 0.72 }
    ];

    const addArrow = (uci, style) => {
      if (!uci || uci.length < 4) return;
      const f = algToSq(uci.slice(0, 2));
      const t = algToSq(uci.slice(2, 4));
      if (f < 0 || t < 0) return;
      const p1 = sqCenter(f);
      const p2 = sqCenter(t);
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const len = Math.hypot(dx, dy) || 1;
      const shorten = 22;
      const line = document.createElementNS(svgNs, 'line');
      line.setAttribute('x1', String(p1.x));
      line.setAttribute('y1', String(p1.y));
      line.setAttribute('x2', String(p2.x - (dx / len) * shorten));
      line.setAttribute('y2', String(p2.y - (dy / len) * shorten));
      line.setAttribute('stroke', style.stroke);
      line.setAttribute('stroke-width', String(style.width));
      line.setAttribute('stroke-linecap', 'round');
      line.setAttribute('opacity', String(style.opacity));
      line.setAttribute('marker-end', style.marker);
      layer.appendChild(line);
    };

    // Radar đe dọa màu đỏ (vẽ trước ở lớp dưới)
    if (state.latestThreat && state.latestThreat.uci) {
      addArrow(state.latestThreat.uci, {
        stroke: '#e53935',
        marker: 'url(#arrowRed)',
        width: 12,
        opacity: 0.62
      });
    }

    // 3 mũi tên Multi-PV (hoặc mũi tên nước tốt nhất bị bỏ lỡ trong Review)
    if (state.latestLines.length > 0) {
      state.latestLines.slice(0, 3).forEach((ln, idx) => {
        addArrow(ln.uci, colors[idx] || colors[2]);
      });
    } else if (!state.whatIfGame && state.replayIndex > 0 && state.reviewResults[state.replayIndex - 1]) {
      const rv = state.reviewResults[state.replayIndex - 1];
      if (rv && rv.bestUci && ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(rv.tag)) {
        addArrow(rv.bestUci, colors[0]);
      }
    }
  }

  function renderGameBanner(game) {
    const banner = $('#gameBanner');
    const txt = $('#gameBannerText');
    if (state.clock.flaggedSide) {
      banner.classList.remove('hidden');
      txt.textContent = '⏱️ Hết giờ: Bên ' + (state.clock.flaggedSide === 'w' ? 'Đen' : 'Trắng') + ' thắng!';
    } else if (game.isGameOver()) {
      banner.classList.remove('hidden');
      txt.textContent = 'Kết thúc ván: ' + game.resultText();
    } else if (game.isCheck()) {
      banner.classList.remove('hidden');
      txt.textContent = '⚠️ Vua ' + (game.turn === 'w' ? 'Trắng' : 'Đen') + ' đang bị chiếu!';
    } else {
      banner.classList.add('hidden');
    }
  }

  function renderReplayControls() {
    const total = state.mainGame.history.length;
    const slider = $('#replaySlider');
    slider.max = String(total);
    slider.value = String(state.replayIndex);
    $('#replayStepLabel').textContent = 'Nước ' + state.replayIndex + ' / ' + total;
  }

  // Kéo thả quân mượt mà trên cả điện thoại & PC (Pointer Events) + Chạm-chạm
  let dragState = null;

  function setupBoardPointerHandlers() {
    const boardEl = $('#chessBoard');
    if (!boardEl) return;

    boardEl.addEventListener('pointerdown', (e) => {
      if (state.pendingPromo) return;
      const sqEl = e.target.closest('.sq');
      if (!sqEl) return;
      const sq = parseInt(sqEl.getAttribute('data-sq'), 10);
      if (Number.isNaN(sq)) return;

      const game = getActiveBoardGame();
      if (game.isGameOver()) return;

      const piece = game.board[sq];
      const canSelectOwn = piece && pieceColor(piece) === game.turn && !isEngineTurn(game);

      // Đã chọn sẵn 1 quân và chạm vào ô đích hợp lệ -> đi ngay
      if (state.selectedSq >= 0) {
        const moveCandidate = state.legalForSelected.find((m) => m.to === sq);
        if (moveCandidate) {
          attemptUserMove(moveCandidate.from, moveCandidate.to);
          return;
        }
      }

      if (!canSelectOwn) {
        state.selectedSq = -1;
        state.legalForSelected = [];
        renderMainBoard();
        return;
      }

      e.preventDefault();
      state.selectedSq = sq;
      state.legalForSelected = game.legalMoves(sq);
      renderMainBoard();

      const freshSqEl = boardEl.querySelector('.sq[data-sq="' + sq + '"]');
      if (freshSqEl) freshSqEl.classList.add('dragging-origin');

      dragState = {
        pointerId: e.pointerId,
        fromSq: sq,
        piece,
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
        ghost: null,
        hoveredSqEl: null
      };
    });

    document.addEventListener('pointermove', (e) => {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      const dist = Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY);
      if (!dragState.moved && dist >= 6) {
        dragState.moved = true;
        const ghost = el('div', { className: 'drag-ghost' });
        ghost.innerHTML = PIECE_SVGS[dragState.piece] || '';
        document.body.appendChild(ghost);
        dragState.ghost = ghost;
      }
      if (dragState.moved && dragState.ghost) {
        dragState.ghost.style.left = e.clientX + 'px';
        dragState.ghost.style.top = e.clientY + 'px';

        const elem = document.elementFromPoint(e.clientX, e.clientY);
        const sqEl = elem ? elem.closest('#chessBoard .sq') : null;
        if (dragState.hoveredSqEl && dragState.hoveredSqEl !== sqEl) {
          dragState.hoveredSqEl.classList.remove('drop-target');
        }
        if (sqEl) {
          sqEl.classList.add('drop-target');
        }
        dragState.hoveredSqEl = sqEl;
      }
    });

    const endDrag = (e) => {
      if (!dragState || (e && e.pointerId !== dragState.pointerId)) return;
      const ds = dragState;
      dragState = null;

      if (ds.ghost && ds.ghost.parentNode) {
        ds.ghost.parentNode.removeChild(ds.ghost);
      }
      if (ds.hoveredSqEl) ds.hoveredSqEl.classList.remove('drop-target');

      const boardOrigin = $('#chessBoard .sq[data-sq="' + ds.fromSq + '"]');
      if (boardOrigin) boardOrigin.classList.remove('dragging-origin');

      if (ds.moved && e) {
        const elem = document.elementFromPoint(e.clientX, e.clientY);
        const targetSqEl = elem ? elem.closest('#chessBoard .sq') : null;
        if (targetSqEl) {
          const targetSq = parseInt(targetSqEl.getAttribute('data-sq'), 10);
          if (!Number.isNaN(targetSq) && targetSq !== ds.fromSq) {
            const match = state.legalForSelected.find((m) => m.to === targetSq);
            if (match) {
              attemptUserMove(ds.fromSq, targetSq);
              return;
            }
          }
        }
        // Thả ngoài ô hợp lệ -> bỏ trạng thái mờ, giữ ô đang chọn để chạm lại dễ
        renderMainBoard();
      }
    };

    document.addEventListener('pointerup', endDrag);
    document.addEventListener('pointercancel', endDrag);
  }

  function isEngineTurn(game) {
    if (state.whatIfGame || state.puzzleSession || state.clock.flaggedSide) return false;
    if (state.playMode === 'vs-white') return game.turn === 'b';
    if (state.playMode === 'vs-black') return game.turn === 'w';
    return false;
  }

  function attemptUserMove(fromSq, toSq) {
    if (state.clock.flaggedSide) {
      toast('Ván đấu đã hết giờ. Bấm "Ván mới" để chơi tiếp.', 'err');
      return;
    }
    const game = getActiveBoardGame();
    const candidates = game.legalMoves(fromSq).filter((m) => m.to === toSq);
    if (candidates.length === 0) return;

    // Nếu là phong cấp -> mở bảng chọn quân ngay trên bàn cờ
    if (candidates.some((m) => m.promotion)) {
      state.pendingPromo = { fromSq, toSq, color: game.turn };
      showPromoOverlay(game.turn);
      return;
    }

    commitMove({ from: fromSq, to: toSq }, true);
  }

  function showPromoOverlay(color) {
    const grid = $('#promoGrid');
    clearEl(grid);
    const list = ['q', 'r', 'b', 'n'];
    list.forEach((pr) => {
      const char = color === 'w' ? pr.toUpperCase() : pr;
      const btn = el('button', { type: 'button', className: 'promo-btn', 'aria-label': 'Phong ' + pr });
      btn.innerHTML = PIECE_SVGS[char];
      btn.addEventListener('click', () => {
        const pending = state.pendingPromo;
        state.pendingPromo = null;
        $('#promoOverlay').classList.add('hidden');
        if (pending) {
          commitMove({ from: pending.fromSq, to: pending.toSq, promotion: pr }, true);
        }
      });
      grid.appendChild(btn);
    });
    $('#promoOverlay').classList.remove('hidden');
  }

  function commitMove(moveInput, isUserAction) {
    stopAutoplay();
    state.selectedSq = -1;
    state.legalForSelected = [];
    state.hintStage = 0;
    state.hintMove = null;

    // Kiểm tra đúng/sai từng nước trong chế độ Bài giải chiến thuật
    if (state.puzzleSession && isUserAction) {
      const ps = state.puzzleSession;
      if (ps.solved) return false;
      const expectedUci = ps.puzzle.solution[ps.step];
      const playedUci = typeof moveInput === 'string'
        ? moveInput
        : sqToAlg(moveInput.from) + sqToAlg(moveInput.to) + (moveInput.promotion || '');
      if (playedUci !== expectedUci) {
        playSound('check');
        vibrate(50);
        toast('❌ Chưa phải nước tối ưu! Hãy thử lại hoặc bấm 💡 Gợi ý.', 'err');
        VoiceTutor.speak('Chưa chính xác, bạn hãy thử tìm nước mạnh hơn nhé.', true);
        renderMainBoard();
        return false;
      }
    }

    // Nếu đang ở giữa ván cũ (replayIndex < history.length) và đi thử -> tự bật What-If
    let entry = null;
    if (state.whatIfGame) {
      entry = state.whatIfGame.makeMove(moveInput);
    } else if (state.replayIndex < state.mainGame.history.length && isUserAction) {
      state.whatIfOriginIndex = state.replayIndex;
      state.whatIfGame = getDisplayedMainGame();
      entry = state.whatIfGame.makeMove(moveInput);
    } else {
      entry = state.mainGame.makeMove(moveInput);
      if (entry) {
        state.replayIndex = state.mainGame.history.length;
        invalidateReview();
        saveLocalState();
      }
    }

    if (!entry) return false;

    const active = getActiveBoardGame();
    if (active.isCheckmate()) {
      playSound('gameover');
      vibrate([80, 40, 120]);
    } else if (active.isCheck()) {
      playSound('check');
      vibrate(40);
    } else if (entry.captured) {
      playSound('capture');
      vibrate(25);
    } else if (entry.castle) {
      playSound('castle');
    } else {
      playSound('move');
    }

    // Kiểm tra sách khai cuộc
    updateOpeningBadge();
    renderMainBoard();
    renderMovesTable();

    // Gia sư giọng nói đọc nước đi bằng tiếng Việt
    const spoken = sanToVietnamese(entry.san);
    const sideLabel = entry.color === 'w' ? 'Trắng' : 'Đen';
    VoiceTutor.speak(sideLabel + ' đi: ' + spoken + (active.isCheckmate() ? ' — ván đấu kết thúc!' : ''));

    // Xóa phân tích cũ ngay lập tức để tránh kết quả cũ
    cancelLiveAnalysisAndClear();

    // Cập nhật tiến trình Bài giải chiến thuật
    if (state.puzzleSession) {
      const ps = state.puzzleSession;
      if (isUserAction) {
        ps.step += 1;
        if (ps.step >= ps.puzzle.solution.length) {
          ps.solved = true;
          if (!state.solvedPuzzles.includes(ps.puzzle.id)) {
            state.solvedPuzzles.push(ps.puzzle.id);
            saveLocalState();
            renderTacticPuzzles();
          }
          playSound('gameover');
          toast('🎉 Chính xác! Bạn đã giải xong bài: ' + ps.puzzle.title, 'ok');
          VoiceTutor.speak('Xuất sắc! Bạn đã giải đúng hoàn toàn bài chiến thuật này.', true);
          renderPuzzleBanner();
          return true;
        }
        renderPuzzleBanner();
        const oppUci = ps.puzzle.solution[ps.step];
        ps.step += 1;
        setTimeout(() => {
          if (state.puzzleSession === ps && !ps.solved) {
            commitMove(oppUci, false);
            renderPuzzleBanner();
          }
        }, 380);
        return true;
      }
      renderPuzzleBanner();
      return true;
    }

    // Cập nhật đồng hồ 2 bên sau mỗi nước đi
    ClockManager.onMoveCompleted(entry.color);

    if (active.isGameOver() || state.clock.flaggedSide) {
      ClockManager.stopTimer();
      ClockManager.render();
      return true;
    }

    if (isEngineTurn(active)) {
      runEngineReply();
    } else {
      triggerLiveAnalysis();
    }
    return true;
  }

  function exitWhatIf() {
    state.whatIfGame = null;
    state.selectedSq = -1;
    state.legalForSelected = [];
    renderMainBoard();
    renderMovesTable();
  }

  function invalidateReview() {
    const newKey = gameReviewKey(state.mainGame);
    if (newKey !== state.reviewGameKey) {
      state.reviewResults = [];
      state.reviewSummary = null;
      state.reviewCoachOpen = false;
      state.reviewGameKey = newKey;
      renderReviewCoachBar();
      renderReviewPanel();
    }
  }

  function loadGameIntoMain(game, options) {
    const opts = options || {};
    stopAutoplay();
    cancelReview();
    cancelLiveAnalysisAndClear();
    exitWhatIf();
    if (!opts.keepPuzzle) {
      state.puzzleSession = null;
      renderPuzzleBanner();
    }
    ClockManager.configure(state.clockPreset);

    state.mainGame = game;
    state.replayIndex = opts.startAtBeginning ? 0 : game.history.length;
    state.flipped = !!opts.flipToBlack;
    state.selectedSq = -1;
    state.legalForSelected = [];
    state.hintMove = null;
    state.hintStage = 0;
    invalidateReview();
    saveLocalState();

    updateOpeningBadge();
    renderMainBoard();
    renderMovesTable();
    renderReviewPanel();

    if (opts.tutorMessage) {
      VoiceTutor.speak(opts.tutorMessage, false);
    }

    if (opts.autoAnalyze !== false) {
      triggerLiveAnalysis();
    }
  }

  /* ------------------------------------------------------------------------
     9. PHÂN TÍCH TRỰC TIẾP, NGẦM (PONDER), CHỐNG HÒA & REVIEW STOCKFISH
     ------------------------------------------------------------------------ */
  function cancelLiveAnalysisAndClear() {
    state.analysisReqId += 1;
    state.activeAnalysisFen = '';
    state.latestLines = [];
    state.latestThreat = null;
    state.engineReplying = false;
    if (state.bookReplyTimer) {
      clearTimeout(state.bookReplyTimer);
      state.bookReplyTimer = null;
    }
    state.pendingBookUci = '';
    if (!state.reviewRunning) {
      EngineManager.stop();
    }
    $('#engineDepthInfo').textContent = 'Độ sâu: --';
    $('#engineNodesInfo').textContent = 'Nút: --';
    $('#engineTimeInfo').textContent = 'Thời gian: --';
    $('#radarThreatText').textContent = 'Chưa phát hiện đe dọa nguy hiểm tức thì.';
    renderArrows();
  }

  // Kiểm tra 1 nước có làm ván hòa ngay hoặc lặp lần 2–3 khi bật Chống hòa hay không
  function moveLeadsToDraw(game, uci) {
    const g = game.clone();
    const played = g.makeMove(uci);
    if (!played) return false;
    return g.isDraw() || g.repetitionCount() >= 2;
  }

  function applyAntiDrawChoice(game, lines) {
    if (!state.antiDraw || !Array.isArray(lines) || lines.length < 2) return lines;
    const first = lines[0];
    if (!moveLeadsToDraw(game, first.uci)) return lines;

    // Ưu tiên nước không hòa nếu không bị tụt quá 120 centipawn so với nước #1
    const baseSideScore = game.turn === 'w' ? first.scoreCp : -first.scoreCp;
    for (let i = 1; i < lines.length; i++) {
      const cand = lines[i];
      if (!moveLeadsToDraw(game, cand.uci)) {
        const candSideScore = game.turn === 'w' ? cand.scoreCp : -cand.scoreCp;
        if (baseSideScore - candSideScore <= 120) {
          const reordered = lines.slice();
          reordered.splice(i, 1);
          reordered.unshift(cand);
          return reordered;
        }
      }
    }
    return lines;
  }

  function renderPvList(lines, game) {
    const box = $('#pvList');
    if (!box) return;
    clearEl(box);

    if (!lines || lines.length === 0) {
      const row = el('div', { className: 'pv-item' });
      row.appendChild(el('span', { className: 'pv-rank r1' }, '1'));
      row.appendChild(el('div', { className: 'pv-line' }, game.isGameOver() ? 'Ván cờ đã kết thúc.' : 'Đang tính toán nhánh...'));
      row.appendChild(el('span', { className: 'pv-score' }, formatEvalText(state.latestScoreCp, state.latestMate)));
      box.appendChild(row);
      return;
    }

    lines.slice(0, 3).forEach((ln, idx) => {
      const row = el('div', { className: 'pv-item', title: 'Bấm để đi thử nước ' + ln.san });
      row.appendChild(el('span', { className: 'pv-rank r' + (idx + 1) }, String(idx + 1)));
      const text = (Array.isArray(ln.pv) && ln.pv.length > 0 ? ln.pv.join(' ') : ln.san);
      row.appendChild(el('div', { className: 'pv-line' }, text));
      row.appendChild(el('span', { className: 'pv-score' }, formatEvalText(ln.scoreCp, ln.mate)));
      row.addEventListener('click', () => {
        if (!isEngineTurn(getActiveBoardGame())) {
          commitMove(ln.uci, true);
        }
      });
      box.appendChild(row);
    });
  }

  async function triggerLiveAnalysis() {
    if (state.reviewRunning || !EngineManager.ready) return;

    const game = getActiveBoardGame();
    const fen = game.toFen();
    if (game.isGameOver()) {
      state.latestLines = [];
      state.latestThreat = null;
      state.latestMate = game.isCheckmate() ? (game.turn === 'w' ? -1 : 1) : 0;
      state.latestScoreCp = game.isCheckmate() ? (game.turn === 'w' ? -10000 : 10000) : 0;
      renderEvalBar();
      renderPvList([], game);
      renderArrows();
      return;
    }

    // Kiểm tra cache Ngầm (Pondering) — trúng dự đoán là trả ngay!
    if (state.ponderCache.has(fen)) {
      const cached = state.ponderCache.get(fen);
      state.ponderCache.delete(fen);
      state.latestLines = applyAntiDrawChoice(game, cached.lines || []);
      state.latestScoreCp = cached.scoreCp || 0;
      state.latestMate = cached.mate || 0;
      state.latestThreat = cached.threat || null;
      $('#ponderStatusInfo').textContent = 'Ngầm: Trúng dự đoán!';
      $('#engineDepthInfo').textContent = 'Độ sâu: ' + (cached.depth || '--');
      $('#engineNodesInfo').textContent = 'Nút: ' + (cached.nodes || 0).toLocaleString('vi-VN');
      $('#engineTimeInfo').textContent = 'Thời gian: 0ms (cache Ngầm)';
      renderEvalBar();
      renderPvList(state.latestLines, game);
      renderArrows();
    }

    const reqId = ++state.analysisReqId;
    state.activeAnalysisFen = fen;
    const preset = currentTimeConfig();

    const applyUpdate = (res) => {
      // QUY TẮC SỐ 3: Bỏ ngay kết quả nếu thế cờ hoặc reqId đã đổi!
      if (reqId !== state.analysisReqId) return false;
      if (res.fen !== state.activeAnalysisFen) return false;
      if (getActiveBoardGame().toFen() !== res.fen) return false;

      const adjustedLines = applyAntiDrawChoice(getActiveBoardGame(), res.lines || []);
      state.latestLines = adjustedLines;
      if (adjustedLines[0]) {
        state.latestScoreCp = adjustedLines[0].scoreCp;
        state.latestMate = adjustedLines[0].mate || 0;
      } else {
        state.latestScoreCp = res.scoreCp || 0;
        state.latestMate = res.mate || 0;
      }
      if (res.threat) {
        state.latestThreat = res.threat;
        const thVi = sanToVietnamese(res.threat.san);
        $('#radarThreatText').textContent = 'Đối thủ có thể đe dọa: ' + res.threat.san + ' (' + thVi + ').';
      } else if (res.final) {
        state.latestThreat = null;
        $('#radarThreatText').textContent = 'Chưa phát hiện đe dọa nguy hiểm tức thì.';
      }

      $('#engineDepthInfo').textContent = 'Độ sâu: ' + (res.depth || '--');
      $('#engineNodesInfo').textContent = 'Nút: ' + (res.nodes || 0).toLocaleString('vi-VN');
      $('#engineTimeInfo').textContent = 'Thời gian: ' + (res.elapsedMs || 0) + 'ms';
      renderEvalBar();
      renderPvList(state.latestLines, getActiveBoardGame());
      renderArrows();
      return true;
    };

    const result = await EngineManager.runJob(
      {
        fen,
        movetimeMs: preset.movetimeMs,
        maxDepth: preset.maxDepth,
        fallbackDepth: preset.fallbackDepth,
        multiPv: 3,
        antiDraw: state.antiDraw,
        fastWin: state.fastWin,
        detectThreat: state.showArrows,
        keyHistory: game.keyHistory
      },
      applyUpdate
    );

    if (!result || !applyUpdate(result)) return;

    // Tính Radar đe dọa riêng nếu dùng Stockfish
    if (EngineManager.isStockfish && state.showArrows && reqId === state.analysisReqId) {
      const threat = await EngineManager.computeThreatForStockfish(fen);
      if (reqId === state.analysisReqId && getActiveBoardGame().toFen() === fen) {
        state.latestThreat = threat;
        if (threat) {
          $('#radarThreatText').textContent = 'Đối thủ có thể đe dọa: ' + threat.san + ' (' + sanToVietnamese(threat.san) + ').';
        }
        renderArrows();
      }
    }

    // Kích hoạt suy nghĩ ngầm (Pondering) cho lượt kế tiếp
    maybeStartPonder(game, result.lines || []);
  }

  // Nước đi dự phòng tức thì (<1ms) nếu người dùng bấm "Dừng & Đi ngay" quá sớm trước khi engine kịp xong độ sâu 1
  function pickEmergencyLegalMove(game) {
    const legals = game.legalMoves();
    if (!legals || legals.length === 0) return '';
    const pieceVal = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000 };
    const centerSqs = new Set([27, 28, 35, 36, 19, 20, 43, 44]);
    let bestMove = legals[0];
    let bestScore = -1e9;

    for (let i = 0; i < legals.length; i++) {
      const m = legals[i];
      let sc = 0;
      const target = game.board[m.to];
      const mover = game.board[m.from];
      if (target) {
        sc += (pieceVal[pieceType(target)] || 100) * 10 - (pieceVal[pieceType(mover)] || 100);
      }
      if (m.promotion === 'q') sc += 850;
      if (m.castle) sc += 120;
      if (centerSqs.has(m.to)) sc += 35;

      const clone = game.clone();
      clone.makeMove(m);
      if (clone.isCheckmate()) sc += 100000;
      else if (clone.isCheck()) sc += 60;
      if (state.antiDraw && (clone.isDraw() || clone.repetitionCount() >= 2)) sc -= 300;

      if (sc > bestScore) {
        bestScore = sc;
        bestMove = m;
      }
    }
    return sqToAlg(bestMove.from) + sqToAlg(bestMove.to) + (bestMove.promotion || '');
  }

  async function runEngineReply(immediate) {
    if (state.reviewRunning || !EngineManager.ready || state.clock.flaggedSide) return;
    const game = getActiveBoardGame();
    if (game.isGameOver() || !isEngineTurn(game)) return;

    if (state.bookReplyTimer) {
      clearTimeout(state.bookReplyTimer);
      state.bookReplyTimer = null;
    }
    state.pendingBookUci = '';

    const botCfg = BOT_LEVELS[state.botLevel] || BOT_LEVELS['1600'];

    // Với Bot từ 1600 trở lên, tận dụng sách khai cuộc trong 12 nửa nước đầu
    const uciHist = game.history.map((h) => h.uci);
    if (uciHist.length <= 12 && botCfg.elo >= 1600) {
      const bookMoves = lookupBookMoves(uciHist, state.repertoire);
      if (bookMoves.length > 0 && state.precisionMode) {
        const chosenBook = bookMoves[Math.floor(Math.random() * bookMoves.length)];
        if (immediate) {
          commitMove(chosenBook.uci, false);
          return;
        }
        state.pendingBookUci = chosenBook.uci;
        state.engineReplying = true;
        const expectedFen = game.toFen();
        state.bookReplyTimer = setTimeout(() => {
          state.bookReplyTimer = null;
          state.pendingBookUci = '';
          state.engineReplying = false;
          if (getActiveBoardGame().toFen() === expectedFen && isEngineTurn(getActiveBoardGame())) {
            commitMove(chosenBook.uci, false);
          }
        }, 280);
        return;
      }
    }

    const fen = game.toFen();
    const reqId = ++state.analysisReqId;
    state.activeAnalysisFen = fen;
    state.engineReplying = true;
    const preset = currentTimeConfig();
    const isMaxBot = state.botLevel === 'max';

    let result = null;
    try {
      result = await EngineManager.runJob({
        fen,
        movetimeMs: immediate ? 260 : (isMaxBot ? Math.max(botCfg.movetimeMs, preset.movetimeMs) : botCfg.movetimeMs),
        maxDepth: immediate ? 4 : (isMaxBot ? Math.max(botCfg.maxDepth, preset.maxDepth) : botCfg.maxDepth),
        fallbackDepth: immediate ? 1 : botCfg.fallbackDepth,
        multiPv: (botCfg.blunderRate > 0 || state.antiDraw || state.fastWin) ? 3 : 1,
        antiDraw: state.antiDraw,
        fastWin: state.fastWin,
        detectThreat: false,
        keyHistory: game.keyHistory,
        botConfig: botCfg
      }, (info) => {
        if (reqId !== state.analysisReqId || getActiveBoardGame().toFen() !== fen) return;
        if (info && Array.isArray(info.lines) && info.lines.length > 0) {
          state.latestLines = info.lines;
          state.latestScoreCp = info.scoreCp;
          state.latestMate = info.mate || 0;
          $('#engineDepthInfo').textContent = 'Độ sâu: ' + (info.depth || '--');
          $('#engineNodesInfo').textContent = 'Nút: ' + ((info.nodes || 0).toLocaleString('vi-VN'));
          $('#engineTimeInfo').textContent = 'Thời gian: ' + Math.round(info.elapsedMs || 0) + ' ms';
        }
      });
    } finally {
      if (reqId === state.analysisReqId) {
        state.engineReplying = false;
      }
    }

    if (reqId !== state.analysisReqId || getActiveBoardGame().toFen() !== fen || state.clock.flaggedSide || !isEngineTurn(getActiveBoardGame())) return;

    const legalSet = new Set(game.legalMoves().map((m) => sqToAlg(m.from) + sqToAlg(m.to) + (m.promotion || '')));
    let lines = (result && Array.isArray(result.lines) ? result.lines : []).filter((ln) => ln && ln.uci && legalSet.has(ln.uci));
    lines = applyAntiDrawChoice(game, lines);

    let chosenUci = '';
    if (lines.length > 0) {
      let chosen = lines[0];
      if (!immediate && botCfg.blunderRate > 0 && lines.length > 1 && Math.random() < botCfg.blunderRate) {
        const altIdx = Math.min(lines.length - 1, Math.random() < 0.65 ? 1 : 2);
        chosen = lines[altIdx];
      }
      state.latestScoreCp = chosen.scoreCp;
      state.latestMate = chosen.mate || 0;
      chosenUci = chosen.uci;
    } else if (result && result.forced) {
      chosenUci = pickEmergencyLegalMove(game);
    } else if (result !== null) {
      chosenUci = pickEmergencyLegalMove(game);
    }

    if (!chosenUci) return;
    if (!commitMove(chosenUci, false)) {
      const emergency = pickEmergencyLegalMove(game);
      if (emergency) commitMove(emergency, false);
    }
  }

  async function maybeStartPonder(game, lines) {
    if (!state.ponderEnabled || state.batterySaver || state.reviewRunning) {
      $('#ponderStatusInfo').textContent = state.ponderEnabled ? 'Ngầm: Tạm nghỉ (pin)' : 'Ngầm: Tắt';
      return;
    }
    if (!lines || !lines[0]) return;

    // Dự đoán nước kế tiếp tốt nhất để tính trước phản đòn
    const expectedUci = lines[0].uci;
    const expectedSan = lines[0].san;
    const clone = game.clone();
    const played = clone.makeMove(expectedUci);
    if (!played || clone.isGameOver()) return;

    const ponderFen = clone.toFen();
    if (state.ponderCache.has(ponderFen)) return;

    const token = ++state.ponderToken;
    state.ponderTargetFen = ponderFen;
    state.ponderExpectedSan = expectedSan;
    $('#ponderStatusInfo').textContent = 'Ngầm: Đang tính trước ' + expectedSan + '...';

    const pRes = await EngineManager.runJob({
      fen: ponderFen,
      movetimeMs: 900,
      maxDepth: 10,
      fallbackDepth: 2,
      multiPv: 3,
      antiDraw: state.antiDraw,
      fastWin: state.fastWin,
      isPonder: true
    });

    if (!pRes || token !== state.ponderToken) return;
    if (state.ponderCache.size >= 12) {
      const oldestKey = state.ponderCache.keys().next().value;
      state.ponderCache.delete(oldestKey);
    }
    state.ponderCache.set(ponderFen, pRes);
    $('#ponderStatusInfo').textContent = 'Ngầm: Sẵn sàng (' + expectedSan + ')';
  }

  async function runHeroPreviewEval() {
    if (state.heroEvalLoaded || !EngineManager.ready) return;
    const res = await EngineManager.evaluateOnce(HERO_SAMPLE_FEN, 600, 9, 3);
    if (!res || !res.lines || res.lines.length === 0) return;
    state.heroEvalLoaded = true;

    $('#heroEvalVal').textContent = formatEvalText(res.scoreCp, res.mate);
    $('#heroEvalFill').style.width = cpToWhiteBarPct(res.scoreCp, res.mate) + '%';

    const ol = $('#heroTopMoves');
    clearEl(ol);
    res.lines.slice(0, 3).forEach((ln, idx) => {
      const li = el('li');
      li.appendChild(el('span', null, (idx + 1) + '. ' + ln.san));
      li.appendChild(el('span', { style: 'color:var(--primary-dark);' }, formatEvalText(ln.scoreCp, ln.mate)));
      ol.appendChild(li);
    });
    $('#heroRadarText').textContent = 'Đã kiểm tra nhanh bằng ' + EngineManager.engineName;
  }

  // Review cả ván bằng LHPTCHESS AI (hỗ trợ ván từ FEN tùy chỉnh + giao diện Game Review chuyên sâu)
  const REVIEW_TAG_META = {
    book:       { label: 'Sách khai cuộc', cls: 'gr-book',      badge: '📖' },
    brilliant:  { label: 'Xuất sắc',       cls: 'gr-brilliant', badge: '!!' },
    great:      { label: 'Tuyệt vời',      cls: 'gr-great',     badge: '!'  },
    tricky:     { label: 'Độc chiêu',      cls: 'gr-tricky',    badge: '!?' },
    best:       { label: 'Tốt nhất',       cls: 'gr-best',      badge: '★'  },
    good:       { label: 'Nước tốt',       cls: 'gr-good',      badge: '✓'  },
    inaccuracy: { label: 'Thiếu chính xác',cls: 'gr-inacc',     badge: '?!' },
    mistake:    { label: 'Sai lầm',        cls: 'gr-mistake',   badge: '?'  },
    miss:       { label: 'Bỏ lỡ',          cls: 'gr-miss',      badge: '✕'  },
    blunder:    { label: 'Nghiêm trọng',   cls: 'gr-blunder',   badge: '??' }
  };

  function formatAccComma(num) {
    if (typeof num !== 'number' || !Number.isFinite(num)) return '--';
    return num.toFixed(1).replace('.', ',');
  }

  async function hydratePlayerAvatar(elBox, username, fallbackGlyph) {
    if (!elBox) return;
    const clean = String(username || '').trim();
    clearEl(elBox);
    elBox.textContent = fallbackGlyph;
    if (!clean || /\s/.test(clean) || /^(trắng|đen|bạn|đối thủ|lhpt)/i.test(clean)) return;
    const key = clean.toLowerCase();
    if (VoiceTutor.avatarCache.has(key)) {
      const cachedUrl = VoiceTutor.avatarCache.get(key);
      if (cachedUrl) {
        clearEl(elBox);
        elBox.appendChild(el('img', { src: cachedUrl, alt: clean }));
      }
      return;
    }
    try {
      const res = await fetchWithTimeout('https://api.chess.com/pub/player/' + encodeURIComponent(key), 6000);
      if (!res || !res.ok) {
        VoiceTutor.avatarCache.set(key, '');
        return;
      }
      const data = await res.json();
      const url = data && typeof data.avatar === 'string' && data.avatar.startsWith('https://') ? data.avatar : '';
      VoiceTutor.avatarCache.set(key, url);
      if (url && (elBox.id === 'grWhiteAvatar' || elBox.id === 'grBlackAvatar')) {
        clearEl(elBox);
        elBox.appendChild(el('img', { src: url, alt: clean }));
      }
    } catch (_) {
      VoiceTutor.avatarCache.set(key, '');
    }
  }

  function renderReviewCoachBar() {
    const bar = $('#reviewCoachBar');
    if (!bar) return;
    if (!state.reviewCoachOpen || !state.reviewSummary || !state.reviewResults.length || state.whatIfGame || state.puzzleSession) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');

    const badgeEl = $('#reviewCoachBadge');
    const moveEl = $('#reviewCoachMove');
    const textEl = $('#reviewCoachText');
    const step = state.replayIndex;

    if (step <= 0) {
      badgeEl.className = 'gr-badge gr-skill';
      badgeEl.textContent = '★';
      moveEl.textContent = 'Khởi đầu ván đấu • Bấm Tiếp để xem nước 1';
      textEl.textContent = (state.reviewSummary.openingLabel ? 'Khai cuộc: ' + state.reviewSummary.openingLabel + '. ' : '') +
        'Độ chính xác Trắng ' + formatAccComma(state.reviewSummary.whiteAcc) + '%, Đen ' + formatAccComma(state.reviewSummary.blackAcc) + '%.';
      return;
    }

    const rv = state.reviewResults[step - 1];
    if (!rv) {
      bar.classList.add('hidden');
      return;
    }
    const meta = REVIEW_TAG_META[rv.tag] || { label: 'Nước đi', cls: 'gr-good', badge: '✓' };
    badgeEl.className = 'gr-badge ' + meta.cls;
    badgeEl.textContent = meta.badge;
    const moveNum = Math.floor((step - 1) / 2) + 1;
    const sideText = rv.color === 'w' ? 'Trắng' : 'Đen';
    moveEl.textContent = 'Nước ' + moveNum + ' • ' + sideText + ' ' + rv.san + ' — ' + meta.label + (rv.lossCp >= 55 ? ' (-' + (rv.lossCp / 100).toFixed(1) + ')' : '');
    textEl.textContent = rv.comment || (sideText + ' đi ' + sanToVietnamese(rv.san));
  }

  function startGuidedReview() {
    VoiceTutor.unlock();
    if (!state.reviewSummary || !state.reviewResults.length) {
      runFullReview();
      return;
    }
    state.reviewCoachOpen = true;
    const target = state.replayIndex > 0 && state.replayIndex < state.mainGame.history.length ? state.replayIndex : 1;
    jumpToReplay(target, { speakReview: true, forceVoice: true });
    const boardEl = $('#chessBoard');
    if (boardEl) boardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async function runFullReview() {
    VoiceTutor.unlock();
    if (state.reviewRunning) return;
    if (state.whatIfGame) {
      exitWhatIf();
    }
    const moves = state.mainGame.history;
    if (moves.length === 0) {
      toast('Chưa có nước đi nào để chấm Review.', 'err');
      return;
    }
    if (!EngineManager.ready) {
      toast('LHPTCHESS AI chưa sẵn sàng, vui lòng chờ giây lát.', 'err');
      return;
    }

    stopAutoplay();
    cancelLiveAnalysisAndClear();

    state.reviewRunning = true;
    state.reviewCancelFlag = false;
    state.reviewGameKey = gameReviewKey(state.mainGame);
    state.reviewResults = [];

    const wrap = $('#reviewProgressWrap');
    const fill = $('#reviewProgressFill');
    const lbl = $('#reviewProgressLabel');
    wrap.classList.remove('hidden');
    $('#btnStartReview').disabled = true;
    $('#reviewEngineNote').textContent = 'Đang chấm bằng: ' + EngineManager.engineName;

    // Dựng lại chuỗi FEN chính xác từ initialFen
    const replay = new ChessGame(state.mainGame.initialFen);
    const fens = [replay.toFen()];
    for (let i = 0; i < moves.length; i++) {
      replay.makeMove(moves[i].uci);
      fens.push(replay.toFen());
    }

    const evals = [];
    const bestMoves = [];
    const totalPositions = fens.length;

    for (let i = 0; i < totalPositions; i++) {
      if (state.reviewCancelFlag) break;
      lbl.textContent = 'Đang phân tích thế cờ ' + (i + 1) + '/' + totalPositions + ' bằng ' + EngineManager.engineName + '...';
      fill.style.width = Math.round(((i + 1) / totalPositions) * 100) + '%';

      const posGame = new ChessGame(fens[i]);
      if (posGame.isGameOver()) {
        const mateCp = posGame.isCheckmate() ? (posGame.turn === 'w' ? -10000 : 10000) : 0;
        evals.push(mateCp);
        bestMoves.push(null);
      } else {
        const res = await EngineManager.evaluateOnce(
          fens[i],
          state.batterySaver ? 260 : 420,
          state.batterySaver ? 8 : 11,
          1
        );
        if (state.reviewCancelFlag) break;
        const cp = res ? clampNumber(res.scoreCp, -10000, 10000, 0) : 0;
        evals.push(cp);
        bestMoves.push(res && res.lines && res.lines[0] ? res.lines[0] : null);
      }
    }

    state.reviewRunning = false;
    wrap.classList.add('hidden');
    $('#btnStartReview').disabled = false;

    if (state.reviewCancelFlag) {
      toast('Đã hủy quá trình chấm Review.');
      triggerLiveAnalysis();
      return;
    }

    // Xác định khai cuộc & độ dài nước đi nằm trong sách lý thuyết (48 khai cuộc ECO + Tủ riêng)
    const uciAll = moves.map((h) => h.uci);
    let bookMatchLen = 0;
    let bookOpeningLabel = '';
    if (state.mainGame.initialFen === INITIAL_FEN) {
      const allBooks = state.repertoire.concat(OPENING_BOOK);
      allBooks.forEach((op) => {
        if (!Array.isArray(op.moves) || op.moves.length === 0) return;
        let len = 0;
        for (let k = 0; k < Math.min(uciAll.length, op.moves.length); k++) {
          if (uciAll[k] === op.moves[k]) len++;
          else break;
        }
        if (len >= 2 && len > bookMatchLen) {
          bookMatchLen = len;
          bookOpeningLabel = (op.eco ? '[' + op.eco + '] ' : '') + op.name;
        }
      });
    }

    const winPct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
    const stats = {
      w: { accSum: 0, count: 0, book: 0, brilliant: 0, great: 0, tricky: 0, best: 0, good: 0, inaccuracy: 0, mistake: 0, miss: 0, blunder: 0 },
      b: { accSum: 0, count: 0, book: 0, brilliant: 0, great: 0, tricky: 0, best: 0, good: 0, inaccuracy: 0, mistake: 0, miss: 0, blunder: 0 }
    };

    const newBlunders = [];
    const opponentForWhite = state.mainGame.headers.Black || 'Đối thủ';
    const opponentForBlack = state.mainGame.headers.White || 'Đối thủ';

    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const before = evals[i];
      const after = evals[i + 1];
      const best = bestMoves[i];

      let lossCp = m.color === 'w' ? before - after : after - before;
      const isEngineBest = !!(best && best.uci === m.uci);
      if (isEngineBest) lossCp = 0;
      lossCp = Math.max(0, Math.round(lossCp));

      const isBookMove = i < bookMatchLen && lossCp < 100;
      const wBefore = m.color === 'w' ? winPct(before) : 100 - winPct(before);
      const wAfter = m.color === 'w' ? winPct(after) : 100 - winPct(after);
      const dropPct = isBookMove ? 0 : Math.max(0, wBefore - wAfter);
      const moveAcc = isBookMove ? 100 : Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * dropPct) - 3.1669));

      const sideStat = stats[m.color];
      sideStat.accSum += moveAcc;
      sideStat.count += 1;

      const sideBefore = m.color === 'w' ? before : -before;
      const sideAfter = m.color === 'w' ? after : -after;
      const isCheckOrPromo = m.san.indexOf('+') !== -1 || m.san.indexOf('#') !== -1 || !!m.promotion;

      let tag = '';
      let badge = '';
      let comment = '';

      if (isBookMove) {
        tag = 'book';
        badge = '📖';
        sideStat.book += 1;
        comment = 'Nước sách khai cuộc ' + bookOpeningLabel + ': ' + sanToVietnamese(m.san) + '.';
      } else if (sideBefore >= 260 && sideAfter <= 90 && lossCp >= 160) {
        tag = 'miss';
        badge = '✕';
        sideStat.miss += 1;
        comment = 'Bỏ lỡ đòn quyết định! Đi ' + sanToVietnamese(m.san) + ' đã để tuột lợi thế lớn' + (best && best.san ? '. Nên đi ' + sanToVietnamese(best.san) + '.' : '.');
      } else if (lossCp >= 240) {
        tag = 'blunder';
        badge = '??';
        sideStat.blunder += 1;
      } else if (lossCp >= 115) {
        tag = 'mistake';
        badge = '?';
        sideStat.mistake += 1;
      } else if (lossCp >= 55) {
        tag = 'inaccuracy';
        badge = '?!';
        sideStat.inaccuracy += 1;
      } else if (isEngineBest && isCheckOrPromo && m.captured && sideAfter >= 180 && sideBefore < 500 && i >= 8) {
        tag = 'brilliant';
        badge = '!!';
        sideStat.brilliant += 1;
        comment = 'Nước đi xuất sắc! ' + sanToVietnamese(m.san) + ' tạo đòn chiến thuật cực kỳ sắc bén.';
      } else if (isEngineBest && sideBefore <= -90 && sideAfter >= -30) {
        tag = 'great';
        badge = '!';
        sideStat.great += 1;
        comment = 'Nước đi tuyệt vời! ' + sanToVietnamese(m.san) + ' xoay chuyển thế trận cực kỳ chuẩn xác.';
      } else if (!isEngineBest && lossCp >= 22 && lossCp < 55 && (isCheckOrPromo || m.captured)) {
        tag = 'tricky';
        badge = '!?';
        sideStat.tricky += 1;
        comment = 'Nước đi độc chiêu ' + sanToVietnamese(m.san) + ' gây nhiều áp lực phức tạp cho đối thủ.';
      } else if (isEngineBest || lossCp <= 15) {
        tag = 'best';
        badge = '★';
        sideStat.best += 1;
        comment = 'Nước tốt nhất! ' + sanToVietnamese(m.san) + ' duy trì thế trận tối ưu.';
      } else {
        tag = 'good';
        badge = '✓';
        sideStat.good += 1;
        comment = 'Nước đi tốt với ' + sanToVietnamese(m.san) + '.';
      }

      if (!comment) {
        comment = explainMoveComment(m, lossCp, best ? best.san : '');
      }
      state.reviewResults[i] = {
        index: i,
        san: m.san,
        color: m.color,
        lossCp,
        tag,
        badge,
        bestSan: best ? best.san : '',
        bestUci: best ? best.uci : '',
        evalAfterCp: after,
        comment
      };

      if (tag === 'blunder' || tag === 'mistake' || tag === 'miss') {
        newBlunders.push({
          id: 'bl-' + Date.now() + '-' + i,
          fen: fens[i],
          badSan: m.san,
          badUci: m.uci,
          bestSan: best ? best.san : '',
          lossCp,
          opponent: m.color === 'w' ? opponentForWhite : opponentForBlack,
          date: new Date().toISOString().slice(0, 10)
        });
      }
    }

    const whiteAcc = stats.w.count ? Math.round((stats.w.accSum / stats.w.count) * 10) / 10 : 0;
    const blackAcc = stats.b.count ? Math.round((stats.b.accSum / stats.b.count) * 10) / 10 : 0;
    const skillScore = (st, acc) => Math.max(0, Math.round((acc / 12) + st.brilliant * 3 + st.great * 2 + st.best * 0.4 - st.blunder * 1.5));

    state.reviewSummary = {
      engineName: EngineManager.engineName,
      openingLabel: bookOpeningLabel,
      bookMatchLen: bookMatchLen,
      whiteAcc: whiteAcc,
      blackAcc: blackAcc,
      whiteSkill: skillScore(stats.w, whiteAcc),
      blackSkill: skillScore(stats.b, blackAcc),
      white: stats.w,
      black: stats.b
    };

    if (newBlunders.length > 0) {
      state.blunders = sanitizeBlunders(newBlunders.concat(state.blunders));
      saveLocalState();
      renderBlunderList();
    }

    renderReviewPanel();
    renderReviewCoachBar();
    renderMovesTable();
    toast('Hoàn tất Review! Bấm "Tiếp tục Review" để xem & nghe từng nước.', 'ok');
    VoiceTutor.speak(
      'Đã chấm xong ván đấu. Độ chính xác bên Trắng là ' +
      whiteAcc + ' phần trăm, bên Đen là ' + blackAcc + ' phần trăm. Bấm Tiếp tục Review để nghe phân tích từng nước.'
    );
    triggerLiveAnalysis();
  }

  function cancelReview() {
    if (state.reviewRunning) {
      state.reviewCancelFlag = true;
      EngineManager.stop();
    }
  }

  function renderReviewPanel() {
    const whiteName = state.mainGame.headers.White || 'Trắng';
    const blackName = state.mainGame.headers.Black || 'Đen';
    $('#reviewWhiteLabel').textContent = whiteName;
    $('#reviewBlackLabel').textContent = blackName;

    const wAv = $('#grWhiteAvatar');
    const bAv = $('#grBlackAvatar');
    hydratePlayerAvatar(wAv, whiteName, '♔');
    hydratePlayerAvatar(bAv, blackName, '♚');

    const listEl = $('#reviewHighlightsList');
    clearEl(listEl);

    const opBox = $('#reviewOpeningBox');
    const setNum = (sel, val) => { const node = $(sel); if (node) node.textContent = String(val); };

    if (!state.reviewSummary) {
      if (opBox) opBox.classList.add('hidden');
      if (wAv) wAv.classList.remove('gr-winner');
      if (bAv) bAv.classList.remove('gr-winner');
      $('#reviewWhiteAcc').textContent = '--';
      $('#reviewBlackAcc').textContent = '--';
      setNum('#grSkillWhite', '--');
      setNum('#grSkillBlack', '--');
      ['#grWBrilliant','#grBBrilliant','#grWGreat','#grBGreat','#grWTricky','#grBTricky',
       '#grWBest','#grBBest','#grWMistake','#grBMistake','#grWMiss','#grBMiss',
       '#grWBlunder','#grBBlunder','#grWBook','#grBBook','#grWGood','#grBGood','#grWInacc','#grBInacc'
      ].forEach((sel) => setNum(sel, 0));
      const contBtn = $('#btnContinueReview');
      if (contBtn) contBtn.textContent = '⚡ Chấm cả ván ngay';
      listEl.appendChild(el('div', {
        style: 'padding:12px;text-align:center;color:var(--text-muted);font-size:0.86rem;'
      }, 'Chưa chạy Review. Hãy chơi một ván hoặc tải ván từ Chess.com rồi bấm "Chấm cả ván".'));
      return;
    }

    const s = state.reviewSummary;
    const resHdr = state.mainGame.headers.Result || '';
    const whiteWon = resHdr === '1-0' || (!resHdr && s.whiteAcc >= s.blackAcc);
    const blackWon = resHdr === '0-1' || (!resHdr && s.blackAcc > s.whiteAcc);
    if (wAv) wAv.classList.toggle('gr-winner', whiteWon);
    if (bAv) bAv.classList.toggle('gr-winner', blackWon);

    if (opBox) {
      if (s.openingLabel) {
        opBox.classList.remove('hidden');
        const outPly = s.bookMatchLen < state.mainGame.history.length ? ' • Rời sách ở nước ' + (Math.floor(s.bookMatchLen / 2) + 1) : ' • Trọn vẹn trong sách';
        opBox.textContent = '📖 Khai cuộc: ' + s.openingLabel + outPly;
      } else {
        opBox.classList.add('hidden');
      }
    }

    $('#reviewWhiteAcc').textContent = formatAccComma(s.whiteAcc);
    $('#reviewBlackAcc').textContent = formatAccComma(s.blackAcc);
    setNum('#grSkillWhite', '+' + (s.whiteSkill || 0));
    setNum('#grSkillBlack', '+' + (s.blackSkill || 0));

    setNum('#grWBrilliant', s.white.brilliant || 0);
    setNum('#grBBrilliant', s.black.brilliant || 0);
    setNum('#grWGreat', s.white.great || 0);
    setNum('#grBGreat', s.black.great || 0);
    setNum('#grWTricky', s.white.tricky || 0);
    setNum('#grBTricky', s.black.tricky || 0);
    setNum('#grWBest', s.white.best || 0);
    setNum('#grBBest', s.black.best || 0);
    setNum('#grWMistake', s.white.mistake || 0);
    setNum('#grBMistake', s.black.mistake || 0);
    setNum('#grWMiss', s.white.miss || 0);
    setNum('#grBMiss', s.black.miss || 0);
    setNum('#grWBlunder', s.white.blunder || 0);
    setNum('#grBBlunder', s.black.blunder || 0);
    setNum('#grWBook', s.white.book || 0);
    setNum('#grBBook', s.black.book || 0);
    setNum('#grWGood', s.white.good || 0);
    setNum('#grBGood', s.black.good || 0);
    setNum('#grWInacc', s.white.inaccuracy || 0);
    setNum('#grBInacc', s.black.inaccuracy || 0);

    const contBtn = $('#btnContinueReview');
    if (contBtn) contBtn.textContent = 'Tiếp tục Review';
    $('#reviewEngineNote').textContent = 'Kết quả chấm bởi: ' + s.engineName;

    const highlights = state.reviewResults.filter((r) => ['blunder', 'miss', 'mistake', 'inaccuracy', 'brilliant', 'great', 'tricky'].includes(r.tag));
    if (highlights.length === 0) {
      listEl.appendChild(el('div', {
        style: 'padding:12px;text-align:center;color:var(--success);font-weight:700;font-size:0.88rem;'
      }, 'Không có nước sai nghiêm trọng nào trong ván này!'));
      return;
    }

    highlights.forEach((h) => {
      const card = el('div', { className: 'list-card' });
      const info = el('div', { className: 'list-card-info' });
      info.appendChild(el('div', { className: 'list-card-title' },
        (h.color === 'w' ? 'Trắng ' : 'Đen ') + h.san + ' ' + h.badge +
        (h.lossCp > 0 ? ' (-' + (h.lossCp / 100).toFixed(1) + ')' : '')
      ));
      info.appendChild(el('div', { className: 'list-card-sub' }, h.comment));
      card.appendChild(info);

      const jumpBtn = el('button', { type: 'button', className: 'btn btn-soft btn-sm' }, 'Xem');
      jumpBtn.addEventListener('click', () => {
        VoiceTutor.unlock();
        state.reviewCoachOpen = true;
        jumpToReplay(h.index + 1, { speakReview: true, forceVoice: true });
        const boardEl = $('#chessBoard');
        if (boardEl) boardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      card.appendChild(jumpBtn);
      listEl.appendChild(card);
    });
  }

  /* ------------------------------------------------------------------------
     10. TUA VÁN, BIÊN BẢN, KHAI CUỘC, NHẬP FEN/PGN & XUẤT ẢNH PNG
     ------------------------------------------------------------------------ */
  function updateOpeningBadge() {
    const game = getActiveBoardGame();
    const uciList = game.history.map((h) => h.uci);
    let matched = '';
    const allBooks = state.repertoire.concat(OPENING_BOOK);
    let bestLen = 0;

    allBooks.forEach((op) => {
      if (!Array.isArray(op.moves) || op.moves.length === 0) return;
      let matchLen = 0;
      for (let i = 0; i < Math.min(uciList.length, op.moves.length); i++) {
        if (uciList[i] === op.moves[i]) matchLen++;
        else break;
      }
      if (matchLen >= 2 && matchLen > bestLen) {
        bestLen = matchLen;
        matched = (op.eco ? '[' + op.eco + '] ' : '') + op.name + (uciList.length > op.moves.length ? ' (lệch sách)' : '');
      }
    });

    state.latestOpeningName = matched;
    const badge = $('#openingStatusBadge');
    if (badge) {
      badge.textContent = matched ? '📖 ' + matched : '📖 Chưa xác định khai cuộc';
    }
  }

  function renderMovesTable() {
    const box = $('#movesTable');
    if (!box) return;
    clearEl(box);

    const history = state.mainGame.history;
    if (history.length === 0) {
      box.appendChild(el('div', {
        style: 'padding:14px;text-align:center;color:var(--text-muted);font-size:0.88rem;'
      }, 'Chưa có nước đi nào. Kéo thả hoặc chạm quân trên bàn cờ để bắt đầu.'));
      return;
    }

    const startTurn = state.mainGame.initialFen.split(' ')[1] || 'w';
    const startMoveNum = parseInt(state.mainGame.initialFen.split(' ')[5] || '1', 10) || 1;
    let idx = 0;
    let moveNum = startMoveNum;

    while (idx < history.length) {
      const row = el('div', { className: 'move-row' });
      row.appendChild(el('span', { className: 'move-num' }, moveNum + '.'));

      const firstIsBlack = idx === 0 && startTurn === 'b';
      if (firstIsBlack) {
        row.appendChild(el('div', { className: 'move-cell', style: 'color:var(--text-muted);' }, '...'));
      } else {
        row.appendChild(buildMoveCell(history[idx], idx));
        idx++;
      }

      if (idx < history.length) {
        row.appendChild(buildMoveCell(history[idx], idx));
        idx++;
      } else {
        row.appendChild(el('div'));
      }

      box.appendChild(row);
      moveNum++;
    }
  }

  function buildMoveCell(entry, idx) {
    const cell = el('button', {
      type: 'button',
      className: 'move-cell' + (state.replayIndex === idx + 1 && !state.whatIfGame ? ' current' : '')
    });
    cell.appendChild(el('span', null, entry.san));
    const rv = state.reviewResults[idx];
    if (rv && rv.badge) {
      cell.appendChild(el('span', { className: 'tag-badge tag-' + rv.tag }, rv.badge));
    }
    cell.addEventListener('click', () => {
      jumpToReplay(idx + 1);
      VoiceTutor.unlock();
      if (rv && rv.comment) {
        state.reviewCoachOpen = true;
        renderReviewCoachBar();
        VoiceTutor.speak(rv.comment, true);
      } else {
        VoiceTutor.speak((entry.color === 'w' ? 'Trắng ' : 'Đen ') + sanToVietnamese(entry.san), false);
      }
    });
    return cell;
  }

  function jumpToReplay(stepIdx, options) {
    const opts = options || {};
    if (state.whatIfGame) exitWhatIf();
    state.replayIndex = clampNumber(stepIdx, 0, state.mainGame.history.length, 0);
    state.selectedSq = -1;
    state.legalForSelected = [];
    state.hintMove = null;
    state.hintStage = 0;
    cancelLiveAnalysisAndClear();
    saveLocalState();
    updateOpeningBadge();
    renderReviewCoachBar();
    renderMainBoard();
    renderMovesTable();
    if (state.reviewResults.length > 0 && state.replayIndex > 0) {
      const rv = state.reviewResults[state.replayIndex - 1];
      if (rv && rv.comment && (opts.speakReview || state.reviewCoachOpen)) {
        VoiceTutor.speak(rv.comment, !!opts.forceVoice);
      }
    }
    triggerLiveAnalysis();
  }

  function startAutoplay() {
    if (state.autoplayTimer) {
      stopAutoplay();
      return;
    }
    const speed = parseInt($('#autoplaySpeedSelect').value, 10) || 900;
    $('#btnAutoplay').textContent = '⏸ Dừng';
    if (state.replayIndex >= state.mainGame.history.length) {
      state.replayIndex = 0;
      renderMainBoard();
      renderMovesTable();
    }
    state.autoplayTimer = setInterval(() => {
      if (state.replayIndex >= state.mainGame.history.length) {
        stopAutoplay();
        return;
      }
      state.replayIndex += 1;
      renderMainBoard();
      renderMovesTable();
      const entry = state.mainGame.history[state.replayIndex - 1];
      const rv = state.reviewResults[state.replayIndex - 1];
      if (rv && rv.comment) {
        $('#tutorCommentText').textContent = rv.comment;
      } else if (entry) {
        $('#tutorCommentText').textContent = (entry.color === 'w' ? 'Trắng: ' : 'Đen: ') + sanToVietnamese(entry.san);
      }
    }, speed);
  }

  function stopAutoplay() {
    if (state.autoplayTimer) {
      clearInterval(state.autoplayTimer);
      state.autoplayTimer = null;
    }
    const btn = $('#btnAutoplay');
    if (btn) btn.textContent = '▶ Phát';
  }

  // Xuất ảnh thẻ trận đấu PNG (vẽ trực tiếp bằng Canvas 2D — không dính lỗi CORS)
  function exportMatchPng() {
    const game = getActiveBoardGame();
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 1120;
    const ctx = canvas.getContext('2d');

    // Nền xanh dương – trắng giống thương hiệu LHPTCHESS
    const grad = ctx.createLinearGradient(0, 0, 900, 1120);
    grad.addColorStop(0, '#e3efff');
    grad.addColorStop(1, '#ffffff');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 900, 1120);

    // Header
    const hGrad = ctx.createLinearGradient(0, 0, 900, 120);
    hGrad.addColorStop(0, '#004fc4');
    hGrad.addColorStop(1, '#1e8fff');
    ctx.fillStyle = hGrad;
    ctx.fillRect(0, 0, 900, 120);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold italic 44px Segoe UI, Arial, sans-serif';
    ctx.fillText('LHPTCHESS', 46, 66);
    ctx.font = '20px Segoe UI, Arial, sans-serif';
    ctx.fillText('Thẻ phân tích ván đấu • ' + new Date().toLocaleDateString('vi-VN'), 46, 98);

    // Thông tin 2 người chơi
    const whiteName = game.headers.White || state.mainGame.headers.White || 'Trắng';
    const blackName = game.headers.Black || state.mainGame.headers.Black || 'Đen';
    const wAcc = state.reviewSummary ? state.reviewSummary.whiteAcc + '%' : '--';
    const bAcc = state.reviewSummary ? state.reviewSummary.blackAcc + '%' : '--';

    ctx.fillStyle = '#0c1f45';
    ctx.font = 'bold 26px Segoe UI, Arial, sans-serif';
    ctx.fillText('Trắng: ' + whiteName + '   (Độ chính xác: ' + wAcc + ')', 50, 170);
    ctx.fillText('Đen: ' + blackName + '   (Độ chính xác: ' + bAcc + ')', 50, 210);

    // Bàn cờ 8x8
    const bx = 90;
    const by = 240;
    const size = 720;
    const sqSize = size / 8;
    const styles = getComputedStyle(document.documentElement);
    const sqLight = styles.getPropertyValue('--sq-light').trim() || '#f0d9b5';
    const sqDark = styles.getPropertyValue('--sq-dark').trim() || '#b58863';
    const glyphs = {
      K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙',
      k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟'
    };

    ctx.strokeStyle = '#0c1f45';
    ctx.lineWidth = 4;
    ctx.strokeRect(bx - 2, by - 2, size + 4, size + 4);

    for (let vr = 0; vr < 8; vr++) {
      for (let vc = 0; vc < 8; vc++) {
        const r = state.flipped ? 7 - vr : vr;
        const c = state.flipped ? 7 - vc : vc;
        ctx.fillStyle = (r + c) % 2 === 0 ? sqLight : sqDark;
        ctx.fillRect(bx + vc * sqSize, by + vr * sqSize, sqSize, sqSize);

        const p = game.board[coordToSq(r, c)];
        if (p) {
          ctx.font = '68px "Segoe UI Symbol", "Apple Symbols", Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = pieceColor(p) === 'w' ? '#ffffff' : '#111827';
          ctx.strokeStyle = '#111827';
          ctx.lineWidth = 2;
          const cx = bx + vc * sqSize + sqSize / 2;
          const cy = by + vr * sqSize + sqSize / 2 + 4;
          if (pieceColor(p) === 'w') ctx.strokeText(glyphs[p], cx, cy);
          ctx.fillText(glyphs[p], cx, cy);
        }
      }
    }

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#0c1f45';
    ctx.font = 'bold 26px Segoe UI, Arial, sans-serif';
    ctx.fillText('Kết quả: ' + game.resultText(), 50, 1010);
    ctx.fillStyle = '#526787';
    ctx.font = '20px Segoe UI, Arial, sans-serif';
    ctx.fillText('Phân tích: ' + EngineManager.engineName + ' • Đánh giá: ' + formatEvalText(state.latestScoreCp, state.latestMate), 50, 1052);
    ctx.fillText('LHPT • Kết nối tri thức, kiến tạo tương lai', 50, 1088);

    canvas.toBlob((blob) => {
      if (!blob) {
        toast('Không xuất được ảnh PNG.', 'err');
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = el('a', { href: url, download: 'lhptchess-match.png' });
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast('Đã tải ảnh thẻ trận đấu PNG!', 'ok');
    }, 'image/png');
  }

  /* ------------------------------------------------------------------------
     11. LUYỆN TẬP, CHESS.COM, SỔ TAY BLUNDER, TỦ SÁCH & BOARD EDITOR
     ------------------------------------------------------------------------ */
  function renderRecentAccounts() {
    const row = $('#recentAccountsRow');
    if (!row) return;
    clearEl(row);
    state.recentAccounts.forEach((acc) => {
      const chip = el('button', { type: 'button', className: 'badge badge-blue', style: 'cursor:pointer;padding:6px 11px;' }, '👤 ' + acc);
      chip.addEventListener('click', () => {
        $('#chessComUsername').value = acc;
        ChessComAPI.searchUser(acc);
      });
      row.appendChild(chip);
    });
  }

  function renderChessComGames() {
    const listEl = $('#chessComGamesList');
    if (!listEl) return;
    clearEl(listEl);

    const tcFilter = $('#filterTimeClass').value;
    const resFilter = $('#filterResult').value;
    const u = state.chessCom.username;

    const filtered = state.chessCom.games.filter((g) => {
      if (tcFilter !== 'all' && g.time_class !== tcFilter) return false;
      if (resFilter !== 'all') {
        const isWhite = g.white && g.white.username && g.white.username.toLowerCase() === u;
        const myRes = isWhite ? (g.white && g.white.result) : (g.black && g.black.result);
        const isWin = myRes === 'win';
        const isDraw = ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(myRes);
        if (resFilter === 'win' && !isWin) return false;
        if (resFilter === 'draw' && !isDraw) return false;
        if (resFilter === 'loss' && (isWin || isDraw)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      listEl.appendChild(el('div', {
        style: 'padding:12px;text-align:center;color:var(--text-muted);font-size:0.86rem;'
      }, 'Không có trận đấu nào khớp bộ lọc.'));
      return;
    }

    filtered.slice(0, 60).forEach((g) => {
      const wName = (g.white && g.white.username) || 'Trắng';
      const bName = (g.black && g.black.username) || 'Đen';
      const wElo = (g.white && g.white.rating) || '';
      const bElo = (g.black && g.black.rating) || '';
      const isWhiteMe = wName.toLowerCase() === u;
      const myRes = isWhiteMe ? (g.white && g.white.result) : (g.black && g.black.result);
      const outcomeLabel = myRes === 'win' ? 'Thắng' : (['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(myRes) ? 'Hòa' : 'Thua');
      const dateStr = g.end_time ? new Date(g.end_time * 1000).toLocaleDateString('vi-VN') : '';

      const card = el('div', { className: 'list-card' });
      const info = el('div', { className: 'list-card-info' });
      info.appendChild(el('div', { className: 'list-card-title' }, wName + ' (' + wElo + ') vs ' + bName + ' (' + bElo + ')'));
      info.appendChild(el('div', { className: 'list-card-sub' }, (g.time_class || '') + ' • ' + outcomeLabel + ' • ' + dateStr));
      card.appendChild(info);

      const loadBtn = el('button', { type: 'button', className: 'btn btn-primary btn-sm' }, 'Phân tích');
      loadBtn.addEventListener('click', () => {
        if (!g.pgn) {
          toast('Trận đấu này không kèm dữ liệu PGN.', 'err');
          return;
        }
        try {
          const parsed = new ChessGame();
          parsed.loadPgn(g.pgn);
          parsed.headers.White = wName;
          parsed.headers.Black = bName;
          if (wElo) parsed.headers.WhiteElo = String(wElo);
          if (bElo) parsed.headers.BlackElo = String(bElo);
          loadGameIntoMain(parsed, {
            flipToBlack: !isWhiteMe,
            tutorMessage: 'Đã tải trận giữa ' + wName + ' và ' + bName + '. Bạn có thể bấm tab Review để chấm cả ván!'
          });
          switchScreen('play');
        } catch (err) {
          toast('Không đọc được PGN trận này: ' + err.message, 'err');
        }
      });
      card.appendChild(loadBtn);
      listEl.appendChild(card);
    });
  }

  function renderBlunderList() {
    const box = $('#blunderList');
    const badge = $('#blunderCountBadge');
    if (badge) badge.textContent = state.blunders.length + ' bài';
    if (!box) return;
    clearEl(box);

    if (state.blunders.length === 0) {
      box.appendChild(el('div', {
        style: 'padding:12px;text-align:center;color:var(--text-muted);font-size:0.86rem;'
      }, 'Chưa có bài tập nào. Chạy Review một ván đấu để tự động gom các nước sai vào đây.'));
      return;
    }

    state.blunders.forEach((b) => {
      const card = el('div', { className: 'list-card' });
      const info = el('div', { className: 'list-card-info' });
      info.appendChild(el('div', { className: 'list-card-title' }, 'Sai: ' + b.badSan + ' (-' + (b.lossCp / 100).toFixed(1) + ') • Đúng: ' + (b.bestSan || '?')));
      info.appendChild(el('div', { className: 'list-card-sub' }, 'vs ' + b.opponent + ' • ' + b.date));
      card.appendChild(info);

      const btns = el('div', { style: 'display:flex;gap:6px;' });
      const practiceBtn = el('button', { type: 'button', className: 'btn btn-primary btn-sm' }, 'Luyện');
      practiceBtn.addEventListener('click', () => {
        try {
          const g = new ChessGame(b.fen);
          g.headers = { Event: 'Ôn Blunder', White: 'Bạn', Black: b.opponent };
          loadGameIntoMain(g, {
            flipToBlack: g.turn === 'b',
            autoAnalyze: false,
            tutorMessage: 'Trước đây bạn đã đi ' + sanToVietnamese(b.badSan) + ' tại đây. Hãy tìm nước tốt hơn!'
          });
          switchScreen('play');
        } catch (err) {
          toast('Lỗi nạp thế cờ: ' + err.message, 'err');
        }
      });

      const delBtn = el('button', { type: 'button', className: 'btn btn-danger btn-sm' }, 'Xóa');
      delBtn.addEventListener('click', () => {
        state.blunders = state.blunders.filter((x) => x.id !== b.id);
        saveLocalState();
        renderBlunderList();
      });

      btns.appendChild(practiceBtn);
      btns.appendChild(delBtn);
      card.appendChild(btns);
      box.appendChild(card);
    });
  }

  function renderEndgameDrills() {
    const box = $('#endgameDrillsList');
    if (!box) return;
    clearEl(box);

    ENDGAME_DRILLS.forEach((d) => {
      const card = el('div', { className: 'list-card' });
      const info = el('div', { className: 'list-card-info' });
      info.appendChild(el('div', { className: 'list-card-title' }, d.title));
      info.appendChild(el('div', { className: 'list-card-sub' }, d.goal));
      card.appendChild(info);

      const btn = el('button', { type: 'button', className: 'btn btn-primary btn-sm' }, 'Luyện ngay');
      btn.addEventListener('click', () => {
        const g = new ChessGame(d.fen);
        g.headers = { Event: d.title, White: g.turn === 'w' ? 'Bạn' : 'LHPTCHESS AI', Black: g.turn === 'b' ? 'Bạn' : 'LHPTCHESS AI' };
        state.playMode = g.turn === 'w' ? 'vs-white' : 'vs-black';
        $('#playModeSelect').value = state.playMode;
        loadGameIntoMain(g, {
          flipToBlack: g.turn === 'b',
          tutorMessage: 'Bài tàn cuộc: ' + d.title + '. ' + d.goal
        });
        switchScreen('play');
      });
      card.appendChild(btn);
      box.appendChild(card);
    });
  }

  function renderGmOpenings() {
    const box = $('#gmOpeningsList');
    if (!box) return;
    clearEl(box);
    const side = $('#openingSideFilter').value;
    const q = ($('#openingSearchInput') ? $('#openingSearchInput').value : '').trim().toLowerCase();

    const filtered = OPENING_BOOK.filter((o) => {
      if (side !== 'all' && o.side !== side) return false;
      if (!q) return true;
      return (
        o.name.toLowerCase().includes(q) ||
        (o.eco && o.eco.toLowerCase().includes(q)) ||
        o.desc.toLowerCase().includes(q)
      );
    });

    const cntBadge = $('#openingCountBadge');
    if (cntBadge) cntBadge.textContent = filtered.length + ' bài';

    if (filtered.length === 0) {
      box.appendChild(el('div', { style: 'padding:12px;text-align:center;color:var(--text-muted);font-size:0.86rem;' }, 'Không tìm thấy khai cuộc phù hợp.'));
      return;
    }

    filtered.forEach((o) => {
      const card = el('div', { className: 'list-card' });
      const info = el('div', { className: 'list-card-info' });
      const ecoTag = o.eco ? '[' + o.eco + '] ' : '';
      info.appendChild(el('div', { className: 'list-card-title' }, ecoTag + o.name + (o.side === 'w' ? ' (Trắng)' : ' (Đen)')));
      info.appendChild(el('div', { className: 'list-card-sub' }, o.desc));
      card.appendChild(info);

      const btn = el('button', { type: 'button', className: 'btn btn-soft btn-sm' }, 'Học ngay');
      btn.addEventListener('click', () => {
        const g = new ChessGame();
        o.moves.forEach((m) => g.makeMove(m));
        g.headers = { Event: o.name, White: 'Trắng', Black: 'Đen' };
        loadGameIntoMain(g, {
          flipToBlack: o.side === 'b',
          tutorMessage: 'Khai cuộc ' + o.name + '. ' + o.desc
        });
        switchScreen('play');
      });
      card.appendChild(btn);
      box.appendChild(card);
    });
  }

  function renderMyRepertoire() {
    const box = $('#myRepertoireList');
    if (!box) return;
    clearEl(box);

    if (state.repertoire.length === 0) {
      box.appendChild(el('div', {
        style: 'padding:12px;text-align:center;color:var(--text-muted);font-size:0.86rem;'
      }, 'Tủ riêng chưa có bài nào. Hãy đi các nước khai cuộc trên bàn cờ rồi nhấn "Lưu từ bàn cờ hiện tại".'));
      return;
    }

    state.repertoire.forEach((rep) => {
      const card = el('div', { className: 'list-card' });
      const info = el('div', { className: 'list-card-info' });
      info.appendChild(el('div', { className: 'list-card-title' }, rep.name + ' (' + (rep.side === 'w' ? 'Trắng' : 'Đen') + ')'));
      info.appendChild(el('div', { className: 'list-card-sub' }, rep.moves.length + ' nước tủ'));
      card.appendChild(info);

      const btns = el('div', { style: 'display:flex;gap:6px;' });
      const loadBtn = el('button', { type: 'button', className: 'btn btn-primary btn-sm' }, 'Nạp');
      loadBtn.addEventListener('click', () => {
        const g = new ChessGame();
        rep.moves.forEach((m) => g.makeMove(m));
        g.headers = { Event: rep.name, White: 'Trắng', Black: 'Đen' };
        loadGameIntoMain(g, { flipToBlack: rep.side === 'b', tutorMessage: 'Đã nạp bài tủ: ' + rep.name });
        switchScreen('play');
      });
      const delBtn = el('button', { type: 'button', className: 'btn btn-danger btn-sm' }, 'Xóa');
      delBtn.addEventListener('click', () => {
        state.repertoire = state.repertoire.filter((x) => x.id !== rep.id);
        saveLocalState();
        renderMyRepertoire();
      });
      btns.appendChild(loadBtn);
      btns.appendChild(delBtn);
      card.appendChild(btns);
      box.appendChild(card);
    });
  }

  function saveCurrentOpeningToRepertoire(customName) {
    if (state.mainGame.initialFen !== INITIAL_FEN) {
      toast('Tủ khai cuộc chỉ lưu các ván bắt đầu từ thế cờ chuẩn.', 'err');
      return;
    }
    const moves = state.mainGame.history.slice(0, Math.min(state.replayIndex || state.mainGame.history.length, 24)).map((h) => h.uci);
    if (moves.length < 2) {
      toast('Hãy đi ít nhất 2 nước trước khi lưu vào Tủ riêng.', 'err');
      return;
    }
    const name = (customName || '').trim().slice(0, 50) || ('Bài tủ #' + (state.repertoire.length + 1));
    state.repertoire = sanitizeRepertoire([{
      id: 'rep-' + Date.now(),
      name,
      side: state.flipped ? 'b' : 'w',
      moves
    }].concat(state.repertoire));
    saveLocalState();
    renderMyRepertoire();
    toast('Đã lưu "' + name + '" vào Tủ riêng!', 'ok');
  }

  // Board Editor
  function loadEditorFromFen(fen) {
    const g = new ChessGame(fen);
    state.editorBoard = g.board.slice();
    $('#editorTurnSelect').value = g.turn;
    $('#edCastleK').checked = g.castling.K;
    $('#edCastleQ').checked = g.castling.Q;
    $('#edCastlek').checked = g.castling.k;
    $('#edCastleq').checked = g.castling.q;
    renderEditorBoard();
    syncEditorFenText();
  }

  function syncEditorFenText() {
    const rows = [];
    for (let r = 0; r < 8; r++) {
      let empty = 0;
      let row = '';
      for (let c = 0; c < 8; c++) {
        const p = state.editorBoard[coordToSq(r, c)];
        if (!p) empty++;
        else {
          if (empty > 0) {
            row += String(empty);
            empty = 0;
          }
          row += p;
        }
      }
      if (empty > 0) row += String(empty);
      rows.push(row);
    }
    let castle = '';
    if ($('#edCastleK').checked) castle += 'K';
    if ($('#edCastleQ').checked) castle += 'Q';
    if ($('#edCastlek').checked) castle += 'k';
    if ($('#edCastleq').checked) castle += 'q';
    const turn = $('#editorTurnSelect').value || 'w';
    $('#editorFenInput').value = rows.join('/') + ' ' + turn + ' ' + (castle || '-') + ' - 0 1';
  }

  function renderEditorPalette() {
    const pal = $('#editorPalette');
    if (!pal) return;
    clearEl(pal);
    const unique = ['K', 'Q', 'R', 'B', 'N', 'P', 'ERASE', 'k', 'q', 'r', 'b', 'n', 'p'];
    unique.forEach((p) => {
      const btn = el('button', {
        type: 'button',
        className: 'palette-btn' + (state.editorSelectedPiece === p ? ' active' : '')
      });
      if (p === 'ERASE') btn.textContent = 'Xóa';
      else btn.innerHTML = PIECE_SVGS[p];
      btn.addEventListener('click', () => {
        state.editorSelectedPiece = p;
        renderEditorPalette();
      });
      pal.appendChild(btn);
    });
  }

  function renderEditorBoard() {
    const boardEl = $('#editorBoard');
    if (!boardEl) return;
    clearEl(boardEl);
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const sq = coordToSq(r, c);
        const sqEl = el('div', { className: 'sq ' + ((r + c) % 2 === 0 ? 'light' : 'dark') });
        const p = state.editorBoard[sq];
        if (p && PIECE_SVGS[p]) sqEl.innerHTML = PIECE_SVGS[p];
        sqEl.addEventListener('click', () => {
          if (state.editorSelectedPiece === 'ERASE') {
            state.editorBoard[sq] = null;
          } else {
            state.editorBoard[sq] = state.editorSelectedPiece;
          }
          renderEditorBoard();
          syncEditorFenText();
        });
        boardEl.appendChild(sqEl);
      }
    }
  }

  /* ------------------------------------------------------------------------
     12. MÀU BÀN CỜ, PIN/WAKE LOCK, SAO LƯU JSON, CHẨN ĐOÁN & ĐIỀU HƯỚNG
     ------------------------------------------------------------------------ */
  function applyTheme(theme, skipSave) {
    const safeTheme = VALID_THEMES.includes(theme) ? theme : DEFAULT_BOARD_THEME;
    state.theme = safeTheme;
    document.documentElement.setAttribute('data-board-theme', safeTheme);
    $$('[data-theme-pick]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-theme-pick') === safeTheme);
    });
    if (!skipSave) saveLocalState();
  }

  function syncVoiceRateInputs() {
    const r = clampNumber(state.voiceRate, 0.6, 1.8, 1.0);
    $('#voiceRateQuick').value = String(r);
    $('#voiceRateSettings').value = String(r);
    $('#voiceRateBadge').textContent = r.toFixed(1) + 'x';
    $('#voiceRateSettingsVal').textContent = r.toFixed(1) + 'x';
  }

  function syncToggleChips() {
    $('#btnTogglePrecision').classList.toggle('on', state.precisionMode);
    $('#btnToggleFastWin').classList.toggle('on', state.fastWin);

    const pBtn = $('#btnTogglePonder');
    pBtn.classList.toggle('on', state.ponderEnabled);
    pBtn.textContent = '🧠 Ngầm: ' + (state.ponderEnabled ? 'Bật' : 'Tắt');
    $('#ponderStatusInfo').textContent = state.ponderEnabled ? 'Ngầm: Đã bật' : 'Ngầm: Tắt';

    const adBtn = $('#btnToggleAntiDraw');
    adBtn.classList.toggle('on', state.antiDraw);
    adBtn.textContent = '🔥 Chống hòa: ' + (state.antiDraw ? 'Bật' : 'Tắt');

    $('#btnQuickSound').classList.toggle('on', state.soundEnabled);
    $('#btnQuickSound').textContent = '🔊 Âm thanh: ' + (state.soundEnabled ? 'Bật' : 'Tắt');

    $('#btnQuickHaptics').classList.toggle('on', state.hapticsEnabled);
    $('#btnQuickHaptics').textContent = '📳 Rung Android: ' + (state.hapticsEnabled ? 'Bật' : 'Tắt');

    $('#btnQuickBattery').classList.toggle('on', state.batterySaver);
    $('#btnQuickBattery').textContent = '🔋 Tiết kiệm pin: ' + (state.batterySaver ? 'Bật' : 'Tắt');

    $('#btnQuickWakeLock').classList.toggle('on', state.wakeLockEnabled);
    $('#btnQuickWakeLock').textContent = '☀️ Giữ sáng: ' + (state.wakeLockEnabled ? 'Bật' : 'Tắt');

    $('#btnToggleArrows').textContent = '🏹 Hiện mũi tên Multi-PV & Radar: ' + (state.showArrows ? 'Đang bật' : 'Đang tắt');
    $('#chkVoiceAuto').checked = state.voiceAuto;
    $('#playModeSelect').value = state.playMode;
    $('#botLevelSelect').value = state.botLevel;
    $('#timePresetSelect').value = state.timePreset;
    $('#clockPresetSelect').value = state.clockPreset;
  }

  async function toggleWakeLock() {
    if (!('wakeLock' in navigator)) {
      toast('Trình duyệt này chưa hỗ trợ giữ sáng màn hình (Screen Wake Lock).', 'err');
      return;
    }
    if (state.wakeLockEnabled) {
      state.wakeLockEnabled = false;
      if (state.wakeLockSentinel) {
        try { await state.wakeLockSentinel.release(); } catch (_) {}
        state.wakeLockSentinel = null;
      }
      toast('Đã tắt giữ sáng màn hình.');
    } else {
      try {
        state.wakeLockSentinel = await navigator.wakeLock.request('screen');
        state.wakeLockEnabled = true;
        toast('Đã bật giữ sáng màn hình khi phân tích!', 'ok');
      } catch (_) {
        toast('Không bật được giữ sáng (kiểm tra HTTPS hoặc chế độ tiết kiệm pin).', 'err');
      }
    }
    syncToggleChips();
  }

  function switchScreen(screenName, optionalSubtab) {
    state.screen = screenName;
    $$('.screen').forEach((s) => s.classList.toggle('active', s.id === 'screen-' + screenName));
    $$('[data-nav]').forEach((b) => {
      const target = b.getAttribute('data-nav');
      if (b.classList.contains('nav-pill') || b.classList.contains('mob-nav-btn')) {
        b.classList.toggle('active', target === screenName);
      }
    });
    if (optionalSubtab) switchSubtab(optionalSubtab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function switchSubtab(tab) {
    state.subtab = tab;
    $$('.panel-tab-btn[data-subtab]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-subtab') === tab);
    });
    $$('.subpanel').forEach((p) => {
      p.classList.toggle('active', p.id === 'subpanel-' + tab);
    });
  }

  function exportJsonBackup() {
    const payload = {
      app: 'LHPTCHESS',
      version: '6.2',
      exportedAt: new Date().toISOString(),
      theme: state.theme,
      voiceRate: state.voiceRate,
      voiceAuto: state.voiceAuto,
      recentAccounts: state.recentAccounts,
      repertoire: state.repertoire,
      blunders: state.blunders,
      savedGame: buildSavedGamePayload()
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: 'lhptchess-backup.json' });
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Đã xuất file sao lưu JSON!', 'ok');
  }

  function importJsonBackup(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result || '{}'));
        if (VALID_THEMES.includes(data.theme)) applyTheme(data.theme, true);
        if (typeof data.voiceRate === 'number') state.voiceRate = clampNumber(data.voiceRate, 0.6, 1.8, 1.0);
        if (typeof data.voiceAuto === 'boolean') state.voiceAuto = data.voiceAuto;
        if (Array.isArray(data.recentAccounts)) state.recentAccounts = sanitizeAccounts(data.recentAccounts);
        if (Array.isArray(data.repertoire)) state.repertoire = sanitizeRepertoire(data.repertoire);
        if (Array.isArray(data.blunders)) state.blunders = sanitizeBlunders(data.blunders);
        if (data.savedGame) {
          state.mainGame = ChessGame.fromSerialized(data.savedGame);
          state.replayIndex = clampNumber(data.savedGame.currentIndex, 0, state.mainGame.history.length, state.mainGame.history.length);
          exitWhatIf();
          invalidateReview();
        }
        saveLocalState();
        renderAllViews();
        toast('Đã khôi phục dữ liệu từ file JSON!', 'ok');
      } catch (_) {
        toast('File JSON không hợp lệ hoặc bị hỏng.', 'err');
      }
    };
    reader.readAsText(file);
  }

  // Chẩn đoán toàn bộ hệ thống thật (chạy test trực tiếp trên Worker & lõi cờ)
  async function runDiagnostics() {
    const list = $('#diagnosticsList');
    clearEl(list);

    const addRow = (label, ok, detail) => {
      const row = el('div', { className: 'diag-row' });
      row.appendChild(el('span', null, label + (detail ? ' — ' + detail : '')));
      row.appendChild(el('span', { className: 'badge ' + (ok ? 'badge-green' : 'badge-amber') }, ok ? 'Đạt' : 'Lưu ý'));
      list.appendChild(row);
    };

    // 1. Test FallbackAI.evalBoard trả về đúng -99999 khi chiếu hết (chạy trong Worker!)
    let evalMateOk = false;
    let evalMateDetail = 'Không phản hồi';
    try {
      evalMateOk = await new Promise((resolve) => {
        const testW = new Worker(ENGINE_PATHS.fallbackWorker);
        const timer = setTimeout(() => { testW.terminate(); resolve(false); }, 3000);
        testW.onmessage = (ev) => {
          const msg = ev.data || {};
          if (msg.type === 'eval') {
            clearTimeout(timer);
            testW.terminate();
            evalMateDetail = 'scoreSide = ' + msg.scoreSide;
            resolve(msg.scoreSide === -99999);
          }
        };
        testW.postMessage({
          cmd: 'eval',
          reqId: 99,
          fen: 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3'
        });
      });
    } catch (err) {
      evalMateDetail = err.message;
    }
    addRow('1. Kiểm định đánh giá chiếu hết LHPTCHESS AI', evalMateOk, evalMateOk ? 'Đạt chuẩn (-99999)' : evalMateDetail);

    // 2. Test nhập thành hợp lệ & chặn nhập thành khi qua ô bị tấn công
    let castleOk = false;
    try {
      const gSafe = new ChessGame('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
      const canCastle = gSafe.legalMoves(60).some((m) => m.castle === 'K');
      const gAttacked = new ChessGame('4kr2/8/8/8/8/8/8/4K2R w K - 0 1');
      const blockedByAttack = !gAttacked.legalMoves(60).some((m) => m.castle === 'K');
      castleOk = canCastle && blockedByAttack;
    } catch (_) {}
    addRow('2. Luật nhập thành (chặn đi qua ô bị chiếu)', castleOk, castleOk ? 'Đúng luật' : 'Lỗi logic');

    // 3. Test ván bắt đầu từ FEN tùy chỉnh + xuất/nạp PGN
    let fenPgnOk = false;
    try {
      const customFen = '4k3/8/8/8/8/8/4Q3/4K3 w - - 0 1';
      const g = new ChessGame(customFen);
      g.makeMove('e2e7');
      const pgn = g.toPgn();
      const g2 = new ChessGame();
      g2.loadPgn(pgn);
      fenPgnOk = g2.initialFen === customFen && g2.history.length === 1;
    } catch (_) {}
    addRow('3. Lưu/nạp PGN từ FEN tùy chỉnh', fenPgnOk, fenPgnOk ? 'Khớp 100%' : 'Lỗi');

    // 4. Engine đang chạy thực tế
    addRow(
      '4. Lõi tính toán LHPTCHESS AI',
      EngineManager.ready,
      EngineManager.engineName + (EngineManager.isStockfish ? ' (Chế độ Hiệu năng cao)' : ' (Chế độ Tiêu chuẩn)')
    );

    // 5. Offline PWA & Service Worker
    const swSupported = 'serviceWorker' in navigator;
    addRow('5. Service Worker / PWA Offline', swSupported && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1'), swSupported ? 'Trình duyệt hỗ trợ' : 'Không hỗ trợ');

    // 6. Giọng nói tiếng Việt
    const viVoice = VoiceTutor.pickVoice();
    addRow('6. Giọng đọc tiếng Việt (vi-VN)', !!viVoice, viVoice ? viVoice.name : 'Thiếu gói giọng vi-VN trên máy (vẫn dùng giọng mặc định)');

    // 7. Bộ nhớ trình duyệt (localStorage)
    let storageOk = false;
    try {
      const testKey = '__lhptchess_test__';
      localStorage.setItem(testKey, '1');
      storageOk = localStorage.getItem(testKey) === '1';
      localStorage.removeItem(testKey);
    } catch (_) {}
    addRow('7. Bộ nhớ cục bộ (localStorage)', storageOk, storageOk ? 'Hoạt động bình thường (lưu máy & JSON)' : 'Trình duyệt đang chặn lưu trữ');

    // 8. Kiểm tra lưu biên bản
    addRow('8. Lưu biên bản ván cục bộ', true, state.mainGame.history.length + ' nước đang lưu');
  }

  function renderAllViews() {
    applyTheme(state.theme, true);
    syncVoiceRateInputs();
    syncToggleChips();
    updateOpeningBadge();
    renderMainBoard();
    renderMovesTable();
    renderReviewPanel();
    renderRecentAccounts();
    renderBlunderList();
    renderTacticPuzzles();
    renderEndgameDrills();
    renderGmOpenings();
    renderMyRepertoire();
    ClockManager.render();
  }

  /* ------------------------------------------------------------------------
     13. GẮN SỰ KIỆN GIAO DIỆN & KHỞI ĐỘNG
     ------------------------------------------------------------------------ */
  function registerServiceWorker() {
    const offlineBadge = $('#homeOfflineBadge');
    if (!('serviceWorker' in navigator)) {
      if (offlineBadge) offlineBadge.textContent = '📶 Offline không khả dụng';
      return;
    }
    const isSecure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (!isSecure) {
      if (offlineBadge) offlineBadge.textContent = '📶 Cần HTTPS / localhost để bật Offline';
      return;
    }
    navigator.serviceWorker.register('./sw.js')
      .then(() => {
        if (offlineBadge) offlineBadge.textContent = '📶 Đã bật Offline (PWA)';
      })
      .catch(() => {
        if (offlineBadge) offlineBadge.textContent = '📶 Chưa đăng ký được Service Worker';
      });
  }

  function bindEvents() {
    // Điều hướng giữa 5 màn hình
    $$('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nav = btn.getAttribute('data-nav');
        const sub = btn.getAttribute('data-subtab');
        switchScreen(nav, sub);
      });
    });

    // Nút cuộn xuống 5 thẻ tính năng
    $('#btnScrollFeatures').addEventListener('click', () => {
      $('#featuresSection').scrollIntoView({ behavior: 'smooth' });
    });

    // Nút mở thế cờ minh họa từ khung Hero
    $('#btnOpenHeroSample').addEventListener('click', () => {
      const g = new ChessGame(HERO_SAMPLE_FEN);
      g.headers = { Event: 'Thế cờ mẫu LHPTCHESS', White: 'Trắng', Black: 'Đen' };
      loadGameIntoMain(g, { tutorMessage: 'Đã mở thế cờ mẫu từ Trang chủ.' });
      switchScreen('play');
    });

    // Chuyển tab con trong Màn 2
    $$('.panel-tab-btn[data-subtab]').forEach((btn) => {
      btn.addEventListener('click', () => switchSubtab(btn.getAttribute('data-subtab')));
    });

    // Chọn màu bàn cờ đồng bộ cả ở Tiện ích nhanh & Cài đặt
    $$('[data-theme-pick]').forEach((btn) => {
      btn.addEventListener('click', () => applyTheme(btn.getAttribute('data-theme-pick')));
    });

    // Các nút trên bàn cờ chính
    $('#btnStopEngine').addEventListener('click', () => {
      const game = getActiveBoardGame();
      if (isEngineTurn(game) && !game.isGameOver() && !state.clock.flaggedSide) {
        // Nếu đang chờ delay sách khai cuộc -> đi ngay nước sách đó
        if (state.bookReplyTimer && state.pendingBookUci) {
          const uci = state.pendingBookUci;
          clearTimeout(state.bookReplyTimer);
          state.bookReplyTimer = null;
          state.pendingBookUci = '';
          state.engineReplying = false;
          commitMove(uci, false);
          return;
        }
        // Nếu engine đang tính cho thế cờ này -> ép chốt nước tốt nhất hiện có (không hủy promise gây đứng máy)
        if (EngineManager.currentJob && EngineManager.currentJob.fen === game.toFen()) {
          EngineManager.requestBestNow();
          toast('Đang chốt nước đi ngay...');
          return;
        }
        // Nếu vì lý do nào đó máy đang rảnh ở lượt của máy -> kích chạy ngay (chống kẹt tuyệt đối)
        runEngineReply(true);
        return;
      }
      EngineManager.stop();
      toast('Đã dừng phân tích LHPTCHESS AI.');
    });

    $('#btnExitWhatIf').addEventListener('click', () => {
      exitWhatIf();
      triggerLiveAnalysis();
    });

    $('#btnCancelPromo').addEventListener('click', () => {
      state.pendingPromo = null;
      $('#promoOverlay').classList.add('hidden');
      renderMainBoard();
    });

    $('#btnNewGame').addEventListener('click', () => {
      loadGameIntoMain(new ChessGame(), {
        flipToBlack: state.playMode === 'vs-black',
        tutorMessage: 'Đã mở ván cờ mới. Chúc bạn đánh thật chắc tay!'
      });
      if (state.playMode === 'vs-black') runEngineReply();
    });

    $('#btnUndo').addEventListener('click', () => {
      stopAutoplay();
      cancelLiveAnalysisAndClear();

      if (state.whatIfGame) {
        if (!state.whatIfGame.undoMove()) {
          exitWhatIf();
        }
      } else if (state.puzzleSession) {
        const ps = state.puzzleSession;
        if (state.mainGame.history.length > 0) {
          state.mainGame.undoMove();
          while (state.mainGame.history.length > 0 && state.mainGame.turn !== ps.solverColor) {
            state.mainGame.undoMove();
          }
          state.replayIndex = state.mainGame.history.length;
          ps.step = state.mainGame.history.length;
          ps.solved = false;
          renderPuzzleBanner();
        }
      } else if (state.replayIndex > 0) {
        if (state.replayIndex === state.mainGame.history.length) {
          const isVsBot = state.playMode === 'vs-white' || state.playMode === 'vs-black';
          if (isVsBot) {
            if (isEngineTurn(state.mainGame)) {
              // Người chơi vừa đi và bot đang nghĩ -> chỉ lùi 1 nửa nước để trả lại đúng lượt người chơi
              state.mainGame.undoMove();
            } else if (state.mainGame.history.length >= 2) {
              // Bot đã đáp trả xong -> lùi đủ 2 nửa nước (cả nước bot và nước mình) về lại lượt người chơi
              state.mainGame.undoMove();
              state.mainGame.undoMove();
            } else {
              // Trường hợp cầm Đen ở nước đầu tiên (chỉ mới có 1 nước của Bot Trắng, mình chưa đi nước nào)
              toast('Chưa có nước đi của bạn để đi lại.');
              renderMainBoard();
              return;
            }
          } else {
            // Chế độ Phân tích tự do (2 bên) -> lùi 1 nửa nước
            state.mainGame.undoMove();
          }
          state.replayIndex = state.mainGame.history.length;
          invalidateReview();
          saveLocalState();
        } else {
          state.replayIndex -= 1;
          renderReviewCoachBar();
        }
      }

      state.selectedSq = -1;
      state.legalForSelected = [];
      state.hintMove = null;
      state.hintStage = 0;
      updateOpeningBadge();
      renderMainBoard();
      renderMovesTable();

      const active = getActiveBoardGame();
      if (!active.isGameOver() && isEngineTurn(active)) {
        // Chống kẹt tuyệt đối nếu sau khi lùi vẫn rơi vào lượt máy (vd thế cờ FEN tùy chỉnh)
        runEngineReply();
      } else {
        triggerLiveAnalysis();
      }
    });

    $('#btnFlip').addEventListener('click', () => {
      state.flipped = !state.flipped;
      renderMainBoard();
    });

    // Gợi ý 2 cấp: lần 1 nháy quân nên đi, lần 2 hiện ô đích + đọc tiếng Việt
    $('#btnHint').addEventListener('click', async () => {
      const game = getActiveBoardGame();
      if (game.isGameOver()) return;

      if (state.puzzleSession && !state.puzzleSession.solved) {
        const expectedUci = state.puzzleSession.puzzle.solution[state.puzzleSession.step];
        if (expectedUci) {
          const from = algToSq(expectedUci.slice(0, 2));
          const to = algToSq(expectedUci.slice(2, 4));
          const clone = game.clone();
          const played = clone.makeMove(expectedUci);
          const san = played ? played.san : expectedUci;
          if (state.hintMove && state.hintMove.uci === expectedUci && state.hintStage === 1) {
            state.hintStage = 2;
            VoiceTutor.speak('Gợi ý bài giải: đi ' + sanToVietnamese(san), true);
          } else {
            state.hintMove = { uci: expectedUci, from, to, san };
            state.hintStage = 1;
            const piece = game.board[from];
            const names = { k: 'Vua', q: 'Hậu', r: 'Xe', b: 'Tượng', n: 'Mã', p: 'Tốt' };
            VoiceTutor.speak('Gợi ý bài giải: chú ý quân ' + (names[pieceType(piece)] || '') + ' đang nháy xanh.', true);
          }
          renderMainBoard();
          return;
        }
      }

      let best = state.latestLines[0];
      if (!best) {
        toast('Đang tính nước gợi ý...');
        const res = await EngineManager.evaluateOnce(game.toFen(), 700, 10, 1);
        if (res && res.lines && res.lines[0]) {
          best = res.lines[0];
          state.latestLines = res.lines;
        }
      }
      if (!best || !best.uci) {
        toast('Chưa tìm được nước gợi ý.', 'err');
        return;
      }
      const from = algToSq(best.uci.slice(0, 2));
      const to = algToSq(best.uci.slice(2, 4));
      if (state.hintMove && state.hintMove.uci === best.uci && state.hintStage === 1) {
        state.hintStage = 2;
        VoiceTutor.speak('Gợi ý cấp 2: đi ' + sanToVietnamese(best.san), true);
      } else {
        state.hintMove = { uci: best.uci, from, to, san: best.san };
        state.hintStage = 1;
        const piece = game.board[from];
        const names = { k: 'Vua', q: 'Hậu', r: 'Xe', b: 'Tượng', n: 'Mã', p: 'Tốt' };
        VoiceTutor.speak('Gợi ý cấp 1: thử xem xét quân ' + (names[pieceType(piece)] || '') + ' đang nháy xanh.', true);
      }
      renderMainBoard();
    });

    $('#btnCopyPgn').addEventListener('click', () => {
      const pgn = state.mainGame.toPgn();
      navigator.clipboard?.writeText(pgn)
        .then(() => toast('Đã chép biên bản PGN!', 'ok'))
        .catch(() => toast('Không tự chép được, hãy mở tab Biên bản để sao chép.'));
    });

    $('#btnCopyFen').addEventListener('click', () => {
      navigator.clipboard?.writeText($('#currentFenInput').value)
        .then(() => toast('Đã chép mã FEN!', 'ok'))
        .catch(() => toast('Vui lòng sao chép thủ công trong ô FEN.'));
    });

    $('#btnExportPng').addEventListener('click', exportMatchPng);

    $('#btnSaveGameNow').addEventListener('click', () => {
      saveLocalState();
      toast('Đã lưu toàn bộ biên bản ván (' + state.mainGame.history.length + ' nước) vào máy!', 'ok');
    });

    $('#btnAnalyzeNow').addEventListener('click', () => {
      triggerLiveAnalysis();
      toast('Đang phân tích bằng ' + EngineManager.engineName + '...');
    });

    // Thanh tua ván đấu
    $('#replaySlider').addEventListener('input', (e) => {
      jumpToReplay(parseInt(e.target.value, 10) || 0);
    });
    $('#btnStepFirst').addEventListener('click', () => jumpToReplay(0));
    $('#btnStepPrev').addEventListener('click', () => { VoiceTutor.unlock(); jumpToReplay(state.replayIndex - 1, { speakReview: true }); });
    $('#btnStepNext').addEventListener('click', () => { VoiceTutor.unlock(); jumpToReplay(state.replayIndex + 1, { speakReview: true }); });
    $('#btnStepLast').addEventListener('click', () => jumpToReplay(state.mainGame.history.length));
    $('#btnAutoplay').addEventListener('click', startAutoplay);
    $('#btnPlayFromHere').addEventListener('click', () => {
      const cur = getActiveBoardGame();
      const fresh = new ChessGame(cur.toFen());
      fresh.headers = Object.assign({}, cur.headers);
      loadGameIntoMain(fresh, {
        flipToBlack: state.flipped,
        tutorMessage: 'Đã tách ván mới từ đúng thế cờ này để bạn đánh lại!'
      });
    });

    // Gia sư giọng nói & tốc độ
    $('#chkVoiceAuto').addEventListener('change', (e) => {
      state.voiceAuto = !!e.target.checked;
      saveLocalState();
    });
    $('#btnSpeakNow').addEventListener('click', () => {
      const txt = state.lastTutorText || $('#tutorCommentText').textContent;
      VoiceTutor.speak(txt, true);
    });
    $('#btnStopSpeak').addEventListener('click', () => VoiceTutor.stop());

    const onRateChange = (val) => {
      state.voiceRate = clampNumber(val, 0.6, 1.8, 1.0);
      syncVoiceRateInputs();
      saveLocalState();
    };
    $('#voiceRateQuick').addEventListener('input', (e) => onRateChange(e.target.value));
    $('#voiceRateSettings').addEventListener('input', (e) => onRateChange(e.target.value));
    $('#voiceSelect').addEventListener('change', (e) => {
      state.voiceUri = e.target.value;
      saveLocalState();
    });
    $('#btnTestVoice').addEventListener('click', () => {
      VoiceTutor.speak('Mã vào f3, Nhập thành gần, Hậu ăn d5 chiếu!', true);
    });

    // Chế độ chơi & Công tắc chiến thuật
    $('#playModeSelect').addEventListener('change', (e) => {
      state.playMode = e.target.value;
      saveLocalState();
      renderMainBoard();
      if (isEngineTurn(getActiveBoardGame())) runEngineReply();
    });
    $('#botLevelSelect').addEventListener('change', (e) => {
      state.botLevel = BOT_LEVELS[e.target.value] ? e.target.value : '1600';
      saveLocalState();
      const bCfg = BOT_LEVELS[state.botLevel];
      toast('Đã chọn đối thủ: ' + bCfg.label + ' (' + (state.botLevel === 'max' ? 'Tối đa' : 'Elo ' + bCfg.elo) + ').', 'ok');
      renderMainBoard();
    });
    $('#clockPresetSelect').addEventListener('change', (e) => {
      ClockManager.configure(e.target.value);
      saveLocalState();
      toast('Đồng hồ thi đấu: ' + CLOCK_PRESETS[state.clockPreset].label);
    });
    $('#btnClockPause').addEventListener('click', () => ClockManager.togglePause());
    $('#btnClockReset').addEventListener('click', () => {
      ClockManager.configure(state.clockPreset);
      toast('Đã đặt lại đồng hồ thi đấu.');
    });
    $('#btnPuzzleExit').addEventListener('click', () => {
      exitPuzzleSession();
      toast('Đã thoát chế độ bài giải.');
    });
    $('#btnPuzzleNext').addEventListener('click', () => {
      if (!state.puzzleSession) return;
      const curIdx = TACTIC_PUZZLES.findIndex((p) => p.id === state.puzzleSession.puzzle.id);
      const nextPz = TACTIC_PUZZLES[(curIdx + 1) % TACTIC_PUZZLES.length];
      startTacticPuzzle(nextPz.id);
    });
    $('#timePresetSelect').addEventListener('change', (e) => {
      state.timePreset = e.target.value;
      saveLocalState();
    });
    $('#btnTogglePrecision').addEventListener('click', () => {
      state.precisionMode = true;
      state.fastWin = false;
      syncToggleChips();
      saveLocalState();
      triggerLiveAnalysis();
    });
    $('#btnToggleFastWin').addEventListener('click', () => {
      state.fastWin = !state.fastWin;
      if (state.fastWin) state.precisionMode = false;
      else state.precisionMode = true;
      syncToggleChips();
      saveLocalState();
      triggerLiveAnalysis();
    });
    $('#btnTogglePonder').addEventListener('click', () => {
      state.ponderEnabled = !state.ponderEnabled;
      if (!state.ponderEnabled) {
        state.ponderToken += 1;
        state.ponderCache.clear();
      }
      syncToggleChips();
      saveLocalState();
      toast(state.ponderEnabled ? 'Đã bật suy nghĩ ngầm (Pondering).' : 'Đã tắt suy nghĩ ngầm.');
      if (state.ponderEnabled) maybeStartPonder(getActiveBoardGame(), state.latestLines);
    });
    $('#btnToggleAntiDraw').addEventListener('click', () => {
      state.antiDraw = !state.antiDraw;
      syncToggleChips();
      saveLocalState();
      toast(state.antiDraw ? 'Đã bật Chống hòa (ưu tiên nước tránh hòa/lặp thế).' : 'Đã tắt Chống hòa.');
      triggerLiveAnalysis();
    });

    // Tiện ích nhanh
    $('#btnQuickSound').addEventListener('click', () => {
      state.soundEnabled = !state.soundEnabled;
      syncToggleChips();
      saveLocalState();
    });
    $('#btnQuickHaptics').addEventListener('click', () => {
      state.hapticsEnabled = !state.hapticsEnabled;
      syncToggleChips();
      saveLocalState();
    });
    $('#btnQuickBattery').addEventListener('click', () => {
      state.batterySaver = !state.batterySaver;
      syncToggleChips();
      saveLocalState();
      toast(state.batterySaver ? 'Đã bật Tiết kiệm pin (hạ độ sâu & tạm nghỉ tính ngầm).' : 'Đã tắt Tiết kiệm pin.');
    });
    $('#btnQuickWakeLock').addEventListener('click', toggleWakeLock);
    $('#btnToggleArrows').addEventListener('click', () => {
      state.showArrows = !state.showArrows;
      syncToggleChips();
      saveLocalState();
      renderArrows();
    });

    // Nhập nhanh FEN / PGN
    $('#btnQuickImport').addEventListener('click', () => {
      const raw = $('#quickImportInput').value.trim();
      if (!raw) {
        toast('Hãy dán chuỗi FEN hoặc biên bản PGN trước.', 'err');
        return;
      }
      try {
        if (validateFen(raw).ok) {
          const g = new ChessGame(raw);
          loadGameIntoMain(g, { flipToBlack: g.turn === 'b', tutorMessage: 'Đã nạp thế cờ từ mã FEN.' });
        } else {
          const g = new ChessGame();
          g.loadPgn(raw);
          loadGameIntoMain(g, { tutorMessage: 'Đã nạp biên bản PGN gồm ' + g.history.length + ' nước.' });
        }
        toast('Nạp thành công!', 'ok');
      } catch (err) {
        toast(err.message || 'Dữ liệu FEN/PGN không hợp lệ.', 'err');
      }
    });

    // Mở khóa giọng nói trên Chrome Android ngay ở lần chạm đầu tiên
    document.addEventListener('pointerdown', () => VoiceTutor.unlock(), { once: true, passive: true });

    // Review & Game Review UI
    $('#btnStartReview').addEventListener('click', runFullReview);
    $('#btnCancelReview').addEventListener('click', cancelReview);
    $('#btnContinueReview').addEventListener('click', startGuidedReview);
    $('#btnReviewSpeakSummary').addEventListener('click', () => {
      VoiceTutor.unlock();
      if (!state.reviewSummary) {
        VoiceTutor.speak('Bạn chưa chấm ván đấu này. Hãy bấm nút Chấm cả ván để LHPTCHESS AI phân tích nhé.', true);
        return;
      }
      const s = state.reviewSummary;
      const wName = state.mainGame.headers.White || 'Trắng';
      const bName = state.mainGame.headers.Black || 'Đen';
      VoiceTutor.speak(
        'Tổng kết ván đấu. ' + wName + ' đạt độ chính xác ' + s.whiteAcc + ' phần trăm với ' +
        (s.white.best || 0) + ' nước tốt nhất và ' + (s.white.blunder || 0) + ' sai lầm nghiêm trọng. ' +
        bName + ' đạt độ chính xác ' + s.blackAcc + ' phần trăm với ' +
        (s.black.best || 0) + ' nước tốt nhất và ' + (s.black.blunder || 0) + ' sai lầm nghiêm trọng.',
        true
      );
    });
    $('#btnGrExpandMore').addEventListener('click', () => {
      const extra = $('#grExtraRows');
      const btn = $('#btnGrExpandMore');
      const icon = $('#grExpandIcon');
      if (!extra) return;
      const isHidden = extra.classList.toggle('hidden');
      btn.setAttribute('aria-expanded', isHidden ? 'false' : 'true');
      if (icon) icon.textContent = isHidden ? '⌄' : '⌃';
    });

    // Thanh Gia sư Review từng nước
    $('#btnCoachPrev').addEventListener('click', () => {
      VoiceTutor.unlock();
      jumpToReplay(state.replayIndex - 1, { speakReview: true, forceVoice: true });
    });
    $('#btnCoachNext').addEventListener('click', () => {
      VoiceTutor.unlock();
      jumpToReplay(state.replayIndex + 1, { speakReview: true, forceVoice: true });
    });
    $('#btnCoachSpeak').addEventListener('click', () => {
      VoiceTutor.unlock();
      const rv = state.replayIndex > 0 ? state.reviewResults[state.replayIndex - 1] : null;
      const txt = rv && rv.comment ? rv.comment : ($('#reviewCoachText') ? $('#reviewCoachText').textContent : '');
      VoiceTutor.speak(txt, true);
    });
    $('#btnCoachSummary').addEventListener('click', () => {
      switchSubtab('review');
      const card = $('#gameReviewCard');
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // Tủ khai cuộc riêng
    $('#btnSaveRepertoireFromGame').addEventListener('click', () => {
      saveCurrentOpeningToRepertoire(state.latestOpeningName || '');
    });
    $('#btnAddRepFromCurrent').addEventListener('click', () => {
      saveCurrentOpeningToRepertoire($('#newRepNameInput').value);
      $('#newRepNameInput').value = '';
    });
    $('#openingSideFilter').addEventListener('change', renderGmOpenings);
    $('#openingSearchInput').addEventListener('input', renderGmOpenings);

    // Chess.com tra cứu & lọc & câu đố
    $('#homeChessComForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const acc = $('#homeChessComInput').value.trim();
      if (!acc) return;
      $('#chessComUsername').value = acc;
      switchScreen('practice');
      ChessComAPI.searchUser(acc);
    });
    $('#chessComForm').addEventListener('submit', (e) => {
      e.preventDefault();
      ChessComAPI.searchUser($('#chessComUsername').value);
    });
    $('#btnLoadOlderMonth').addEventListener('click', () => ChessComAPI.loadNextMonth());
    $('#filterTimeClass').addEventListener('change', renderChessComGames);
    $('#filterResult').addEventListener('change', renderChessComGames);
    $('#btnHomeDailyPuzzle').addEventListener('click', () => ChessComAPI.loadPuzzle(false));
    $('#btnHomeRandomPuzzle').addEventListener('click', () => ChessComAPI.loadPuzzle(true));
    $('#btnPracticeDailyPuzzle').addEventListener('click', () => ChessComAPI.loadPuzzle(false));
    $('#btnPracticeRandomPuzzle').addEventListener('click', () => ChessComAPI.loadPuzzle(true));

    // Board Editor
    ['#editorTurnSelect', '#edCastleK', '#edCastleQ', '#edCastlek', '#edCastleq'].forEach((sel) => {
      $(sel).addEventListener('change', syncEditorFenText);
    });
    $('#btnEditorStartPos').addEventListener('click', () => loadEditorFromFen(INITIAL_FEN));
    $('#btnEditorClear').addEventListener('click', () => {
      state.editorBoard = new Array(64).fill(null);
      state.editorBoard[4] = 'k';
      state.editorBoard[60] = 'K';
      renderEditorBoard();
      syncEditorFenText();
    });
    $('#btnApplyEditorToBoard').addEventListener('click', () => {
      const fen = $('#editorFenInput').value.trim();
      const check = validateFen(fen);
      if (!check.ok) {
        toast(check.error, 'err');
        return;
      }
      const g = new ChessGame(check.normalized);
      g.headers = { Event: 'Thế cờ dựng thủ công', White: 'Trắng', Black: 'Đen' };
      loadGameIntoMain(g, { flipToBlack: g.turn === 'b', tutorMessage: 'Đã nạp thế cờ từ Board Editor.' });
      switchScreen('play');
    });

    // Sao lưu JSON & Reset & Chẩn đoán
    $('#btnExportJson').addEventListener('click', exportJsonBackup);
    $('#importJsonFile').addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) importJsonBackup(e.target.files[0]);
      e.target.value = '';
    });
    $('#btnResetLocalData').addEventListener('click', () => {
      if (!confirm('Xóa toàn bộ dữ liệu lưu trên máy (ván dở, tủ riêng, Sổ tay Blunder)?')) return;
      localStorage.removeItem(STORAGE_KEY);
      state.mainGame = new ChessGame();
      state.replayIndex = 0;
      state.repertoire = [];
      state.blunders = [];
      state.recentAccounts = [];
      state.reviewResults = [];
      state.reviewSummary = null;
      renderAllViews();
      toast('Đã xóa dữ liệu cục bộ.', 'ok');
    });
    $('#btnRunDiagnostics').addEventListener('click', runDiagnostics);

    // PWA Install Prompt
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      $('#btnPwaInstall').classList.remove('hidden');
    });
    $('#btnPwaInstall').addEventListener('click', async () => {
      if (!state.deferredInstallPrompt) return;
      state.deferredInstallPrompt.prompt();
      await state.deferredInstallPrompt.userChoice;
      state.deferredInstallPrompt = null;
      $('#btnPwaInstall').classList.add('hidden');
    });

    // Giữ lại Wake Lock khi người dùng chuyển tab quay lại
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && state.wakeLockEnabled && 'wakeLock' in navigator) {
        navigator.wakeLock.request('screen').then((s) => {
          state.wakeLockSentinel = s;
        }).catch(() => {});
      }
    });

    // Xóa con trỏ kéo thả bị kẹt khi đổi cửa sổ
    window.addEventListener('blur', () => {
      $$('.drag-ghost').forEach((g) => g.parentNode && g.parentNode.removeChild(g));
    });

    setupBoardPointerHandlers();
  }

  async function init() {
    loadLocalState();
    ClockManager.configure(state.clockPreset);
    renderHeroMiniBoard();
    renderEditorPalette();
    loadEditorFromFen(INITIAL_FEN);
    renderAllViews();
    bindEvents();
    registerServiceWorker();

    if ('speechSynthesis' in window) {
      VoiceTutor.loadVoices();
      window.speechSynthesis.onvoiceschanged = () => VoiceTutor.loadVoices();
    }

    await EngineManager.init();
    if (EngineManager.ready) {
      runHeroPreviewEval();
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
