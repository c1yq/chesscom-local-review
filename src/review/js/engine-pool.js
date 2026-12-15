/**
 * Multi-Worker Stockfish 19 Lite NNUE WASM Engine Pool.
 * - Spawns parallel local Stockfish 19 Lite WASM Web Workers across CPU threads.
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
    module.exports = factory(ChessCore, LocalFallbackEngine);
  } else {
    root.EnginePoolModule = factory(root.ChessCore, root.LocalFallbackEngine);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (ChessCore, LocalFallbackEngine) {
  const { ChessGame } = ChessCore;

  const FULL_MOVE_DEPTH_MULTIPLIER = 2;
  const UNLIMITED_DEPTH_CAP = 80; // 40 full moves (80 plies)
  const UNLIMITED_MAX_TIME_MS = 300000; // 5 min per single static position, cancelled immediately on move change

  const PLAY_ENGINE_PRESETS = Object.freeze({
    casual: { label: 'Casual (~1000)', skillLevel: 2, depth: 4, maxTimeMs: 350 },
    club: { label: 'Club (~1500)', skillLevel: 8, depth: 8, maxTimeMs: 650 },
    advanced: { label: 'Advanced (~2000)', skillLevel: 14, depth: 12, maxTimeMs: 950 },
    max: { label: 'Max (SF19)', skillLevel: 20, depth: 16, maxTimeMs: 1400 }
  });

  function movesToPlies(moves) {
    return Math.max(
      2,
      Math.min(UNLIMITED_DEPTH_CAP, Math.round((Number(moves) || 1) * FULL_MOVE_DEPTH_MULTIPLIER))
    );
  }

  function pliesToMoves(plies) {
    const p = Number(plies) || 0;
    return p <= 0 ? 0 : Math.floor(p / FULL_MOVE_DEPTH_MULTIPLIER);
  }

  function isUnlimitedDepthOption(depthVal) {
    return (
      depthVal === 'infinite' ||
      depthVal === 'unlimited' ||
      depthVal === 0 ||
      depthVal === '0' ||
      depthVal >= UNLIMITED_DEPTH_CAP
    );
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
        plyDepth: 0,
        moveDepth: 0,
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
      plyDepth: 0,
      moveDepth: 0,
      cp: whiteWins ? 10000 : -10000,
      mate: whiteWins ? 0 : -0,
      wdl: whiteWins ? [1000, 0, 0] : [0, 0, 1000],
      bestMoveUci: null,
      bestMoveSan: null,
      pvLines: []
    };
  }

  class StockfishUciWorker {
    constructor(scriptPath, workerOpts = {}) {
      this.scriptPath = scriptPath;
      this.hashMb = Math.max(16, Math.min(128, parseInt(workerOpts.hashMb, 10) || 32));
      this.supportsWdl = true;
      this.supportsSkill = true;
      this.supportsSearchMoves = true;
      this.worker = null;
      this.ready = false;
      this.busy = false;
      this.currentJob = null;
      this.configuredMultiPv = 0;
      this.configuredSkillLevel = 20;
      this.engineName = 'Stockfish 19 Lite';
      this._outstandingGoCount = 0;
      this._idleResolvers = [];
      this._waitReadyResolvers = [];
      this._analyzeSeq = 0;
      this._initPromise = null;
    }

    async init() {
      if (this.ready) return;
      if (this._initPromise) return this._initPromise;
      this._initPromise = new Promise((resolve, reject) => {
        try {
          this.worker = new Worker(this.scriptPath);
        } catch (err) {
          this._initPromise = null;
          reject(err);
          return;
        }

        const timeout = setTimeout(() => {
          this._initPromise = null;
          reject(new Error(`${this.engineName} worker initialization timed out.`));
        }, 12000);

        let detectedWdlOption = false;
        let detectedSkillOption = false;

        this.worker.onerror = (err) => {
          clearTimeout(timeout);
          this._initPromise = null;
          if (!this.ready) {
            reject(err instanceof Error ? err : new Error(err?.message || 'Worker error'));
          } else if (this.currentJob) {
            const j = this.currentJob;
            clearTimeout(j.timer);
            this.currentJob = null;
            this.busy = false;
            j.resolve({ ...this._buildResult(j), aborted: true });
          }
        };

        this.worker.onmessage = (e) => {
          const line = typeof e.data === 'string' ? e.data.trim() : '';
          if (!line) return;
          if (!this.ready) {
            if (line.startsWith('id name ')) {
              this.engineName = line.slice(8).trim();
            } else if (line.startsWith('option name ')) {
              if (/\bUCI_ShowWDL\b/i.test(line)) detectedWdlOption = true;
              if (/\bSkill Level\b/i.test(line)) detectedSkillOption = true;
            } else if (line === 'uciok') {
              this.supportsWdl = this.supportsWdl && detectedWdlOption;
              this.supportsSkill = this.supportsSkill && detectedSkillOption;
              this.worker.postMessage(`setoption name Hash value ${this.hashMb}`);
              if (this.supportsWdl) {
                this.worker.postMessage('setoption name UCI_ShowWDL value true');
              }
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
      return this._initPromise;
    }

    _waitForIdle(timeoutMs = 1500) {
      if (!this.worker || !this.ready || this._outstandingGoCount === 0) {
        return Promise.resolve();
      }
      return new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          this._outstandingGoCount = 0;
          finish();
        }, timeoutMs);
        this._idleResolvers.push(finish);
      });
    }

    _handleLine(line) {
      if (line.startsWith('bestmove ')) {
        this._outstandingGoCount = Math.max(0, this._outstandingGoCount - 1);
        const activeJob = this.currentJob;
        if (activeJob) {
          const parts = line.trim().split(/\s+/);
          const bm = parts[1] && parts[1] !== '(none)' ? parts[1] : null;
          this._finishJob(bm);
        }
        if (this._outstandingGoCount === 0 && this._idleResolvers.length > 0) {
          const idleFns = this._idleResolvers.splice(0);
          for (const fn of idleFns) fn();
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
        // Defer expensive uciLineToSan conversion until _buildResult() to keep main thread free
        job.pvMap.set(parsed.multipv, {
          multipv: parsed.multipv,
          depth: parsed.depth,
          cp,
          mate,
          wdl,
          pvUci: parsed.pvUci,
          pvSan: null,
          bestMoveUci: parsed.pvUci[0] || null,
          bestMoveSan: null
        });

        if (job.onProgress && parsed.depth >= 1) {
          const now = Date.now();
          const expectedPv = Math.min(job.multiPv, Math.max(1, job.pvMap.size));
          const shouldEmit =
            (job.lastEmittedDepth === 0 && parsed.multipv === 1) ||
            (parsed.multipv === expectedPv && parsed.depth > job.lastEmittedDepth && now - job.lastEmitAt >= 45) ||
            (parsed.multipv === 1 && parsed.depth >= job.lastEmittedDepth + 1 && now - job.lastEmitAt >= 80);
          if (shouldEmit) {
            job.lastEmitAt = now;
            job.lastEmittedDepth = parsed.depth;
            job.onProgress(this._buildResult(job));
          }
        }
      }
    }

    _buildResult(job) {
      const pvLines = Array.from(job.pvMap.values())
        .sort((a, b) => a.multipv - b.multipv)
        .map((entry) => {
          if (!entry.pvSan) {
            const sanLine = job.game.uciLineToSan(entry.pvUci.slice(0, 12));
            entry.pvSan = sanLine;
            entry.bestMoveSan = sanLine[0] || entry.bestMoveUci || null;
          }
          return entry;
        });
      const top = pvLines[0] || null;
      const plyDepth = job.maxDepth;
      const moveDepth = pliesToMoves(plyDepth);
      return {
        engine: 'stockfish-19-wasm',
        depth: job.depthUnit === 'moves' ? moveDepth : plyDepth,
        plyDepth,
        moveDepth,
        depthUnit: job.depthUnit || 'plies',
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
      if (job.timedOut) res.timedOut = true;
      // Skill Level can deliberately choose a different move from PV 1.
      if (bestMoveFromCmd && bestMoveFromCmd !== res.bestMoveUci) {
        res.bestMoveUci = bestMoveFromCmd;
        const san = job.game.uciLineToSan([bestMoveFromCmd]);
        res.bestMoveSan = san[0] || bestMoveFromCmd;
      }
      job.resolve(res);
    }

    async analyze(fen, options = {}) {
      const mySeq = ++this._analyzeSeq;
      const terminal = checkTerminalPosition(fen);
      if (terminal) return terminal;

      await this.init();
      if (mySeq !== this._analyzeSeq || (options.isCancelled && options.isCancelled())) {
        return null;
      }

      const depthUnit = options.depthUnit === 'moves' ? 'moves' : 'plies';
      const unlimited = isUnlimitedDepthOption(options.depth) || options.unlimited === true;
      const targetPlies = unlimited
        ? UNLIMITED_DEPTH_CAP
        : depthUnit === 'moves'
          ? movesToPlies(parseInt(options.depth, 10) || 18)
          : (parseInt(options.depth, 10) || 16);
      const searchMoves = Array.isArray(options.searchMoves) && options.searchMoves.length > 0
        ? options.searchMoves
        : null;
      const multiPv = searchMoves ? 1 : (options.multiPv || 3);
      const maxTimeMs = unlimited
        ? (options.maxTimeMs && options.maxTimeMs > 15000 ? options.maxTimeMs : UNLIMITED_MAX_TIME_MS)
        : (options.maxTimeMs || Math.max(6500, targetPlies * 450));

      if (this.busy && this.currentJob) {
        const prevJob = this.currentJob;
        clearTimeout(prevJob.timer);
        this.currentJob = null;
        this.busy = false;
        this.worker.postMessage('stop');
        prevJob.resolve({ ...this._buildResult(prevJob), aborted: true });
      }

      if (this._outstandingGoCount > 0) {
        await this._waitForIdle(1500);
      }

      if (mySeq !== this._analyzeSeq || (options.isCancelled && options.isCancelled())) {
        return null;
      }

      const game = new ChessGame(fen);

      return new Promise((resolve) => {
        this.busy = true;
        const job = {
          fen,
          game,
          sideToMove: game.turn,
          depthUnit,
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

        const desiredSkill = Number.isFinite(Number(options.skillLevel))
          ? Math.max(0, Math.min(20, Math.round(Number(options.skillLevel))))
          : 20;
        if (this.supportsSkill && this.configuredSkillLevel !== desiredSkill) {
          this.configuredSkillLevel = desiredSkill;
          this.worker.postMessage(`setoption name Skill Level value ${desiredSkill}`);
        }
        if (this.configuredMultiPv !== multiPv) {
          this.configuredMultiPv = multiPv;
          this.worker.postMessage(`setoption name MultiPV value ${multiPv}`);
        }
        this.worker.postMessage(`position fen ${fen}`);
        const goCmd = searchMoves && this.supportsSearchMoves
          ? `go depth ${targetPlies} searchmoves ${searchMoves.join(' ')}`
          : `go depth ${targetPlies}`;
        this._outstandingGoCount++;
        this.worker.postMessage(goCmd);

        job.timer = setTimeout(() => {
          if (this.currentJob === job) {
            job.timedOut = true;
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
      this._analyzeSeq++;
      if (this.worker && this.busy && this.currentJob) {
        const prevJob = this.currentJob;
        clearTimeout(prevJob.timer);
        this.currentJob = null;
        this.busy = false;
        this.worker.postMessage('stop');
        prevJob.resolve({ ...this._buildResult(prevJob), aborted: true });
      }
    }

    terminate() {
      this._analyzeSeq++;
      this._initPromise = null;
      if (this.currentJob) {
        clearTimeout(this.currentJob.timer);
        this.currentJob.resolve({ ...this._buildResult(this.currentJob), aborted: true });
        this.currentJob = null;
      }
      for (const fn of this._waitReadyResolvers.splice(0)) fn();
      for (const fn of this._idleResolvers.splice(0)) fn();
      if (this.worker) {
        try { this.worker.postMessage('quit'); } catch {}
        this.worker.terminate();
        this.worker = null;
      }
      this.ready = false;
      this.busy = false;
      this._outstandingGoCount = 0;
    }
  }

  function getHardwareThreads() {
    if (typeof navigator !== 'undefined' && Number.isFinite(navigator.hardwareConcurrency)) {
      return Math.max(1, Math.min(32, Math.floor(navigator.hardwareConcurrency)));
    }
    return 4;
  }

  function getRecommendedWorkerCount() {
    const hw = getHardwareThreads();
    if (hw <= 2) return hw;
    return Math.max(2, Math.min(24, hw - 1));
  }

  class EnginePool {
    constructor(options = {}) {
      this.stockfishPath = options.stockfishPath || 'lib/stockfish-19-lite-single.js';
      this.fallbackWorkerPath = options.fallbackWorkerPath || 'js/engine-worker.js';
      this.autoWorkersMode = options.workers === 'auto' || !options.workers;
      this.maxAllowedWorkers = Math.max(16, getHardwareThreads());
      const requested = this.autoWorkersMode
        ? getRecommendedWorkerCount()
        : parseInt(options.workers, 10) || getRecommendedWorkerCount();
      this.poolSize = Math.min(Math.max(requested, 1), this.maxAllowedWorkers);
      this.workers = [];
      this.liveWorker = null;
      this.liveWorkerInitPromise = null;
      this._initPromise = null;
      this.liveRequestId = 0;
      this.useFallback = false;
      this.engineLabel = 'Stockfish 19 Lite';
      this.cache = new Map();
    }

    _getWorkerOpts(isLive = false) {
      const hashMb = isLive
        ? 64
        : Math.max(16, Math.min(48, Math.floor(256 / Math.max(1, this.poolSize))));
      return { hashMb };
    }

    _refreshEngineLabel() {
      this.engineLabel = this.useFallback ? 'Local JS Engine' : 'Stockfish 19 Lite';
    }

    getHardwareSummary() {
      return {
        threads: this.poolSize,
        engineLabel: this.engineLabel
      };
    }

    setPoolSize(count) {
      this.autoWorkersMode = count === 'auto' || !count;
      const requested = this.autoWorkersMode
        ? getRecommendedWorkerCount()
        : parseInt(count, 10) || getRecommendedWorkerCount();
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
      if (this.workers.length > 0 || this.useFallback) {
        this._refreshEngineLabel();
        return;
      }
      if (this._initPromise) {
        await this._initPromise;
        return;
      }

      if (typeof Worker === 'undefined') {
        this.useFallback = true;
        this._refreshEngineLabel();
        return;
      }

      this._initPromise = (async () => {
        try {
          const primary = new StockfishUciWorker(this.stockfishPath, this._getWorkerOpts(false));
          await primary.init();
          this.workers.push(primary);
        } catch (_err) {
          this.useFallback = true;
        } finally {
          this._initPromise = null;
          this._refreshEngineLabel();
        }
      })();
      await this._initPromise;
    }

    async _ensurePool(desiredCount) {
      await this.init();
      if (this.useFallback) return;
      const target = Math.min(Math.max(desiredCount, 1), this.maxAllowedWorkers);
      const needed = target - this.workers.length;
      if (needed <= 0) return;

      const workerOpts = this._getWorkerOpts(false);
      const bootPromises = [];
      for (let i = 0; i < needed; i++) {
        const w = new StockfishUciWorker(this.stockfishPath, workerOpts);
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

    async _ensureLiveWorker() {
      if (this.liveWorker && this.liveWorker.ready) return this.liveWorker;
      if (this.liveWorkerInitPromise) return this.liveWorkerInitPromise;
      this.liveWorkerInitPromise = (async () => {
        const w = new StockfishUciWorker(this.stockfishPath, this._getWorkerOpts(true));
        await w.init();
        this.liveWorker = w;
        return w;
      })().finally(() => {
        this.liveWorkerInitPromise = null;
      });
      return this.liveWorkerInitPromise;
    }

    async analyzeSingle(fen, options = {}) {
      const depthUnit = options.depthUnit === 'moves' ? 'moves' : 'plies';
      const unlimited = isUnlimitedDepthOption(options.depth);
      const depth = unlimited ? UNLIMITED_DEPTH_CAP : (parseInt(options.depth, 10) || (depthUnit === 'moves' ? 8 : 16));
      const multiPv = options.searchMoves ? 1 : (options.multiPv || 3);
      const hasCustomSkill = options.skillLevel !== undefined && Number(options.skillLevel) !== 20;
      const skipCache = options.skipCache === true || unlimited || hasCustomSkill;
      const smKey = options.searchMoves ? `|sm:${options.searchMoves.join(',')}` : '';
      const cacheKey = `${fen}|d${depth}|u${depthUnit}|pv${multiPv}${smKey}`;
      if (!skipCache && this.cache.has(cacheKey)) {
        return this.cache.get(cacheKey);
      }

      const terminal = checkTerminalPosition(fen);
      if (terminal) {
        if (!hasCustomSkill) this.cache.set(cacheKey, terminal);
        return terminal;
      }

      await this.init();

      if (this.useFallback) {
        const skillNum = Number.isFinite(Number(options.skillLevel)) ? Number(options.skillLevel) : 20;
        const fallbackDepth = hasCustomSkill
          ? (skillNum <= 4 ? 1 : skillNum <= 10 ? 2 : 3)
          : Math.min(4, Math.max(2, Math.floor(depth / 4)));
        const res = LocalFallbackEngine.analyzePosition(fen, {
          depth: fallbackDepth,
          multiPv,
          maxTimeMs: options.maxTimeMs || 500
        });
        if (!skipCache) this.cache.set(cacheKey, res);
        return res;
      }

      const lw = await this._ensureLiveWorker();
      const res = await lw.analyze(fen, options);
      if (res && !res.aborted && !res.timedOut && !skipCache && res.depth >= depth) this.cache.set(cacheKey, res);
      return res;
    }

    /**
     * Evaluates an array of `{ key, fen, depth, multiPv, searchMoves, maxTimeMs }` tasks
     * in parallel across CPU workers using contiguous reverse-ply chunks + work-stealing
     * for maximum transposition-table reuse and full multi-core CPU saturation.
     */
    async analyzeTasks(tasks, onProgress = null) {
      const results = new Map();
      if (!Array.isArray(tasks) || tasks.length === 0) return results;

      await this.init();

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
        const numWorkers = activePool.length;

        // Partition into contiguous slices in reverse order so each worker's Hash TT stays warm
        const queues = Array.from({ length: numWorkers }, () => []);
        const chunkSize = Math.ceil(pending.length / numWorkers);
        for (let w = 0; w < numWorkers; w++) {
          const slice = pending.slice(w * chunkSize, (w + 1) * chunkSize);
          slice.reverse();
          queues[w] = slice;
        }

        const takeNext = (workerIdx) => {
          if (queues[workerIdx].length > 0) return queues[workerIdx].shift();
          // Work-stealing: take from whichever peer still has the largest remaining queue
          let bestPeer = -1;
          let bestLen = 0;
          for (let j = 0; j < numWorkers; j++) {
            if (queues[j].length > bestLen) {
              bestLen = queues[j].length;
              bestPeer = j;
            }
          }
          return bestPeer >= 0 ? queues[bestPeer].pop() : null;
        };

        await Promise.all(
          activePool.map(async (worker, workerIdx) => {
            let item;
            while ((item = takeNext(workerIdx))) {
              const res = await worker.analyze(item.fen, {
                depth: item.depth,
                multiPv: item.multiPv || 1,
                searchMoves: item.searchMoves || null,
                maxTimeMs: item.maxTimeMs || 4500
              });
              if (res && !res.aborted) {
                if (!res.timedOut && res.plyDepth >= item.depth) this.cache.set(item.cacheKey, res);
                results.set(item.key, res);
              }
              if (onProgress) {
                onProgress(results.size, tasks.length, {
                  activeWorkers: activePool.length,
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

      return results;
    }

    /**
     * Analyzes an array of unique FENs concurrently across CPU workers.
     * Uses optional Stage 0 `fenHints` to analyze opening book and tablebase FENs quickly.
     */
    async analyzeBatch(fens, options = {}, onProgress = null) {
      const baseDepth = parseInt(options.depth, 10) || 16;
      const multiPv = options.multiPv || 3;
      const maxTimeMs = options.maxTimeMs || 6500;
      const fenHints = options.fenHints instanceof Map ? options.fenHints : null;
      const uniqueFens = Array.from(new Set(fens));

      await this.init();

      const tasks = uniqueFens.map((fen) => {
        const hint = fenHints ? fenHints.get(fen) : null;
        if (hint?.isBook || hint?.isTablebase) {
          return {
            key: fen,
            fen,
            depth: Math.min(10, baseDepth),
            multiPv: 1,
            maxTimeMs: 550
          };
        }
        return {
          key: fen,
          fen,
          depth: baseDepth,
          multiPv: options.forceFullMultiPv ? multiPv : Math.min(2, multiPv),
          maxTimeMs
        };
      });

      return this.analyzeTasks(tasks, onProgress);
    }

    /**
     * Streams live progressive Stockfish 19 Lite analysis (fixed depths OR Unlimited `∞` depth).
     */
    async analyzeLive(fen, options = {}, onUpdate = null) {
      const reqId = ++this.liveRequestId;
      const depthUnit = options.depthUnit === 'moves' ? 'moves' : 'plies';
      const unlimited = isUnlimitedDepthOption(options.depth) || options.unlimited === true;
      const depth = unlimited ? UNLIMITED_DEPTH_CAP : (parseInt(options.depth, 10) || (depthUnit === 'moves' ? 18 : 22));
      const targetPlies = unlimited ? UNLIMITED_DEPTH_CAP : (depthUnit === 'moves' ? movesToPlies(depth) : depth);
      const multiPv = options.multiPv || 3;
      const maxTimeMs = unlimited
        ? UNLIMITED_MAX_TIME_MS
        : (options.maxTimeMs || Math.max(6000, targetPlies * 450));
      const cacheKey = `${fen}|d${depth}|u${depthUnit}|pv${multiPv}`;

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

      if (!options.skipCache && onUpdate) {
        for (const [k, v] of this.cache.entries()) {
          if (k.startsWith(`${fen}|`) && (!v.depthUnit || v.depthUnit === depthUnit) && v.pvLines && v.pvLines.length >= Math.min(multiPv, 2)) {
            onUpdate(v, false);
            break;
          }
        }
      }

      await this.init();
      if (reqId !== this.liveRequestId) return null;

      if (this.useFallback) {
        const fallbackDepth = Math.min(4, Math.max(2, Math.floor(targetPlies / 4)));
        const res = LocalFallbackEngine.analyzePosition(fen, {
          depth: fallbackDepth,
          multiPv,
          maxTimeMs: Math.min(maxTimeMs, 500)
        });
        this.cache.set(cacheKey, res);
        if (reqId === this.liveRequestId && onUpdate) onUpdate(res, true);
        return res;
      }

      const lw = await this._ensureLiveWorker();
      if (reqId !== this.liveRequestId) return null;

      const res = await lw.analyze(fen, {
        depth: unlimited ? 'infinite' : depth,
        depthUnit,
        unlimited,
        multiPv,
        maxTimeMs,
        isCancelled: () => reqId !== this.liveRequestId,
        onProgress: (partial) => {
          if (reqId === this.liveRequestId && onUpdate) {
            onUpdate(partial, false);
          }
        }
      });

      if (!res || res.aborted || reqId !== this.liveRequestId) return null;
      if (!res.timedOut && !unlimited && res.depth >= depth) {
        this.cache.set(cacheKey, res);
      } else if (!res.timedOut && (res.plyDepth || res.depth) >= 10) {
        this.cache.set(`${fen}|d${res.depth}|u${depthUnit}|pv${multiPv}`, res);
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
      this._initPromise = null;
      this.liveWorkerInitPromise = null;
      for (const w of this.workers) w.terminate();
      this.workers = [];
      if (this.liveWorker) {
        this.liveWorker.terminate();
        this.liveWorker = null;
      }
    }
  }

  return {
    FULL_MOVE_DEPTH_MULTIPLIER,
    UNLIMITED_DEPTH_CAP,
    PLAY_ENGINE_PRESETS,
    movesToPlies,
    pliesToMoves,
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
