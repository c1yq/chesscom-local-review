/**
 * Authentic Chess.com Board Sound Engine + Web Audio Fallback Synthesizer.
 * - Plays official Chess.com sound themes (default, nature, metal, marble, space, newspaper, beat)
 *   as well as custom user sound URLs synced from Chess.com's :root --theme-sound-set-mp3-* variables.
 * - Matches Chess.com's exact sound selection priority (shared.eager.js lCe):
 *   checkmate/game-end -> move-check -> promote -> capture -> castle -> move-opponent -> move-self.
 * - Includes an instant Web Audio API wooden piece synthesizer fallback if offline.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ChessSounds = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const CHESSCOM_SOUNDS_CDN = 'https://images.chesscomfiles.com/chess-themes/sounds/_MP3_';

  const SOUND_THEMES = {
    default: 'Default',
    nature: 'Nature',
    metal: 'Metal',
    marble: 'Marble',
    space: 'Space',
    newspaper: 'Newspaper',
    beat: 'Beat'
  };

  const SOUND_KEYS = [
    'move-self',
    'move-opponent',
    'capture',
    'castle',
    'move-check',
    'promote',
    'game-start',
    'game-end',
    'illegal',
    'notify',
    'tenseconds',
    'premove'
  ];

  function buildSoundUrlMapForTheme(soundTheme = 'default') {
    const theme = SOUND_THEMES[soundTheme] ? soundTheme : 'default';
    const map = {};
    for (const key of SOUND_KEYS) {
      map[key] = `${CHESSCOM_SOUNDS_CDN}/${theme}/${key}.mp3`;
    }
    return map;
  }

  /**
   * Determines which Chess.com sound key to play for a move (1:1 with shared.eager.js lCe).
   * @param {object} move
   * @param {object} [opts] { isOpponent?: boolean }
   * @returns {string}
   */
  function getSoundKeyForMove(move, opts = {}) {
    if (!move) return 'move-self';
    const san = move.san || '';
    if (move.isCheckmate || move.isCheck || move.givesCheck || /[+#]$/.test(san)) {
      return 'move-check';
    }
    if (move.promotion || san.includes('=')) {
      return 'promote';
    }
    if (move.captured || san.includes('x')) {
      return 'capture';
    }
    if (move.isCastle || /^O-O(-O)?/.test(san)) {
      return 'castle';
    }
    return opts.isOpponent ? 'move-opponent' : 'move-self';
  }

  class SoundManager {
    constructor() {
      this.enabled = true;
      this.soundTheme = 'default';
      this.soundUrls = buildSoundUrlMapForTheme('default');
      this.audioCache = new Map();
      this.audioCtx = null;
    }

    setEnabled(enabled) {
      this.enabled = Boolean(enabled);
    }

    configure({ enabled, soundTheme, customSoundUrls } = {}) {
      if (typeof enabled === 'boolean') {
        this.enabled = enabled;
      }
      if (soundTheme && SOUND_THEMES[soundTheme]) {
        this.soundTheme = soundTheme;
      }
      const baseMap = buildSoundUrlMapForTheme(this.soundTheme);
      if (customSoundUrls && typeof customSoundUrls === 'object') {
        this.soundUrls = { ...baseMap, ...customSoundUrls };
      } else {
        this.soundUrls = baseMap;
      }
      this.audioCache.clear();
    }

    _getAudioContext() {
      if (typeof window === 'undefined') return null;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      if (!this.audioCtx) {
        try {
          this.audioCtx = new Ctx();
        } catch {
          return null;
        }
      }
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        this.audioCtx.resume().catch(() => {});
      }
      return this.audioCtx;
    }

    /**
     * Synthesizes a realistic wooden board thud/click/chime via Web Audio API
     * if the remote MP3 fails or when running offline.
     */
    playSynthFallback(soundKey) {
      const ctx = this._getAudioContext();
      if (!ctx) return;

      const now = ctx.currentTime;
      const playThud = (timeOffset, freqStart, freqEnd, duration, gainVal, type = 'triangle') => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freqStart, now + timeOffset);
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + timeOffset + duration);
        gain.gain.setValueAtTime(gainVal, now + timeOffset);
        gain.gain.exponentialRampToValueAtTime(0.001, now + timeOffset + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + timeOffset);
        osc.stop(now + timeOffset + duration);
      };

      switch (soundKey) {
        case 'capture':
          playThud(0, 260, 58, 0.085, 0.38, 'triangle');
          playThud(0.012, 520, 110, 0.055, 0.22, 'sine');
          break;
        case 'castle':
          playThud(0, 185, 55, 0.065, 0.30, 'triangle');
          playThud(0.075, 210, 62, 0.065, 0.28, 'triangle');
          break;
        case 'move-check':
          playThud(0, 580, 220, 0.12, 0.30, 'sine');
          playThud(0.015, 880, 440, 0.11, 0.18, 'triangle');
          break;
        case 'promote':
          playThud(0, 330, 440, 0.08, 0.24, 'sine');
          playThud(0.07, 440, 660, 0.12, 0.26, 'sine');
          break;
        case 'game-start':
          playThud(0, 392, 392, 0.09, 0.20, 'sine');
          playThud(0.08, 523.25, 523.25, 0.14, 0.22, 'sine');
          break;
        case 'game-end':
          playThud(0, 523.25, 523.25, 0.10, 0.22, 'sine');
          playThud(0.09, 659.25, 659.25, 0.18, 0.24, 'sine');
          break;
        case 'illegal':
          playThud(0, 150, 95, 0.14, 0.26, 'sawtooth');
          break;
        case 'move-opponent':
          playThud(0, 175, 52, 0.07, 0.28, 'triangle');
          break;
        case 'move-self':
        default:
          playThud(0, 195, 58, 0.07, 0.30, 'triangle');
          break;
      }
    }

    play(soundKey = 'move-self') {
      if (!this.enabled) return;
      if (typeof Audio === 'undefined') return;

      const url = this.soundUrls[soundKey] || this.soundUrls['move-self'];
      if (!url) {
        this.playSynthFallback(soundKey);
        return;
      }

      try {
        let baseAudio = this.audioCache.get(url);
        if (!baseAudio) {
          baseAudio = new Audio(url);
          baseAudio.preload = 'auto';
          this.audioCache.set(url, baseAudio);
        }
        const instance = baseAudio.cloneNode();
        instance.volume = 0.85;
        const playPromise = instance.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch(() => {
            this.playSynthFallback(soundKey);
          });
        }
      } catch {
        this.playSynthFallback(soundKey);
      }
    }

    playMove(move, opts = {}) {
      if (!this.enabled || !move) return;
      const key = getSoundKeyForMove(move, opts);
      this.play(key);
      if (move.isCheckmate || opts.isGameEnd) {
        setTimeout(() => this.play('game-end'), 120);
      }
    }
  }

  return {
    CHESSCOM_SOUNDS_CDN,
    SOUND_THEMES,
    SOUND_KEYS,
    buildSoundUrlMapForTheme,
    getSoundKeyForMove,
    SoundManager
  };
});
