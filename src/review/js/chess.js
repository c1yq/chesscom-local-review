/**
 * Dependency-free Chess Rules, FEN/PGN Parser, Move Generator & Tactical Inspector.
 * Universal module: works in Browser global scope, Web Workers, and Node.js.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ChessCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const FILES = 'abcdefgh';
  // Equal minor-piece exchange parity (N = 300, B = 300) prevents false "hanging bishop" / "knight fork" / "bishop sacrifice" calls
  const PIECE_VALUES = { p: 100, n: 300, b: 300, r: 500, q: 900, k: 20000 };
  const PIECE_NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

  function sqToAlgebraic(sq) {
    const rank = 8 - Math.floor(sq / 8);
    const file = FILES[sq % 8];
    return file + rank;
  }

  function algebraicToSq(str) {
    if (!str || str.length < 2) return -1;
    const f = FILES.indexOf(str[0]);
    const r = 8 - parseInt(str[1], 10);
    if (f < 0 || r < 0 || r > 7) return -1;
    return r * 8 + f;
  }

  function pieceColor(p) {
    if (!p) return null;
    return p === p.toUpperCase() ? 'w' : 'b';
  }

  function pieceType(p) {
    return p ? p.toLowerCase() : null;
  }

  class ChessGame {
    constructor(fen = START_FEN) {
      this.board = new Array(64).fill(null);
      this.turn = 'w';
      this.castling = { K: true, Q: true, k: true, q: true };
      this.epSquare = -1;
      this.halfmove = 0;
      this.fullmove = 1;
      this.positionCounts = new Map();
      this.loadFen(fen);
    }

    clone() {
      const g = new ChessGame(this.getFen());
      g.positionCounts = new Map(this.positionCounts);
      return g;
    }

    loadFen(fen) {
      const parts = (fen || START_FEN).trim().split(/\s+/);
      const rows = parts[0].split('/');
      if (rows.length !== 8) {
        throw new Error(`Invalid FEN board: ${fen}`);
      }
      this.board.fill(null);
      for (let r = 0; r < 8; r++) {
        let f = 0;
        for (const ch of rows[r]) {
          if (ch >= '1' && ch <= '8') {
            f += parseInt(ch, 10);
          } else {
            this.board[r * 8 + f] = ch;
            f++;
          }
        }
      }
      this.turn = parts[1] === 'b' ? 'b' : 'w';
      const cast = parts[2] || '-';
      this.castling = {
        K: cast.includes('K'),
        Q: cast.includes('Q'),
        k: cast.includes('k'),
        q: cast.includes('q')
      };
      this.epSquare = parts[3] && parts[3] !== '-' ? algebraicToSq(parts[3]) : -1;
      this.halfmove = parseInt(parts[4] || '0', 10) || 0;
      this.fullmove = parseInt(parts[5] || '1', 10) || 1;
      this.positionCounts = new Map();
      this._recordPosition();
    }

    getPositionKey() {
      let rows = [];
      for (let r = 0; r < 8; r++) {
        let empty = 0;
        let row = '';
        for (let f = 0; f < 8; f++) {
          const p = this.board[r * 8 + f];
          if (!p) empty++;
          else {
            if (empty) { row += empty; empty = 0; }
            row += p;
          }
        }
        if (empty) row += empty;
        rows.push(row);
      }
      const c =
        (this.castling.K ? 'K' : '') +
        (this.castling.Q ? 'Q' : '') +
        (this.castling.k ? 'k' : '') +
        (this.castling.q ? 'q' : '');
      const ep = this.epSquare >= 0 ? sqToAlgebraic(this.epSquare) : '-';
      return `${rows.join('/')} ${this.turn} ${c || '-'} ${ep}`;
    }

    getFen() {
      return `${this.getPositionKey()} ${this.halfmove} ${this.fullmove}`;
    }

    // FEN records the target of a double push even if no legal capture
    // exists. Repetition only depends on the moves actually available.
    getRepetitionKey() {
      const key = this.getPositionKey();
      if (this.epSquare < 0) return key;
      const us = this.turn;
      const to = this.epSquare;
      const behind = to + (us === 'w' ? 8 : -8);
      for (const from of [behind - 1, behind + 1]) {
        if (this.board[from] !== (us === 'w' ? 'P' : 'p') || !this._canCaptureEp(from, to)) continue;
        const move = { from, to, piece: 'p', isEnPassant: true };
        const snapshot = this._makeRawMove(move);
        const legal = !this.inCheck(us);
        this._unmakeRawMove(move, snapshot);
        if (legal) return key;
      }
      return key.slice(0, key.lastIndexOf(' ') + 1) + '-';
    }

    _canCaptureEp(from, to) {
      const white = this.turn === 'w';
      return to === this.epSquare && !this.board[to] &&
        Math.floor(to / 8) === (white ? 2 : 5) && Math.abs(from % 8 - to % 8) === 1 &&
        this.board[to + (white ? 8 : -8)] === (white ? 'p' : 'P');
    }

    _recordPosition() {
      const key = this.getRepetitionKey();
      this.positionCounts.set(key, (this.positionCounts.get(key) || 0) + 1);
    }

    findKing(color) {
      const target = color === 'w' ? 'K' : 'k';
      for (let i = 0; i < 64; i++) {
        if (this.board[i] === target) return i;
      }
      return -1;
    }

    /**
     * Returns all squares of `byColor` whose pieces pseudo-legally attack `sq`.
     * Useful for both check detection and tactical hanging-piece analysis.
     */
    getAttackers(sq, byColor) {
      const attackers = [];
      const r0 = Math.floor(sq / 8);
      const f0 = sq % 8;

      // Pawn attacks
      const pawnDir = byColor === 'w' ? 1 : -1; // white pawns attack upward (rank-1), so look rank+1
      const pawnChar = byColor === 'w' ? 'P' : 'p';
      for (const df of [-1, 1]) {
        const pr = r0 + pawnDir;
        const pf = f0 + df;
        if (pr >= 0 && pr < 8 && pf >= 0 && pf < 8) {
          const psq = pr * 8 + pf;
          if (this.board[psq] === pawnChar) {
            attackers.push({ sq: psq, type: 'p', color: byColor });
          }
        }
      }

      // Knight attacks
      const knightChar = byColor === 'w' ? 'N' : 'n';
      const knightD = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
      for (const [dr, df] of knightD) {
        const nr = r0 + dr, nf = f0 + df;
        if (nr >= 0 && nr < 8 && nf >= 0 && nf < 8) {
          const nsq = nr * 8 + nf;
          if (this.board[nsq] === knightChar) {
            attackers.push({ sq: nsq, type: 'n', color: byColor });
          }
        }
      }

      // King attacks
      const kingChar = byColor === 'w' ? 'K' : 'k';
      for (let dr = -1; dr <= 1; dr++) {
        for (let df = -1; df <= 1; df++) {
          if (dr === 0 && df === 0) continue;
          const kr = r0 + dr, kf = f0 + df;
          if (kr >= 0 && kr < 8 && kf >= 0 && kf < 8) {
            const ksq = kr * 8 + kf;
            if (this.board[ksq] === kingChar) {
              attackers.push({ sq: ksq, type: 'k', color: byColor });
            }
          }
        }
      }

      // Diagonal sliders (Bishop / Queen)
      const bishopChar = byColor === 'w' ? 'B' : 'b';
      const queenChar = byColor === 'w' ? 'Q' : 'q';
      for (const [dr, df] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
        let cr = r0 + dr, cf = f0 + df;
        while (cr >= 0 && cr < 8 && cf >= 0 && cf < 8) {
          const csq = cr * 8 + cf;
          const p = this.board[csq];
          if (p) {
            if (p === bishopChar || p === queenChar) {
              attackers.push({ sq: csq, type: pieceType(p), color: byColor });
            }
            break;
          }
          cr += dr;
          cf += df;
        }
      }

      // Orthogonal sliders (Rook / Queen)
      const rookChar = byColor === 'w' ? 'R' : 'r';
      for (const [dr, df] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        let cr = r0 + dr, cf = f0 + df;
        while (cr >= 0 && cr < 8 && cf >= 0 && cf < 8) {
          const csq = cr * 8 + cf;
          const p = this.board[csq];
          if (p) {
            if (p === rookChar || p === queenChar) {
              attackers.push({ sq: csq, type: pieceType(p), color: byColor });
            }
            break;
          }
          cr += dr;
          cf += df;
        }
      }

      return attackers;
    }

    isSquareAttacked(sq, byColor) {
      return this.getAttackers(sq, byColor).length > 0;
    }

    inCheck(color = this.turn) {
      const ksq = this.findKing(color);
      if (ksq < 0) return false;
      return this.isSquareAttacked(ksq, color === 'w' ? 'b' : 'w');
    }

    _pseudoLegalMoves() {
      const moves = [];
      const us = this.turn;
      const them = us === 'w' ? 'b' : 'w';

      for (let sq = 0; sq < 64; sq++) {
        const p = this.board[sq];
        if (!p || pieceColor(p) !== us) continue;

        const pt = pieceType(p);
        const r = Math.floor(sq / 8);
        const f = sq % 8;

        if (pt === 'p') {
          const dir = us === 'w' ? -1 : 1;
          const startRank = us === 'w' ? 6 : 1;
          const promoRank = us === 'w' ? 0 : 7;

          const oneStep = (r + dir) * 8 + f;
          if (r + dir >= 0 && r + dir < 8 && !this.board[oneStep]) {
            if (r + dir === promoRank) {
              for (const pr of ['q', 'r', 'b', 'n']) {
                moves.push({ from: sq, to: oneStep, piece: 'p', color: us, promotion: pr, captured: null });
              }
            } else {
              moves.push({ from: sq, to: oneStep, piece: 'p', color: us, promotion: null, captured: null });
              if (r === startRank) {
                const twoStep = (r + dir * 2) * 8 + f;
                if (!this.board[twoStep]) {
                  moves.push({ from: sq, to: twoStep, piece: 'p', color: us, promotion: null, captured: null, isDoublePush: true });
                }
              }
            }
          }

          for (const df of [-1, 1]) {
            const nf = f + df;
            const nr = r + dir;
            if (nf < 0 || nf > 7 || nr < 0 || nr > 7) continue;
            const capSq = nr * 8 + nf;
            const target = this.board[capSq];
            if (target && pieceColor(target) === them) {
              if (nr === promoRank) {
                for (const pr of ['q', 'r', 'b', 'n']) {
                  moves.push({ from: sq, to: capSq, piece: 'p', color: us, promotion: pr, captured: pieceType(target) });
                }
              } else {
                moves.push({ from: sq, to: capSq, piece: 'p', color: us, promotion: null, captured: pieceType(target) });
              }
            } else if (this._canCaptureEp(sq, capSq)) {
              moves.push({ from: sq, to: capSq, piece: 'p', color: us, promotion: null, captured: 'p', isEnPassant: true });
            }
          }
        } else if (pt === 'n') {
          for (const [dr, df] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
            const nr = r + dr, nf = f + df;
            if (nr < 0 || nr > 7 || nf < 0 || nf > 7) continue;
            const nsq = nr * 8 + nf;
            const target = this.board[nsq];
            if (!target || pieceColor(target) === them) {
              moves.push({ from: sq, to: nsq, piece: 'n', color: us, promotion: null, captured: target ? pieceType(target) : null });
            }
          }
        } else if (pt === 'b' || pt === 'r' || pt === 'q') {
          const dirs =
            pt === 'b'
              ? [[-1, -1], [-1, 1], [1, -1], [1, 1]]
              : pt === 'r'
              ? [[-1, 0], [1, 0], [0, -1], [0, 1]]
              : [[-1, -1], [-1, 1], [1, -1], [1, 1], [-1, 0], [1, 0], [0, -1], [0, 1]];

          for (const [dr, df] of dirs) {
            let nr = r + dr, nf = f + df;
            while (nr >= 0 && nr < 8 && nf >= 0 && nf < 8) {
              const nsq = nr * 8 + nf;
              const target = this.board[nsq];
              if (!target) {
                moves.push({ from: sq, to: nsq, piece: pt, color: us, promotion: null, captured: null });
              } else {
                if (pieceColor(target) === them) {
                  moves.push({ from: sq, to: nsq, piece: pt, color: us, promotion: null, captured: pieceType(target) });
                }
                break;
              }
              nr += dr;
              nf += df;
            }
          }
        } else if (pt === 'k') {
          for (let dr = -1; dr <= 1; dr++) {
            for (let df = -1; df <= 1; df++) {
              if (dr === 0 && df === 0) continue;
              const nr = r + dr, nf = f + df;
              if (nr < 0 || nr > 7 || nf < 0 || nf > 7) continue;
              const nsq = nr * 8 + nf;
              const target = this.board[nsq];
              if (!target || pieceColor(target) === them) {
                moves.push({ from: sq, to: nsq, piece: 'k', color: us, promotion: null, captured: target ? pieceType(target) : null });
              }
            }
          }

          // Castling
          if (!this.isSquareAttacked(sq, them)) {
            if (us === 'w' && sq === 60) {
              if (this.castling.K && !this.board[61] && !this.board[62] && this.board[63] === 'R') {
                if (!this.isSquareAttacked(61, 'b') && !this.isSquareAttacked(62, 'b')) {
                  moves.push({ from: 60, to: 62, piece: 'k', color: 'w', promotion: null, captured: null, isCastle: 'K' });
                }
              }
              if (this.castling.Q && !this.board[59] && !this.board[58] && !this.board[57] && this.board[56] === 'R') {
                if (!this.isSquareAttacked(59, 'b') && !this.isSquareAttacked(58, 'b')) {
                  moves.push({ from: 60, to: 58, piece: 'k', color: 'w', promotion: null, captured: null, isCastle: 'Q' });
                }
              }
            } else if (us === 'b' && sq === 4) {
              if (this.castling.k && !this.board[5] && !this.board[6] && this.board[7] === 'r') {
                if (!this.isSquareAttacked(5, 'w') && !this.isSquareAttacked(6, 'w')) {
                  moves.push({ from: 4, to: 6, piece: 'k', color: 'b', promotion: null, captured: null, isCastle: 'k' });
                }
              }
              if (this.castling.q && !this.board[3] && !this.board[2] && !this.board[1] && this.board[0] === 'r') {
                if (!this.isSquareAttacked(3, 'w') && !this.isSquareAttacked(2, 'w')) {
                  moves.push({ from: 4, to: 2, piece: 'k', color: 'b', promotion: null, captured: null, isCastle: 'q' });
                }
              }
            }
          }
        }
      }
      return moves;
    }

    _makeRawMove(m) {
      const snapshot = {
        fromPiece: this.board[m.from],
        toPiece: this.board[m.to],
        epCapturedSq: -1,
        epCapturedPiece: null,
        rookFrom: -1,
        rookTo: -1,
        rookPiece: null,
        castling: { ...this.castling },
        epSquare: this.epSquare,
        halfmove: this.halfmove,
        fullmove: this.fullmove,
        turn: this.turn
      };

      const us = this.turn;
      const movingChar = this.board[m.from];
      this.board[m.from] = null;

      if (m.isEnPassant) {
        const capSq = us === 'w' ? m.to + 8 : m.to - 8;
        snapshot.epCapturedSq = capSq;
        snapshot.epCapturedPiece = this.board[capSq];
        this.board[capSq] = null;
      }

      if (m.promotion) {
        this.board[m.to] = us === 'w' ? m.promotion.toUpperCase() : m.promotion.toLowerCase();
      } else {
        this.board[m.to] = movingChar;
      }

      if (m.isCastle) {
        if (m.isCastle === 'K') { snapshot.rookFrom = 63; snapshot.rookTo = 61; }
        else if (m.isCastle === 'Q') { snapshot.rookFrom = 56; snapshot.rookTo = 59; }
        else if (m.isCastle === 'k') { snapshot.rookFrom = 7; snapshot.rookTo = 5; }
        else if (m.isCastle === 'q') { snapshot.rookFrom = 0; snapshot.rookTo = 3; }
        snapshot.rookPiece = this.board[snapshot.rookFrom];
        this.board[snapshot.rookTo] = snapshot.rookPiece;
        this.board[snapshot.rookFrom] = null;
      }

      // Castling rights updates
      if (m.piece === 'k') {
        if (us === 'w') { this.castling.K = false; this.castling.Q = false; }
        else { this.castling.k = false; this.castling.q = false; }
      }
      if (m.from === 63 || m.to === 63) this.castling.K = false;
      if (m.from === 56 || m.to === 56) this.castling.Q = false;
      if (m.from === 7 || m.to === 7) this.castling.k = false;
      if (m.from === 0 || m.to === 0) this.castling.q = false;

      // En passant square
      if (m.isDoublePush) {
        this.epSquare = us === 'w' ? m.to + 8 : m.to - 8;
      } else {
        this.epSquare = -1;
      }

      this.halfmove = m.piece === 'p' || m.captured ? 0 : this.halfmove + 1;
      if (us === 'b') this.fullmove++;
      this.turn = us === 'w' ? 'b' : 'w';

      return snapshot;
    }

    _unmakeRawMove(m, snapshot) {
      this.turn = snapshot.turn;
      this.castling = snapshot.castling;
      this.epSquare = snapshot.epSquare;
      this.halfmove = snapshot.halfmove;
      this.fullmove = snapshot.fullmove;

      this.board[m.from] = snapshot.fromPiece;
      this.board[m.to] = snapshot.toPiece;

      if (snapshot.epCapturedSq >= 0) {
        this.board[snapshot.epCapturedSq] = snapshot.epCapturedPiece;
      }
      if (snapshot.rookFrom >= 0) {
        this.board[snapshot.rookFrom] = snapshot.rookPiece;
        this.board[snapshot.rookTo] = null;
      }
    }

    legalMoves() {
      const pseudo = this._pseudoLegalMoves();
      const legal = [];
      const us = this.turn;
      for (const m of pseudo) {
        const snap = this._makeRawMove(m);
        const kingInCheck = this.inCheck(us);
        this._unmakeRawMove(m, snap);
        if (!kingInCheck) {
          m.uci = sqToAlgebraic(m.from) + sqToAlgebraic(m.to) + (m.promotion || '');
          legal.push(m);
        }
      }
      return legal;
    }

    _formatSan(m, allLegalMoves) {
      if (m.isCastle) {
        const base = m.isCastle === 'K' || m.isCastle === 'k' ? 'O-O' : 'O-O-O';
        return base;
      }

      let san = '';
      if (m.piece === 'p') {
        if (m.captured) {
          san += FILES[m.from % 8] + 'x';
        }
        san += sqToAlgebraic(m.to);
        if (m.promotion) {
          san += '=' + m.promotion.toUpperCase();
        }
      } else {
        san += m.piece.toUpperCase();
        const sameTarget = allLegalMoves.filter(
          (other) => other.piece === m.piece && other.to === m.to && other.from !== m.from
        );
        if (sameTarget.length > 0) {
          const sameFile = sameTarget.some((o) => o.from % 8 === m.from % 8);
          const sameRank = sameTarget.some((o) => Math.floor(o.from / 8) === Math.floor(m.from / 8));
          if (!sameFile) {
            san += FILES[m.from % 8];
          } else if (!sameRank) {
            san += String(8 - Math.floor(m.from / 8));
          } else {
            san += sqToAlgebraic(m.from);
          }
        }
        if (m.captured) san += 'x';
        san += sqToAlgebraic(m.to);
      }
      return san;
    }

    move(input) {
      const legal = this.legalMoves();
      let chosen = null;

      if (typeof input === 'string') {
        const cleaned = input.trim();
        // Try UCI match first (e.g. e2e4, e7e8q)
        const uciLower = cleaned.toLowerCase();
        chosen = legal.find((m) => m.uci === uciLower) || null;

        if (!chosen) {
          // Normalize SAN (remove check/mate symbols, NAGs, zero castling)
          const norm = cleaned
            .replace(/[+#!?]+$/g, '')
            .replace(/^0-0-0$/i, 'O-O-O')
            .replace(/^0-0$/i, 'O-O');

          for (const m of legal) {
            const candidateSan = this._formatSan(m, legal);
            if (candidateSan === norm) {
              chosen = m;
              break;
            }
          }
        }
      } else if (input && typeof input === 'object') {
        const fromSq = typeof input.from === 'number' ? input.from : algebraicToSq(input.from);
        const toSq = typeof input.to === 'number' ? input.to : algebraicToSq(input.to);
        const promo = input.promotion ? input.promotion.toLowerCase() : null;
        chosen =
          legal.find(
            (m) => m.from === fromSq && m.to === toSq && (!m.promotion || m.promotion === (promo || 'q'))
          ) || null;
      }

      if (!chosen) return null;

      const baseSan = this._formatSan(chosen, legal);
      const fenBefore = this.getFen();
      this._makeRawMove(chosen);
      this._recordPosition();

      const givesCheck = this.inCheck(this.turn);
      const nextLegal = this.legalMoves();
      const isCheckmate = givesCheck && nextLegal.length === 0;
      const isStalemate = !givesCheck && nextLegal.length === 0;
      const fullSan = baseSan + (isCheckmate ? '#' : givesCheck ? '+' : '');

      return {
        from: sqToAlgebraic(chosen.from),
        to: sqToAlgebraic(chosen.to),
        fromSq: chosen.from,
        toSq: chosen.to,
        uci: chosen.uci,
        san: fullSan,
        piece: chosen.piece,
        color: chosen.color,
        captured: chosen.captured,
        promotion: chosen.promotion,
        isCastle: chosen.isCastle || null,
        isEnPassant: Boolean(chosen.isEnPassant),
        isCheck: givesCheck,
        isCheckmate,
        isStalemate,
        fenBefore,
        fenAfter: this.getFen()
      };
    }

    isCheckmate() {
      return this.inCheck(this.turn) && this.legalMoves().length === 0;
    }

    isStalemate() {
      return !this.inCheck(this.turn) && this.legalMoves().length === 0;
    }

    isInsufficientMaterial() {
      const pieces = [];
      for (let i = 0; i < 64; i++) {
        const p = this.board[i];
        if (p && pieceType(p) !== 'k') {
          pieces.push({ p: pieceType(p), color: pieceColor(p), sqColor: (Math.floor(i / 8) + (i % 8)) % 2 });
        }
      }
      if (pieces.length === 0) return true;
      if (pieces.length === 1 && (pieces[0].p === 'n' || pieces[0].p === 'b')) return true;
      // Promotions can leave more than two bishops on the same square color.
      return pieces.every(piece => piece.p === 'b' && piece.sqColor === pieces[0].sqColor);
    }

    isThreefoldRepetition(history) {
      const key = this.getRepetitionKey();
      if (!history) return (this.positionCounts.get(key) || 0) >= 3;
      // Play vs Stockfish keeps FEN snapshots so that Undo can drop a turn.
      const prefix = key.slice(0, key.lastIndexOf(' ') + 1);
      let matches = 0;
      for (const fen of history) {
        if (typeof fen !== 'string' || !fen.startsWith(prefix)) continue;
        if (new ChessGame(fen).getRepetitionKey() === key && ++matches >= 3) return true;
      }
      return false;
    }

    isGameOver() {
      return (
        this.legalMoves().length === 0 ||
        this.halfmove >= 100 ||
        this.isInsufficientMaterial() ||
        this.isThreefoldRepetition()
      );
    }

    /**
     * Converts a list of UCI moves into readable SAN moves from the current position.
     */
    uciLineToSan(uciMoves = []) {
      const copy = this.clone();
      const out = [];
      for (const uci of uciMoves) {
        const res = copy.move(uci);
        if (!res) break;
        out.push(res.san);
      }
      return out;
    }

    /**
     * Computes material balance, captured pieces relative to starting material,
     * and white material advantage in pawns.
     */
    getMaterialInfo() {
      const startCounts = {
        w: { q: 1, r: 2, b: 2, n: 2, p: 8 },
        b: { q: 1, r: 2, b: 2, n: 2, p: 8 }
      };
      const curCounts = {
        w: { q: 0, r: 0, b: 0, n: 0, p: 0 },
        b: { q: 0, r: 0, b: 0, n: 0, p: 0 }
      };
      let whiteScore = 0;
      let blackScore = 0;

      for (let i = 0; i < 64; i++) {
        const p = this.board[i];
        if (!p) continue;
        const c = pieceColor(p);
        const t = pieceType(p);
        if (t === 'k') continue;
        curCounts[c][t]++;
        const val = PIECE_VALUES[t] / 100;
        if (c === 'w') whiteScore += val;
        else blackScore += val;
      }

      const capturedByWhite = [];
      const capturedByBlack = [];
      for (const t of ['q', 'r', 'b', 'n', 'p']) {
        const bMissing = Math.max(0, startCounts.b[t] - curCounts.b[t]);
        for (let k = 0; k < bMissing; k++) capturedByWhite.push(t);
        const wMissing = Math.max(0, startCounts.w[t] - curCounts.w[t]);
        for (let k = 0; k < wMissing; k++) capturedByBlack.push(t);
      }

      const diff = Math.round(whiteScore - blackScore);
      return {
        whiteScore,
        blackScore,
        diff,
        capturedByWhite,
        capturedByBlack
      };
    }

    /**
     * Static Exchange Evaluation (SEE): computes the net material gain (in centipawns >= 0)
     * that `attackerColor` can win by initiating a legal capture sequence on `sqInput`,
     * accounting for X-ray sliders, king-capture legality, and pinned first-ply attackers.
     */
    seeCaptureGain(sqInput, attackerColor) {
      const sq = typeof sqInput === 'number' ? sqInput : algebraicToSq(sqInput);
      if (sq < 0 || sq >= 64) return 0;
      const victim = this.board[sq];
      if (!victim || pieceColor(victim) === attackerColor) return 0;

      // If it is currently `attackerColor`'s turn, verify at least one capture on `sq` is strictly legal
      let legalFirstOrigins = null;
      if (this.turn === attackerColor) {
        const legalCaps = this.legalMoves().filter((m) => m.to === sq);
        if (legalCaps.length === 0) return 0;
        legalFirstOrigins = new Set(legalCaps.map((m) => m.from));
      }

      const sim = new ChessGame(this.getFen());
      const gains = [];
      let side = attackerColor;
      let curPieceVal = PIECE_VALUES[pieceType(victim)] || 100;
      let ply = 0;

      while (ply < 16) {
        let attackers = sim.getAttackers(sq, side);
        if (ply === 0 && legalFirstOrigins) {
          attackers = attackers.filter((a) => legalFirstOrigins.has(a.sq));
        }
        if (attackers.length === 0) break;

        // Pick least-valuable attacker; if King is chosen, ensure opponent has no remaining recapture!
        attackers.sort((a, b) => (PIECE_VALUES[a.type] || 100) - (PIECE_VALUES[b.type] || 100));
        let chosen = attackers[0];
        if (chosen.type === 'k') {
          const opp = side === 'w' ? 'b' : 'w';
          // Temporarily remove king to check if square is still defended by opponent (including X-rays)
          const savedKing = sim.board[chosen.sq];
          const savedTarget = sim.board[sq];
          sim.board[chosen.sq] = null;
          sim.board[sq] = savedKing;
          const illegalIntoCheck = sim.isSquareAttacked(sq, opp);
          sim.board[chosen.sq] = savedKing;
          sim.board[sq] = savedTarget;
          if (illegalIntoCheck) break;
        }

        gains.push(curPieceVal);
        const movingChar = sim.board[chosen.sq];
        sim.board[chosen.sq] = null;
        sim.board[sq] = movingChar;
        curPieceVal = PIECE_VALUES[chosen.type] || 100;
        side = side === 'w' ? 'b' : 'w';
        ply++;
      }

      if (gains.length === 0) return 0;
      for (let i = gains.length - 1; i > 0; i--) {
        gains[i - 1] = Math.max(0, gains[i - 1] - gains[i]);
      }
      return Math.max(0, gains[0]);
    }

    /**
     * Identifies pieces of `color` currently hanging (capturable for a positive SEE material gain >= 100cp
     * using strictly legal captures when it is the opponent's turn).
     */
    getHangingPieces(color) {
      const enemy = color === 'w' ? 'b' : 'w';
      const hanging = [];
      for (let sq = 0; sq < 64; sq++) {
        const p = this.board[sq];
        if (!p || pieceColor(p) !== color) continue;
        const pt = pieceType(p);
        if (pt === 'k') continue;

        const netLoss = this.seeCaptureGain(sq, enemy);
        if (netLoss >= 100) {
          const attackers = this.getAttackers(sq, enemy);
          const defenders = this.getAttackers(sq, color);
          hanging.push({
            sq: sqToAlgebraic(sq),
            sqIndex: sq,
            type: pt,
            name: PIECE_NAMES[pt],
            value: PIECE_VALUES[pt],
            netLoss,
            attackers,
            defenders
          });
        }
      }
      hanging.sort((a, b) => b.netLoss - a.netLoss || b.value - a.value);
      return hanging;
    }

    /**
     * Checks if a piece sitting on `sq` is forking 2+ valuable enemy pieces
     * (King, undefended minor/major piece, or strictly higher-value piece).
     * Use `seeCaptureGain(sq, enemy)` alongside this when verifying whether the fork square is safe.
     */
    getForkedTargets(sqInput, moverColor) {
      const sq = typeof sqInput === 'number' ? sqInput : algebraicToSq(sqInput);
      if (sq < 0 || !this.board[sq]) return [];
      const enemy = moverColor === 'w' ? 'b' : 'w';
      const p = this.board[sq];
      if (pieceColor(p) !== moverColor) return [];
      const moverType = pieceType(p);
      if (moverType === 'k') return [];

      const targets = [];
      for (let tsq = 0; tsq < 64; tsq++) {
        const tp = this.board[tsq];
        if (!tp || pieceColor(tp) !== enemy) continue;
        const tType = pieceType(tp);
        if (tType === 'p') continue;

        const attackers = this.getAttackers(tsq, moverColor);
        if (!attackers.some((a) => a.sq === sq)) continue;

        const defended = this.getAttackers(tsq, enemy).length > 0;
        if (tType === 'k' || !defended || PIECE_VALUES[tType] > PIECE_VALUES[moverType]) {
          targets.push({
            sq: sqToAlgebraic(tsq),
            type: tType,
            name: PIECE_NAMES[tType],
            value: PIECE_VALUES[tType],
            undefended: !defended
          });
        }
      }
      if (targets.length < 2) return [];
      targets.sort((a, b) => b.value - a.value);
      return targets;
    }

    /**
     * Detects discovered checks or discovered attacks unleashed when a friendly piece vacates `fromSq` to `toSq`.
     */
    getDiscoveredAttacks(fromSqInput, toSqInput, moverColor) {
      const fromSq = typeof fromSqInput === 'number' ? fromSqInput : algebraicToSq(fromSqInput);
      const toSq = typeof toSqInput === 'number' ? toSqInput : algebraicToSq(toSqInput);
      if (fromSq < 0 || toSq < 0) return [];
      const enemy = moverColor === 'w' ? 'b' : 'w';
      const found = [];

      const dirs = [
        [-1, 0, 'r'], [1, 0, 'r'], [0, -1, 'r'], [0, 1, 'r'],
        [-1, -1, 'b'], [-1, 1, 'b'], [1, -1, 'b'], [1, 1, 'b']
      ];
      const fr = Math.floor(fromSq / 8);
      const fc = fromSq % 8;

      for (const [dr, dc, kind] of dirs) {
        // Look backward from `fromSq` for our sliding piece (R/B/Q)
        let r = fr - dr;
        let c = fc - dc;
        let slider = null;
        while (r >= 0 && r < 8 && c >= 0 && c < 8) {
          const sq = r * 8 + c;
          if (sq === toSq) break; // Moved along the same ray — didn't unblock!
          const p = this.board[sq];
          if (p) {
            const pt = pieceType(p);
            if (pieceColor(p) === moverColor && (pt === 'q' || pt === kind)) {
              slider = { sq: sqToAlgebraic(sq), type: pt, name: PIECE_NAMES[pt], value: PIECE_VALUES[pt] };
            }
            break;
          }
          r -= dr;
          c -= dc;
        }
        if (!slider) continue;

        // Look forward from `fromSq` for the newly exposed enemy target
        r = fr + dr;
        c = fc + dc;
        while (r >= 0 && r < 8 && c >= 0 && c < 8) {
          const sq = r * 8 + c;
          if (sq === toSq) break; // Moved forward along the same ray!
          const p = this.board[sq];
          if (p) {
            if (pieceColor(p) === enemy) {
              const tType = pieceType(p);
              if (tType !== 'p') {
                const defended = this.getAttackers(sq, enemy).length > 0;
                if (tType === 'k' || !defended || PIECE_VALUES[tType] > slider.value) {
                  found.push({
                    slider,
                    targetSq: sqToAlgebraic(sq),
                    targetType: tType,
                    targetName: PIECE_NAMES[tType],
                    isCheck: tType === 'k'
                  });
                }
              }
            }
            break;
          }
          r += dr;
          c += dc;
        }
      }
      return found;
    }

    /**
     * Detects friendly pieces of `color` currently pinned to their King (absolute pin)
     * or to a higher-value piece (relative pin) by enemy sliding pieces.
     */
    getPinnedPieces(color) {
      const enemy = color === 'w' ? 'b' : 'w';
      const pins = [];
      const seen = new Set();

      const rayDirs = [
        [-1, 0, 'r'], [1, 0, 'r'], [0, -1, 'r'], [0, 1, 'r'],
        [-1, -1, 'b'], [-1, 1, 'b'], [1, -1, 'b'], [1, 1, 'b']
      ];

      for (let anchorSq = 0; anchorSq < 64; anchorSq++) {
        const anchorP = this.board[anchorSq];
        if (!anchorP || pieceColor(anchorP) !== color) continue;
        const anchorType = pieceType(anchorP);
        if (anchorType !== 'k' && anchorType !== 'q' && anchorType !== 'r') continue;

        const r0 = Math.floor(anchorSq / 8);
        const c0 = anchorSq % 8;

        for (const [dr, dc, sliderKind] of rayDirs) {
          let r = r0 + dr;
          let c = c0 + dc;
          let shield = null;
          while (r >= 0 && r < 8 && c >= 0 && c < 8) {
            const sq = r * 8 + c;
            const p = this.board[sq];
            if (p) {
              if (pieceColor(p) === color) {
                if (!shield) {
                  shield = { sq, type: pieceType(p) };
                } else {
                  break;
                }
              } else {
                const pt = pieceType(p);
                if (shield && (pt === 'q' || pt === sliderKind)) {
                  const isAbs = anchorType === 'k';
                  const shieldVal = PIECE_VALUES[shield.type] || 100;
                  const anchorVal = isAbs ? 10000 : PIECE_VALUES[anchorType];
                  if (isAbs || anchorVal > shieldVal + 100) {
                    const key = `${shield.sq}-${sq}`;
                    if (!seen.has(key)) {
                      seen.add(key);
                      pins.push({
                        sq: sqToAlgebraic(shield.sq),
                        type: shield.type,
                        name: PIECE_NAMES[shield.type],
                        pinnedToSq: sqToAlgebraic(anchorSq),
                        pinnedToType: anchorType,
                        pinnedToName: PIECE_NAMES[anchorType],
                        pinnedBySq: sqToAlgebraic(sq),
                        pinnedByType: pt,
                        pinnedByName: PIECE_NAMES[pt],
                        isAbsolute: isAbs
                      });
                    }
                  }
                }
                break;
              }
            }
            r += dr;
            c += dc;
          }
        }
      }
      return pins;
    }

    /**
     * Checks if a sliding piece on `sqInput` skewers a high-value enemy piece
     * with another valuable enemy piece directly behind it.
     */
    getSkeweredTargets(sqInput, moverColor) {
      const sq = typeof sqInput === 'number' ? sqInput : algebraicToSq(sqInput);
      if (sq < 0 || !this.board[sq]) return null;
      const pt = pieceType(this.board[sq]);
      if (pt !== 'q' && pt !== 'r' && pt !== 'b') return null;

      const enemy = moverColor === 'w' ? 'b' : 'w';
      const dirs = [];
      if (pt === 'r' || pt === 'q') dirs.push([-1, 0], [1, 0], [0, -1], [0, 1]);
      if (pt === 'b' || pt === 'q') dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1]);

      const r0 = Math.floor(sq / 8);
      const c0 = sq % 8;

      for (const [dr, dc] of dirs) {
        let r = r0 + dr;
        let c = c0 + dc;
        let first = null;
        while (r >= 0 && r < 8 && c >= 0 && c < 8) {
          const curSq = r * 8 + c;
          const p = this.board[curSq];
          if (p) {
            if (pieceColor(p) !== enemy) break;
            const curType = pieceType(p);
            if (!first) {
              if (curType === 'k' || curType === 'q' || curType === 'r') {
                first = { sq: sqToAlgebraic(curSq), type: curType, name: PIECE_NAMES[curType] };
              } else {
                break;
              }
            } else {
              const frontVal = first.type === 'k' ? 10000 : PIECE_VALUES[first.type];
              const backVal = PIECE_VALUES[curType] || 100;
              if (curType !== 'p' && frontVal > backVal) {
                return {
                  front: first,
                  back: { sq: sqToAlgebraic(curSq), type: curType, name: PIECE_NAMES[curType] }
                };
              }
              break;
            }
          }
          r += dr;
          c += dc;
        }
      }
      return null;
    }

    /**
     * Identifies passed pawns for `color` (no enemy pawns ahead on same or adjacent files).
     */
    getPassedPawns(color) {
      const enemy = color === 'w' ? 'b' : 'w';
      const passed = [];
      for (let sq = 0; sq < 64; sq++) {
        const p = this.board[sq];
        if (!p || pieceColor(p) !== color || pieceType(p) !== 'p') continue;
        const r = Math.floor(sq / 8);
        const c = sq % 8;
        let blocked = false;
        const rStep = color === 'w' ? -1 : 1;
        for (let rr = r + rStep; rr >= 0 && rr < 8; rr += rStep) {
          for (let cc = Math.max(0, c - 1); cc <= Math.min(7, c + 1); cc++) {
            const ep = this.board[rr * 8 + cc];
            if (ep && pieceColor(ep) === enemy && pieceType(ep) === 'p') {
              blocked = true;
              break;
            }
          }
          if (blocked) break;
        }
        if (!blocked) {
          const advanceRank = color === 'w' ? 8 - r : r + 1;
          passed.push({ sq: sqToAlgebraic(sq), sqIndex: sq, rank: advanceRank });
        }
      }
      return passed;
    }

    /**
     * Simulates a short Stockfish PV line (up to maxPlies) and summarizes the net material swing
     * from `perspectiveColor`'s point of view (e.g. "a queen", "a rook", "the exchange", "a pawn").
     */
    evaluatePvMaterialSwing(pvUci = [], perspectiveColor = 'w', maxPlies = 5) {
      if (!Array.isArray(pvUci) || pvUci.length === 0) {
        return { netCp: 0, netPawns: 0, label: null, capturedRook: false, capturedMinor: false, deliveredMate: false, promotedTo: null };
      }
      const beforeMat = this.getMaterialInfo();
      const beforeScore = perspectiveColor === 'w'
        ? beforeMat.whiteScore - beforeMat.blackScore
        : beforeMat.blackScore - beforeMat.whiteScore;

      const sim = this.clone();
      let deliveredMate = false;
      let promotedTo = null;
      let capturedRook = false;
      let capturedMinor = false;
      const limit = Math.min(pvUci.length, maxPlies);
      for (let i = 0; i < limit; i++) {
        const mv = sim.move(pvUci[i]);
        if (!mv) break;
        if (mv.color === perspectiveColor) {
          if (mv.captured === 'r') capturedRook = true;
          if (mv.captured === 'n' || mv.captured === 'b') capturedMinor = true;
          if (mv.promotion && !promotedTo) promotedTo = mv.promotion;
          if (mv.isCheckmate) {
            deliveredMate = true;
            break;
          }
        }
      }

      const afterMat = sim.getMaterialInfo();
      const afterScore = perspectiveColor === 'w'
        ? afterMat.whiteScore - afterMat.blackScore
        : afterMat.blackScore - afterMat.whiteScore;
      const netPawns = afterScore - beforeScore;
      const netCp = Math.round(netPawns * 100);

      let label = null;
      const absP = Math.abs(netPawns);
      if (absP >= 7.5) label = 'a queen';
      else if (absP >= 4.5) label = 'a rook';
      else if (absP >= 2.6) label = 'a piece';
      else if (absP >= 1.6) label = capturedRook ? 'the exchange' : (capturedMinor ? 'a piece for a pawn' : 'two pawns');
      else if (absP >= 0.9) label = 'a pawn';

      return { netCp, netPawns, label, capturedRook, capturedMinor, deliveredMate, promotedTo };
    }
  }

  /**
   * Parses a PGN [%clk h:mm:ss.d] string into total seconds.
   */
  function parseClockSeconds(clockStr) {
    if (!clockStr || typeof clockStr !== 'string') return null;
    const parts = clockStr.trim().split(':').map((x) => parseFloat(x));
    if (parts.some((n) => Number.isNaN(n))) return null;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 1) return parts[0];
    return null;
  }

  /**
   * Parses a PGN TimeControl header (e.g. "180+2", "600", "1/86400") into { baseSec, incSec }.
   */
  function parseTimeControl(tcStr) {
    if (!tcStr || typeof tcStr !== 'string') return { baseSec: null, incSec: 0 };
    const m = tcStr.trim().match(/^(\d+)(?:\+(\d+))?$/);
    if (!m) return { baseSec: null, incSec: 0 };
    return {
      baseSec: parseInt(m[1], 10),
      incSec: m[2] ? parseInt(m[2], 10) : 0
    };
  }

  /**
   * Parses a PGN string (supporting headers, comments, [%clk ...] tags, NAGs, and variations)
   * into an array of move snapshots ready for local analysis.
   */
  function parsePgn(pgnText) {
    if (!pgnText || typeof pgnText !== 'string') {
      throw new Error('PGN text is empty.');
    }

    const headers = {};
    const headerRegex = /^\s*\[([A-Za-z0-9_]+)\s+"([^"]*)"\]\s*$/gm;
    let match;
    while ((match = headerRegex.exec(pgnText)) !== null) {
      headers[match[1]] = match[2];
    }

    // Strip header lines to isolate movetext
    let body = pgnText.replace(/^\s*\[[^\]]*\]\s*$/gm, ' ').trim();

    // Tokenize comments {...}, variations (...), and normal tokens
    const tokens = [];
    let i = 0;
    let parenDepth = 0;

    while (i < body.length) {
      const ch = body[i];
      if (ch === '{') {
        const end = body.indexOf('}', i + 1);
        const commentText = end >= 0 ? body.slice(i + 1, end) : body.slice(i + 1);
        if (parenDepth === 0) {
          tokens.push({ type: 'comment', value: commentText.trim() });
        }
        i = end >= 0 ? end + 1 : body.length;
      } else if (ch === '}') {
        throw new Error('Unexpected closing brace in PGN.');
      } else if (ch === ';') {
        const end = body.indexOf('\n', i + 1);
        i = end >= 0 ? end + 1 : body.length;
      } else if (ch === '(') {
        parenDepth++;
        i++;
      } else if (ch === ')') {
        parenDepth = Math.max(0, parenDepth - 1);
        i++;
      } else if (/\s/.test(ch)) {
        i++;
      } else {
        let j = i;
        while (j < body.length && !/[\s{}();]/.test(body[j])) j++;
        const word = body.slice(i, j);
        if (parenDepth === 0) {
          tokens.push({ type: 'word', value: word });
        }
        i = j;
      }
    }

    const startFen = headers.FEN || START_FEN;
    const game = new ChessGame(startFen);
    const moves = [];
    let result = headers.Result === '½-½' ? '1/2-1/2' : (headers.Result || '*');

    for (const tok of tokens) {
      if (tok.type === 'comment') {
        if (moves.length > 0) {
          const prev = moves[moves.length - 1];
          const clkMatch = tok.value.match(/\[%clk\s+([^\]]+)\]/);
          if (clkMatch) prev.clock = clkMatch[1].trim();
          const cleanedComment = tok.value.replace(/\[%[^\]]+\]/g, '').trim();
          if (cleanedComment) {
            prev.comment = prev.comment ? `${prev.comment} ${cleanedComment}` : cleanedComment;
          }
        }
        continue;
      }

      const w = tok.value;
      if (w === '1-0' || w === '0-1' || w === '1/2-1/2' || w === '½-½' || w === '*') {
        result = w === '½-½' ? '1/2-1/2' : w;
        break;
      }
      // Skip move numbers ("1.", "12...") and NAGs ("$1")
      if (/^\d+\.+$/.test(w) || /^\$\d+$/.test(w)) continue;

      const sanClean = w.replace(/^\d+\.+/, '').replace(/[!?]+$/g, '');
      if (!sanClean) continue;

      const ply = moves.length + 1;
      const moveNumber = game.fullmove;
      const played = game.move(sanClean);
      if (!played) {
        throw new Error(`Illegal or unrecognized PGN move "${w}" at ply ${ply}.`);
      }

      moves.push({
        ply,
        moveNumber,
        ...played,
        clock: null,
        clockSeconds: null,
        timeSpentSec: null,
        comment: ''
      });
    }

    // Compute per-move time spent from [%clk ...] tags and [TimeControl "..."]
    const tc = parseTimeControl(headers.TimeControl);
    let lastWhiteClk = tc.baseSec;
    let lastBlackClk = tc.baseSec;
    for (const m of moves) {
      if (m.clock) {
        const secs = parseClockSeconds(m.clock);
        m.clockSeconds = secs;
        if (secs !== null) {
          const prev = m.color === 'w' ? lastWhiteClk : lastBlackClk;
          if (prev !== null) {
            const spent = Math.max(0, Math.round((prev + tc.incSec - secs) * 10) / 10);
            m.timeSpentSec = spent <= 3600 ? spent : null;
          } else {
            m.timeSpentSec = 0;
          }
          if (m.color === 'w') lastWhiteClk = secs;
          else lastBlackClk = secs;
        }
      }
    }

    return {
      headers,
      result,
      startFen,
      moves,
      finalFen: game.getFen()
    };
  }

  // Match a single observed move, without inferring moves across a jump,
  // missed update, or a switch to an unrelated position.
  function moveBetweenPositions(before, after) {
    if (typeof before !== 'string' || typeof after !== 'string') return null;
    const a = before.trim().split(/\s+/);
    const b = after.trim().split(/\s+/);
    if (a.length !== 6 || b.length !== 6 || a[1] === b[1]) return null;
    if (Number(b[5]) !== Number(a[5]) + (a[1] === 'b' ? 1 : 0)) return null;
    try {
      const game = new ChessGame(before);
      const target = new ChessGame(after);
      for (const move of game.legalMoves()) {
        if (target.board[move.from] || !target.board[move.to]) continue;
        const played = new ChessGame(before).move(move.uci);
        const next = played?.fenAfter.split(' ');
        // Chess.com may omit a non-capturable en passant square.
        if (next && next[0] === b[0] && next[1] === b[1] && next[2] === b[2] &&
            (next[3] === b[3] || b[3] === '-') && next[4] === b[4]) return played;
      }
    } catch { /* Invalid or unsupported position. */ }
    return null;
  }

  return {
    moveBetweenPositions,
    START_FEN,
    PIECE_VALUES,
    PIECE_NAMES,
    sqToAlgebraic,
    algebraicToSq,
    pieceColor,
    pieceType,
    parseClockSeconds,
    parseTimeControl,
    ChessGame,
    parsePgn
  };
});
