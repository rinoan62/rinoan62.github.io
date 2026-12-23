/* ==========================================================================
   LHPTCHESS v6.2 — chess-core.js
   Lõi luật cờ vua đầy đủ, PGN/FEN, sách khai cuộc, thế tàn cuộc luyện bằng
   Stockfish, bộ quân cờ SVG Staunton và chuyển ký hiệu sang tiếng Việt.
   ========================================================================== */

(function (root) {
  'use strict';

  const INITIAL_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const FILES = 'abcdefgh';
  const RANKS = '87654321';

  const PIECE_VALUES = {
    p: 100,
    n: 320,
    b: 330,
    r: 500,
    q: 900,
    k: 20000
  };

  function pieceColor(p) {
    if (!p) return null;
    return p === p.toUpperCase() ? 'w' : 'b';
  }

  function pieceType(p) {
    if (!p) return null;
    return p.toLowerCase();
  }

  function oppositeColor(c) {
    return c === 'w' ? 'b' : 'w';
  }

  function sqToAlg(sq) {
    const r = Math.floor(sq / 8);
    const c = sq % 8;
    return FILES[c] + (8 - r);
  }

  function algToSq(alg) {
    if (typeof alg !== 'string' || alg.length < 2) return -1;
    const c = FILES.indexOf(alg[0].toLowerCase());
    const r = 8 - parseInt(alg[1], 10);
    if (c < 0 || c > 7 || r < 0 || r > 7 || Number.isNaN(r)) return -1;
    return r * 8 + c;
  }

  function coordToSq(r, c) {
    return r * 8 + c;
  }

  function inBounds(r, c) {
    return r >= 0 && r < 8 && c >= 0 && c < 8;
  }

  function uciOfMove(m) {
    if (!m) return '';
    return sqToAlg(m.from) + sqToAlg(m.to) + (m.promotion ? m.promotion.toLowerCase() : '');
  }

  function isSquareAttacked(board, sq, byColor) {
    const r = Math.floor(sq / 8);
    const c = sq % 8;

    // Tốt
    if (byColor === 'w') {
      if (inBounds(r + 1, c - 1) && board[coordToSq(r + 1, c - 1)] === 'P') return true;
      if (inBounds(r + 1, c + 1) && board[coordToSq(r + 1, c + 1)] === 'P') return true;
    } else {
      if (inBounds(r - 1, c - 1) && board[coordToSq(r - 1, c - 1)] === 'p') return true;
      if (inBounds(r - 1, c + 1) && board[coordToSq(r - 1, c + 1)] === 'p') return true;
    }

    // Mã
    const knightChar = byColor === 'w' ? 'N' : 'n';
    const kOffsets = [
      [-2, -1], [-2, 1], [-1, -2], [-1, 2],
      [1, -2], [1, 2], [2, -1], [2, 1]
    ];
    for (let i = 0; i < kOffsets.length; i++) {
      const nr = r + kOffsets[i][0];
      const nc = c + kOffsets[i][1];
      if (inBounds(nr, nc) && board[coordToSq(nr, nc)] === knightChar) return true;
    }

    // Tượng & Hậu (chéo)
    const bishopChar = byColor === 'w' ? 'B' : 'b';
    const queenChar = byColor === 'w' ? 'Q' : 'q';
    const diagDirs = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
    for (let d = 0; d < 4; d++) {
      let nr = r + diagDirs[d][0];
      let nc = c + diagDirs[d][1];
      while (inBounds(nr, nc)) {
        const p = board[coordToSq(nr, nc)];
        if (p) {
          if (p === bishopChar || p === queenChar) return true;
          break;
        }
        nr += diagDirs[d][0];
        nc += diagDirs[d][1];
      }
    }

    // Xe & Hậu (ngang/dọc)
    const rookChar = byColor === 'w' ? 'R' : 'r';
    const orthoDirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    for (let d = 0; d < 4; d++) {
      let nr = r + orthoDirs[d][0];
      let nc = c + orthoDirs[d][1];
      while (inBounds(nr, nc)) {
        const p = board[coordToSq(nr, nc)];
        if (p) {
          if (p === rookChar || p === queenChar) return true;
          break;
        }
        nr += orthoDirs[d][0];
        nc += orthoDirs[d][1];
      }
    }

    // Vua
    const kingChar = byColor === 'w' ? 'K' : 'k';
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = r + dr;
        const nc = c + dc;
        if (inBounds(nr, nc) && board[coordToSq(nr, nc)] === kingChar) return true;
      }
    }

    return false;
  }

  function findKing(board, color) {
    const target = color === 'w' ? 'K' : 'k';
    for (let i = 0; i < 64; i++) {
      if (board[i] === target) return i;
    }
    return -1;
  }

  function validateFen(fen) {
    if (typeof fen !== 'string') return { ok: false, error: 'FEN không phải chuỗi ký tự.' };
    const trimmed = fen.trim().replace(/\s+/g, ' ');
    if (trimmed.length > 120) return { ok: false, error: 'Chuỗi FEN quá dài.' };
    const parts = trimmed.split(' ');
    if (parts.length < 2) return { ok: false, error: 'FEN thiếu trường dữ liệu.' };

    const ranks = parts[0].split('/');
    if (ranks.length !== 8) return { ok: false, error: 'FEN phải gồm đủ 8 hàng cờ.' };

    let whiteKings = 0;
    let blackKings = 0;
    for (let r = 0; r < 8; r++) {
      let count = 0;
      for (let i = 0; i < ranks[r].length; i++) {
        const ch = ranks[r][i];
        if (ch >= '1' && ch <= '8') {
          count += parseInt(ch, 10);
        } else if ('pnbrqkPNBRQK'.indexOf(ch) !== -1) {
          if (ch === 'K') whiteKings++;
          if (ch === 'k') blackKings++;
          if ((r === 0 || r === 7) && (ch === 'P' || ch === 'p')) {
            return { ok: false, error: 'Tốt không thể đứng ở hàng 1 hoặc hàng 8.' };
          }
          count += 1;
        } else {
          return { ok: false, error: 'Ký tự quân cờ không hợp lệ trong FEN.' };
        }
      }
      if (count !== 8) return { ok: false, error: 'Mỗi hàng trong FEN phải đủ 8 ô.' };
    }

    if (whiteKings !== 1 || blackKings !== 1) {
      return { ok: false, error: 'Mỗi bên phải có đúng 1 quân Vua.' };
    }

    const turn = parts[1];
    if (turn !== 'w' && turn !== 'b') {
      return { ok: false, error: 'Lượt đi trong FEN phải là "w" hoặc "b".' };
    }

    const castlingRaw = parts[2] || '-';
    if (castlingRaw !== '-' && !/^[KQkq]{1,4}$/.test(castlingRaw)) {
      return { ok: false, error: 'Quyền nhập thành không hợp lệ.' };
    }

    const epRaw = parts[3] || '-';
    if (epRaw !== '-' && !/^[a-h][36]$/.test(epRaw)) {
      return { ok: false, error: 'Ô bắt tốt qua đường không hợp lệ.' };
    }

    return { ok: true, normalized: trimmed };
  }

  class ChessGame {
    constructor(fen) {
      this.board = new Array(64).fill(null);
      this.turn = 'w';
      this.castling = { K: true, Q: true, k: true, q: true };
      this.ep = -1;
      this.halfmove = 0;
      this.fullmove = 1;
      this.initialFen = INITIAL_FEN;
      this.headers = {};
      this.history = [];
      this.keyHistory = [];
      this.loadFen(fen || INITIAL_FEN, true);
    }

    reset() {
      this.headers = {};
      this.loadFen(INITIAL_FEN, true);
    }

    loadFen(fen, resetHistory) {
      const check = validateFen(fen);
      if (!check.ok) {
        throw new Error(check.error);
      }
      const parts = check.normalized.split(' ');
      const ranks = parts[0].split('/');
      const board = new Array(64).fill(null);

      for (let r = 0; r < 8; r++) {
        let c = 0;
        for (let i = 0; i < ranks[r].length; i++) {
          const ch = ranks[r][i];
          if (ch >= '1' && ch <= '8') {
            c += parseInt(ch, 10);
          } else {
            board[coordToSq(r, c)] = ch;
            c++;
          }
        }
      }

      const castlingStr = parts[2] || '-';
      const castling = {
        K: castlingStr.indexOf('K') !== -1 && board[60] === 'K' && board[63] === 'R',
        Q: castlingStr.indexOf('Q') !== -1 && board[60] === 'K' && board[56] === 'R',
        k: castlingStr.indexOf('k') !== -1 && board[4] === 'k' && board[7] === 'r',
        q: castlingStr.indexOf('q') !== -1 && board[4] === 'k' && board[0] === 'r'
      };

      const epStr = parts[3] || '-';
      const ep = epStr === '-' ? -1 : algToSq(epStr);
      const halfmove = Math.max(0, parseInt(parts[4] || '0', 10) || 0);
      const fullmove = Math.max(1, parseInt(parts[5] || '1', 10) || 1);

      this.board = board;
      this.turn = parts[1];
      this.castling = castling;
      this.ep = ep;
      this.halfmove = halfmove;
      this.fullmove = fullmove;

      if (resetHistory !== false) {
        this.initialFen = this.toFen();
        this.history = [];
        this.keyHistory = [this.positionKey()];
      }
      return true;
    }

    clone() {
      const g = new ChessGame(this.toFen());
      g.initialFen = this.initialFen;
      g.headers = Object.assign({}, this.headers);
      g.history = this.history.map((h) => Object.assign({}, h));
      g.keyHistory = this.keyHistory.slice();
      return g;
    }

    castlingString() {
      let s = '';
      if (this.castling.K) s += 'K';
      if (this.castling.Q) s += 'Q';
      if (this.castling.k) s += 'k';
      if (this.castling.q) s += 'q';
      return s || '-';
    }

    boardPlacementString() {
      const rows = [];
      for (let r = 0; r < 8; r++) {
        let empty = 0;
        let row = '';
        for (let c = 0; c < 8; c++) {
          const p = this.board[coordToSq(r, c)];
          if (!p) {
            empty++;
          } else {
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
      return rows.join('/');
    }

    toFen() {
      const epStr = this.ep >= 0 ? sqToAlg(this.ep) : '-';
      return [
        this.boardPlacementString(),
        this.turn,
        this.castlingString(),
        epStr,
        this.halfmove,
        this.fullmove
      ].join(' ');
    }

    positionKey() {
      // Chỉ đưa ô bắt tốt qua đường vào key nếu thực sự có tốt đối phương đứng cạnh có thể bắt
      let epPart = '-';
      if (this.ep >= 0) {
        const er = Math.floor(this.ep / 8);
        const ec = this.ep % 8;
        const attackerRank = this.turn === 'w' ? er + 1 : er - 1;
        const attackerPawn = this.turn === 'w' ? 'P' : 'p';
        const hasLeft = inBounds(attackerRank, ec - 1) && this.board[coordToSq(attackerRank, ec - 1)] === attackerPawn;
        const hasRight = inBounds(attackerRank, ec + 1) && this.board[coordToSq(attackerRank, ec + 1)] === attackerPawn;
        if (hasLeft || hasRight) epPart = sqToAlg(this.ep);
      }
      return this.boardPlacementString() + ' ' + this.turn + ' ' + this.castlingString() + ' ' + epPart;
    }

    isInCheck(color) {
      const targetColor = color || this.turn;
      const kSq = findKing(this.board, targetColor);
      if (kSq < 0) return false;
      return isSquareAttacked(this.board, kSq, oppositeColor(targetColor));
    }

    isCheck() {
      return this.isInCheck(this.turn);
    }

    generatePseudoMoves(color) {
      const side = color || this.turn;
      const opp = oppositeColor(side);
      const moves = [];
      const b = this.board;

      for (let sq = 0; sq < 64; sq++) {
        const p = b[sq];
        if (!p || pieceColor(p) !== side) continue;
        const type = pieceType(p);
        const r = Math.floor(sq / 8);
        const c = sq % 8;

        if (type === 'p') {
          const dir = side === 'w' ? -1 : 1;
          const startRank = side === 'w' ? 6 : 1;
          const promoRank = side === 'w' ? 0 : 7;
          const nr = r + dir;

          if (inBounds(nr, c)) {
            const oneSq = coordToSq(nr, c);
            if (!b[oneSq]) {
              if (nr === promoRank) {
                ['q', 'r', 'b', 'n'].forEach((pr) => {
                  moves.push({ from: sq, to: oneSq, piece: p, captured: null, promotion: pr });
                });
              } else {
                moves.push({ from: sq, to: oneSq, piece: p, captured: null });
                const twoRank = r + dir * 2;
                if (r === startRank && inBounds(twoRank, c)) {
                  const twoSq = coordToSq(twoRank, c);
                  if (!b[twoSq]) {
                    moves.push({ from: sq, to: twoSq, piece: p, captured: null, doublePush: true });
                  }
                }
              }
            }

            // Ăn chéo & bắt tốt qua đường
            [-1, 1].forEach((dc) => {
              const nc = c + dc;
              if (!inBounds(nr, nc)) return;
              const capSq = coordToSq(nr, nc);
              const target = b[capSq];
              if (target && pieceColor(target) === opp) {
                if (nr === promoRank) {
                  ['q', 'r', 'b', 'n'].forEach((pr) => {
                    moves.push({ from: sq, to: capSq, piece: p, captured: target, promotion: pr });
                  });
                } else {
                  moves.push({ from: sq, to: capSq, piece: p, captured: target });
                }
              } else if (capSq === this.ep) {
                const epCapturedSq = side === 'w' ? capSq + 8 : capSq - 8;
                const epPawn = b[epCapturedSq];
                if (epPawn && pieceColor(epPawn) === opp && pieceType(epPawn) === 'p') {
                  moves.push({
                    from: sq,
                    to: capSq,
                    piece: p,
                    captured: epPawn,
                    enPassant: true,
                    epCapturedSq: epCapturedSq
                  });
                }
              }
            });
          }
        } else if (type === 'n') {
          const offsets = [
            [-2, -1], [-2, 1], [-1, -2], [-1, 2],
            [1, -2], [1, 2], [2, -1], [2, 1]
          ];
          for (let i = 0; i < offsets.length; i++) {
            const nr = r + offsets[i][0];
            const nc = c + offsets[i][1];
            if (!inBounds(nr, nc)) continue;
            const to = coordToSq(nr, nc);
            const target = b[to];
            if (!target || pieceColor(target) === opp) {
              moves.push({ from: sq, to: to, piece: p, captured: target || null });
            }
          }
        } else if (type === 'b' || type === 'r' || type === 'q') {
          const dirs = [];
          if (type === 'b' || type === 'q') {
            dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
          }
          if (type === 'r' || type === 'q') {
            dirs.push([-1, 0], [1, 0], [0, -1], [0, 1]);
          }
          for (let d = 0; d < dirs.length; d++) {
            let nr = r + dirs[d][0];
            let nc = c + dirs[d][1];
            while (inBounds(nr, nc)) {
              const to = coordToSq(nr, nc);
              const target = b[to];
              if (!target) {
                moves.push({ from: sq, to: to, piece: p, captured: null });
              } else {
                if (pieceColor(target) === opp) {
                  moves.push({ from: sq, to: to, piece: p, captured: target });
                }
                break;
              }
              nr += dirs[d][0];
              nc += dirs[d][1];
            }
          }
        } else if (type === 'k') {
          for (let dr = -1; dr <= 1; dr++) {
            for (let dc = -1; dc <= 1; dc++) {
              if (dr === 0 && dc === 0) continue;
              const nr = r + dr;
              const nc = c + dc;
              if (!inBounds(nr, nc)) continue;
              const to = coordToSq(nr, nc);
              const target = b[to];
              if (!target || pieceColor(target) === opp) {
                moves.push({ from: sq, to: to, piece: p, captured: target || null });
              }
            }
          }

          // Nhập thành hợp lệ: Vua không bị chiếu, ô đi qua không bị tấn công, ô giữa trống
          if (side === 'w' && sq === 60) {
            if (
              this.castling.K &&
              b[63] === 'R' &&
              !b[61] && !b[62] &&
              !isSquareAttacked(b, 60, 'b') &&
              !isSquareAttacked(b, 61, 'b') &&
              !isSquareAttacked(b, 62, 'b')
            ) {
              moves.push({ from: 60, to: 62, piece: p, captured: null, castle: 'K' });
            }
            if (
              this.castling.Q &&
              b[56] === 'R' &&
              !b[59] && !b[58] && !b[57] &&
              !isSquareAttacked(b, 60, 'b') &&
              !isSquareAttacked(b, 59, 'b') &&
              !isSquareAttacked(b, 58, 'b')
            ) {
              moves.push({ from: 60, to: 58, piece: p, captured: null, castle: 'Q' });
            }
          } else if (side === 'b' && sq === 4) {
            if (
              this.castling.k &&
              b[7] === 'r' &&
              !b[5] && !b[6] &&
              !isSquareAttacked(b, 4, 'w') &&
              !isSquareAttacked(b, 5, 'w') &&
              !isSquareAttacked(b, 6, 'w')
            ) {
              moves.push({ from: 4, to: 6, piece: p, captured: null, castle: 'k' });
            }
            if (
              this.castling.q &&
              b[0] === 'r' &&
              !b[3] && !b[2] && !b[1] &&
              !isSquareAttacked(b, 4, 'w') &&
              !isSquareAttacked(b, 3, 'w') &&
              !isSquareAttacked(b, 2, 'w')
            ) {
              moves.push({ from: 4, to: 2, piece: p, captured: null, castle: 'q' });
            }
          }
        }
      }
      return moves;
    }

    _applyRaw(move) {
      const snap = {
        move: move,
        prevCastling: Object.assign({}, this.castling),
        prevEp: this.ep,
        prevHalfmove: this.halfmove,
        prevFullmove: this.fullmove,
        prevTurn: this.turn,
        capturedPiece: this.board[move.to]
      };

      const side = this.turn;
      const p = this.board[move.from];
      const pt = pieceType(p);

      this.board[move.from] = null;

      if (move.enPassant) {
        snap.capturedPiece = this.board[move.epCapturedSq];
        this.board[move.epCapturedSq] = null;
      }

      if (move.promotion) {
        this.board[move.to] = side === 'w' ? move.promotion.toUpperCase() : move.promotion.toLowerCase();
      } else {
        this.board[move.to] = p;
      }

      if (move.castle === 'K') {
        this.board[61] = this.board[63];
        this.board[63] = null;
      } else if (move.castle === 'Q') {
        this.board[59] = this.board[56];
        this.board[56] = null;
      } else if (move.castle === 'k') {
        this.board[5] = this.board[7];
        this.board[7] = null;
      } else if (move.castle === 'q') {
        this.board[3] = this.board[0];
        this.board[0] = null;
      }

      // Cập nhật quyền nhập thành khi Vua/Xe đi hoặc Xe bị ăn ngay ở góc
      if (move.from === 60 || move.to === 60) {
        this.castling.K = false;
        this.castling.Q = false;
      }
      if (move.from === 4 || move.to === 4) {
        this.castling.k = false;
        this.castling.q = false;
      }
      if (move.from === 63 || move.to === 63) this.castling.K = false;
      if (move.from === 56 || move.to === 56) this.castling.Q = false;
      if (move.from === 7 || move.to === 7) this.castling.k = false;
      if (move.from === 0 || move.to === 0) this.castling.q = false;

      if (move.doublePush) {
        this.ep = side === 'w' ? move.to + 8 : move.to - 8;
      } else {
        this.ep = -1;
      }

      if (pt === 'p' || move.captured) {
        this.halfmove = 0;
      } else {
        this.halfmove += 1;
      }

      if (side === 'b') {
        this.fullmove += 1;
      }

      this.turn = oppositeColor(side);
      return snap;
    }

    _revertRaw(snap) {
      const m = snap.move;
      const side = snap.prevTurn;
      this.turn = side;
      this.castling = snap.prevCastling;
      this.ep = snap.prevEp;
      this.halfmove = snap.prevHalfmove;
      this.fullmove = snap.prevFullmove;

      this.board[m.from] = m.piece;
      if (m.enPassant) {
        this.board[m.to] = null;
        this.board[m.epCapturedSq] = snap.capturedPiece;
      } else {
        this.board[m.to] = snap.capturedPiece;
      }

      if (m.castle === 'K') {
        this.board[63] = this.board[61];
        this.board[61] = null;
      } else if (m.castle === 'Q') {
        this.board[56] = this.board[59];
        this.board[59] = null;
      } else if (m.castle === 'k') {
        this.board[7] = this.board[5];
        this.board[5] = null;
      } else if (m.castle === 'q') {
        this.board[0] = this.board[3];
        this.board[3] = null;
      }
    }

    legalMoves(filterFromSq) {
      const side = this.turn;
      const pseudo = this.generatePseudoMoves(side);
      const legal = [];
      for (let i = 0; i < pseudo.length; i++) {
        const m = pseudo[i];
        if (typeof filterFromSq === 'number' && m.from !== filterFromSq) continue;
        const snap = this._applyRaw(m);
        const kingInCheck = this.isInCheck(side);
        this._revertRaw(snap);
        if (!kingInCheck) {
          legal.push(m);
        }
      }
      return legal;
    }

    formatSan(move, allLegalMoves) {
      if (!move) return '';
      if (move.castle === 'K' || move.castle === 'k') {
        const snap = this._applyRaw(move);
        const check = this.isInCheck(this.turn);
        const mate = check && this.legalMoves().length === 0;
        this._revertRaw(snap);
        return 'O-O' + (mate ? '#' : check ? '+' : '');
      }
      if (move.castle === 'Q' || move.castle === 'q') {
        const snap = this._applyRaw(move);
        const check = this.isInCheck(this.turn);
        const mate = check && this.legalMoves().length === 0;
        this._revertRaw(snap);
        return 'O-O-O' + (mate ? '#' : check ? '+' : '');
      }

      const pt = pieceType(move.piece);
      const legal = allLegalMoves || this.legalMoves();
      let san = '';

      if (pt === 'p') {
        if (move.captured) {
          san += FILES[move.from % 8] + 'x';
        }
        san += sqToAlg(move.to);
        if (move.promotion) {
          san += '=' + move.promotion.toUpperCase();
        }
      } else {
        san += pt.toUpperCase();
        const ambig = legal.filter(
          (other) =>
            other !== move &&
            (other.from !== move.from) &&
            other.to === move.to &&
            pieceType(other.piece) === pt
        );
        if (ambig.length > 0) {
          const sameFile = ambig.some((o) => (o.from % 8) === (move.from % 8));
          const sameRank = ambig.some((o) => Math.floor(o.from / 8) === Math.floor(move.from / 8));
          if (!sameFile) {
            san += FILES[move.from % 8];
          } else if (!sameRank) {
            san += String(8 - Math.floor(move.from / 8));
          } else {
            san += sqToAlg(move.from);
          }
        }
        if (move.captured) san += 'x';
        san += sqToAlg(move.to);
      }

      const snap = this._applyRaw(move);
      const check = this.isInCheck(this.turn);
      const mate = check && this.legalMoves().length === 0;
      this._revertRaw(snap);
      if (mate) san += '#';
      else if (check) san += '+';

      return san;
    }

    makeMove(input) {
      const legal = this.legalMoves();
      let move = null;

      if (typeof input === 'string') {
        move = this._findMoveByString(input, legal);
      } else if (input && typeof input.from === 'number' && typeof input.to === 'number') {
        const promo = input.promotion ? input.promotion.toLowerCase() : null;
        move = legal.find(
          (m) =>
            m.from === input.from &&
            m.to === input.to &&
            ((!m.promotion && !promo) || (m.promotion && promo && m.promotion === promo) || (m.promotion && !promo && m.promotion === 'q'))
        );
      } else if (input && typeof input.from === 'string' && typeof input.to === 'string') {
        const f = algToSq(input.from);
        const t = algToSq(input.to);
        const promo = input.promotion ? input.promotion.toLowerCase() : null;
        move = legal.find(
          (m) =>
            m.from === f &&
            m.to === t &&
            ((!m.promotion && !promo) || (m.promotion && promo && m.promotion === promo) || (m.promotion && !promo && m.promotion === 'q'))
        );
      }

      if (!move) return null;

      const fenBefore = this.toFen();
      const san = this.formatSan(move, legal);
      const uci = uciOfMove(move);
      const snap = this._applyRaw(move);
      const fenAfter = this.toFen();
      const posKey = this.positionKey();
      this.keyHistory.push(posKey);

      const entry = {
        from: move.from,
        to: move.to,
        piece: move.piece,
        captured: snap.capturedPiece || null,
        promotion: move.promotion || null,
        castle: move.castle || null,
        enPassant: !!move.enPassant,
        san: san,
        uci: uci,
        color: snap.prevTurn,
        fenBefore: fenBefore,
        fenAfter: fenAfter,
        _snap: snap
      };
      this.history.push(entry);
      return entry;
    }

    _findMoveByString(raw, legal) {
      const cleaned = raw.trim().replace(/[+#!?]+$/g, '');
      if (!cleaned) return null;

      // Nhập thành
      if (cleaned === 'O-O' || cleaned === '0-0') {
        return legal.find((m) => m.castle === 'K' || m.castle === 'k') || null;
      }
      if (cleaned === 'O-O-O' || cleaned === '0-0-0') {
        return legal.find((m) => m.castle === 'Q' || m.castle === 'q') || null;
      }

      // Thử UCI (vd: e2e4, e7e8q)
      if (/^[a-h][1-8][a-h][1-8][qrbnQRBN]?$/.test(cleaned)) {
        const f = algToSq(cleaned.slice(0, 2));
        const t = algToSq(cleaned.slice(2, 4));
        const pr = cleaned.length === 5 ? cleaned[4].toLowerCase() : null;
        const foundUci = legal.find(
          (m) => m.from === f && m.to === t && ((!m.promotion && !pr) || m.promotion === pr)
        );
        if (foundUci) return foundUci;
      }

      // So khớp SAN trực tiếp
      for (let i = 0; i < legal.length; i++) {
        const s = this.formatSan(legal[i], legal).replace(/[+#!?]+$/g, '');
        if (s === cleaned) return legal[i];
      }

      // Phân tích SAN linh hoạt hơn (vd: e8Q thiếu dấu =)
      const sanMatch = cleaned.match(/^([KQRBN]?)([a-h]?)([1-8]?)(x?)([a-h][1-8])(?:=?([QRBNqrbn]))?$/);
      if (sanMatch) {
        const pieceSym = sanMatch[1] ? sanMatch[1].toLowerCase() : 'p';
        const fromFile = sanMatch[2];
        const fromRank = sanMatch[3];
        const targetSq = algToSq(sanMatch[5]);
        const promo = sanMatch[6] ? sanMatch[6].toLowerCase() : null;
        return legal.find((m) => {
          if (pieceType(m.piece) !== pieceSym) return false;
          if (m.to !== targetSq) return false;
          if (fromFile && FILES[m.from % 8] !== fromFile) return false;
          if (fromRank && String(8 - Math.floor(m.from / 8)) !== fromRank) return false;
          if (promo && m.promotion !== promo) return false;
          if (!promo && m.promotion && m.promotion !== 'q') return false;
          return true;
        }) || null;
      }
      return null;
    }

    undoMove() {
      if (this.history.length === 0) return null;
      const entry = this.history.pop();
      this.keyHistory.pop();
      this._revertRaw(entry._snap);
      return entry;
    }

    isCheckmate() {
      return this.isCheck() && this.legalMoves().length === 0;
    }

    isStalemate() {
      return !this.isCheck() && this.legalMoves().length === 0;
    }

    isInsufficientMaterial() {
      const pieces = [];
      for (let sq = 0; sq < 64; sq++) {
        const p = this.board[sq];
        if (!p || pieceType(p) === 'k') continue;
        pieces.push({ p: p, type: pieceType(p), color: pieceColor(p), sqColor: (Math.floor(sq / 8) + (sq % 8)) % 2 });
      }
      if (pieces.length === 0) return true;
      if (pieces.length === 1 && (pieces[0].type === 'n' || pieces[0].type === 'b')) return true;
      if (
        pieces.length === 2 &&
        pieces[0].type === 'b' &&
        pieces[1].type === 'b' &&
        pieces[0].color !== pieces[1].color &&
        pieces[0].sqColor === pieces[1].sqColor
      ) {
        return true;
      }
      return false;
    }

    repetitionCount() {
      const currentKey = this.positionKey();
      let count = 0;
      for (let i = 0; i < this.keyHistory.length; i++) {
        if (this.keyHistory[i] === currentKey) count++;
      }
      return count;
    }

    isThreefoldRepetition() {
      return this.repetitionCount() >= 3;
    }

    isFiftyMoveDraw() {
      return this.halfmove >= 100;
    }

    isDraw() {
      return this.isStalemate() || this.isInsufficientMaterial() || this.isThreefoldRepetition() || this.isFiftyMoveDraw();
    }

    isGameOver() {
      return this.isCheckmate() || this.isDraw();
    }

    resultText() {
      if (this.isCheckmate()) {
        return this.turn === 'w' ? '0-1 (Đen chiếu hết)' : '1-0 (Trắng chiếu hết)';
      }
      if (this.isStalemate()) return '1/2-1/2 (Hòa — Hết nước đi)';
      if (this.isThreefoldRepetition()) return '1/2-1/2 (Hòa — Lặp thế cờ 3 lần)';
      if (this.isFiftyMoveDraw()) return '1/2-1/2 (Hòa — Luật 50 nước)';
      if (this.isInsufficientMaterial()) return '1/2-1/2 (Hòa — Không đủ lực lượng)';
      return '*';
    }

    toPgn(extraHeaders) {
      const headers = Object.assign(
        {
          Event: 'LHPTCHESS Game',
          Site: 'LHPTCHESS Web',
          Date: new Date().toISOString().slice(0, 10).replace(/-/g, '.'),
          White: 'Người chơi Trắng',
          Black: 'Đối thủ Đen',
          Result: this.resultText().split(' ')[0]
        },
        this.headers,
        extraHeaders || {}
      );

      if (this.initialFen !== INITIAL_FEN) {
        headers.SetUp = '1';
        headers.FEN = this.initialFen;
      } else {
        delete headers.SetUp;
        delete headers.FEN;
      }

      const lines = [];
      Object.keys(headers).forEach((k) => {
        const val = String(headers[k]).replace(/"/g, "'");
        lines.push('[' + k + ' "' + val + '"]');
      });

      const moveTokens = [];
      const temp = new ChessGame(this.initialFen);
      for (let i = 0; i < this.history.length; i++) {
        const h = this.history[i];
        if (temp.turn === 'w') {
          moveTokens.push(temp.fullmove + '. ' + h.san);
        } else if (i === 0) {
          moveTokens.push(temp.fullmove + '... ' + h.san);
        } else {
          moveTokens.push(h.san);
        }
        temp.makeMove(h.uci || h.san);
      }

      const res = headers.Result || '*';
      moveTokens.push(res);
      return lines.join('\n') + '\n\n' + moveTokens.join(' ');
    }

    loadPgn(pgnText) {
      if (typeof pgnText !== 'string' || !pgnText.trim()) {
        throw new Error('Nội dung PGN đang trống.');
      }
      if (pgnText.length > 40000) {
        throw new Error('File PGN quá lớn (tối đa 40.000 ký tự).');
      }

      const headers = {};
      const headerRegex = /^\s*\[([A-Za-z0-9_]+)\s+"((?:\\.|[^"\\])*)"\]\s*$/gm;
      let match;
      while ((match = headerRegex.exec(pgnText)) !== null) {
        headers[match[1]] = match[2].replace(/\\"/g, '"');
      }

      let body = pgnText.replace(/^\s*\[[^\]]*\]\s*$/gm, ' ');
      // Xóa bình luận {...} và ;...
      body = body.replace(/;[^\n]*/g, ' ');
      body = body.replace(/\{[^}]*\}/g, ' ');

      // Xóa biến nhánh phụ (...) có lồng nhau
      let depth = 0;
      let stripped = '';
      for (let i = 0; i < body.length; i++) {
        const ch = body[i];
        if (ch === '(') {
          depth++;
        } else if (ch === ')') {
          if (depth > 0) depth--;
        } else if (depth === 0) {
          stripped += ch;
        }
      }

      // Xóa mã NAG ($1, $2...) và số thứ tự nước đi
      stripped = stripped.replace(/\$\d+/g, ' ');
      stripped = stripped.replace(/\d+\.(\.\.)?/g, ' ');
      stripped = stripped.replace(/\s+/g, ' ').trim();

      const startFen = headers.FEN ? headers.FEN : INITIAL_FEN;
      this.headers = headers;
      this.loadFen(startFen, true);

      const tokens = stripped ? stripped.split(' ') : [];
      const stopTokens = { '1-0': true, '0-1': true, '1/2-1/2': true, '*': true };
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i].trim();
        if (!tok) continue;
        if (stopTokens[tok]) break;
        const played = this.makeMove(tok);
        if (!played) {
          throw new Error('Không đọc được nước đi "' + tok + '" tại bước ' + (i + 1) + '.');
        }
      }

      return true;
    }

    serializeState() {
      return {
        initialFen: this.initialFen,
        moves: this.history.map((h) => h.uci || h.san),
        headers: Object.assign({}, this.headers)
      };
    }

    static fromSerialized(data) {
      if (!data || typeof data !== 'object') return new ChessGame();
      const startFen = data.initialFen && validateFen(data.initialFen).ok ? data.initialFen : INITIAL_FEN;
      const g = new ChessGame(startFen);
      if (data.headers && typeof data.headers === 'object') {
        g.headers = Object.assign({}, data.headers);
      }
      if (Array.isArray(data.moves)) {
        const maxMoves = Math.min(data.moves.length, 400);
        for (let i = 0; i < maxMoves; i++) {
          const ok = g.makeMove(String(data.moves[i]));
          if (!ok) break;
        }
      }
      return g;
    }
  }

  /* ------------------------------------------------------------------------
     Quân cờ SVG phong cách Staunton sắc nét trên mọi kích thước màn hình
     ------------------------------------------------------------------------ */
  const PIECE_SVGS = {
    K: '<svg viewBox="0 0 45 45" class="piece-svg"><g fill="#fff" stroke="#16294a" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M22.5 11.6V6M20 8h5" stroke-linejoin="miter"/><path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5"/><path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z"/><path d="M11.5 30c5.5-3 15.5-3 21 0M11.5 33.5c5.5-3 15.5-3 21 0M11.5 37c5.5-3 15.5-3 21 0" fill="none"/></g></svg>',
    Q: '<svg viewBox="0 0 45 45" class="piece-svg"><g fill="#fff" stroke="#16294a" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="12" r="2.2"/><circle cx="14" cy="9" r="2.2"/><circle cx="22.5" cy="8" r="2.2"/><circle cx="31" cy="9" r="2.2"/><circle cx="39" cy="12" r="2.2"/><path d="M9 26c8.5-1.5 21-1.5 27 0l2-12-7 11V11l-5.5 13.5-3-15-3 15-5.5-14V25L7 14l2 12z"/><path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z"/><path d="M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0" fill="none"/></g></svg>',
    R: '<svg viewBox="0 0 45 45" class="piece-svg"><g fill="#fff" stroke="#16294a" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5"/><path d="M34 14l-3 3H14l-3-3M31 17v12.5H14V17M31 29.5l1.5 2.5h-20l1.5-2.5"/><path d="M11 14h23" fill="none"/></g></svg>',
    B: '<svg viewBox="0 0 45 45" class="piece-svg"><g fill="#fff" stroke="#16294a" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 36c3.4-1 10.1.4 13.5-2 3.4 2.4 10.1 1 13.5 2 0 0 1.7.5 3 2-.7 1-1.7 1-3 .5-3.4-1-10.1.5-13.5-1-3.4 1.5-10.1 0-13.5 1-1.3.5-2.3.5-3-.5 1.3-2 3-2 3-2z"/><path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z"/><circle cx="22.5" cy="8" r="2.5"/><path d="M17.5 26h10M15 30h15m-7.5-14.5v5M20 18h5" fill="none"/></g></svg>',
    N: '<svg viewBox="0 0 45 45" class="piece-svg"><g fill="#fff" stroke="#16294a" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21"/><path d="M24 18c.4 2.9-5.6 7.4-8 9-3 2-2.8 4.3-5 4-1-.9 1.4-3 0-3-1 0 .2 1.2-1 2-1 0-4 1-4-4 0-2 6-12 6-12s1.9-1.9 2-3.5c-.7-1-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.8-2 2.5-3c1 0 1 3 1 3"/><circle cx="9.5" cy="25.5" r=".6" fill="#16294a"/><circle cx="15" cy="15.5" r="1" fill="#16294a"/></g></svg>',
    P: '<svg viewBox="0 0 45 45" class="piece-svg"><path d="M22.5 9c-2.2 0-4 1.8-4 4 0 .9.3 1.7.8 2.4-2 1.1-3.3 3.2-3.3 5.6 0 2 1 3.8 2.4 5-3 1.1-7.4 5.6-7.4 13.5h23c0-7.9-4.4-12.4-7.4-13.5 1.4-1.2 2.4-3 2.4-5 0-2.4-1.3-4.5-3.3-5.6.5-.7.8-1.5.8-2.4 0-2.2-1.8-4-4-4z" fill="#fff" stroke="#16294a" stroke-width="1.6" stroke-linecap="round"/></svg>',
    k: '<svg viewBox="0 0 45 45" class="piece-svg"><g fill="#1b2b44" stroke="#0c1729" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M22.5 11.6V6M20 8h5" fill="none" stroke="#1b2b44" stroke-width="2"/><path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5"/><path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z"/><path d="M11.5 30c5.5-3 15.5-3 21 0M11.5 33.5c5.5-3 15.5-3 21 0M11.5 37c5.5-3 15.5-3 21 0" fill="none" stroke="#e2eeff" stroke-width="1.2"/></g></svg>',
    q: '<svg viewBox="0 0 45 45" class="piece-svg"><g fill="#1b2b44" stroke="#0c1729" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="12" r="2.2"/><circle cx="14" cy="9" r="2.2"/><circle cx="22.5" cy="8" r="2.2"/><circle cx="31" cy="9" r="2.2"/><circle cx="39" cy="12" r="2.2"/><path d="M9 26c8.5-1.5 21-1.5 27 0l2-12-7 11V11l-5.5 13.5-3-15-3 15-5.5-14V25L7 14l2 12z"/><path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z"/><path d="M11 30c3.5-1 19.5-1 23 0M12 33.5c6-1 15-1 21 0" fill="none" stroke="#e2eeff" stroke-width="1.15"/></g></svg>',
    r: '<svg viewBox="0 0 45 45" class="piece-svg"><g fill="#1b2b44" stroke="#0c1729" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 39h27v-3H9v3zM12.5 32l1.5-2.5h17l1.5 2.5zM12 36v-4h21v4z"/><path d="M14 29.5v-13h17v13zM14 16.5L11 14h23l-3 2.5zM11 14V9h4v2h5V9h5v2h5V9h4v5z"/><path d="M12 35.5h21M13 31.5h19M14 29.5h17M14 16.5h17M11 14h23" fill="none" stroke="#e2eeff" stroke-width="1.1"/></g></svg>',
    b: '<svg viewBox="0 0 45 45" class="piece-svg"><g fill="#1b2b44" stroke="#0c1729" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 36c3.4-1 10.1.4 13.5-2 3.4 2.4 10.1 1 13.5 2 0 0 1.7.5 3 2-.7 1-1.7 1-3 .5-3.4-1-10.1.5-13.5-1-3.4 1.5-10.1 0-13.5 1-1.3.5-2.3.5-3-.5 1.3-2 3-2 3-2z"/><path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z"/><circle cx="22.5" cy="8" r="2.5"/><path d="M17.5 26h10M15 30h15m-7.5-14.5v5M20 18h5" fill="none" stroke="#e2eeff" stroke-width="1.2"/></g></svg>',
    n: '<svg viewBox="0 0 45 45" class="piece-svg"><g fill="#1b2b44" stroke="#0c1729" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21"/><path d="M24 18c.4 2.9-5.6 7.4-8 9-3 2-2.8 4.3-5 4-1-.9 1.4-3 0-3-1 0 .2 1.2-1 2-1 0-4 1-4-4 0-2 6-12 6-12s1.9-1.9 2-3.5c-.7-1-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.8-2 2.5-3c1 0 1 3 1 3"/><circle cx="9.5" cy="25.5" r=".7" fill="#e2eeff" stroke="none"/><circle cx="15" cy="15.5" r="1.1" fill="#e2eeff" stroke="none"/><path d="M24.5 10.4l-.4 1.5.5.1c3.1 1 5.6 2.5 7.9 6.8 2.3 4.3 3.2 10.3 2.8 20.2h1.5c.5-10.3-.6-16.7-3-21.3-2.5-4.6-5.5-6.6-9.3-7.3z" fill="#e2eeff" stroke="none" opacity="0.5"/></g></svg>',
    p: '<svg viewBox="0 0 45 45" class="piece-svg"><path d="M22.5 9c-2.2 0-4 1.8-4 4 0 .9.3 1.7.8 2.4-2 1.1-3.3 3.2-3.3 5.6 0 2 1 3.8 2.4 5-3 1.1-7.4 5.6-7.4 13.5h23c0-7.9-4.4-12.4-7.4-13.5 1.4-1.2 2.4-3 2.4-5 0-2.4-1.3-4.5-3.3-5.6.5-.7.8-1.5.8-2.4 0-2.2-1.8-4-4-4z" fill="#1b2b44" stroke="#0c1729" stroke-width="1.6" stroke-linecap="round"/></svg>'
  };

  /* ------------------------------------------------------------------------
     Chuyển đổi ký hiệu cờ vua sang tiếng Việt tự nhiên cho Gia sư giọng nói
     ------------------------------------------------------------------------ */
  const PIECE_VI = {
    K: 'Vua',
    Q: 'Hậu',
    R: 'Xe',
    B: 'Tượng',
    N: 'Mã',
    P: 'Tốt'
  };

  const FILE_VI = {
    a: 'a',
    b: 'b',
    c: 'c',
    d: 'd',
    e: 'e',
    f: 'f',
    g: 'g',
    h: 'h'
  };

  function squareToVi(sq) {
    if (!sq || sq.length < 2) return sq || '';
    const f = FILE_VI[sq[0].toLowerCase()] || sq[0];
    const r = sq[1];
    return f + ' ' + r;
  }

  function sanToVietnamese(san) {
    if (!san || typeof san !== 'string') return '';
    let s = san.trim();
    let suffix = '';
    if (s.indexOf('#') !== -1) {
      suffix = ', chiếu hết!';
      s = s.replace(/#/g, '');
    } else if (s.indexOf('+') !== -1) {
      suffix = ', chiếu!';
      s = s.replace(/\+/g, '');
    }
    s = s.replace(/[!?]+$/g, '');

    if (s === 'O-O-O' || s === '0-0-0') {
      return 'Nhập thành xa' + suffix;
    }
    if (s === 'O-O' || s === '0-0') {
      return 'Nhập thành gần' + suffix;
    }

    let promoText = '';
    const promoMatch = s.match(/=([QRBN])/i);
    if (promoMatch) {
      promoText = ', phong ' + (PIECE_VI[promoMatch[1].toUpperCase()] || promoMatch[1]);
      s = s.replace(/=[QRBN]/i, '');
    }

    const m = s.match(/^([KQRBN]?)([a-h]?)([1-8]?)(x?)([a-h][1-8])$/);
    if (!m) {
      return san;
    }

    const pKey = m[1] || 'P';
    const pieceName = PIECE_VI[pKey] || 'Tốt';
    const disambFile = m[2];
    const disambRank = m[3];
    const isCapture = m[4] === 'x';
    const targetSq = squareToVi(m[5]);

    let originNote = '';
    if (pKey !== 'P' && (disambFile || disambRank)) {
      originNote = ' từ ' + (disambFile ? FILE_VI[disambFile] + ' ' : '') + disambRank;
    } else if (pKey === 'P' && isCapture && disambFile) {
      originNote = ' cột ' + FILE_VI[disambFile];
    }

    const action = isCapture ? ' ăn ' : ' vào ';
    return pieceName + originNote + action + targetSq + promoText + suffix;
  }

  function evalScoreToVietnamese(cp, mate) {
    if (typeof mate === 'number' && mate !== 0) {
      const side = mate > 0 ? 'Trắng' : 'Đen';
      return side + ' có thế chiếu hết trong ' + Math.abs(mate) + ' nước.';
    }
    if (typeof cp !== 'number') return '';
    const pawns = Math.abs(cp / 100).toFixed(1).replace('.', ' phẩy ');
    if (Math.abs(cp) < 40) return 'Thế cờ hiện đang cân bằng.';
    return (cp > 0 ? 'Trắng' : 'Đen') + ' đang ưu thế khoảng ' + pawns + ' tốt.';
  }

  function explainMoveComment(entry, deltaCp, bestSan) {
    const moveVi = sanToVietnamese(entry.san);
    const bestVi = bestSan ? sanToVietnamese(bestSan) : '';
    const absLoss = Math.max(0, Math.round(deltaCp));

    if (entry.san.indexOf('#') !== -1) {
      return 'Nước ' + moveVi + ' đã kết thúc ván đấu bằng đòn chiếu hết!';
    }
    if (absLoss >= 250) {
      return (
        'Sai lầm nghiêm trọng! Nước ' + moveVi +
        ' làm mất khoảng ' + (absLoss / 100).toFixed(1) + ' điểm. ' +
        (bestVi && bestSan !== entry.san ? 'Nên đi ' + bestVi + ' để giữ an toàn.' : 'Hãy kiểm tra các quân chưa được bảo vệ.')
      );
    }
    if (absLoss >= 120) {
      return (
        'Nước sai với ' + moveVi + ' (mất khoảng ' + (absLoss / 100).toFixed(1) + ' điểm). ' +
        (bestVi && bestSan !== entry.san ? 'Phương án chắc hơn là ' + bestVi + '.' : '')
      );
    }
    if (absLoss >= 60) {
      return (
        'Hơi thiếu chính xác khi đi ' + moveVi + '. ' +
        (bestVi && bestSan !== entry.san ? 'Tốt hơn nên cân nhắc ' + bestVi + '.' : '')
      );
    }
    if (absLoss <= 15 && entry.captured) {
      return 'Nước ăn quân chính xác: ' + moveVi + '.';
    }
    return 'Nước đi tốt: ' + moveVi + ', giữ vững cấu trúc thế trận.';
  }

  /* ------------------------------------------------------------------------
     Kho Khai cuộc cơ bản & Tàn cuộc luyện tập cùng Stockfish (không dính bên thứ 3)
     ------------------------------------------------------------------------ */
  const OPENING_BOOK = [
    {
      "id": "italian",
      "eco": "C50",
      "name": "Khai cuộc Ý (Italian Game)",
      "side": "w",
      "desc": "Phát triển nhanh quân nhẹ, kiểm soát trung tâm và nhắm vào điểm yếu f7.",
      "moves": [
        "e2e4",
        "e7e5",
        "g1f3",
        "b8c6",
        "f1c4",
        "f8c5",
        "c2c3",
        "g8f6",
        "d2d3"
      ]
    },
    {
      "id": "giuoco-pianissimo",
      "eco": "C53",
      "name": "Ý cổ điển (Giuoco Pianissimo)",
      "side": "w",
      "desc": "Xây dựng trung tâm vững chắc với c3–d3, nhập thành sớm và chuẩn bị d4.",
      "moves": [
        "e2e4",
        "e7e5",
        "g1f3",
        "b8c6",
        "f1c4",
        "f8c5",
        "c2c3",
        "g8f6",
        "d2d3",
        "d7d6",
        "e1g1",
        "e8g8"
      ]
    },
    {
      "id": "evans-gambit",
      "eco": "C51",
      "name": "Gambit Evans",
      "side": "w",
      "desc": "Thí tốt b4 để giành nhịp phát triển cực nhanh và tấn công trung tâm.",
      "moves": [
        "e2e4",
        "e7e5",
        "g1f3",
        "b8c6",
        "f1c4",
        "f8c5",
        "b2b4",
        "c5b4",
        "c2c3",
        "b4a5",
        "d2d4"
      ]
    },
    {
      "id": "fried-liver",
      "eco": "C57",
      "name": "Tấn công Hai Mã (Ng5)",
      "side": "w",
      "desc": "Gây áp lực trực diện lên ô yếu f7 ngay từ những nước đầu.",
      "moves": [
        "e2e4",
        "e7e5",
        "g1f3",
        "b8c6",
        "f1c4",
        "g8f6",
        "f3g5",
        "d7d5",
        "e4d5",
        "c6a5",
        "c4b5"
      ]
    },
    {
      "id": "ruy-lopez",
      "eco": "C65",
      "name": "Tây Ban Nha (Ruy Lopez)",
      "side": "w",
      "desc": "Gây áp lực chiến lược lâu dài lên Mã c6 và trung tâm e5.",
      "moves": [
        "e2e4",
        "e7e5",
        "g1f3",
        "b8c6",
        "f1b5",
        "a7a6",
        "b5a4",
        "g8f6",
        "e1g1",
        "f8e7"
      ]
    },
    {
      "id": "ruy-lopez-exchange",
      "eco": "C68",
      "name": "Tây Ban Nha Đổi quân",
      "side": "w",
      "desc": "Phá cấu trúc tốt cánh Hậu của Đen để hướng tới ưu thế tàn cuộc.",
      "moves": [
        "e2e4",
        "e7e5",
        "g1f3",
        "b8c6",
        "f1b5",
        "a7a6",
        "b5c6",
        "d7c6",
        "e1g1"
      ]
    },
    {
      "id": "scotch-game",
      "eco": "C45",
      "name": "Khai cuộc Scotland (Scotch Game)",
      "side": "w",
      "desc": "Mở trung tâm sớm bằng d4 để tạo thế trận thoáng và chủ động.",
      "moves": [
        "e2e4",
        "e7e5",
        "g1f3",
        "b8c6",
        "d2d4",
        "e5d4",
        "f3d4",
        "g8f6",
        "b1c3"
      ]
    },
    {
      "id": "scotch-gambit",
      "eco": "C44",
      "name": "Gambit Scotland",
      "side": "w",
      "desc": "Bỏ qua ăn lại d4 ngay để tăng tốc phát triển Tượng c4 và nhập thành.",
      "moves": [
        "e2e4",
        "e7e5",
        "g1f3",
        "b8c6",
        "d2d4",
        "e5d4",
        "f1c4",
        "f8c5",
        "c2c3"
      ]
    },
    {
      "id": "four-knights",
      "eco": "C47",
      "name": "Khai cuộc Bốn Mã",
      "side": "w",
      "desc": "Phát triển cân bằng cả 4 quân Mã, an toàn và dễ kiểm soát.",
      "moves": [
        "e2e4",
        "e7e5",
        "g1f3",
        "b8c6",
        "b1c3",
        "g8f6",
        "f1b5",
        "f8b4"
      ]
    },
    {
      "id": "vienna-game",
      "eco": "C25",
      "name": "Khai cuộc Vienna",
      "side": "w",
      "desc": "Chuẩn bị đẩy f4 tấn công cánh Vua mà vẫn giữ chắc trung tâm.",
      "moves": [
        "e2e4",
        "e7e5",
        "b1c3",
        "g8f6",
        "f2f4",
        "d7d5",
        "f4e5",
        "f6e4"
      ]
    },
    {
      "id": "kings-gambit",
      "eco": "C30",
      "name": "Gambit Vua (King's Gambit)",
      "side": "w",
      "desc": "Thí tốt f4 táo bạo để mở cột f và đánh thẳng vào Vua Đen.",
      "moves": [
        "e2e4",
        "e7e5",
        "f2f4",
        "e5f4",
        "g1f3",
        "g7g5",
        "f1c4"
      ]
    },
    {
      "id": "bishops-opening",
      "eco": "C23",
      "name": "Khai cuộc Tượng",
      "side": "w",
      "desc": "Đưa Tượng lên c4 ngay nước 2, linh hoạt chuyển sang nhiều hệ thống.",
      "moves": [
        "e2e4",
        "e7e5",
        "f1c4",
        "g8f6",
        "d2d3",
        "b8c6",
        "g1f3"
      ]
    },
    {
      "id": "london",
      "eco": "D02",
      "name": "Hệ thống London (London System)",
      "side": "w",
      "desc": "Cấu trúc chắc chắn, dễ học và chống bẫy khai cuộc hiệu quả.",
      "moves": [
        "d2d4",
        "d7d5",
        "c1f4",
        "g8f6",
        "e2e3",
        "c7c5",
        "c2c3",
        "b8c6",
        "g1f3"
      ]
    },
    {
      "id": "jobava-london",
      "eco": "D00",
      "name": "Jobava London",
      "side": "w",
      "desc": "Biến thể tấn công mạnh của London với Nc3 nhắm thẳng ô b5 và e4.",
      "moves": [
        "d2d4",
        "d7d5",
        "b1c3",
        "g8f6",
        "c1f4",
        "c7c5",
        "e2e3"
      ]
    },
    {
      "id": "queens-gambit",
      "eco": "D30",
      "name": "Gambit Hậu (Queen's Gambit)",
      "side": "w",
      "desc": "Đổi tốt c lấy trung tâm mạnh và mở đường phát triển Tượng và Hậu.",
      "moves": [
        "d2d4",
        "d7d5",
        "c2c4",
        "e7e6",
        "b1c3",
        "g8f6",
        "c1g5",
        "f8e7"
      ]
    },
    {
      "id": "queens-gambit-accepted",
      "eco": "D20",
      "name": "Gambit Hậu Chấp nhận (QGA)",
      "side": "w",
      "desc": "Đen ăn tốt c4, Trắng chiếm trọn trung tâm và phát triển mượt.",
      "moves": [
        "d2d4",
        "d7d5",
        "c2c4",
        "d5c4",
        "g1f3",
        "g8f6",
        "e2e3",
        "e7e6",
        "f1c4"
      ]
    },
    {
      "id": "catalan",
      "eco": "E04",
      "name": "Khai cuộc Catalan",
      "side": "w",
      "desc": "Kết hợp Gambit Hậu với Tượng g2 gây áp lực cực mạnh dọc đường chéo dài.",
      "moves": [
        "d2d4",
        "g8f6",
        "c2c4",
        "e7e6",
        "g2g3",
        "d7d5",
        "f1g2",
        "d5c4",
        "g1f3"
      ]
    },
    {
      "id": "trompowsky",
      "eco": "A45",
      "name": "Tấn công Trompowsky",
      "side": "w",
      "desc": "Đưa Tượng lên g5 ngay nước 2 để phá kế hoạch khai cuộc chuẩn của Đen.",
      "moves": [
        "d2d4",
        "g8f6",
        "c1g5",
        "d7d5",
        "e2e3",
        "c7c5",
        "c2c3"
      ]
    },
    {
      "id": "colle-system",
      "eco": "D05",
      "name": "Hệ thống Colle",
      "side": "w",
      "desc": "Tích lũy lực lượng kín đáo rồi bùng nổ bằng nước đẩy trung tâm e4.",
      "moves": [
        "d2d4",
        "d7d5",
        "g1f3",
        "g8f6",
        "e2e3",
        "e7e6",
        "f1d3",
        "c7c5",
        "c2c3"
      ]
    },
    {
      "id": "english-opening",
      "eco": "A20",
      "name": "Khai cuộc Anh (English Opening)",
      "side": "w",
      "desc": "Kiểm soát ô d5 từ cánh Hậu, tạo thế trận chiến lược linh hoạt.",
      "moves": [
        "c2c4",
        "e7e5",
        "b1c3",
        "g8f6",
        "g2g3",
        "d7d5",
        "c4d5",
        "f6d5",
        "f1g2"
      ]
    },
    {
      "id": "english-symmetrical",
      "eco": "A30",
      "name": "Khai cuộc Anh Đối xứng",
      "side": "w",
      "desc": "Thế trận cân bằng chiến lược xoay quanh ô trung tâm d4 và d5.",
      "moves": [
        "c2c4",
        "c7c5",
        "b1c3",
        "b8c6",
        "g2g3",
        "g7g6",
        "f1g2",
        "f8g7"
      ]
    },
    {
      "id": "reti-opening",
      "eco": "A09",
      "name": "Khai cuộc Réti",
      "side": "w",
      "desc": "Kiểm soát trung tâm từ xa bằng quân nhẹ và hai Tượng fianchetto.",
      "moves": [
        "g1f3",
        "d7d5",
        "c2c4",
        "d5d4",
        "g2g3",
        "b8c6",
        "f1g2",
        "e7e5"
      ]
    },
    {
      "id": "kings-indian-attack",
      "eco": "A07",
      "name": "Tấn công Ấn Độ Cánh Vua (KIA)",
      "side": "w",
      "desc": "Hệ thống đa năng dễ đánh trước mọi khai cuộc của Đen.",
      "moves": [
        "g1f3",
        "d7d5",
        "g2g3",
        "g8f6",
        "f1g2",
        "e7e6",
        "e1g1",
        "f8e7",
        "d2d3"
      ]
    },
    {
      "id": "birds-opening",
      "eco": "A02",
      "name": "Khai cuộc Bird (1.f4)",
      "side": "w",
      "desc": "Khống chế ô e5 từ nước đầu tiên để đánh lạc hướng đối thủ.",
      "moves": [
        "f2f4",
        "d7d5",
        "g1f3",
        "g8f6",
        "e2e3",
        "g7g6",
        "b2b3",
        "f8g7"
      ]
    },
    {
      "id": "sicilian-najdorf",
      "eco": "B90",
      "name": "Sicilian Najdorf",
      "side": "b",
      "desc": "Biến thể sắc bén bậc nhất chống 1.e4, được các Vua cờ ưa chuộng.",
      "moves": [
        "e2e4",
        "c7c5",
        "g1f3",
        "d7d6",
        "d2d4",
        "c5d4",
        "f3d4",
        "g8f6",
        "b1c3",
        "a7a6"
      ]
    },
    {
      "id": "sicilian-dragon",
      "eco": "B70",
      "name": "Sicilian Rồng (Dragon)",
      "side": "b",
      "desc": "Triển khai Tượng g7 uy lực dọc đường chéo dài để phản công cánh Hậu.",
      "moves": [
        "e2e4",
        "c7c5",
        "g1f3",
        "d7d6",
        "d2d4",
        "c5d4",
        "f3d4",
        "g8f6",
        "b1c3",
        "g7g6"
      ]
    },
    {
      "id": "sicilian-classical",
      "eco": "B56",
      "name": "Sicilian Cổ điển",
      "side": "b",
      "desc": "Phát triển tự nhiên Nc6–Nf6 giữ thế trận giàu sức chiến đấu.",
      "moves": [
        "e2e4",
        "c7c5",
        "g1f3",
        "d7d6",
        "d2d4",
        "c5d4",
        "f3d4",
        "g8f6",
        "b1c3",
        "b8c6"
      ]
    },
    {
      "id": "sicilian-sveshnikov",
      "eco": "B33",
      "name": "Sicilian Sveshnikov",
      "side": "b",
      "desc": "Chấp nhận yếu ô d5 để đổi lấy không gian và quân cờ cực kỳ năng động.",
      "moves": [
        "e2e4",
        "c7c5",
        "g1f3",
        "b8c6",
        "d2d4",
        "c5d4",
        "f3d4",
        "g8f6",
        "b1c3",
        "e7e5"
      ]
    },
    {
      "id": "sicilian-kan",
      "eco": "B42",
      "name": "Sicilian Kan (e6–a6)",
      "side": "b",
      "desc": "Phòng thủ linh hoạt, tránh lý thuyết dài và chờ thời cơ phản công.",
      "moves": [
        "e2e4",
        "c7c5",
        "g1f3",
        "e7e6",
        "d2d4",
        "c5d4",
        "f3d4",
        "a7a6"
      ]
    },
    {
      "id": "sicilian-alapin",
      "eco": "B22",
      "name": "Chống Sicilian Alapin (c3)",
      "side": "b",
      "desc": "Phản kích ngay vào trung tâm bằng Nf6 hoặc d5 khi Trắng đi 2.c3.",
      "moves": [
        "e2e4",
        "c7c5",
        "c2c3",
        "g8f6",
        "e4e5",
        "f6d5",
        "d2d4",
        "c5d4"
      ]
    },
    {
      "id": "french-classical",
      "eco": "C11",
      "name": "Phòng thủ Pháp Cổ điển",
      "side": "b",
      "desc": "Bức tường tốt chắc chắn và phản kích mạnh vào trung tâm bằng c5.",
      "moves": [
        "e2e4",
        "e7e6",
        "d2d4",
        "d7d5",
        "b1c3",
        "g8f6",
        "c1g5",
        "f8e7"
      ]
    },
    {
      "id": "french-winawer",
      "eco": "C15",
      "name": "Phòng thủ Pháp Winawer",
      "side": "b",
      "desc": "Ghim Mã c3 ngay bằng Bb4 để phá vỡ cấu trúc tốt cánh Hậu của Trắng.",
      "moves": [
        "e2e4",
        "e7e6",
        "d2d4",
        "d7d5",
        "b1c3",
        "f8b4",
        "e4e5",
        "c7c5"
      ]
    },
    {
      "id": "french-advance",
      "eco": "C02",
      "name": "Phòng thủ Pháp Đẩy tốt (e5)",
      "side": "b",
      "desc": "Đánh thẳng vào chân chuỗi tốt d4 bằng c5, Nc6 và Qb6.",
      "moves": [
        "e2e4",
        "e7e6",
        "d2d4",
        "d7d5",
        "e4e5",
        "c7c5",
        "c2c3",
        "b8c6",
        "g1f3",
        "d8b6"
      ]
    },
    {
      "id": "caro-kann-classical",
      "eco": "B18",
      "name": "Caro-Kann Cổ điển",
      "side": "b",
      "desc": "Giữ cấu trúc tốt cực kỳ vững chắc và đưa Tượng c8 ra ngoài sớm.",
      "moves": [
        "e2e4",
        "c7c6",
        "d2d4",
        "d7d5",
        "b1c3",
        "d5e4",
        "c3e4",
        "c8f5"
      ]
    },
    {
      "id": "caro-kann-advance",
      "eco": "B12",
      "name": "Caro-Kann Đẩy tốt (e5)",
      "side": "b",
      "desc": "Đưa Tượng ra f5 rồi phản công trung tâm bằng c5 rất chặt chẽ.",
      "moves": [
        "e2e4",
        "c7c6",
        "d2d4",
        "d7d5",
        "e4e5",
        "c8f5",
        "g1f3",
        "e7e6"
      ]
    },
    {
      "id": "scandinavian",
      "eco": "B01",
      "name": "Phòng thủ Bắc Âu (Scandinavian)",
      "side": "b",
      "desc": "Thách thức tốt e4 ngay nước 1 để đưa ván cờ về cấu trúc rõ ràng.",
      "moves": [
        "e2e4",
        "d7d5",
        "e4d5",
        "d8d5",
        "b1c3",
        "d5a5",
        "d2d4",
        "g8f6"
      ]
    },
    {
      "id": "pirc-defense",
      "eco": "B07",
      "name": "Phòng thủ Pirc",
      "side": "b",
      "desc": "Nhường trung tâm ban đầu để phản kích bất ngờ từ cánh Vua.",
      "moves": [
        "e2e4",
        "d7d6",
        "d2d4",
        "g8f6",
        "b1c3",
        "g7g6",
        "g1f3",
        "f8g7"
      ]
    },
    {
      "id": "alekhine-defense",
      "eco": "B02",
      "name": "Phòng thủ Alekhine",
      "side": "b",
      "desc": "Nhử tốt Trắng tiến quá sâu rồi quay lại bao vây và phá vỡ trung tâm.",
      "moves": [
        "e2e4",
        "g8f6",
        "e4e5",
        "f6d5",
        "d2d4",
        "d7d6",
        "g1f3"
      ]
    },
    {
      "id": "petroff-defense",
      "eco": "C42",
      "name": "Phòng thủ Nga (Petroff)",
      "side": "b",
      "desc": "Phòng thủ siêu chắc chắn ở đẳng cấp Đại kiện tướng chống 1.e4 e5.",
      "moves": [
        "e2e4",
        "e7e5",
        "g1f3",
        "g8f6",
        "f3e5",
        "d7d6",
        "e5f3",
        "f6e4",
        "d2d4",
        "d6d5"
      ]
    },
    {
      "id": "philidor-defense",
      "eco": "C41",
      "name": "Phòng thủ Philidor",
      "side": "b",
      "desc": "Giữ vững trung tâm e5 bằng d6 và chuẩn bị phản công cánh Vua.",
      "moves": [
        "e2e4",
        "e7e5",
        "g1f3",
        "d7d6",
        "d2d4",
        "g8f6",
        "b1c3",
        "b8d7"
      ]
    },
    {
      "id": "slav-defense",
      "eco": "D10",
      "name": "Phòng thủ Slav",
      "side": "b",
      "desc": "Bảo vệ chắc chắn d5 mà không bịt đường Tượng cánh Hậu.",
      "moves": [
        "d2d4",
        "d7d5",
        "c2c4",
        "c7c6",
        "g1f3",
        "g8f6",
        "b1c3",
        "d5c4"
      ]
    },
    {
      "id": "semi-slav",
      "eco": "D45",
      "name": "Bán Slav (Semi-Slav)",
      "side": "b",
      "desc": "Dựng tam giác tốt c6–d5–e6 kiên cố và sẵn sàng phản kích mạnh mẽ.",
      "moves": [
        "d2d4",
        "d7d5",
        "c2c4",
        "c7c6",
        "g1f3",
        "g8f6",
        "b1c3",
        "e7e6",
        "e2e3",
        "b8d7"
      ]
    },
    {
      "id": "kings-indian",
      "eco": "E60",
      "name": "Ấn Độ Cánh Vua (KID)",
      "side": "b",
      "desc": "Phản công cánh Vua dữ dội bằng f5 khi Trắng dựng trung tâm lớn.",
      "moves": [
        "d2d4",
        "g8f6",
        "c2c4",
        "g7g6",
        "b1c3",
        "f8g7",
        "e2e4",
        "d7d6",
        "g1f3",
        "e8g8"
      ]
    },
    {
      "id": "nimzo-indian",
      "eco": "E20",
      "name": "Phòng thủ Nimzo-Indian",
      "side": "b",
      "desc": "Ghim Mã c3 bằng Bb4 để kiểm soát chặt ô trung tâm e4.",
      "moves": [
        "d2d4",
        "g8f6",
        "c2c4",
        "e7e6",
        "b1c3",
        "f8b4",
        "e2e3",
        "e8g8"
      ]
    },
    {
      "id": "queens-indian",
      "eco": "E12",
      "name": "Ấn Độ Cánh Hậu (QID)",
      "side": "b",
      "desc": "Đặt Tượng lên b7 khống chế đường chéo dài và ô e4.",
      "moves": [
        "d2d4",
        "g8f6",
        "c2c4",
        "e7e6",
        "g1f3",
        "b7b6",
        "g2g3",
        "c8b7"
      ]
    },
    {
      "id": "grunfeld",
      "eco": "D85",
      "name": "Phòng thủ Grünfeld",
      "side": "b",
      "desc": "Nhử Trắng dựng trung tâm rộng rồi đánh sập bằng c5 và Tượng g7.",
      "moves": [
        "d2d4",
        "g8f6",
        "c2c4",
        "g7g6",
        "b1c3",
        "d7d5",
        "c4d5",
        "f6d5",
        "e2e4",
        "d5c3",
        "b2c3",
        "f8g7"
      ]
    },
    {
      "id": "benoni-modern",
      "eco": "A60",
      "name": "Phòng thủ Benoni Hiện đại",
      "side": "b",
      "desc": "Tạo thế trận bất đối xứng đầy tính chiến thuật chống 1.d4.",
      "moves": [
        "d2d4",
        "g8f6",
        "c2c4",
        "c7c5",
        "d4d5",
        "e7e6",
        "b1c3",
        "e6d5",
        "c4d5",
        "d7d6"
      ]
    },
    {
      "id": "dutch-defense",
      "eco": "A80",
      "name": "Phòng thủ Hà Lan (1...f5)",
      "side": "b",
      "desc": "Tranh chấp ngay ô e4 và chuẩn bị tấn công trực diện cánh Vua.",
      "moves": [
        "d2d4",
        "f7f5",
        "g2g3",
        "g8f6",
        "f1g2",
        "e7e6",
        "g1f3",
        "f8e7"
      ]
    }
  ];

  const ENDGAME_DRILLS = [
    {
      "id": "eg-kq-k",
      "title": "Vua + Hậu đấu Vua",
      "goal": "Dồn Vua Đen vào biên và chiếu hết gọn gàng.",
      "fen": "4k3/8/8/8/8/8/3Q4/4K3 w - - 0 1"
    },
    {
      "id": "eg-kr-k",
      "title": "Vua + Xe đấu Vua",
      "goal": "Cắt hàng từng bước bằng Xe rồi phối hợp Vua dứt điểm.",
      "fen": "4k3/8/8/8/8/8/3R4/4K3 w - - 0 1"
    },
    {
      "id": "eg-2r-k",
      "title": "Hai Xe chiếu hết bậc thang",
      "goal": "Phối hợp hai Xe đẩy Vua Đen sát mép bàn cờ chiếu hết.",
      "fen": "4k3/8/8/8/8/8/1R6/R3K3 w - - 0 1"
    },
    {
      "id": "eg-lucena",
      "title": "Cầu Lucena kinh điển",
      "goal": "Tìm kế hoạch xây cầu che chắn Vua để đưa tốt b7 phong cấp.",
      "fen": "1K6/1P1k4/8/8/8/8/r7/2R5 w - - 0 1"
    },
    {
      "id": "eg-philidor",
      "title": "Phòng thủ Philidor (Xe + Tốt)",
      "goal": "Cầm Đen giữ hàng 6 rồi chiếu từ phía sau để cầm hòa.",
      "fen": "3k4/8/8/4KP2/8/r7/8/5R2 b - - 0 1"
    },
    {
      "id": "eg-kp-k",
      "title": "Tàn cuộc Tốt: Chiếm đối Vua",
      "goal": "Trắng đi trước giữ thế đối Vua để phong cấp thắng ván.",
      "fen": "4k3/8/8/4P3/4K3/8/8/8 w - - 0 1"
    },
    {
      "id": "eg-square-rule",
      "title": "Quy tắc ô vuông Tốt thông",
      "goal": "Tính nhanh bước chạy của tốt thông và Vua để thắng tàn cuộc.",
      "fen": "8/8/2k5/8/5P2/8/8/4K3 w - - 0 1"
    },
    {
      "id": "eg-2b-k",
      "title": "Cặp Tượng đấu Vua",
      "goal": "Phối hợp hai Tượng quét chéo dồn Vua vào góc chiếu hết.",
      "fen": "4k3/8/8/8/8/3BB3/8/4K3 w - - 0 1"
    },
    {
      "id": "eg-q-p",
      "title": "Hậu đấu Tốt hàng 7 (Tốt biên)",
      "goal": "Luyện kỹ thuật kiểm soát chiếu lặp và tiếp cận Vua trước tốt a2.",
      "fen": "8/8/8/8/4Q3/6K1/p7/k7 w - - 0 1"
    },
    {
      "id": "eg-bn-k",
      "title": "Tượng + Mã đấu Vua",
      "goal": "Bài tàn cuộc khó nhất: dồn Vua Đen vào đúng góc cùng màu Tượng.",
      "fen": "4k3/8/8/8/8/3BN3/8/4K3 w - - 0 1"
    }
  ];

  const TACTIC_PUZZLES = [
    {
      "id": "pz-01",
      "title": "Chiếu hết hàng cuối",
      "rating": 650,
      "theme": "Chiếu hết 1 nước",
      "fen": "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1",
      "solution": [
        "d1d8"
      ]
    },
    {
      "id": "pz-02",
      "title": "Đánh thẳng ô yếu f7",
      "rating": 750,
      "theme": "Chiếu hết 1 nước",
      "fen": "r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 4 4",
      "solution": [
        "f3f7"
      ]
    },
    {
      "id": "pz-03",
      "title": "Chiếu hết Ả Rập (Xe + Mã)",
      "rating": 900,
      "theme": "Chiếu hết 1 nước",
      "fen": "7k/R7/5N2/8/8/8/8/6K1 w - - 0 1",
      "solution": [
        "a7h7"
      ]
    },
    {
      "id": "pz-04",
      "title": "Chiếu hết ngạt (Smothered)",
      "rating": 1000,
      "theme": "Chiếu hết 1 nước",
      "fen": "6rk/6pp/8/4N3/8/8/8/6K1 w - - 0 1",
      "solution": [
        "e5f7"
      ]
    },
    {
      "id": "pz-05",
      "title": "Phản đòn hàng cuối (Cầm Đen)",
      "rating": 950,
      "theme": "Chiếu hết 1 nước",
      "fen": "3r2k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1",
      "solution": [
        "d8d1"
      ]
    },
    {
      "id": "pz-06",
      "title": "Mã chĩa đôi Vua và Hậu",
      "rating": 1100,
      "theme": "Đòn chĩa đôi (Fork)",
      "fen": "2q2rk1/5ppp/8/3N4/8/8/5PPP/6K1 w - - 0 1",
      "solution": [
        "d5e7",
        "g8h8",
        "e7c8"
      ]
    },
    {
      "id": "pz-07",
      "title": "Đòn Opera bất hủ (Morphy)",
      "rating": 1250,
      "theme": "Chiếu hết 2 nước",
      "fen": "4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 1 16",
      "solution": [
        "b3b8",
        "d7b8",
        "d1d8"
      ]
    },
    {
      "id": "pz-08",
      "title": "Thí Hậu chiếu hết ngạt",
      "rating": 1300,
      "theme": "Chiếu hết 2 nước",
      "fen": "r5rk/6pp/7N/8/8/1Q6/6PP/6K1 w - - 0 1",
      "solution": [
        "b3g8",
        "a8g8",
        "h6f7"
      ]
    },
    {
      "id": "pz-09",
      "title": "Chiếu hết Anastasia",
      "rating": 1350,
      "theme": "Chiếu hết 2 nước",
      "fen": "5r1k/1p2Nppp/8/8/8/1R5Q/6PP/6K1 w - - 0 1",
      "solution": [
        "h3h7",
        "h8h7",
        "b3h3"
      ]
    },
    {
      "id": "pz-10",
      "title": "Đòn cặp Tượng Boden",
      "rating": 1450,
      "theme": "Chiếu hết 2 nước",
      "fen": "2kr3r/pp1n1ppp/2p1p3/7q/1b1P1B2/2NB1Q2/PPP2PPP/2KR3R w - - 0 1",
      "solution": [
        "f3c6",
        "b7c6",
        "d3a6"
      ]
    },
    {
      "id": "pz-11",
      "title": "Thí Xe phá hàng cuối",
      "rating": 1400,
      "theme": "Chiếu hết 2 nước",
      "fen": "2r3k1/5ppp/8/8/8/8/4RPPP/4R1K1 w - - 0 1",
      "solution": [
        "e2e8",
        "c8e8",
        "e1e8"
      ]
    },
    {
      "id": "pz-12",
      "title": "Phản công hàng cuối (Cầm Đen)",
      "rating": 1500,
      "theme": "Chiếu hết 2 nước",
      "fen": "4r1k1/4rppp/8/8/8/8/5PPP/2R3K1 b - - 0 1",
      "solution": [
        "e7e1",
        "c1e1",
        "e8e1"
      ]
    }
  ];

  // Thế cờ mặc định minh họa trên Trang chủ
  const HERO_SAMPLE_FEN = '1r1qkb1r/ppp1pnp1/1B1p1n2/3pP3/2P2N2/PPN3PP/8/RN1QKB1R w KQk - 0 12';

  function lookupBookMoves(movesHistoryUci, customRepertoire) {
    const out = [];
    const seen = {};
    const prefix = movesHistoryUci.join(' ');
    const len = movesHistoryUci.length;

    const scan = (list, label) => {
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        const mList = Array.isArray(item.moves) ? item.moves : [];
        if (mList.length <= len) continue;
        const itemPrefix = mList.slice(0, len).join(' ');
        if (itemPrefix === prefix) {
          const nextUci = mList[len];
          if (!seen[nextUci]) {
            seen[nextUci] = true;
            out.push({ uci: nextUci, source: label, name: (item.eco ? item.eco + ' • ' : '') + item.name });
          }
        }
      }
    };

    if (Array.isArray(customRepertoire)) {
      scan(customRepertoire, 'Tủ riêng');
    }
    scan(OPENING_BOOK, 'Sách GM');
    return out;
  }

  const LHPTCore = {
    INITIAL_FEN: INITIAL_FEN,
    HERO_SAMPLE_FEN: HERO_SAMPLE_FEN,
    FILES: FILES,
    RANKS: RANKS,
    PIECE_VALUES: PIECE_VALUES,
    PIECE_SVGS: PIECE_SVGS,
    OPENING_BOOK: OPENING_BOOK,
    ENDGAME_DRILLS: ENDGAME_DRILLS,
    TACTIC_PUZZLES: TACTIC_PUZZLES,
    pieceColor: pieceColor,
    pieceType: pieceType,
    oppositeColor: oppositeColor,
    sqToAlg: sqToAlg,
    algToSq: algToSq,
    coordToSq: coordToSq,
    uciOfMove: uciOfMove,
    isSquareAttacked: isSquareAttacked,
    findKing: findKing,
    validateFen: validateFen,
    ChessGame: ChessGame,
    sanToVietnamese: sanToVietnamese,
    evalScoreToVietnamese: evalScoreToVietnamese,
    explainMoveComment: explainMoveComment,
    lookupBookMoves: lookupBookMoves
  };

  root.LHPTCore = LHPTCore;
})(typeof self !== 'undefined' ? self : this);
