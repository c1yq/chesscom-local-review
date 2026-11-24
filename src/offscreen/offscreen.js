/**
 * MV3 Offscreen Document — Hybrid Stockfish 19 Lite NNUE + WebGPU Spectator Evaluator.
 * Streams instant GPU neural WDL previews followed by progressive Stockfish CPU depths
 * (supporting fixed depths 12..30 AND Unlimited `∞` continuous depth).
 */
(function () {
  const { StockfishUciWorker, checkTerminalPosition, isUnlimitedDepthOption, UNLIMITED_DEPTH_CAP } =
    window.EnginePoolModule;
  const LocalFallbackEngine = window.LocalFallbackEngine;
  const GpuChessEngine = window.GpuEngineModule?.GpuChessEngine || null;

  const STOCKFISH_PATH =
    typeof chrome !== 'undefined' && chrome.runtime?.getURL
      ? chrome.runtime.getURL('src/review/lib/stockfish-19-lite-single.js')
      : '../review/lib/stockfish-19-lite-single.js';
  const GPU_WEIGHTS_PATH =
    typeof chrome !== 'undefined' && chrome.runtime?.getURL
      ? chrome.runtime.getURL('src/review/lib/gpu-nnue-weights.json')
      : '../review/lib/gpu-nnue-weights.json';

  const MAX_CACHE_ENTRIES = 200;
  const evalCache = new Map();

  let worker = null;
  let gpuEngine = GpuChessEngine ? new GpuChessEngine({ weightsPath: GPU_WEIGHTS_PATH, enabled: true }) : null;
  let useFallback = false;
  let activeSeq = 0;

  if (gpuEngine) {
    gpuEngine.init().catch(() => {});
  }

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

  async function ensureEngines(enableGpu = true) {
    let gpuPromise = Promise.resolve(false);
    if (gpuEngine) {
      gpuEngine.setEnabled(enableGpu);
      if (enableGpu) {
        gpuPromise = gpuEngine.init().catch(() => false);
      }
    }
    if (worker || useFallback) {
      await gpuPromise;
      return;
    }
    try {
      const w = new StockfishUciWorker(STOCKFISH_PATH);
      await Promise.all([w.init(), gpuPromise]);
      worker = w;
    } catch {
      useFallback = true;
      await gpuPromise;
    }
  }

  function emitResult(payload) {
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
    const targetDepth = unlimited ? UNLIMITED_DEPTH_CAP : (parseInt(msg.depth, 10) || 18);
    const useGpu = msg.useGpu !== false;
    if (!fen || typeof tabId !== 'number') return;

    const seq = ++activeSeq;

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
        targetDepth: unlimited ? 'infinite' : targetDepth,
        bestMoveUci: null,
        bestMoveSan: null,
        gpuActive: Boolean(useGpu && gpuEngine?.gpuHardwareActive),
        done: true
      });
      return;
    }

    const cached = cacheGet(fen);
    if (cached) {
      const satisfiesTarget = !unlimited && cached.depth >= targetDepth;
      emitResult({
        tabId,
        requestId,
        fen,
        cp: cached.cp,
        mate: cached.mate,
        wdl: cached.wdl,
        depth: cached.depth,
        targetDepth: unlimited ? 'infinite' : targetDepth,
        bestMoveUci: cached.bestMoveUci || null,
        bestMoveSan: cached.bestMoveSan,
        gpuActive: Boolean(useGpu && gpuEngine?.gpuHardwareActive),
        done: satisfiesTarget
      });
      if (satisfiesTarget) return;
    }

    await ensureEngines(useGpu);
    if (seq !== activeSeq) return;

    // Instant <5ms GPU neural WDL + 2-ply subtree best-move fill while Stockfish CPU spins up on uncached FENs
    if (!cached && useGpu && gpuEngine) {
      Promise.all([
        gpuEngine.evaluateSingle(fen).catch(() => null),
        gpuEngine.gpuHardwareActive && typeof gpuEngine.evaluateSubtrees === 'function'
          ? gpuEngine.evaluateSubtrees([fen], { maxRepliesPerMove: 24 }).catch(() => null)
          : Promise.resolve(null)
      ]).then(([gRes]) => {
        const sub = gpuEngine.subtreeCache?.get(fen) || null;
        if ((!gRes && !sub) || seq !== activeSeq) return;
        emitResult({
          tabId,
          requestId,
          fen,
          cp: gRes?.cpApprox ?? 0,
          mate: null,
          wdl: gRes?.wdl ?? null,
          depth: 0,
          targetDepth: unlimited ? 'infinite' : targetDepth,
          bestMoveUci: sub?.bestMoveUci || null,
          bestMoveSan: null,
          gpuActive: Boolean(gpuEngine?.gpuHardwareActive),
          done: false
        });
      }).catch(() => {});
    }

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
        depth: fb.depth,
        targetDepth: unlimited ? 'infinite' : targetDepth,
        bestMoveUci: fb.bestMoveUci || null,
        bestMoveSan: fb.bestMoveSan,
        gpuActive: false,
        done: true
      });
      return;
    }

    const maxTimeMs = unlimited ? 300000 : Math.max(4500, targetDepth * 650);
    const res = await worker.analyze(fen, {
      depth: unlimited ? 'infinite' : targetDepth,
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
          depth: partial.depth,
          targetDepth: unlimited ? 'infinite' : targetDepth,
          bestMoveUci: partial.bestMoveUci || null,
          bestMoveSan: partial.bestMoveSan,
          gpuActive: Boolean(useGpu && gpuEngine?.gpuHardwareActive),
          done: false
        });
      }
    });

    if (!res || seq !== activeSeq) return;
    if (res.depth >= 12) {
      const prev = cacheGet(fen);
      if (!prev || res.depth >= prev.depth) {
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
      depth: res.depth,
      targetDepth: unlimited ? 'infinite' : targetDepth,
      bestMoveUci: res.bestMoveUci || null,
      bestMoveSan: res.bestMoveSan,
      gpuActive: Boolean(useGpu && gpuEngine?.gpuHardwareActive),
      done: true
    });
  }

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
})();
