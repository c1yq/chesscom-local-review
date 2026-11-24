/**
 * Concise, SEE-Verified & Tablebase-Aware Local Chess Coach & ECO Opening Book.
 * - Uses Static Exchange Evaluation (`seeCaptureGain`), Discovered Attack detection,
 *   trade-adjusted PV material swings (eliminating mid-trade false "loses a piece/queen" calls),
 *   and 7-Piece Syzygy Tablebase truth.
 * Universal module: works in Browser global scope and Node.js.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    const ChessCore = require('./chess.js');
    module.exports = factory(ChessCore);
  } else {
    root.CommentaryModule = factory(root.ChessCore);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (ChessCore) {
  const { ChessGame, PIECE_NAMES, PIECE_VALUES } = ChessCore;

  // Canonical ECO Opening Book keyed by space-separated SAN prefix
  const OPENING_BOOK = [
    ['e4', 'C00', "King's Pawn Opening"],
    ['e4 e5', 'C20', "King's Pawn Game"],
    ['e4 e5 Nf3', 'C40', "King's Knight Opening"],
    ['e4 e5 Nf3 Nc6', 'C44', "King's Knight Opening"],
    ['e4 e5 Nf3 Nc6 Bb5', 'C60', 'Ruy Lopez'],
    ['e4 e5 Nf3 Nc6 Bb5 a6', 'C70', 'Ruy Lopez: Morphy Defense'],
    ['e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Nb8 d4 Nbd7', 'C95', 'Ruy Lopez: Closed, Breyer'],
    ['e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 O-O c3 d5 exd5 Nxd5 Nxe5 Nxe5 Rxe5 c6 d4', 'C89', 'Ruy Lopez: Marshall Attack'],
    ['e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 O-O a4 Bb7 d3 d6 Nbd2', 'C88', 'Ruy Lopez: Anti-Marshall'],
    ['e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Nxe4 d4 b5 Bb3 d5 dxe5 Be6 c3 Be7', 'C80', 'Ruy Lopez: Open'],
    ['e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 O-O Bg4 h3 Bh5 d3 Bd6 Nbd2 Ne7', 'C68', 'Ruy Lopez: Exchange Variation'],
    ['e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 O-O f6 d4 exd4 Nxd4 c5 Ne2 Qxd1 Rxd1', 'C69', 'Ruy Lopez: Exchange, Gligoric'],
    ['e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 d4 Nd6 Bxc6 dxc6 dxe5 Nf5 Qxd8+ Kxd8 Nc3 Bd7', 'C67', 'Ruy Lopez: Berlin Endgame'],
    ['e4 e5 Nf3 Nc6 Bb5 Nf6 d3 Bc5 c3 O-O O-O d6 Re1 a6 Ba4', 'C65', 'Ruy Lopez: Anti-Berlin'],
    ['e4 e5 Nf3 Nc6 Bb5 d6 d4 Bd7 Nc3 Nf6 O-O Be7 Re1 exd4 Nxd4 O-O', 'C62', 'Ruy Lopez: Steinitz Defense'],
    ['e4 e5 Nf3 Nc6 Bc4', 'C50', 'Italian Game'],
    ['e4 e5 Nf3 Nc6 Bc4 Bc5', 'C50', 'Italian Game: Giuoco Piano'],
    ['e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 cxd4 Bb4+ Bd2 Bxd2+ Nbxd2 d5 exd5 Nxd5', 'C54', 'Italian Game: Giuoco Piano'],
    ['e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O a6 a4 Ba7 Re1 O-O h3 h6 Nbd2', 'C53', 'Italian Game: Giuoco Pianissimo'],
    ['e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 O-O d6 c3 a6 a4 Ba7 Re1 O-O', 'C50', 'Italian Game: Giuoco Pianissimo'],
    ['e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6 d3 d6 c3 a6 Re1 O-O h3', 'C50', 'Italian Game: Giuoco Pianissimo'],
    ['e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4 exd4', 'C51', 'Italian Game: Evans Gambit'],
    ['e4 e5 Nf3 Nc6 Bc4 Nf6', 'C55', 'Italian Game: Two Knights Defense'],
    ['e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Nxd5 Nxf7 Kxf7', 'C57', 'Italian Game: Fried Liver Attack'],
    ['e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Na5 Bb5+ c6', 'C58', 'Italian Game: Two Knights Defense'],
    ['e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Bc5 c3 d6 O-O O-O', 'C55', 'Italian Game: Two Knights Defense'],
    ['e4 e5 Nf3 Nc6 Bc4 Nf6 d4 exd4 O-O Nxe4', 'C55', 'Italian Game: Two Knights Defense'],
    ['e4 e5 Nf3 Nc6 Bc4 d6 d3 Be7 Nc3 Nf6', 'C50', 'Italian Game: Hungarian Defense'],
    ['e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nc3 Bb4', 'C45', 'Scotch Game'],
    ['e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Bc5 Be3 Qf6 c3 Nge7', 'C45', 'Scotch Game: Classical'],
    ['e4 e5 Nf3 Nc6 d4 exd4 Bc4 Bc5 c3 Nf6', 'C44', 'Scotch Gambit'],
    ['e4 e5 Nf3 Nc6 Nc3 Nf6 Bb5 Bb4 O-O O-O', 'C48', 'Four Knights Game: Spanish Variation'],
    ['e4 e5 Nf3 Nc6 Nc3 Nf6 Bc4 Bc5 d3 d6', 'C47', 'Four Knights Game: Italian Variation'],
    ['e4 e5 Nf3 Nc6 c3 Nf6 d4 Nxe4 d5', 'C44', 'Ponziani Opening'],
    ['e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5', 'C42', "Petrov's Defense"],
    ['e4 e5 Nf3 Nf6 Nc3 Nc6 Bb5 Bb4', 'C48', 'Four Knights Game'],
    ['e4 e5 Nf3 d6 d4 exd4 Nxd4 Nf6 Nc3 Be7', 'C41', 'Philidor Defense'],
    ['e4 e5 Nf3 d6 Bc4 Be7 d4 exd4 Nxd4 Nf6', 'C41', 'Philidor Defense'],
    ['e4 e5 Nf3 f5 Nxe5 Qf6 d4 d6', 'C40', 'Latvian Gambit'],
    ['e4 e5 Nf3 d5 exd5 Qxd5 Nc3 Qe6', 'C40', 'Elephant Gambit'],
    ['e4 e5 Nc3 Nf6 Bc4 Bc5 d3 d6 f4', 'C26', 'Vienna Game'],
    ['e4 e5 Nc3 Nf6 f4 d5 fxe5 Nxe4', 'C29', 'Vienna Gambit'],
    ['e4 e5 Nc3 Nc6 Bc4 Bc5 d3 d6', 'C25', 'Vienna Game'],
    ['e4 e5 Bc4 Nf6 d3 Nc6 Nf3 Bc5 c3 d6', 'C24', "Bishop's Opening"],
    ['e4 e5 Bc4 Bc5 Nf3 Nc6 c3 Nf6 d3 d6', 'C23', "Bishop's Opening"],
    ['e4 e5 d4 exd4 Qxd4 Nc6 Qe3 Nf6 Nc3', 'C21', 'Center Game'],
    ['e4 e5 d4 exd4 c3 dxc3 Bc4 cxb2 Bxb2', 'C21', 'Danish Gambit'],
    ['e4 e5 f4 exf4 Nf3 g5 h4 g4 Ne5', 'C39', "King's Gambit Accepted"],
    ['e4 e5 f4 Bc5 Nf3 d6 c3 Nf6 d4', 'C30', "King's Gambit Declined"],
    ['e4 c5', 'B20', 'Sicilian Defense'],
    ['e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7 Qd2 O-O O-O-O Nbd7', 'B90', 'Sicilian Defense: Najdorf, English Attack'],
    ['e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 e6 f4 Be7 Qf3 Qc7 O-O-O Nbd7', 'B96', 'Sicilian Defense: Najdorf'],
    ['e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be2 e5 Nb3 Be7 O-O O-O Be3 Be6', 'B92', 'Sicilian Defense: Najdorf, Opocensky'],
    ['e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O Qd2 Nc6 Bc4 Bd7 O-O-O', 'B76', 'Sicilian Defense: Dragon, Yugoslav Attack'],
    ['e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 Nc6 Bg5 e6 Qd2 a6 O-O-O Bd7 f4 Be7', 'B66', 'Sicilian Defense: Richter-Rauzer'],
    ['e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 e6 Be2 a6 O-O Be7 f4 O-O Be3 Nc6', 'B84', 'Sicilian Defense: Scheveningen'],
    ['e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5 Ndb5 d6 Bg5 a6 Na3 b5 Bxf6 gxf6 Nd5 f5', 'B33', 'Sicilian Defense: Sveshnikov Variation'],
    ['e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6 c4 Bg7 Be3 Nf6 Nc3 O-O Be2 d6 O-O Bd7', 'B38', 'Sicilian Defense: Maroczy Bind'],
    ['e4 c5 Nf3 Nc6 Bb5 g6 O-O Bg7 Re1 Nf6 c3 O-O d4 cxd4 cxd4 d5', 'B31', 'Sicilian Defense: Rossolimo Variation'],
    ['e4 c5 Nf3 d6 Bb5+ Bd7 Bxd7+ Qxd7 c4 Nf6 Nc3 g6 d4 cxd4 Nxd4 Bg7', 'B52', 'Sicilian Defense: Moscow Variation'],
    ['e4 c5 Nf3 e6 d4 cxd4 Nxd4 a6 Nc3 Qc7 Bd3 Nf6', 'B42', 'Sicilian Defense: Kan Variation'],
    ['e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6 Nc3 Qc7 Be3 a6', 'B48', 'Sicilian Defense: Taimanov Variation'],
    ['e4 c5 c3 Nf6 e5 Nd5 d4 cxd4 Nf3 Nc6 Bc4', 'B22', 'Sicilian Defense: Alapin Variation'],
    ['e4 c5 c3 d5 exd5 Qxd5 d4 Nf6 Nf3 Bg4', 'B22', 'Sicilian Defense: Alapin Variation'],
    ['e4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 d3 d6 Be3 e5', 'B25', 'Sicilian Defense: Closed'],
    ['e4 c5 Nc3 Nc6 f4 g6 Nf3 Bg7 Bb5 Nd4', 'B23', 'Sicilian Defense: Grand Prix Attack'],
    ['e4 c5 d4 cxd4 c3 dxc3 Nxc3 Nc6 Nf3 d6 Bc4', 'B21', 'Sicilian Defense: Smith-Morra Gambit'],
    ['e4 e6', 'C00', 'French Defense'],
    ['e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7 e5 Nfd7 Bxe7 Qxe7', 'C14', 'French Defense: Classical'],
    ['e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3+ bxc3 Ne7', 'C18', 'French Defense: Winawer Variation'],
    ['e4 e6 d4 d5 Nd2 Nf6 e5 Nfd7 Bd3 c5 c3 Nc6', 'C06', 'French Defense: Tarrasch Variation'],
    ['e4 e6 d4 d5 Nd2 c5 exd5 Qxd5 Ngf3 cxd4 Bc4', 'C07', 'French Defense: Tarrasch Variation'],
    ['e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Qb6 a3', 'C02', 'French Defense: Advance Variation'],
    ['e4 e6 d4 d5 exd5 exd5 Nf3 Nf6 Bd3 Bd6 O-O O-O', 'C01', 'French Defense: Exchange Variation'],
    ['e4 c6', 'B10', 'Caro-Kann Defense'],
    ['e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7', 'B18', 'Caro-Kann Defense: Classical'],
    ['e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nd7 Nf3 Ngf6 Nxf6+ Nxf6', 'B17', 'Caro-Kann Defense: Karpov Variation'],
    ['e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5 Be3', 'B12', 'Caro-Kann Defense: Advance Variation'],
    ['e4 c6 d4 d5 exd5 cxd5 Bd3 Nc6 c3 Nf6 Bf4 Bg4', 'B13', 'Caro-Kann Defense: Exchange Variation'],
    ['e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 e6 Nf3 Be7', 'B14', 'Caro-Kann Defense: Panov-Botvinnik Attack'],
    ['e4 c6 Nf3 d5 Nc3 Bg4 h3 Bxf3 Qxf3 e6', 'B11', 'Caro-Kann Defense: Two Knights Attack'],
    ['e4 d5', 'B01', 'Scandinavian Defense'],
    ['e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 c6 Bc4 Bf5', 'B01', 'Scandinavian Defense: Mieses-Kotroc'],
    ['e4 d5 exd5 Qxd5 Nc3 Qd6 d4 Nf6 Nf3 c6', 'B01', 'Scandinavian Defense: Gubinsky-Melts'],
    ['e4 d5 exd5 Nf6 d4 Nxd5 Nf3 g6 c4 Nb6', 'B01', 'Scandinavian Defense: Modern Variation'],
    ['e4 d6 d4 Nf6 Nc3 g6 Nf3 Bg7 Be2 O-O O-O', 'B08', 'Pirc Defense: Classical'],
    ['e4 d6 d4 Nf6 Nc3 g6 f4 Bg7 Nf3 O-O Bd3', 'B09', 'Pirc Defense: Austrian Attack'],
    ['e4 g6 d4 Bg7 Nc3 d6 f4 Nf6 Nf3 O-O', 'B06', 'Modern Defense'],
    ['e4 Nf6 e5 Nd5 d4 d6 Nf3 Bg4 Be2 e6 O-O', 'B04', "Alekhine's Defense"],
    ['e4 Nc6 d4 d5 exd5 Qxd5 Nf3 Bg4 Be2', 'B00', 'Nimzowitsch Defense'],
    ['d4', 'A40', "Queen's Pawn Opening"],
    ['d4 d5', 'D00', "Queen's Pawn Game"],
    ['d4 d5 c4', 'D06', "Queen's Gambit"],
    ['d4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5 O-O a6 Qe2 b5 Bb3 Bb7 Rd1 Nbd7', 'D27', "Queen's Gambit Accepted"],
    ['d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6 cxd5 Nxd5 Bxe7 Qxe7', 'D58', "Queen's Gambit Declined: Tartakower"],
    ['d4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 Be7 e3 c6 Bd3 Nbd7 Qc2 O-O Nf3 Re8', 'D36', "Queen's Gambit Declined: Carlsbad"],
    ['d4 d5 c4 e6 Nc3 Be7 Nf3 Nf6 Bf4 O-O e3 Nbd7 c5 c6 Bd3 b6', 'D37', "Queen's Gambit Declined: Harrwitz"],
    ['d4 d5 c4 e6 Nf3 Nf6 g3 Be7 Bg2 O-O O-O dxc4 Qc2 a6 Qxc4 b5 Qc2 Bb7 Bd2', 'E05', 'Catalan Opening: Open'],
    ['d4 d5 c4 e6 Nf3 Nf6 g3 Bb4+ Bd2 Be7 Bg2 O-O O-O c6 Qc2 b6 Bf4', 'E06', 'Catalan Opening: Closed'],
    ['d4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4 Bb4 O-O Nbd7 Qe2 Bg6', 'D18', 'Slav Defense: Classical'],
    ['d4 d5 c4 c6 Nf3 Nf6 e3 Bf5 Nc3 e6 Nh4 Bg6 Nxg6 hxg6 g3 Nbd7 Bg2', 'D12', 'Slav Defense: Quiet'],
    ['d4 d5 c4 c6 Nc3 Nf6 e3 e6 Nf3 Nbd7 Bd3 dxc4 Bxc4 b5 Bd3 Bd6 O-O O-O e4', 'D47', 'Semi-Slav Defense: Meran'],
    ['d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5 Ne7 Ne1 Nd7 Be3 f5', 'E98', "King's Indian Defense: Mar del Plata"],
    ['d4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Nf3 c5 Rb1 O-O Be2 cxd4 cxd4', 'D85', 'Grünfeld Defense: Exchange'],
    ['d4 Nf6 c4 e6 Nc3 Bb4 e3 O-O Bd3 d5 Nf3 c5 O-O cxd4 exd4 dxc4 Bxc4 b6', 'E54', 'Nimzo-Indian Defense: Karpov'],
    ['d4 d5 Bf4 Nf6 e3 c5 c3 Nc6 Nd2 e6 Ngf3 Bd6', 'D00', 'London System'],
    ['d4 d5 Nf3 Nf6 Bf4 c5 e3 Nc6 c3 e6 Nbd2 Bd6', 'D02', 'London System'],
    ['d4 d5 Nf3 Nf6 Bf4 e6 e3 Bd6 Bg3 O-O Bd3 c5', 'D02', 'London System'],
    ['d4 d5 Nf3 Nf6 c4 e6 Nc3 Be7 Bg5 O-O e3', 'D37', "Queen's Gambit Declined"],
    ['d4 d5 Nf3 Nf6 e3 e6 Bd3 c5 c3 Nc6 Nbd2', 'D05', 'Colle System'],
    ['d4 Nf6', 'A45', 'Indian Defense'],
    ['d4 Nf6 c4', 'A50', 'Indian Defense'],
    ['d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6', 'E92', "King's Indian Defense: Classical"],
    ['d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f3 O-O Be3 e5 d5', 'E81', "King's Indian Defense: Sämisch"],
    ['d4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Nf3 c5', 'D85', 'Grünfeld Defense: Exchange Variation'],
    ['d4 Nf6 c4 e6 Nc3 Bb4 Qc2 O-O a3 Bxc3+ Qxc3 b6', 'E32', 'Nimzo-Indian Defense: Classical'],
    ['d4 Nf6 c4 e6 Nc3 Bb4 e3 O-O Bd3 d5 Nf3 c5 O-O', 'E54', 'Nimzo-Indian Defense: Rubinstein'],
    ['d4 Nf6 c4 e6 Nf3 b6 g3 Bb7 Bg2 Be7 O-O O-O Nc3', 'E15', "Queen's Indian Defense"],
    ['d4 Nf6 c4 e6 Nf3 d5 Nc3 Be7 Bg5 O-O e3 h6', 'D53', "Queen's Gambit Declined"],
    ['d4 Nf6 c4 c5 d5 e6 Nc3 exd5 cxd5 d6 e4 g6 Nf3 Bg7', 'A70', 'Modern Benoni'],
    ['d4 Nf6 c4 c5 d5 b5 cxb5 a6 bxa6 Bxa6 Nc3 d6 e4', 'A58', 'Benko Gambit'],
    ['d4 Nf6 Bf4 d5 e3 c5 c3 Nc6 Nd2 e6 Ngf3 Bd6', 'D02', 'London System'],
    ['d4 Nf6 Bf4 g6 e3 Bg7 Nf3 O-O Be2 d6 h3', 'A48', "London System: King's Indian Setup"],
    ['d4 Nf6 Nf3 g6 Bf4 Bg7 e3 O-O Be2 d6 h3', 'A48', 'London System'],
    ['d4 Nf6 Nf3 d5 Bf4 e6 e3 c5 c3 Nc6 Nbd2', 'D02', 'London System'],
    ['d4 Nf6 Nf3 e6 Bf4 d5 e3 Bd6 Bg3 O-O Bd3', 'D02', 'London System'],
    ['d4 Nf6 Bg5 Ne4 Bf4 d5 e3 c5 Bd3 Nc6', 'A45', 'Trompowsky Attack'],
    ['d4 f5 g3 Nf6 Bg2 g6 Nf3 Bg7 O-O O-O c4 d6', 'A87', 'Dutch Defense: Leningrad'],
    ['d4 e6 c4 Nf6 Nc3 Bb4', 'E20', 'Nimzo-Indian Defense'],
    ['c4', 'A10', 'English Opening'],
    ['c4 e5 Nc3 Nf6 Nf3 Nc6 g3 Bb4 Bg2 O-O O-O', 'A28', 'English Opening: Four Knights'],
    ['c4 e5 g3 Nf6 Bg2 d5 cxd5 Nxd5 Nc3 Nb6 Nf3 Nc6', 'A22', 'English Opening: Reversed Sicilian'],
    ['c4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 Nf3 Nf6 O-O O-O', 'A34', 'English Opening: Symmetrical'],
    ['c4 Nf6 Nc3 e6 Nf3 d5 d4 Be7 Bg5 O-O e3', 'D37', 'English Opening: Agincourt Defense'],
    ['c4 Nf6 g3 g6 Bg2 Bg7 Nc3 O-O Nf3 d6 O-O', 'A15', 'English Opening: Anglo-Indian'],
    ['Nf3', 'A04', 'Réti Opening'],
    ['Nf3 d5 g3 Nf6 Bg2 c6 O-O Bf5 d3 e6 Nbd2', 'A07', "King's Indian Attack"],
    ['Nf3 d5 c4 e6 g3 Nf6 Bg2 Be7 O-O O-O d4', 'E06', 'Catalan Opening'],
    ['Nf3 Nf6 g3 g6 Bg2 Bg7 O-O O-O c4 c5 Nc3', 'A05', 'Réti Opening'],
    ['f4 d5 Nf3 Nf6 e3 g6 b3 Bg7 Bb2 O-O Be2', 'A03', "Bird's Opening"],
    ['b3 e5 Bb2 Nc6 e3 Nf6 Bb5 Bd6 Ne2 O-O', 'A01', 'Nimzowitsch-Larsen Attack'],
    ['g3 d5 Bg2 Nf6 Nf3 g6 O-O Bg7 d3 O-O', 'A00', "King's Fianchetto Opening"]
  ];

  function normalizeFenBookKey(fen) {
    if (!fen || typeof fen !== 'string') return '';
    return fen.trim().split(/\s+/).slice(0, 3).join(' ');
  }

  const BOOK_MAP = new Map();
  const BOOK_FEN_MAP = new Map();
  for (const [seq, eco, name] of OPENING_BOOK) {
    BOOK_MAP.set(seq, { eco, name });
  }
  for (const [seq, eco, name] of OPENING_BOOK) {
    const tokens = seq.split(' ');
    const g = new ChessGame();
    let ok = true;
    for (let i = 0; i < tokens.length; i++) {
      const prefix = tokens.slice(0, i + 1).join(' ');
      if (!BOOK_MAP.has(prefix)) {
        BOOK_MAP.set(prefix, { eco, name });
      }
      if (ok) {
        const mv = g.move(tokens[i]);
        if (!mv) {
          ok = false;
        } else {
          const fk = normalizeFenBookKey(mv.fenAfter);
          if (fk && (i === tokens.length - 1 || !BOOK_FEN_MAP.has(fk))) {
            BOOK_FEN_MAP.set(fk, { eco, name });
          }
        }
      }
    }
  }

  function lookupOpening(sanSequence, fenAfter = null) {
    if (Array.isArray(sanSequence) && sanSequence.length > 0) {
      const hit = BOOK_MAP.get(sanSequence.join(' '));
      if (hit) return hit;
    }
    if (fenAfter) {
      const fHit = BOOK_FEN_MAP.get(normalizeFenBookKey(fenAfter));
      if (fHit) return fHit;
    }
    return null;
  }

  function getBookContinuations(sanSequence = []) {
    const cleanSeq = Array.isArray(sanSequence)
      ? sanSequence.map((s) => String(s).replace(/[+#]$/, '')).filter(Boolean)
      : [];
    const depth = cleanSeq.length;
    const prefix = cleanSeq.join(' ');
    const nextMap = new Map();

    for (const [seq, eco, name] of OPENING_BOOK) {
      const tokens = seq.split(' ');
      if (tokens.length <= depth) continue;
      if (depth > 0 && tokens.slice(0, depth).join(' ') !== prefix) continue;
      const nextSan = tokens[depth];
      if (!nextMap.has(nextSan)) {
        nextMap.set(nextSan, { san: nextSan, eco, name });
      }
    }
    return Array.from(nextMap.values()).slice(0, 8);
  }

  function joinList(items) {
    if (items.length === 0) return '';
    if (items.length === 1) return items[0];
    return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
  }

  function netPawnsToLabel(pawns, swingInfo = null) {
    const absP = Math.abs(pawns);
    if (absP >= 7.5) return 'a queen';
    if (absP >= 4.4) return 'a rook';
    if (absP >= 2.5) return 'a piece';
    if (absP >= 1.6) {
      if (swingInfo?.capturedRook) return 'the exchange';
      if (swingInfo?.capturedMinor) return 'a piece for a pawn';
      return 'two pawns';
    }
    if (absP >= 0.85) return 'a pawn';
    return null;
  }

  function isCenterSquare(sq) {
    return sq === 'd4' || sq === 'e4' || sq === 'd5' || sq === 'e5' || sq === 'c4' || sq === 'f4' || sq === 'c5' || sq === 'f5';
  }

  /**
   * Generates concise, SEE-verified Coach commentary grounded in Stockfish's PV and Syzygy Tablebase truth.
   */
  function generateLocalCoachComment(ctx) {
    const {
      move,
      prevMove,
      classification,
      evalBefore,
      evalAfter,
      opening,
      phase,
      leftBook,
      tbBefore,
      tbAfter
    } = ctx;

    const clsKey = classification.key;
    const leftBookPrefix =
      leftBook && opening?.name && opening.name !== 'Starting Position'
        ? `Left ${opening.name} book. `
        : leftBook
          ? 'Left opening book. '
          : '';
    const oppLabel = move.color === 'w' ? 'Black' : 'White';
    const oppColor = move.color === 'w' ? 'b' : 'w';
    const pieceName = PIECE_NAMES[move.piece] || 'piece';
    const movedVal = PIECE_VALUES[move.piece] || 100;
    const capturedVal = move.captured ? (PIECE_VALUES[move.captured] || 100) : 0;
    const capturedPawns = capturedVal / 100;

    const gameBefore = new ChessGame(move.fenBefore);
    const gameAfter = new ChessGame(move.fenAfter);

    const bestLineObj = evalBefore?.pvLines?.[0] || null;
    const bestSan = evalBefore?.bestMoveSan || bestLineObj?.bestMoveSan || null;
    const bestUci = evalBefore?.bestMoveUci || bestLineObj?.bestMoveUci || null;
    const bestPvUci = bestLineObj?.pvUci?.slice(0, 6) || (bestUci ? [bestUci] : []);
    const bestPvSan = bestLineObj?.pvSan?.slice(0, 6) || (bestSan ? [bestSan] : []);

    const punishLineObj = evalAfter?.pvLines?.[0] || null;
    const punishSan = punishLineObj?.bestMoveSan || evalAfter?.bestMoveSan || null;
    const punishPvUci = punishLineObj?.pvUci?.slice(0, 6) || [];
    const punishPvSan = punishLineObj?.pvSan?.slice(0, 6) || [];

    let text = '';
    let followUpMode = 'best';
    let followUpStartFen = move.fenBefore;
    let followUpUci = bestPvUci;
    let followUpSan = bestPvSan;

    // 1. Immediate Checkmate
    if (move.isCheckmate) {
      return {
        headline: `${move.san} · Checkmate`,
        text: `Checkmate.`,
        followUpMode: 'none',
        followUpStartFen: move.fenAfter,
        followUpUci: [],
        followUpSan: [],
        source: 'local'
      };
    }

    // 2. Book Move
    if (clsKey === 'book') {
      return {
        headline: `${move.san} · Book`,
        text: opening?.name || 'Book move.',
        followUpMode: 'best',
        followUpStartFen: move.fenAfter,
        followUpUci: punishPvUci,
        followUpSan: punishPvSan,
        source: 'local'
      };
    }

    // 3. 7-Piece Syzygy Tablebase Exact Explanation (if endgame <= 7 pieces)
    if (tbBefore && Array.isArray(tbBefore.moves) && tbBefore.moves.length > 0) {
      const bestTb = tbBefore.moves[0];
      const playedTb = tbBefore.moves.find((m) => m.uci === move.uci);
      if (bestTb && playedTb && playedTb.moverScore < bestTb.moverScore) {
        const bestHint = bestTb.san && bestTb.san !== move.san ? ` ${bestTb.san} (${bestTb.badge}) was required.` : '';
        if (bestTb.moverScore >= 2 && playedTb.moverScore === 0) {
          text = `Tablebase: throws away a win into a theoretical draw.${bestHint}`;
        } else if (bestTb.moverScore >= 2 && playedTb.moverScore <= -2) {
          text = `Tablebase: blunders a forced win directly into a loss.${bestHint}`;
        } else if (bestTb.moverScore === 0 && playedTb.moverScore <= -2) {
          text = `Tablebase: turns a theoretical draw into a forced loss.${bestHint}`;
        } else {
          text = `Tablebase inaccuracy.${bestHint}`;
        }
        return {
          headline: `${move.san} · ${classification.label}`,
          text: `${leftBookPrefix}${text}`,
          followUpMode: 'best',
          followUpStartFen: move.fenBefore,
          followUpUci: bestTb.uci ? [bestTb.uci] : bestPvUci,
          followUpSan: bestTb.san ? [bestTb.san] : bestPvSan,
          source: 'tablebase'
        };
      }
    }

    // Helper: check if fork on `move.toSq` is genuinely safe (cannot simply be captured for profit)
    const oppSeeOnLanding = gameAfter.seeCaptureGain(move.toSq, oppColor);
    const isSafeLanding = oppSeeOnLanding <= Math.max(0, capturedVal);
    const forkTargets = isSafeLanding ? gameAfter.getForkedTargets(move.toSq, move.color) : [];
    const skewer = isSafeLanding ? gameAfter.getSkeweredTargets(move.toSq, move.color) : null;
    const discovered = gameAfter.getDiscoveredAttacks(move.from, move.to, move.color);

    // 4. Brilliant (!!)
    if (clsKey === 'brilliant') {
      const afterSwing = gameAfter.evaluatePvMaterialSwing(punishPvUci, move.color, 5);
      const mateForUsAfter =
        evalAfter?.mate !== null &&
        evalAfter?.mate !== undefined &&
        (move.color === 'w' ? evalAfter.mate > 0 : evalAfter.mate < 0);

      if (mateForUsAfter) {
        text = `Sacrifices the ${pieceName} on ${move.to} to force checkmate in ${Math.max(1, Math.abs(evalAfter.mate))}.`;
      } else if (afterSwing.label && afterSwing.netPawns >= 1.5) {
        text = `Sound ${pieceName} sacrifice on ${move.to} — wins ${afterSwing.label} down the line.`;
      } else {
        text = `Sound ${pieceName} sacrifice on ${move.to} for a decisive attack.`;
      }
      return {
        headline: `${move.san} · Brilliant!!`,
        text: `${leftBookPrefix}${text}`,
        followUpMode: 'best',
        followUpStartFen: move.fenAfter,
        followUpUci: punishPvUci,
        followUpSan: punishPvSan,
        source: 'local'
      };
    }

    // 5. Great (!)
    if (clsKey === 'great') {
      const mateForUsAfter =
        evalAfter?.mate !== null &&
        evalAfter?.mate !== undefined &&
        (move.color === 'w' ? evalAfter.mate > 0 : evalAfter.mate < 0);

      if (mateForUsAfter) {
        text = `Only move that forces checkmate in ${Math.max(1, Math.abs(evalAfter.mate))}.`;
      } else if (forkTargets.length >= 2) {
        text = `Finds the winning fork on ${oppLabel}'s ${joinList(forkTargets.slice(0, 2).map((t) => t.name))}.`;
      } else if (discovered.length > 0) {
        const d = discovered[0];
        text = `Unleashes a discovered ${d.isCheck ? 'check' : `attack on the ${d.targetName}`} with the ${d.slider.name}.`;
      } else if (skewer) {
        text = `Skewers ${oppLabel}'s ${skewer.front.name} and ${skewer.back.name}.`;
      } else if (classification.epBefore < 0.45) {
        text = `Only defense that holds the position.`;
      } else {
        text = `Only move that preserves the advantage.`;
      }
      return {
        headline: `${move.san} · Great!`,
        text: `${leftBookPrefix}${text}`,
        followUpMode: 'best',
        followUpStartFen: move.fenAfter,
        followUpUci: punishPvUci,
        followUpSan: punishPvSan,
        source: 'local'
      };
    }

    // 6. Errors: Inaccuracy, Mistake, Miss, Blunder
    if (['inaccuracy', 'mistake', 'miss', 'blunder'].includes(clsKey)) {
      const mateAgainstUs =
        evalAfter?.mate !== null &&
        evalAfter?.mate !== undefined &&
        (move.color === 'w' ? evalAfter.mate < 0 : evalAfter.mate > 0);
      const mateForUsBefore =
        evalBefore?.mate !== null &&
        evalBefore?.mate !== undefined &&
        (move.color === 'w' ? evalBefore.mate > 0 : evalBefore.mate < 0);

      const bestSwing = gameBefore.evaluatePvMaterialSwing(bestPvUci, move.color, 5);
      const rawPunishSwing = gameAfter.evaluatePvMaterialSwing(punishPvUci, oppColor, 5);
      // Subtract material we ALREADY captured on `move` so normal trades (Bxc6 bxc6, Qxd8 Rxd8)
      // are NEVER falsely called "loses a piece / queen"!
      const trueOppNetGainPawns = rawPunishSwing.netPawns - capturedPawns;
      const trueOppNetLabel = trueOppNetGainPawns >= 0.85 ? netPawnsToLabel(trueOppNetGainPawns, rawPunishSwing) : null;

      if (mateAgainstUs) {
        const mCount = Math.max(1, Math.abs(evalAfter.mate));
        text = `Allows forced checkmate in ${mCount}${punishSan ? ` (${punishSan})` : ''}.${bestSan && bestSan !== move.san ? ` ${bestSan} prevented mate.` : ''}`;
        followUpMode = 'punish';
        followUpStartFen = move.fenAfter;
        followUpUci = punishPvUci;
        followUpSan = punishPvSan;
      } else if (mateForUsBefore) {
        const mCount = Math.max(1, Math.abs(evalBefore.mate));
        text = `Missed forced checkmate in ${mCount}${bestSan ? ` starting with ${bestSan}` : ''}.`;
        followUpMode = 'best';
        followUpStartFen = move.fenBefore;
        followUpUci = bestPvUci;
        followUpSan = bestPvSan;
      } else {
        const isEqualOrBetterTrade = capturedVal >= movedVal - 50;
        const punishDestSq = punishPvUci[0] ? punishPvUci[0].slice(2, 4) : null;

        // Only consider a piece "dropped" if it was NOT an equal trade on `move.to`,
        // AND either opponent's top PV immediately captures it for >=150cp SEE profit (newly hung or left unaddressed)
        // OR the move newly exposed it to >=150cp SEE loss!
        const hangingBeforeMap = new Map(gameBefore.getHangingPieces(move.color).map((h) => [h.sq, h.netLoss]));
        const hangingAfter = gameAfter.getHangingPieces(move.color).filter((h) => {
          if (h.sq === move.to && isEqualOrBetterTrade) return false;
          const directLossAfterCapture = h.netLoss - (h.sq === move.to ? capturedVal : 0);
          if (punishDestSq === h.sq && directLossAfterCapture >= 150) return true;
          const prevLoss = hangingBeforeMap.get(h.sq) || 0;
          const netNewRisk = h.netLoss - (h.sq === move.to ? capturedVal : prevLoss);
          return netNewRisk >= 150 && trueOppNetGainPawns >= 1.2;
        });

        let punishForkTargets = [];
        let punishSkewer = null;
        let punishDiscovered = [];
        if (punishPvUci[0]) {
          const simPunish = gameAfter.clone();
          const pm = simPunish.move(punishPvUci[0]);
          if (pm) {
            const safePunish = simPunish.seeCaptureGain(pm.toSq, move.color) <= (pm.captured ? PIECE_VALUES[pm.captured] : 0);
            if (safePunish) {
              punishForkTargets = simPunish.getForkedTargets(pm.toSq, oppColor);
              punishSkewer = simPunish.getSkeweredTargets(pm.toSq, oppColor);
            }
            punishDiscovered = simPunish.getDiscoveredAttacks(pm.from, pm.to, oppColor);
          }
        }

        let bestMoveObj = null;
        let bestForkTargets = [];
        let bestSkewer = null;
        let bestDiscovered = [];
        if (bestUci) {
          const testBest = gameBefore.clone();
          bestMoveObj = testBest.move(bestUci);
          if (bestMoveObj) {
            const safeBest = testBest.seeCaptureGain(bestMoveObj.toSq, oppColor) <= (bestMoveObj.captured ? PIECE_VALUES[bestMoveObj.captured] : 0);
            if (safeBest) {
              bestForkTargets = testBest.getForkedTargets(bestMoveObj.toSq, move.color);
              bestSkewer = testBest.getSkeweredTargets(bestMoveObj.toSq, move.color);
            }
            bestDiscovered = testBest.getDiscoveredAttacks(bestMoveObj.from, bestMoveObj.to, move.color);
          }
        }

        if (clsKey === 'miss' && bestMoveObj) {
          if (bestForkTargets.length >= 2) {
            text = `Missed ${bestSan}, forking ${oppLabel}'s ${joinList(bestForkTargets.slice(0, 2).map((t) => t.name))}.`;
          } else if (bestDiscovered.length > 0) {
            text = `Missed ${bestSan}, unleashing a discovered attack on ${oppLabel}'s ${bestDiscovered[0].targetName}.`;
          } else if (bestSkewer) {
            text = `Missed ${bestSan}, skewering ${oppLabel}'s ${bestSkewer.front.name} and ${bestSkewer.back.name}.`;
          } else if (bestSwing.label && bestSwing.netPawns >= 1.5) {
            text = `Missed winning ${bestSwing.label} with ${bestSan}.`;
          } else {
            text = `Missed the strongest continuation: ${bestSan}.`;
          }
        } else if (hangingAfter.length > 0 && clsKey !== 'inaccuracy') {
          const hung = hangingAfter[0];
          text =
            hung.sq === move.to
              ? `Hangs the ${hung.name} on ${hung.sq}${punishSan ? ` to ${punishSan}` : ''}.${bestSan && bestSan !== move.san ? ` ${bestSan} was best.` : ''}`
              : `Leaves the ${hung.name} on ${hung.sq} undefended${punishSan ? ` (${punishSan})` : ''}.${bestSan && bestSan !== move.san ? ` ${bestSan} was best.` : ''}`;
          followUpMode = 'punish';
          followUpStartFen = move.fenAfter;
          followUpUci = punishPvUci;
          followUpSan = punishPvSan;
        } else if (punishForkTargets.length >= 2 && trueOppNetGainPawns >= 1.2 && clsKey !== 'inaccuracy') {
          text = `Allows ${punishSan}, forking your ${joinList(punishForkTargets.slice(0, 2).map((t) => t.name))}.${bestSan && bestSan !== move.san ? ` ${bestSan} avoided it.` : ''}`;
          followUpMode = 'punish';
          followUpStartFen = move.fenAfter;
          followUpUci = punishPvUci;
          followUpSan = punishPvSan;
        } else if (punishDiscovered.length > 0 && trueOppNetGainPawns >= 1.2 && clsKey !== 'inaccuracy') {
          text = `Allows ${punishSan} with a discovered attack on your ${punishDiscovered[0].targetName}.${bestSan && bestSan !== move.san ? ` ${bestSan} was best.` : ''}`;
          followUpMode = 'punish';
          followUpStartFen = move.fenAfter;
          followUpUci = punishPvUci;
          followUpSan = punishPvSan;
        } else if (punishSkewer && trueOppNetGainPawns >= 1.2 && clsKey !== 'inaccuracy') {
          text = `Allows ${punishSan}, skewering your ${punishSkewer.front.name} and ${punishSkewer.back.name}.${bestSan && bestSan !== move.san ? ` ${bestSan} was safer.` : ''}`;
          followUpMode = 'punish';
          followUpStartFen = move.fenAfter;
          followUpUci = punishPvUci;
          followUpSan = punishPvSan;
        } else if (trueOppNetLabel && trueOppNetGainPawns >= 1.5 && clsKey !== 'inaccuracy') {
          text = `Loses ${trueOppNetLabel}${punishSan ? ` after ${punishSan}` : ''}.${bestSan && bestSan !== move.san ? ` ${bestSan} was best.` : ''}`;
          followUpMode = 'punish';
          followUpStartFen = move.fenAfter;
          followUpUci = punishPvUci;
          followUpSan = punishPvSan;
        } else if (bestSwing.label && bestSwing.netPawns - (capturedPawns - rawPunishSwing.netPawns) >= 1.6 && bestSan && bestSan !== move.san) {
          text = `Overlooked ${bestSan}, which wins ${bestSwing.label}.`;
        } else if (bestSan && bestSan !== move.san) {
          text =
            clsKey === 'inaccuracy'
              ? `${bestSan} was more accurate${punishSan ? ` (allows ${punishSan})` : ''}.`
              : `${bestSan} was best${punishSan ? `; this allows ${punishSan}` : ''}.`;
        } else {
          text = `Concedes the initiative${punishSan ? ` to ${punishSan}` : ''}.`;
        }
      }

      return {
        headline: `${move.san} · ${classification.label}`,
        text: `${leftBookPrefix}${text}`,
        followUpMode,
        followUpStartFen,
        followUpUci,
        followUpSan,
        source: 'local'
      };
    }

    // 7. Best, Excellent, Good
    const oppPinsBefore = new Set(gameBefore.getPinnedPieces(oppColor).map((p) => p.sq));
    const newlyPinnedOpp = isSafeLanding
      ? gameAfter.getPinnedPieces(oppColor).filter((p) => !oppPinsBefore.has(p.sq))
      : [];
    const passedBefore = new Set(gameBefore.getPassedPawns(move.color).map((p) => p.sq));
    const pushedPassed =
      move.piece === 'p' &&
      gameAfter.getPassedPawns(move.color).some((p) => p.sq === move.to && (p.rank >= 5 || !passedBefore.has(move.from)));

    if (tbAfter && (tbAfter.stmScore <= -2 || tbAfter.stmScore === 0) && clsKey === 'best') {
      text = tbAfter.stmScore <= -2 ? `Tablebase best move (${tbAfter.headline}).` : `Holds the tablebase draw.`;
    } else if (forkTargets.length >= 2) {
      text = `Forks ${oppLabel}'s ${joinList(forkTargets.slice(0, 2).map((t) => t.name))}.`;
    } else if (discovered.length > 0) {
      const d = discovered[0];
      text = `Discovered ${d.isCheck ? 'check' : `attack on ${oppLabel}'s ${d.targetName}`} with the ${d.slider.name}.`;
    } else if (skewer) {
      text = `Skewers ${oppLabel}'s ${skewer.front.name} and ${skewer.back.name}.`;
    } else if (newlyPinnedOpp.length > 0) {
      const pin = newlyPinnedOpp[0];
      text = `Pins ${oppLabel}'s ${pin.name} on ${pin.sq} to the ${pin.pinnedToName}.`;
    } else if (move.isCastle) {
      text = `Castles the king to safety and activates the rook.`;
    } else if (move.promotion) {
      text = `Promotes to a ${PIECE_NAMES[move.promotion]}.`;
    } else if (pushedPassed) {
      text = `Advances the passed pawn to ${move.to}.`;
    } else if (move.captured) {
      const capName = PIECE_NAMES[move.captured] || 'piece';
      if (capturedVal > movedVal && oppSeeOnLanding === 0) {
        text = `Wins ${oppLabel}'s ${capName}.`;
      } else if (prevMove && prevMove.to === move.to && prevMove.captured) {
        text = `Recaptures on ${move.to}.`;
      } else {
        text = clsKey === 'best' ? `Captures the ${capName} on ${move.to}.` : `Trades on ${move.to}.`;
      }
    } else if (
      ['n', 'b'].includes(move.piece) &&
      ((move.color === 'w' && move.from.endsWith('1')) || (move.color === 'b' && move.from.endsWith('8')))
    ) {
      text = `Develops the ${pieceName} to ${move.to}.`;
    } else if (move.piece === 'p' && isCenterSquare(move.to) && move.ply <= 16) {
      text = `Claims central space on ${move.to}.`;
    } else if (clsKey === 'best') {
      text = `Best engine move.`;
    } else if (clsKey === 'excellent') {
      text = bestSan && bestSan !== move.san ? `Strong move (${bestSan} was slightly sharper).` : `Strong positional move.`;
    } else {
      text = bestSan && bestSan !== move.san ? `Playable, though ${bestSan} was stronger.` : `Solid move.`;
      if (bestSan && bestSan !== move.san) {
        followUpStartFen = move.fenBefore;
        followUpUci = bestPvUci;
        followUpSan = bestPvSan;
      }
    }

    if (clsKey === 'best' || (clsKey === 'excellent' && (!bestSan || bestSan === move.san))) {
      followUpStartFen = move.fenAfter;
      followUpUci = punishPvUci.slice(0, 5);
      followUpSan = punishPvSan.slice(0, 5);
    }

    return {
      headline: `${move.san} · ${classification.label}`,
      text: `${leftBookPrefix}${text}`,
      followUpMode: 'best',
      followUpStartFen,
      followUpUci,
      followUpSan,
      source: 'local'
    };
  }

  function generateOverviewCoachSummary(summary, parsedGame, players = {}) {
    if (!summary || !parsedGame) return 'Ready to review.';
    const headers = parsedGame.headers || {};
    const wName = players.white?.username || headers.White || 'White';
    const bName = players.black?.username || headers.Black || 'Black';
    const res = parsedGame.result;

    const parts = [];
    parts.push(`${wName} ${summary.accuracy.w.toFixed(1)}% vs ${bName} ${summary.accuracy.b.toFixed(1)}%.`);

    if (summary.turningPoint) {
      const tp = summary.turningPoint;
      const side = tp.color === 'w' ? wName : bName;
      parts.push(`Key swing: move ${tp.moveNumber} (${tp.san}) by ${side}.`);
    } else {
      const wPct = summary.percentile?.w;
      const bPct = summary.percentile?.b;
      const topSide = res === '0-1' ? { n: bName, p: bPct } : { n: wName, p: wPct };
      if (topSide.p && topSide.p.percentile >= 70) {
        parts.push(`${topSide.n}: ${topSide.p.label} for this rating.`);
      }
    }
    return parts.join(' ');
  }

  return {
    OPENING_BOOK,
    lookupOpening,
    getBookContinuations,
    generateLocalCoachComment,
    generateOverviewCoachSummary
  };
});
