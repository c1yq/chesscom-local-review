/**
 * MV3 Offscreen Document — Local Stockfish 19 Lite NNUE Spectator Evaluator.
 * Streams progressive Stockfish CPU depths (fixed depths 12..26 and Unlimited `∞`)
 * with immediate search cancellation when the spectated position changes.
 */
(function () {
  const {
    StockfishUciWorker,
    checkTerminalPosition,
    isUnlimitedDepthOption,
    movesToPlies,
    UNLIMITED_DEPTH_CAP
  } = window.EnginePoolModule;
  const LocalFallbackEngine = window.LocalFallbackEngine;

  const STOCKFISH_PATH =
    typeof chrome !== 'undefined' && chrome.runtime?.getURL
      ? chrome.runtime.getURL('src/review/lib/stockfish-19-lite-single.js')
      : '../review/lib/stockfish-19-lite-single.js';

  const MAX_CACHE_ENTRIES = 200;
  const evalCache = new Map();

  let worker = null;
  let initPromise = null;
  let useFallback = false;
  let activeSeq = 0;
  let directEmitCallback = null;

  function cacheGet(fen) {
    if (!evalCache.has(fen)) return null;
    const val = evalCache.get(fen);
    evalCache.delete(fen);
    evalCache.set(fen, val);
    return val;
  }

  function cacheSet(fen, val) {
    if (evalCache.has(fen)) evalCache.delete(fen);
    evalCache.set(fen, val);
    if (evalCache.size > MAX_CACHE_ENTRIES) {
      const oldestKey = evalCache.keys().next().value;
      evalCache.delete(oldestKey);
    }
  }

  async function ensureEngine() {
    if (worker || useFallback) return;
    if (!initPromise) {
      initPromise = (async () => {
        try {
          const w = new StockfishUciWorker(STOCKFISH_PATH, { hashMb: 64 });
          await w.init();
          worker = w;
        } catch {
          useFallback = true;
        } finally {
          initPromise = null;
        }
      })();
    }
    await initPromise;
  }

  function emitResult(payload) {
    if (typeof directEmitCallback === 'function') {
      try {
        directEmitCallback(payload);
      } catch {}
      return;
    }
    try {
      chrome.runtime.sendMessage({
        type: 'OFFSCREEN_EVAL_RESULT',
        ...payload
      }).catch(() => {});
    } catch {}
  }

  async function handleEvalFen(msg) {
    const { fen, tabId, requestId } = msg;
    const unlimited = isUnlimitedDepthOption(msg.depth);
    const targetMoves = unlimited ? 40 : Math.max(1, Math.min(40, parseInt(msg.depth, 10) || 18));
    const targetPlies = unlimited ? UNLIMITED_DEPTH_CAP : movesToPlies(targetMoves);
    if (!fen || typeof tabId !== 'number') return;

    const seq = ++activeSeq;
    if (worker && worker.busy) {
      worker.stop();
    }

    const terminal = checkTerminalPosition(fen);
    if (terminal) {
      emitResult({
        tabId,
        requestId,
        fen,
        cp: terminal.cp,
        mate: terminal.mate,
        wdl: terminal.wdl,
        depth: 0,
        plyDepth: 0,
        targetDepth: unlimited ? 'infinite' : targetMoves,
        bestMoveUci: null,
        bestMoveSan: null,
        done: true
      });
      return;
    }

    const cached = cacheGet(fen);
    if (cached) {
      const satisfiesTarget = !unlimited && cached.depth >= targetMoves;
      emitResult({
        tabId,
        requestId,
        fen,
        cp: cached.cp,
        mate: cached.mate,
        wdl: cached.wdl,
        depth: cached.depth,
        plyDepth: cached.plyDepth || cached.depth * 2,
        targetDepth: unlimited ? 'infinite' : targetMoves,
        bestMoveUci: cached.bestMoveUci || null,
        bestMoveSan: cached.bestMoveSan,
        pvUci: cached.pvLines?.[0]?.pvUci?.slice(0, 10) || null,
        done: satisfiesTarget
      });
      if (satisfiesTarget) return;
    }

    await ensureEngine();
    if (seq !== activeSeq) return;

    if (useFallback) {
      const fb = LocalFallbackEngine.analyzePosition(fen, { depth: 4, multiPv: 1, maxTimeMs: 350 });
      if (seq !== activeSeq) return;
      emitResult({
        tabId,
        requestId,
        fen,
        cp: fb.cp,
        mate: fb.mate,
        wdl: null,
        depth: Math.max(1, Math.floor(fb.depth / 2)),
        plyDepth: fb.depth,
        targetDepth: unlimited ? 'infinite' : targetMoves,
        bestMoveUci: fb.bestMoveUci || null,
        bestMoveSan: fb.bestMoveSan,
        done: true
      });
      return;
    }

    const maxTimeMs = unlimited ? 300000 : Math.max(12000, targetPlies * 1200);
    const res = await worker.analyze(fen, {
      depth: unlimited ? 'infinite' : targetMoves,
      depthUnit: 'moves',
      unlimited,
      multiPv: 1,
      maxTimeMs,
      isCancelled: () => seq !== activeSeq,
      onProgress: (partial) => {
        if (seq !== activeSeq) return;
        emitResult({
          tabId,
          requestId,
          fen,
          cp: partial.cp,
          mate: partial.mate,
          wdl: partial.wdl,
          depth: partial.moveDepth,
          plyDepth: partial.plyDepth,
          targetDepth: unlimited ? 'infinite' : targetMoves,
          bestMoveUci: partial.bestMoveUci || null,
          bestMoveSan: partial.bestMoveSan,
          pvUci: partial.pvLines?.[0]?.pvUci?.slice(0, 10) || null,
          done: false
        });
      }
    });

    if (!res || res.aborted || seq !== activeSeq) return;
    if ((res.plyDepth || 0) >= 12) {
      const prev = cacheGet(fen);
      if (!prev || (res.plyDepth || 0) >= (prev.plyDepth || 0)) {
        cacheSet(fen, res);
      }
    }
    emitResult({
      tabId,
      requestId,
      fen,
      cp: res.cp,
      mate: res.mate,
      wdl: res.wdl,
      depth: res.moveDepth,
      plyDepth: res.plyDepth,
      targetDepth: unlimited ? 'infinite' : targetMoves,
      bestMoveUci: res.bestMoveUci || null,
      bestMoveSan: res.bestMoveSan,
      pvUci: res.pvLines?.[0]?.pvUci?.slice(0, 10) || null,
      done: true
    });
  }

  globalThis.__CLGR_LOCAL_SPECTATOR_ENGINE__ = {
    evalFen(msg) {
      return handleEvalFen(msg);
    },
    stopEval() {
      activeSeq++;
      if (worker) worker.stop();
    },
    setEmitCallback(fn) {
      directEmitCallback = typeof fn === 'function' ? fn : null;
    }
  };

  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message !== 'object') return false;

      if (message.type === 'OFFSCREEN_PING') {
        sendResponse({ ok: true, ready: true });
        return false;
      }

      if (message.type === 'OFFSCREEN_EVAL_FEN') {
        handleEvalFen(message);
        sendResponse({ ok: true });
        return false;
      }

      if (message.type === 'OFFSCREEN_STOP_EVAL') {
        activeSeq++;
        if (worker) worker.stop();
        sendResponse({ ok: true });
        return false;
      }

      return false;
    });
  }
})();
