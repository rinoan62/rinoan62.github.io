/* ==========================================================================
   LHPTCHESS v6.3 — fallback-worker.js
   Engine dự phòng chạy riêng trong Web Worker (không đơ giao diện).
   - FallbackAI.evalBoard(game) trả đúng -99999 khi bên tới lượt bị chiếu hết.
   - Hỗ trợ tìm kiếm sâu dần (Iterative Deepening), cắt tỉa Alpha-Beta,
     Quiescence Search, Multi-PV, Radar cảnh báo đe dọa và Chống hòa thật.
   ========================================================================== */

importScripts('./chess-core.js');

const { ChessGame, PIECE_VALUES, pieceColor, pieceType, oppositeColor, uciOfMove } = self.LHPTCore;

// Bảng điểm vị trí quân (PST) nhìn từ phía Trắng (r=0 là hàng 8, r=7 là hàng 1)
const PST = {
  p: [
     0,  0,  0,  0,  0,  0,  0,  0,
    50, 50, 50, 50, 50, 50, 50, 50,
    10, 10, 20, 30, 30, 20, 10, 10,
     5,  5, 10, 27, 27, 10,  5,  5,
     0,  0,  0, 24, 24,  0,  0,  0,
     5, -5,-10,  0,  0,-10, -5,  5,
     5, 10, 10,-20,-20, 10, 10,  5,
     0,  0,  0,  0,  0,  0,  0,  0
  ],
  n: [
   -50,-40,-30,-30,-30,-30,-40,-50,
   -40,-20,  0,  0,  0,  0,-20,-40,
   -30,  0, 10, 15, 15, 10,  0,-30,
   -30,  5, 15, 20, 20, 15,  5,-30,
   -30,  0, 15, 20, 20, 15,  0,-30,
   -30,  5, 10, 15, 15, 10,  5,-30,
   -40,-20,  0,  5,  5,  0,-20,-40,
   -50,-40,-30,-30,-30,-30,-40,-50
  ],
  b: [
   -20,-10,-10,-10,-10,-10,-10,-20,
   -10,  0,  0,  0,  0,  0,  0,-10,
   -10,  0,  5, 10, 10,  5,  0,-10,
   -10,  5,  5, 10, 10,  5,  5,-10,
   -10,  0, 10, 10, 10, 10,  0,-10,
   -10, 10, 10, 10, 10, 10, 10,-10,
   -10,  5,  0,  0,  0,  0,  5,-10,
   -20,-10,-10,-10,-10,-10,-10,-20
  ],
  r: [
     0,  0,  0,  0,  0,  0,  0,  0,
     5, 10, 10, 10, 10, 10, 10,  5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
     0,  0,  0,  5,  5,  0,  0,  0
  ],
  q: [
   -20,-10,-10, -5, -5,-10,-10,-20,
   -10,  0,  0,  0,  0,  0,  0,-10,
   -10,  0,  5,  5,  5,  5,  0,-10,
    -5,  0,  5,  5,  5,  5,  0, -5,
     0,  0,  5,  5,  5,  5,  0, -5,
   -10,  5,  5,  5,  5,  5,  0,-10,
   -10,  0,  5,  0,  0,  0,  0,-10,
   -20,-10,-10, -5, -5,-10,-10,-20
  ],
  k: [
   -30,-40,-40,-50,-50,-40,-40,-30,
   -30,-40,-40,-50,-50,-40,-40,-30,
   -30,-40,-40,-50,-50,-40,-40,-30,
   -30,-40,-40,-50,-50,-40,-40,-30,
   -20,-30,-30,-40,-40,-30,-30,-20,
   -10,-20,-20,-20,-20,-20,-20,-10,
    20, 20,  0,  0,  0,  0, 20, 20,
    20, 30, 10,  0,  0, 10, 30, 20
  ]
};

const FallbackAI = {
  NAME: 'LHPTCHESS AI',

  /**
   * Đánh giá thế cờ từ góc nhìn bên tới lượt đi.
   * Chiếu hết trả về đúng -99999; hòa/hết nước trả về 0.
   */
  evalBoard(game) {
    if (game.isCheckmate()) {
      return -99999;
    }
    if (game.isDraw()) {
      return 0;
    }
    return this.evalStatic(game);
  },

  evalStatic(game) {
    const b = game.board;
    let whiteScore = 0;
    let blackScore = 0;
    let whiteBishops = 0;
    let blackBishops = 0;

    for (let sq = 0; sq < 64; sq++) {
      const p = b[sq];
      if (!p) continue;
      const type = pieceType(p);
      const val = PIECE_VALUES[type] || 0;
      const table = PST[type];
      if (pieceColor(p) === 'w') {
        whiteScore += val + (table ? table[sq] : 0);
        if (type === 'b') whiteBishops++;
      } else {
        const mirror = (7 - Math.floor(sq / 8)) * 8 + (sq % 8);
        blackScore += val + (table ? table[mirror] : 0);
        if (type === 'b') blackBishops++;
      }
    }

    if (whiteBishops >= 2) whiteScore += 30;
    if (blackBishops >= 2) blackScore += 30;

    const whitePov = whiteScore - blackScore;
    return game.turn === 'w' ? whitePov : -whitePov;
  },

  orderMoves(game, moves, hashMoveUci) {
    return moves.slice().sort((a, b) => {
      const uciA = uciOfMove(a);
      const uciB = uciOfMove(b);
      if (hashMoveUci) {
        if (uciA === hashMoveUci) return -1;
        if (uciB === hashMoveUci) return 1;
      }
      const scoreMove = (m) => {
        let s = 0;
        if (m.captured) {
          const victim = PIECE_VALUES[pieceType(m.captured)] || 0;
          const attacker = PIECE_VALUES[pieceType(m.piece)] || 0;
          s += 10000 + victim * 10 - attacker;
        }
        if (m.promotion) {
          s += 9000 + (PIECE_VALUES[m.promotion] || 0);
        }
        if (m.castle) {
          s += 180;
        }
        return s;
      };
      return scoreMove(b) - scoreMove(a);
    });
  }
};

// Trạng thái điều phối yêu cầu trong Worker để hủy bỏ phân tích cũ ngay lập tức
let activeReqId = 0;
let stopRequested = false;
let nodesVisited = 0;
let searchDeadline = 0;

function shouldAbort(reqId) {
  if (stopRequested || reqId !== activeReqId) return true;
  if ((nodesVisited & 511) === 0 && Date.now() >= searchDeadline) return true;
  return false;
}

function drawScore(game, opts) {
  if (!opts.antiDraw) return 0;
  // Chống hòa thật: gán điểm phạt hòa theo góc nhìn bên gốc (rootColor)
  const contempt = typeof opts.contempt === 'number' ? opts.contempt : 65;
  return game.turn === opts.rootColor ? -contempt : contempt;
}

function quiescence(game, alpha, beta, qDepth, reqId, opts) {
  nodesVisited++;
  if (shouldAbort(reqId)) return FallbackAI.evalStatic(game);

  const inCheck = game.isCheck();
  if (inCheck) {
    const evasions = game.legalMoves();
    if (evasions.length === 0) return -99999 + opts.ply;
    if (qDepth <= 0) return FallbackAI.evalStatic(game);
    const ordered = FallbackAI.orderMoves(game, evasions, null);
    let best = -100000;
    for (let i = 0; i < ordered.length; i++) {
      const m = ordered[i];
      const snap = game._applyRaw(m);
      const score = -quiescence(game, -beta, -alpha, qDepth - 1, reqId, {
        antiDraw: opts.antiDraw,
        contempt: opts.contempt,
        rootColor: opts.rootColor,
        ply: opts.ply + 1
      });
      game._revertRaw(snap);
      if (score > best) best = score;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }

  const standPat = FallbackAI.evalStatic(game);
  if (standPat >= beta) return beta;
  if (alpha < standPat) alpha = standPat;
  if (qDepth <= 0) return standPat;

  const tacticalMoves = game.legalMoves().filter((m) => m.captured || m.promotion);
  const ordered = FallbackAI.orderMoves(game, tacticalMoves, null);
  for (let i = 0; i < ordered.length; i++) {
    const m = ordered[i];
    const snap = game._applyRaw(m);
    const score = -quiescence(game, -beta, -alpha, qDepth - 1, reqId, {
      antiDraw: opts.antiDraw,
      contempt: opts.contempt,
      rootColor: opts.rootColor,
      ply: opts.ply + 1
    });
    game._revertRaw(snap);
    if (score >= beta) return beta;
    if (score > alpha) alpha = score;
    if (shouldAbort(reqId)) break;
  }
  return alpha;
}

function negamax(game, depth, alpha, beta, ply, reqId, opts) {
  nodesVisited++;
  if (shouldAbort(reqId)) return FallbackAI.evalStatic(game);

  // Kiểm tra lặp thế cờ và luật 50 nước theo lịch sử thật
  if (ply > 0 && (game.isInsufficientMaterial() || game.isFiftyMoveDraw() || game.isThreefoldRepetition())) {
    return drawScore(game, opts);
  }

  const legal = game.legalMoves();
  if (legal.length === 0) {
    if (game.isCheck()) {
      return -99999 + ply;
    }
    return drawScore(game, opts);
  }

  if (depth <= 0) {
    return quiescence(game, alpha, beta, 3, reqId, {
      antiDraw: opts.antiDraw,
      contempt: opts.contempt,
      rootColor: opts.rootColor,
      ply: ply
    });
  }

  const ordered = FallbackAI.orderMoves(game, legal, null);
  let best = -100000;

  for (let i = 0; i < ordered.length; i++) {
    const m = ordered[i];
    const snap = game._applyRaw(m);
    const nextKey = game.positionKey();
    game.keyHistory.push(nextKey);

    const score = -negamax(game, depth - 1, -beta, -alpha, ply + 1, reqId, opts);

    game.keyHistory.pop();
    game._revertRaw(snap);

    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
    if (shouldAbort(reqId)) break;
  }
  return best;
}

function computeThreat(fen, reqId) {
  try {
    const testGame = new ChessGame(fen);
    if (testGame.isCheck() || testGame.isGameOver()) return null;
    const parts = fen.split(' ');
    parts[1] = oppositeColor(parts[1]);
    parts[3] = '-';
    const oppGame = new ChessGame(parts.join(' '));
    if (oppGame.isInCheck(oppositeColor(oppGame.turn))) return null;
    const legal = oppGame.legalMoves();
    if (legal.length === 0) return null;

    const ordered = FallbackAI.orderMoves(oppGame, legal, null).slice(0, 14);
    let bestMove = null;
    let bestScore = -100000;
    const baseEval = FallbackAI.evalStatic(oppGame);

    for (let i = 0; i < ordered.length; i++) {
      if (shouldAbort(reqId)) break;
      const m = ordered[i];
      const san = oppGame.formatSan(m, legal);
      const snap = oppGame._applyRaw(m);
      const score = -negamax(oppGame, 1, -100000, 100000, 1, reqId, {
        antiDraw: false,
        contempt: 0,
        rootColor: oppGame.turn
      });
      oppGame._revertRaw(snap);
      if (score > bestScore) {
        bestScore = score;
        bestMove = {
          uci: uciOfMove(m),
          san: san,
          gainCp: score - baseEval
        };
      }
    }
    if (bestMove && bestMove.gainCp >= 90) return bestMove;
    return null;
  } catch (_) {
    return null;
  }
}

function runAnalysisTask(msg) {
  const reqId = msg.reqId;
  activeReqId = reqId;
  stopRequested = false;
  nodesVisited = 0;

  const fen = msg.fen;
  const maxTimeMs = Math.max(150, Math.min(msg.movetimeMs || 1200, 12000));
  const maxDepth = Math.max(1, Math.min(msg.maxDepth || 3, 4));
  const multiPv = Math.max(1, Math.min(msg.multiPv || 3, 3));
  const antiDraw = !!msg.antiDraw;
  const fastWin = !!msg.fastWin;
  const keyHistorySeed = Array.isArray(msg.keyHistory) ? msg.keyHistory.slice() : null;

  let game;
  try {
    game = new ChessGame(fen);
    if (keyHistorySeed && keyHistorySeed.length > 0) {
      game.keyHistory = keyHistorySeed;
    }
  } catch (err) {
    self.postMessage({
      type: 'error',
      reqId: reqId,
      fen: fen,
      engineName: FallbackAI.NAME,
      message: err.message || 'FEN không hợp lệ.'
    });
    return;
  }

  if (game.isGameOver()) {
    const score = FallbackAI.evalBoard(game);
    const whitePov = game.turn === 'w' ? score : -score;
    self.postMessage({
      type: 'result',
      final: true,
      reqId: reqId,
      fen: fen,
      engineName: FallbackAI.NAME,
      depth: 0,
      nodes: 1,
      scoreCp: whitePov,
      mate: game.isCheckmate() ? (game.turn === 'w' ? -1 : 1) : 0,
      lines: [],
      threat: null
    });
    return;
  }

  const legal = game.legalMoves();
  const rootColor = game.turn;
  const startTime = Date.now();
  searchDeadline = startTime + maxTimeMs;
  const opts = {
    antiDraw: antiDraw,
    contempt: antiDraw ? 65 : 0,
    rootColor: rootColor
  };

  let bestOrderUci = null;
  let lastGoodLines = [];
  let completedDepth = 0;

  // Chạy sâu dần theo từng nhịp setTimeout(0) để lệnh "stop" hoặc thế cờ mới ngắt ngay được
  let currentDepth = 1;

  function stepDepth() {
    if (reqId !== activeReqId) return;

    const candidates = FallbackAI.orderMoves(game, legal, bestOrderUci);
    const scored = [];
    let aborted = false;

    for (let i = 0; i < candidates.length; i++) {
      if (stopRequested || reqId !== activeReqId) {
        aborted = true;
        break;
      }
      if (i > 0 && Date.now() >= searchDeadline && completedDepth >= 1) {
        aborted = true;
        break;
      }

      const m = candidates[i];
      const san = game.formatSan(m, legal);
      const uci = uciOfMove(m);

      const snap = game._applyRaw(m);
      const nextKey = game.positionKey();
      game.keyHistory.push(nextKey);

      let score;
      if (game.isCheckmate()) {
        score = 99999;
      } else if (game.isDraw()) {
        score = antiDraw ? -opts.contempt : 0;
      } else {
        score = -negamax(game, currentDepth - 1, -100000, 100000, 1, reqId, opts);
      }

      // Ưu tiên nhẹ đòn chiến thuật / chiếu khi bật Thắng nhanh & thế cờ đang lợi thế
      if (fastWin && score >= 50) {
        if (m.captured) score += 12;
        if (san.indexOf('+') !== -1) score += 16;
      }

      game.keyHistory.pop();
      game._revertRaw(snap);

      const whiteScore = rootColor === 'w' ? score : -score;
      const isMateScore = Math.abs(score) >= 99000;
      const mateIn = isMateScore
        ? Math.max(1, Math.ceil((99999 - Math.abs(score)) / 2)) * (whiteScore > 0 ? 1 : -1)
        : 0;

      scored.push({
        uci: uci,
        san: san,
        scoreSide: score,
        scoreCp: whiteScore,
        mate: mateIn,
        pv: [san]
      });
    }

    if (!aborted && scored.length > 0) {
      scored.sort((a, b) => b.scoreSide - a.scoreSide);
      bestOrderUci = scored[0].uci;
      lastGoodLines = scored.slice(0, multiPv);
      completedDepth = currentDepth;

      self.postMessage({
        type: 'info',
        final: false,
        reqId: reqId,
        fen: fen,
        engineName: FallbackAI.NAME,
        depth: completedDepth,
        nodes: nodesVisited,
        elapsedMs: Date.now() - startTime,
        scoreCp: lastGoodLines[0].scoreCp,
        mate: lastGoodLines[0].mate,
        lines: lastGoodLines
      });
    }

    const timeLeft = searchDeadline - Date.now();
    if (!aborted && !stopRequested && reqId === activeReqId && currentDepth < maxDepth && timeLeft > 120) {
      currentDepth++;
      setTimeout(stepDepth, 0);
      return;
    }

    if (reqId !== activeReqId) return;

    const threat = msg.detectThreat && !stopRequested ? computeThreat(fen, reqId) : null;
    if (reqId !== activeReqId) return;

    const top = lastGoodLines[0] || { scoreCp: 0, mate: 0 };
    self.postMessage({
      type: 'result',
      final: true,
      reqId: reqId,
      fen: fen,
      engineName: FallbackAI.NAME,
      depth: completedDepth,
      nodes: nodesVisited,
      elapsedMs: Date.now() - startTime,
      scoreCp: top.scoreCp,
      mate: top.mate,
      lines: lastGoodLines,
      threat: threat
    });
  }

  setTimeout(stepDepth, 0);
}

self.FallbackAI = FallbackAI;

self.onmessage = function (e) {
  const msg = e.data || {};
  if (msg.cmd === 'ping') {
    self.postMessage({ type: 'pong', engineName: FallbackAI.NAME });
    return;
  }
  if (msg.cmd === 'stop') {
    stopRequested = true;
    return;
  }
  if (msg.cmd === 'eval') {
    try {
      const g = new ChessGame(msg.fen);
      const sideScore = FallbackAI.evalBoard(g);
      self.postMessage({
        type: 'eval',
        reqId: msg.reqId,
        fen: msg.fen,
        engineName: FallbackAI.NAME,
        scoreSide: sideScore,
        scoreCp: g.turn === 'w' ? sideScore : -sideScore
      });
    } catch (err) {
      self.postMessage({ type: 'error', reqId: msg.reqId, fen: msg.fen, message: err.message });
    }
    return;
  }
  if (msg.cmd === 'analyze' || msg.cmd === 'ponder') {
    runAnalysisTask(msg);
  }
};
