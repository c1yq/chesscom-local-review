/**
 * Hybrid CPU + WebGPU Engine Pool (`Stockfish 19 Lite NNUE WASM` + `GpuChessEngine`).
 * - Spawns parallel local Stockfish 19 Lite WASM Web Workers across CPU threads.
 * - Pairs CPU alpha-beta search with WebGPU WGSL neural WDL & complexity evaluation (`GpuChessEngine`)
 *   for instant batch pre-scans, adaptive depth allocation, and calibrated WDL blending.
 * - Supports exact same-root `searchmoves` evaluation (`analyzeRootMovesBatch`) and Unlimited (`∞`) live depth.
 *
 * All returned scores (`cp`, `mate`, `wdl`) are normalized to White's perspective:
 *   +cp / +mate = White advantage
 *   -cp / -mate = Black advantage
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    const ChessCore = require('./chess.js');
    const LocalFallbackEngine = require('./engine-worker.js');
    let GpuMod = null;
    try {
      GpuMod = require('./gpu-engine.js');
    } catch {}
    module.exports = factory(ChessCore, LocalFallbackEngine, GpuMod);
  } else {
    root.EnginePoolModule = factory(root.ChessCore, root.LocalFallbackEngine, root.GpuEngineModule || null);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (ChessCore, LocalFallbackEngine, GpuEngineModule) {
  const { ChessGame } = ChessCore;

  const UNLIMITED_DEPTH_CAP = 60;
  const UNLIMITED_MAX_TIME_MS = 300000; // 5 min per single static position, cancelled immediately on move change

  function isUnlimitedDepthOption(depthVal) {
    return depthVal === 'infinite' || depthVal === 'unlimited' || depthVal === 0 || depthVal === '0' || depthVal >= 60;
  }

  /**
   * Parses a Stockfish UCI `info` line into structured fields.
   * @param {string} line
   * @returns {object|null}
   */
  function parseUciInfoLine(line) {
    if (typeof line !== 'string' || !line.startsWith('info ')) return null;
    if (!line.includes(' score ')) return null;
    if (line.includes(' lowerbound') || line.includes(' upperbound')) return null;

    const depthMatch = line.match(/\bdepth\s+(\d+)/);
    const multipvMatch = line.match(/\bmultipv\s+(\d+)/);
    const cpMatch = line.match(/\bscore\s+cp\s+(-?\d+)/);
    const mateMatch = line.match(/\bscore\s+mate\s+(-?\d+)/);
    const wdlMatch = line.match(/\bwdl\s+(\d+)\s+(\d+)\s+(\d+)/);
    const pvMatch = line.match(/\bpv\s+(.+)$/);

    if (!cpMatch && !mateMatch) return null;

    return {
      depth: depthMatch ? parseInt(depthMatch[1], 10) : 1,
      multipv: multipvMatch ? parseInt(multipvMatch[1], 10) : 1,
      rawCp: cpMatch ? parseInt(cpMatch[1], 10) : null,
      rawMate: mateMatch ? parseInt(mateMatch[1], 10) : null,
      rawWdl: wdlMatch
        ? [
            parseInt(wdlMatch[1], 10),
            parseInt(wdlMatch[2], 10),
            parseInt(wdlMatch[3], 10)
          ]
        : null,
      pvUci: pvMatch ? pvMatch[1].trim().split(/\s+/) : []
    };
  }

  /**
   * Normalizes UCI engine scores & NNUE WDL from side-to-move perspective into White's perspective.
   */
  function normalizeScoreToWhite(rawCp, rawMate, sideToMove, rawWdl = null) {
    const sign = sideToMove === 'b' ? -1 : 1;
    const mate = rawMate !== null && rawMate !== undefined ? rawMate * sign : null;
    let cp;
    let wdl = null;
    if (mate !== null) {
      cp = mate > 0 ? 10000 - Math.min(Math.abs(mate), 50) * 10 : -10000 + Math.min(Math.abs(mate), 50) * 10;
      wdl = mate > 0 ? [1000, 0, 0] : [0, 0, 1000];
    } else {
      cp = (rawCp || 0) * sign;
      if (Array.isArray(rawWdl) && rawWdl.length === 3) {
        wdl = sideToMove === 'b' ? [rawWdl[2], rawWdl[1], rawWdl[0]] : [rawWdl[0], rawWdl[1], rawWdl[2]];
      }
    }
    return { cp, mate, wdl };
  }

  /**
   * Handles terminal positions (checkmate / stalemate) without needing engine search.
   */
  function checkTerminalPosition(fen) {
    const game = new ChessGame(fen);
    const legal = game.legalMoves();
    if (legal.length > 0) return null;

    const inCheck = game.inCheck(game.turn);
    if (!inCheck) {
      return {
        engine: 'terminal',
        depth: 0,
        cp: 0,
        mate: null,
        wdl: [0, 1000, 0],
        bestMoveUci: null,
        bestMoveSan: null,
        pvLines: []
      };
    }

    const whiteWins = game.turn === 'b';
    return {
      engine: 'terminal',
      depth: 0,
      cp: whiteWins ? 10000 : -10000,
      mate: whiteWins ? 0 : -0,
      wdl: whiteWins ? [1000, 0, 0] : [0, 0, 1000],
      bestMoveUci: null,
      bestMoveSan: null,
      pvLines: []
    };
  }

  class StockfishUciWorker {
    constructor(scriptPath) {
      this.scriptPath = scriptPath;
      this.worker = null;
      this.ready = false;
      this.busy = false;
      this.currentJob = null;
      this.configuredMultiPv = 0;
      this.engineName = 'Stockfish 19 Lite';
      this._ignoringUntilBestmove = 0;
      this._waitReadyResolvers = [];
    }

    async init() {
      if (this.ready) return;
      return new Promise((resolve, reject) => {
        try {
          this.worker = new Worker(this.scriptPath);
        } catch (err) {
          reject(err);
          return;
        }

        const timeout = setTimeout(() => {
          reject(new Error('Stockfish WASM worker initialization timed out.'));
        }, 10000);

        this.worker.onerror = (err) => {
          clearTimeout(timeout);
          reject(err instanceof Error ? err : new Error(err?.message || 'Worker error'));
        };

        this.worker.onmessage = (e) => {
          const line = typeof e.data === 'string' ? e.data : '';
          if (!this.ready) {
            if (line.startsWith('id name ')) {
              this.engineName = line.slice(8).trim();
            } else if (line === 'uciok') {
              this.worker.postMessage('setoption name Hash value 32');
              this.worker.postMessage('setoption name UCI_ShowWDL value true');
              this.worker.postMessage('isready');
            } else if (line === 'readyok') {
              clearTimeout(timeout);
              this.ready = true;
              resolve();
            }
            return;
          }
          if (line === 'readyok') {
            const resolvers = this._waitReadyResolvers.splice(0);
            for (const fn of resolvers) fn();
            return;
          }
          this._handleLine(line);
        };

        this.worker.postMessage('uci');
      });
    }

    _syncReady() {
      if (!this.worker || !this.ready) return Promise.resolve();
      return new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(finish, 1200);
        this._waitReadyResolvers.push(finish);
        try {
          this.worker.postMessage('isready');
        } catch {
          finish();
        }
      });
    }

    _handleLine(line) {
      if (this._ignoringUntilBestmove > 0) {
        if (line.startsWith('bestmove ')) {
          this._ignoringUntilBestmove = Math.max(0, this._ignoringUntilBestmove - 1);
        }
        return;
      }

      const job = this.currentJob;
      if (!job) return;

      if (line.startsWith('info ')) {
        const parsed = parseUciInfoLine(line);
        if (!parsed) return;
        const { cp, mate, wdl } = normalizeScoreToWhite(
          parsed.rawCp,
          parsed.rawMate,
          job.sideToMove,
          parsed.rawWdl
        );
        job.maxDepth = Math.max(job.maxDepth, parsed.depth);
        const sanLine = job.game.uciLineToSan(parsed.pvUci.slice(0, 10));
        job.pvMap.set(parsed.multipv, {
          multipv: parsed.multipv,
          depth: parsed.depth,
          cp,
          mate,
          wdl,
          pvUci: parsed.pvUci,
          pvSan: sanLine,
          bestMoveUci: parsed.pvUci[0] || null,
          bestMoveSan: sanLine[0] || parsed.pvUci[0] || null
        });

        if (job.onProgress && parsed.depth >= 4) {
          const now = Date.now();
          const expectedPv = Math.min(job.multiPv, Math.max(1, job.pvMap.size));
          const shouldEmit =
            (parsed.multipv === expectedPv && parsed.depth > job.lastEmittedDepth && now - job.lastEmitAt >= 50) ||
            (parsed.multipv === 1 && parsed.depth >= job.lastEmittedDepth + 1 && now - job.lastEmitAt >= 90);
          if (shouldEmit) {
            job.lastEmitAt = now;
            job.lastEmittedDepth = parsed.depth;
            job.onProgress(this._buildResult(job));
          }
        }
      } else if (line.startsWith('bestmove ')) {
        const parts = line.trim().split(/\s+/);
        const bm = parts[1] && parts[1] !== '(none)' ? parts[1] : null;
        this._finishJob(bm);
      }
    }

    _buildResult(job) {
      const pvLines = Array.from(job.pvMap.values())
        .sort((a, b) => a.multipv - b.multipv);
      const top = pvLines[0] || null;
      return {
        engine: 'stockfish-19-wasm',
        depth: job.maxDepth || job.targetDepth,
        unlimited: job.unlimited,
        cp: top ? top.cp : 0,
        mate: top ? top.mate : null,
        wdl: top ? top.wdl || null : null,
        bestMoveUci: top ? top.bestMoveUci : null,
        bestMoveSan: top ? top.bestMoveSan : null,
        pvLines
      };
    }

    _finishJob(bestMoveFromCmd) {
      const job = this.currentJob;
      if (!job) return;
      clearTimeout(job.timer);
      this.currentJob = null;
      this.busy = false;

      const res = this._buildResult(job);
      if (!res.bestMoveUci && bestMoveFromCmd) {
        res.bestMoveUci = bestMoveFromCmd;
        const san = job.game.uciLineToSan([bestMoveFromCmd]);
        res.bestMoveSan = san[0] || bestMoveFromCmd;
      }
      job.resolve(res);
    }

    async analyze(fen, options = {}) {
      const terminal = checkTerminalPosition(fen);
      if (terminal) return terminal;

      await this.init();
      const unlimited = isUnlimitedDepthOption(options.depth) || options.unlimited === true;
      const targetDepth = unlimited ? UNLIMITED_DEPTH_CAP : (parseInt(options.depth, 10) || 16);
      const searchMoves = Array.isArray(options.searchMoves) && options.searchMoves.length > 0
        ? options.searchMoves
        : null;
      const multiPv = searchMoves ? 1 : (options.multiPv || 3);
      const maxTimeMs = unlimited
        ? (options.maxTimeMs && options.maxTimeMs > 15000 ? options.maxTimeMs : UNLIMITED_MAX_TIME_MS)
        : (options.maxTimeMs || 6500);

      if (this.busy && this.currentJob) {
        const prevJob = this.currentJob;
        clearTimeout(prevJob.timer);
        this.currentJob = null;
        this.busy = false;
        this._ignoringUntilBestmove++;
        this.worker.postMessage('stop');
        prevJob.resolve(this._buildResult(prevJob));
        await this._syncReady();
      }

      if (options.isCancelled && options.isCancelled()) {
        return null;
      }

      const game = new ChessGame(fen);

      return new Promise((resolve) => {
        this.busy = true;
        const job = {
          fen,
          game,
          sideToMove: game.turn,
          targetDepth,
          unlimited,
          multiPv,
          maxDepth: 0,
          lastEmitAt: 0,
          lastEmittedDepth: 0,
          pvMap: new Map(),
          onProgress: options.onProgress || null,
          resolve,
          timer: null
        };
        this.currentJob = job;

        if (this.configuredMultiPv !== multiPv) {
          this.configuredMultiPv = multiPv;
          this.worker.postMessage(`setoption name MultiPV value ${multiPv}`);
        }
        this.worker.postMessage(`position fen ${fen}`);
        const goCmd = searchMoves
          ? `go depth ${targetDepth} searchmoves ${searchMoves.join(' ')}`
          : `go depth ${targetDepth}`;
        this.worker.postMessage(goCmd);

        job.timer = setTimeout(() => {
          if (this.currentJob === job) {
            this.worker.postMessage('stop');
            setTimeout(() => {
              if (this.currentJob === job) {
                this._finishJob(null);
              }
            }, 350);
          }
        }, maxTimeMs);
      });
    }

    stop() {
      if (this.worker && this.busy && this.currentJob) {
        const prevJob = this.currentJob;
        clearTimeout(prevJob.timer);
        this.currentJob = null;
        this.busy = false;
        this._ignoringUntilBestmove++;
        this.worker.postMessage('stop');
        prevJob.resolve(this._buildResult(prevJob));
      }
    }

    terminate() {
      if (this.currentJob) {
        clearTimeout(this.currentJob.timer);
        this.currentJob.resolve(this._buildResult(this.currentJob));
        this.currentJob = null;
      }
      const resolvers = this._waitReadyResolvers.splice(0);
      for (const fn of resolvers) fn();
      if (this.worker) {
        try { this.worker.postMessage('quit'); } catch {}
        this.worker.terminate();
        this.worker = null;
      }
      this.ready = false;
      this.busy = false;
      this._ignoringUntilBestmove = 0;
    }
  }

  function getHardwareThreads() {
    if (typeof navigator !== 'undefined' && Number.isFinite(navigator.hardwareConcurrency)) {
      return Math.max(1, Math.min(32, Math.floor(navigator.hardwareConcurrency)));
    }
    return 4;
  }

  function getRecommendedWorkerCount(useGpu = true) {
    const hw = getHardwareThreads();
    if (hw <= 2) return hw;
    if (useGpu) {
      // Scale parallel Stockfish WASM workers up to 65% of logical cores (cap 8) alongside hardware GPU subtree pre-search
      return Math.max(2, Math.min(8, Math.round(hw * 0.65)));
    }
    return Math.max(2, Math.min(8, Math.ceil(hw * 0.75)));
  }

  class EnginePool {
    constructor(options = {}) {
      this.stockfishPath = options.stockfishPath || 'lib/stockfish-19-lite-single.js';
      this.fallbackWorkerPath = options.fallbackWorkerPath || 'js/engine-worker.js';
      this.useGpu = options.useGpu !== false;
      this.autoWorkersMode = options.workers === 'auto' || !options.workers;
      this.gpuEngine = GpuEngineModule?.GpuChessEngine
        ? new GpuEngineModule.GpuChessEngine({
            weightsPath: options.gpuWeightsPath || 'lib/gpu-nnue-weights.json',
            enabled: this.useGpu
          })
        : null;
      this.maxAllowedWorkers = Math.max(16, getHardwareThreads());
      const requested = this.autoWorkersMode
        ? getRecommendedWorkerCount(this.useGpu)
        : parseInt(options.workers, 10) || getRecommendedWorkerCount(this.useGpu);
      this.poolSize = Math.min(Math.max(requested, 1), this.maxAllowedWorkers);
      this.workers = [];
      this.liveWorker = null;
      this.liveRequestId = 0;
      this.useFallback = false;
      this.engineLabel = 'Stockfish 19 Lite';
      this.cache = new Map();
    }

    setUseGpu(flag) {
      this.useGpu = flag !== false;
      if (this.gpuEngine) {
        this.gpuEngine.setEnabled(this.useGpu);
      }
      if (this.autoWorkersMode) {
        this.setPoolSize('auto');
      }
      this._refreshEngineLabel();
    }

    _refreshEngineLabel() {
      if (this.useFallback) {
        this.engineLabel = 'Local JS Engine';
      } else if (this.useGpu && this.gpuEngine?.webgpuActive) {
        this.engineLabel = 'Stockfish 19 + WebGPU';
      } else if (this.useGpu && this.gpuEngine?.webgl2Active) {
        this.engineLabel = 'Stockfish 19 + WebGL2 GPU';
      } else if (this.useGpu && this.gpuEngine?.weights) {
        this.engineLabel = 'Stockfish 19 + Neural';
      } else {
        this.engineLabel = 'Stockfish 19 Lite';
      }
    }

    getHardwareSummary() {
      const hwActive = Boolean(this.gpuEngine?.gpuHardwareActive);
      const gpuStatus = !this.useGpu
        ? 'Off'
        : hwActive
          ? this.gpuEngine.adapterName
          : this.gpuEngine?.weights
            ? 'CPU Neural Fallback'
            : 'CPU Only';
      return {
        threads: this.poolSize,
        useGpu: this.useGpu,
        webgpuActive: Boolean(this.gpuEngine?.webgpuActive),
        webgl2Active: Boolean(this.gpuEngine?.webgl2Active),
        gpuActive: hwActive,
        gpuLabel: gpuStatus,
        gpuDispatches: this.gpuEngine?.totalGpuDispatches || 0,
        gpuPositions: this.gpuEngine?.totalPositionsEvaluated || 0,
        gpuLastError: this.gpuEngine?.lastError || null,
        engineLabel: this.engineLabel
      };
    }

    setPoolSize(count) {
      this.autoWorkersMode = count === 'auto' || !count;
      const requested = this.autoWorkersMode
        ? getRecommendedWorkerCount(this.useGpu)
        : parseInt(count, 10) || getRecommendedWorkerCount(this.useGpu);
      this.poolSize = Math.min(Math.max(requested, 1), this.maxAllowedWorkers);
      while (this.workers.length > this.poolSize) {
        const extra = this.workers.pop();
        if (extra && !extra.busy) {
          extra.terminate();
        } else if (extra) {
          this.workers.push(extra);
          break;
        }
      }
    }

    async init() {
      const gpuPromise =
        this.useGpu && this.gpuEngine
          ? this.gpuEngine.init().catch(() => false)
          : Promise.resolve(false);

      if (this.workers.length > 0 || this.useFallback) {
        await gpuPromise;
        this._refreshEngineLabel();
        return;
      }

      if (typeof Worker === 'undefined') {
        this.useFallback = true;
        await gpuPromise;
        this._refreshEngineLabel();
        return;
      }

      try {
        const primary = new StockfishUciWorker(this.stockfishPath);
        await Promise.all([primary.init(), gpuPromise]);
        this.workers.push(primary);
      } catch (_err) {
        this.useFallback = true;
        await gpuPromise;
      }
      this._refreshEngineLabel();
    }

    async _ensurePool(desiredCount) {
      await this.init();
      if (this.useFallback) return;
      const target = Math.min(Math.max(desiredCount, 1), this.maxAllowedWorkers);
      const needed = target - this.workers.length;
      if (needed <= 0) return;

      const bootPromises = [];
      for (let i = 0; i < needed; i++) {
        const w = new StockfishUciWorker(this.stockfishPath);
        bootPromises.push(
          w.init()
            .then(() => w)
            .catch(() => {
              w.terminate();
              return null;
            })
        );
      }
      const booted = await Promise.all(bootPromises);
      for (const w of booted) {
        if (w) this.workers.push(w);
      }
    }

    async evaluateGpuBatch(fens) {
      if (!this.useGpu || !this.gpuEngine) return new Map();
      try {
        return await this.gpuEngine.evaluateBatch(fens);
      } catch {
        return new Map();
      }
    }

    async analyzeSingle(fen, options = {}) {
      const unlimited = isUnlimitedDepthOption(options.depth);
      const depth = unlimited ? UNLIMITED_DEPTH_CAP : (parseInt(options.depth, 10) || 16);
      const multiPv = options.searchMoves ? 1 : (options.multiPv || 3);
      const smKey = options.searchMoves ? `|sm:${options.searchMoves.join(',')}` : '';
      const cacheKey = `${fen}|d${depth}|pv${multiPv}${smKey}`;
      if (!options.skipCache && !unlimited && this.cache.has(cacheKey)) {
        return this.cache.get(cacheKey);
      }

      const terminal = checkTerminalPosition(fen);
      if (terminal) {
        this.cache.set(cacheKey, terminal);
        return terminal;
      }

      await this.init();

      if (this.useFallback) {
        const fallbackDepth = Math.min(4, Math.max(2, Math.floor(depth / 4)));
        const res = LocalFallbackEngine.analyzePosition(fen, {
          depth: fallbackDepth,
          multiPv,
          maxTimeMs: options.maxTimeMs || 500
        });
        if (this.useGpu && this.gpuEngine) {
          res.gpuEval = await this.gpuEngine.evaluateSingle(fen).catch(() => null);
        }
        this.cache.set(cacheKey, res);
        return res;
      }

      if (!this.liveWorker) {
        this.liveWorker = new StockfishUciWorker(this.stockfishPath);
        await this.liveWorker.init();
      }
      const [res, gpuEval] = await Promise.all([
        this.liveWorker.analyze(fen, options),
        this.useGpu && this.gpuEngine ? this.gpuEngine.evaluateSingle(fen).catch(() => null) : Promise.resolve(null)
      ]);
      if (res && gpuEval) res.gpuEval = gpuEval;
      if (res && !unlimited) this.cache.set(cacheKey, res);
      return res;
    }

    /**
     * Evaluates an array of `{ key, fen, depth, multiPv, searchMoves, maxTimeMs }` tasks in parallel
     * across CPU Stockfish workers while running GPU neural WDL evaluation concurrently.
     */
    async analyzeTasks(tasks, onProgress = null, options = {}) {
      const results = new Map();
      if (!Array.isArray(tasks) || tasks.length === 0) return results;

      await this.init();
      const allFens = tasks.map((t) => t.fen);
      const gpuMapPromise = this.evaluateGpuBatch(allFens);
      // Launch continuous 2-ply WebGPU subtree minimax waves concurrently alongside CPU Stockfish workers!
      const gpuSubtreePromise =
        !options.skipSubtrees &&
        this.useGpu &&
        this.gpuEngine?.gpuHardwareActive &&
        typeof this.gpuEngine.evaluateSubtrees === 'function'
          ? this.gpuEngine.evaluateSubtrees(Array.from(new Set(allFens))).catch(() => new Map())
          : Promise.resolve(new Map());

      const pending = [];
      for (const task of tasks) {
        const smKey = task.searchMoves?.length ? `|sm:${task.searchMoves.join(',')}` : '';
        const cacheKey = `${task.fen}|d${task.depth}|pv${task.multiPv || 1}${smKey}`;
        if (this.cache.has(cacheKey)) {
          results.set(task.key, this.cache.get(cacheKey));
        } else {
          const term = checkTerminalPosition(task.fen);
          if (term) {
            this.cache.set(cacheKey, term);
            results.set(task.key, term);
          } else {
            pending.push({ ...task, cacheKey });
          }
        }
      }

      const startedAt = Date.now();
      if (pending.length > 0 && !this.useFallback) {
        await this._ensurePool(Math.min(this.poolSize, pending.length));
        const activePool = this.workers.slice(0, Math.min(this.poolSize, pending.length));
        let nextIdx = 0;
        await Promise.all(
          activePool.map(async (worker) => {
            while (nextIdx < pending.length) {
              const item = pending[nextIdx++];
              const subHint = this.gpuEngine?.subtreeCache?.get(item.fen) || null;
              const effectiveMultiPv =
                !item.searchMoves && subHint?.isClearMove && (item.multiPv || 1) >= 2
                  ? 1
                  : (item.multiPv || 1);
              const res = await worker.analyze(item.fen, {
                depth: item.depth,
                multiPv: effectiveMultiPv,
                searchMoves: item.searchMoves || null,
                maxTimeMs: item.maxTimeMs || 3000
              });
              this.cache.set(item.cacheKey, res);
              results.set(item.key, res);
              if (onProgress) {
                onProgress(results.size, tasks.length, {
                  activeWorkers: activePool.length,
                  gpuActive: Boolean(this.useGpu && this.gpuEngine?.gpuHardwareActive),
                  gpuPositions: this.gpuEngine?.totalPositionsEvaluated || 0,
                  elapsedMs: Date.now() - startedAt
                });
              }
            }
          })
        );
      } else if (pending.length > 0 && this.useFallback) {
        for (const item of pending) {
          const fallbackDepth = Math.min(4, Math.max(2, Math.floor((item.depth || 12) / 4)));
          const res = LocalFallbackEngine.analyzePosition(item.fen, {
            depth: fallbackDepth,
            multiPv: item.multiPv || 2,
            maxTimeMs: 400
          });
          this.cache.set(item.cacheKey, res);
          results.set(item.key, res);
          if (onProgress) {
            onProgress(results.size, tasks.length, { activeWorkers: 1, elapsedMs: Date.now() - startedAt });
          }
        }
      }

      const [gpuMap, gpuSubtrees] = await Promise.all([gpuMapPromise, gpuSubtreePromise]);
      for (const task of tasks) {
        const r = results.get(task.key);
        const g = gpuMap.get(task.fen);
        const sub = gpuSubtrees.get(task.fen) || this.gpuEngine?.subtreeCache?.get(task.fen) || null;
        if (r) {
          if (g && !r.gpuEval) r.gpuEval = g;
          if (sub && !r.gpuSubtree) r.gpuSubtree = sub;
        }
      }
      return results;
    }

    /**
     * Analyzes an array of unique FENs concurrently using CPU workers + GPU neural co-processor.
     * Supports adaptive per-position depth boosts via GPU tactical complexity pre-screening.
     */
    async analyzeBatch(fens, options = {}, onProgress = null) {
      const baseDepth = parseInt(options.depth, 10) || 16;
      const multiPv = options.multiPv || 3;
      const maxTimeMs = options.maxTimeMs || 6500;
      const fenHints = options.fenHints instanceof Map ? options.fenHints : null;
      const uniqueFens = Array.from(new Set(fens));

      await this.init();

      // Stage 1 (Hardware GPU Pass — WebGPU or WebGL2): Screen non-trivial game positions
      // so forced/book/tablebase/clear moves offload CPU Stockfish work (~5x faster total review).
      const gpuMap = await this.evaluateGpuBatch(uniqueFens);
      let subMap = new Map();
      const nonTrivialFens = fenHints
        ? uniqueFens.filter((f) => {
            const h = fenHints.get(f);
            return !(h?.isBook || h?.isTablebase || h?.forcedMove);
          })
        : uniqueFens;
      if (this.useGpu && this.gpuEngine?.gpuHardwareActive && typeof this.gpuEngine.evaluateSubtrees === 'function' && nonTrivialFens.length > 0) {
        if (onProgress) {
          onProgress(0, uniqueFens.length, {
            phase: 'gpu',
            depth: baseDepth,
            gpuActive: true,
            gpuPositions: this.gpuEngine.totalPositionsEvaluated || 0
          });
        }
        subMap = await this.gpuEngine.evaluateSubtrees(nonTrivialFens, { maxRepliesPerMove: 24 }).catch(() => new Map());
      }

      const tasks = uniqueFens.map((fen) => {
        const g = gpuMap.get(fen);
        const sub = subMap.get(fen);
        const hint = fenHints ? fenHints.get(fen) : null;
        let taskDepth = baseDepth;
        let taskMultiPv = options.forceFullMultiPv ? multiPv : Math.min(2, multiPv);
        let taskMaxMs = Math.min(maxTimeMs, 2500);

        if (hint?.isBook || hint?.isTablebase || hint?.forcedMove) {
          taskDepth = Math.min(10, baseDepth);
          taskMultiPv = 1;
          taskMaxMs = 550;
        } else if ((sub && sub.isClearMove) || (g && (g.whiteEp >= 0.93 || g.whiteEp <= 0.07))) {
          taskDepth = baseDepth >= 14 ? Math.max(12, baseDepth - 2) : baseDepth;
          taskMultiPv = 1;
          taskMaxMs = 1500;
        } else if (
          options.adaptiveGpuBoost !== false &&
          !sub?.isClearMove &&
          ((g && g.complexity >= 0.66) || (sub && sub.complexity >= 0.66)) &&
          baseDepth >= 12 &&
          baseDepth < 20
        ) {
          taskDepth = baseDepth + 1;
          taskMultiPv = Math.min(2, multiPv);
          taskMaxMs = Math.min(maxTimeMs, 3000);
        }

        return {
          key: fen,
          fen,
          depth: taskDepth,
          multiPv: taskMultiPv,
          maxTimeMs: taskMaxMs
        };
      });

      return this.analyzeTasks(tasks, onProgress, { skipSubtrees: true });
    }

    /**
     * Streams live progressive CPU + GPU analysis (supporting fixed depths OR Unlimited `∞` depth).
     */
    async analyzeLive(fen, options = {}, onUpdate = null) {
      const reqId = ++this.liveRequestId;
      const unlimited = isUnlimitedDepthOption(options.depth) || options.unlimited === true;
      const depth = unlimited ? UNLIMITED_DEPTH_CAP : (parseInt(options.depth, 10) || 22);
      const multiPv = options.multiPv || 3;
      const maxTimeMs = unlimited
        ? UNLIMITED_MAX_TIME_MS
        : (options.maxTimeMs || Math.max(6000, depth * 450));
      const cacheKey = `${fen}|d${depth}|pv${multiPv}`;

      const terminal = checkTerminalPosition(fen);
      if (terminal) {
        this.cache.set(cacheKey, terminal);
        if (onUpdate) onUpdate(terminal, true);
        return terminal;
      }

      if (!options.skipCache && !unlimited && this.cache.has(cacheKey)) {
        const hit = this.cache.get(cacheKey);
        if (onUpdate) onUpdate(hit, true);
        return hit;
      }

      // Emit cached shallower result OR instant <5ms GPU neural WDL preview while CPU Stockfish deepens
      let emittedPreview = false;
      if (!options.skipCache && onUpdate) {
        for (const [k, v] of this.cache.entries()) {
          if (k.startsWith(`${fen}|`) && v.pvLines && v.pvLines.length >= Math.min(multiPv, 2)) {
            onUpdate(v, false);
            emittedPreview = true;
            break;
          }
        }
      }

      await this.init();
      if (reqId !== this.liveRequestId) return null;

      let gpuEval = null;
      if (this.useGpu && this.gpuEngine) {
        const [singleEv] = await Promise.all([
          this.gpuEngine.evaluateSingle(fen).catch(() => null),
          this.useGpu && this.gpuEngine.gpuHardwareActive && typeof this.gpuEngine.evaluateSubtrees === 'function'
            ? this.gpuEngine.evaluateSubtrees([fen], { maxRepliesPerMove: 24 }).catch(() => null)
            : Promise.resolve(null)
        ]);
        gpuEval = singleEv;
        if (reqId !== this.liveRequestId) return null;
        const subLive = this.gpuEngine.subtreeCache?.get(fen) || null;
        if ((gpuEval || subLive) && !emittedPreview && onUpdate) {
          onUpdate(
            {
              engine: gpuEval?.backend === 'webgpu' ? 'webgpu-preview' : (gpuEval?.backend === 'webgl2' ? 'webgl2-preview' : 'neural-preview'),
              depth: 0,
              cp: gpuEval?.cpApprox ?? 0,
              mate: null,
              wdl: gpuEval?.wdl ?? null,
              gpuEval,
              bestMoveUci: subLive?.bestMoveUci || null,
              bestMoveSan: null,
              pvLines: []
            },
            false
          );
        }
      }

      if (this.useFallback) {
        const fallbackDepth = Math.min(4, Math.max(2, Math.floor(depth / 4)));
        const res = LocalFallbackEngine.analyzePosition(fen, {
          depth: fallbackDepth,
          multiPv,
          maxTimeMs: Math.min(maxTimeMs, 500)
        });
        if (gpuEval) res.gpuEval = gpuEval;
        this.cache.set(cacheKey, res);
        if (reqId === this.liveRequestId && onUpdate) onUpdate(res, true);
        return res;
      }

      if (!this.liveWorker) {
        this.liveWorker = new StockfishUciWorker(this.stockfishPath);
        await this.liveWorker.init();
        if (reqId !== this.liveRequestId) return null;
      }

      const res = await this.liveWorker.analyze(fen, {
        depth: unlimited ? 'infinite' : depth,
        unlimited,
        multiPv,
        maxTimeMs,
        isCancelled: () => reqId !== this.liveRequestId,
        onProgress: (partial) => {
          if (reqId === this.liveRequestId && onUpdate) {
            if (gpuEval) partial.gpuEval = gpuEval;
            onUpdate(partial, false);
          }
        }
      });

      if (!res || reqId !== this.liveRequestId) return null;
      if (gpuEval) res.gpuEval = gpuEval;
      if (!unlimited && res.depth >= depth) {
        this.cache.set(cacheKey, res);
      } else if (res.depth >= 10) {
        this.cache.set(`${fen}|d${res.depth}|pv${multiPv}`, res);
      }
      if (onUpdate) onUpdate(res, true);
      return res;
    }

    stopLive() {
      this.liveRequestId++;
      if (this.liveWorker) this.liveWorker.stop();
    }

    terminateAll() {
      this.liveRequestId++;
      for (const w of this.workers) w.terminate();
      this.workers = [];
      if (this.liveWorker) {
        this.liveWorker.terminate();
        this.liveWorker = null;
      }
    }
  }

  return {
    UNLIMITED_DEPTH_CAP,
    isUnlimitedDepthOption,
    getHardwareThreads,
    getRecommendedWorkerCount,
    parseUciInfoLine,
    normalizeScoreToWhite,
    checkTerminalPosition,
    StockfishUciWorker,
    EnginePool
  };
});
