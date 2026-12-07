/**
 * AudioManager
 *
 * Manages preloaded MP3 sound effects (lazer.mp3, explosion.mp3, power.mp3, over.mp3)
 * and looping background music tracks (home.mp3, play.mp3) with independent MUSIC
 * and SFX volume sliders, persistent settings, autoplay unlock fallback, smooth
 * transitions, and zero simultaneous track overlap.
 */

export const AUDIO_ASSET_URLS = Object.freeze({
  shoot: "./lazer.mp3",
  explosion: "./explosion.mp3",
  power: "./power.mp3",
  over: "./over.mp3",
});

export const MUSIC_ASSET_URLS = Object.freeze({
  home: "./home.mp3",
  play: "./play.mp3",
});

const SOUND_SETTINGS = Object.freeze({
  shoot: { gain: 0.24, minIntervalMs: 110, maxVoices: 2 },
  explosion: { gain: 0.44, minIntervalMs: 0, maxVoices: 3 },
  power: { gain: 0.5, minIntervalMs: 250, maxVoices: 1 },
  over: { gain: 0.54, minIntervalMs: 0, maxVoices: 1 },
});

const AUDIO_STORAGE_KEY = "cam_shoot_audio_settings";

function clamp01(value, fallback = 1) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n));
}

export class AudioManager {
  /**
   * @param {object} [options] Optional dependencies for testing
   */
  constructor(options = {}) {
    /** @type {AudioContext | null} */
    this.ctx = null;

    const saved = options.storage === false ? {} : this._loadSettings();
    this.musicVolume = clamp01(options.musicVolume ?? saved.musicVolume, 0.7);
    this.sfxVolume = clamp01(options.sfxVolume ?? saved.sfxVolume, 1.0);
    this.muted = Boolean(options.muted ?? saved.muted ?? false);
    this._persistEnabled = options.storage !== false;

    this._nowFn =
      options.nowFn || (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
    this._fetchFn =
      options.fetchFn !== undefined
        ? options.fetchFn
        : typeof fetch === "function"
        ? (...args) => fetch(...args)
        : null;
    this._AudioCtx =
      options.AudioCtx !== undefined
        ? options.AudioCtx
        : typeof window !== "undefined"
        ? window.AudioContext || window.webkitAudioContext || null
        : null;
    this._createAudioEl =
      options.createAudioEl !== undefined
        ? options.createAudioEl
        : (url) => {
            if (typeof Audio !== "function") return null;
            const el = new Audio(url);
            el.loop = true;
            el.preload = "auto";
            el.volume = 0;
            return el;
          };

    this.supported = Boolean(options.supported ?? this._AudioCtx);

    this._lastShootSoundMs = -Infinity;
    this._lastHitSoundMs = -Infinity;
    this._lastPowerSoundMs = -Infinity;
    this._gameOverPlayed = false;
    this._fadeTimerId = null;

    /** @type {Map<string, ArrayBuffer>} */
    this._rawBuffers = new Map();
    /** @type {Map<string, AudioBuffer>} */
    this.buffers = new Map();
    /** @type {Map<string, Promise<ArrayBuffer | null>>} */
    this._fetchPromises = new Map();
    /** @type {Map<string, Promise<AudioBuffer | null>>} */
    this._decodePromises = new Map();

    this._masterGain = null;
    this._sfxMasterGain = null;
    this._compressor = null;
    this._sfxBus = null;
    this._overBus = null;

    /** @type {Record<string, Array<{ source: AudioBufferSourceNode, gainNode: GainNode, startTime?: number }>>} */
    this._voices = {
      shoot: [],
      explosion: [],
      power: [],
      over: [],
    };
    /** @type {Set<AudioNode & { stop?: (when?: number) => void }>} */
    this._activeSynthNodes = new Set();

    // Streaming looping music elements (single instance per track to prevent overlap/leaks)
    /** @type {Record<string, any>} */
    this._musicTracks = {
      home: null,
      play: null,
    };
    this._desiredMusicKey = null;
    this._currentMusicKey = null;
    this._pendingMusicKey = null;
    this._musicDuckFactor = 1.0;
    /** @type {Map<string, ReturnType<typeof setInterval>>} */
    this._musicFadeIntervals = new Map();
    /** @type {Map<string, number>} */
    this._musicFadeScalars = new Map([
      ["home", 0],
      ["play", 0],
    ]);

    if (options.autoPreload !== false) {
      this.preload();
    }
  }

  /**
   * Preloads all MP3 sound effects and prepares looping music tracks.
   */
  preload() {
    for (const key of Object.keys(MUSIC_ASSET_URLS)) {
      this._getOrCreateMusicTrack(key);
    }

    if (!this._fetchFn || !this.supported) {
      return Promise.resolve();
    }
    const tasks = Object.entries(AUDIO_ASSET_URLS).map(([key, url]) => this._fetchAsset(key, url));
    return Promise.all(tasks).then(() => {
      if (this.ctx) {
        return this._decodeAllPending();
      }
      return undefined;
    });
  }

  /**
   * Unlocks Web Audio on user interaction, decodes SFX, and starts any queued
   * background music that browser autoplay blocked before interaction.
   */
  unlock() {
    if (this.supported) {
      try {
        if (!this.ctx && this._AudioCtx) {
          this.ctx = new this._AudioCtx();
          this._setupGraph();
        }
        if (this.ctx && this.ctx.state === "suspended" && typeof this.ctx.resume === "function") {
          this.ctx.resume().catch(() => {});
        }
        if (this.ctx) {
          this._decodeAllPending();
        }
      } catch {
        this.supported = false;
      }
    }

    if (this._pendingMusicKey && this._pendingMusicKey === this._desiredMusicKey) {
      const pendingKey = this._pendingMusicKey;
      this._pendingMusicKey = null;
      this.playMusic(pendingKey, { fadeMs: 220, restart: false });
    }
  }

  setMusicVolume(value) {
    this.musicVolume = clamp01(value, this.musicVolume);
    this._saveSettings();
    this._applyActiveMusicVolumes();
  }

  setSfxVolume(value) {
    this.sfxVolume = clamp01(value, this.sfxVolume);
    this._saveSettings();
    if (this._sfxMasterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this._sfxMasterGain.gain.cancelScheduledValues?.(now);
      this._sfxMasterGain.gain.setValueAtTime(this.sfxVolume, now);
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    this._saveSettings();
    if (this._masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this._masterGain.gain.cancelScheduledValues?.(now);
      this._masterGain.gain.setValueAtTime(this.muted ? 0 : 1, now);
    }
    this._applyActiveMusicVolumes();
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /**
   * Gently scales active music volume without affecting slider settings (e.g. pause).
   */
  setMusicDuck(factor = 1) {
    this._musicDuckFactor = clamp01(factor, 1);
    this._applyActiveMusicVolumes();
  }

  /**
   * Starts looping the requested background track ("home" or "play"), immediately
   * stopping/fading out any other background track so two songs never play together.
   *
   * @param {"home" | "play"} key
   * @param {{ fadeMs?: number, restart?: boolean }} [options]
   */
  playMusic(key, { fadeMs = 240, restart = false } = {}) {
    if (!MUSIC_ASSET_URLS[key]) return false;

    const alreadyActive =
      this._desiredMusicKey === key &&
      this._currentMusicKey === key &&
      !this._pendingMusicKey;

    this._desiredMusicKey = key;

    // Ensure the opposite track is cleanly faded/stopped (never overlap)
    for (const otherKey of Object.keys(MUSIC_ASSET_URLS)) {
      if (otherKey !== key) {
        this._stopMusicTrack(otherKey, { fadeMs: Math.min(fadeMs, 160), resetPos: true });
      }
    }

    const track = this._getOrCreateMusicTrack(key);
    if (!track) return false;

    if (alreadyActive && !restart && track.paused === false) {
      this._applyTrackVolume(key);
      return true;
    }

    this._clearMusicFadeInterval(key);

    if (restart) {
      try {
        track.currentTime = 0;
      } catch {
        // Ignore seek errors on unbuffered elements
      }
    }

    const targetScalar = 1;
    const startScalar = restart ? 0 : this._musicFadeScalars.get(key) ?? 0;
    this._musicFadeScalars.set(key, fadeMs > 0 ? startScalar : targetScalar);
    this._applyTrackVolume(key);

    try {
      const playRet = track.play?.();
      this._currentMusicKey = key;
      this._pendingMusicKey = null;

      if (playRet && typeof playRet.catch === "function") {
        playRet.catch(() => {
          // Autoplay blocked before user gesture -> retry in unlock() if still on this screen
          if (this._desiredMusicKey === key) {
            this._currentMusicKey = null;
            this._pendingMusicKey = key;
          }
        });
      }
    } catch {
      this._currentMusicKey = null;
      this._pendingMusicKey = key;
      return false;
    }

    if (fadeMs > 0) {
      this._animateTrackScalar(key, startScalar, targetScalar, fadeMs);
    } else {
      this._musicFadeScalars.set(key, targetScalar);
      this._applyTrackVolume(key);
    }

    return true;
  }

  /**
   * Stops/fades out all background music cleanly.
   */
  stopMusic({ fadeMs = 160 } = {}) {
    this._desiredMusicKey = null;
    this._currentMusicKey = null;
    this._pendingMusicKey = null;

    for (const key of Object.keys(MUSIC_ASSET_URLS)) {
      this._stopMusicTrack(key, { fadeMs, resetPos: true });
    }
  }

  /**
   * Prepares AudioManager for a fresh gameplay round: cancels pending fades,
   * clears any leftover Game Over cue, and restores full SFX bus gain.
   */
  resetGameplayAudio() {
    this._gameOverPlayed = false;
    this._clearFadeTimer();
    this._stopVoicesForKey("over", 0.04);

    if (this._sfxBus && this.ctx) {
      const now = this.ctx.currentTime;
      this._sfxBus.gain.cancelScheduledValues?.(now);
      this._sfxBus.gain.setValueAtTime(1, now);
    }
  }

  /**
   * Immediately fades out and stops active gameplay SFX (lasers, explosions,
   * power-up, chimes) without silencing Game Over cues on the separate bus.
   */
  stopGameplayAudio({ fadeSec = 0.08 } = {}) {
    this._clearFadeTimer();

    if (this._sfxBus && this.ctx) {
      const now = this.ctx.currentTime;
      const current = this._sfxBus.gain.value ?? 1;
      this._sfxBus.gain.cancelScheduledValues?.(now);
      this._sfxBus.gain.setValueAtTime(Math.max(current, 0.0001), now);
      if (fadeSec > 0 && typeof this._sfxBus.gain.linearRampToValueAtTime === "function") {
        this._sfxBus.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
      } else {
        this._sfxBus.gain.setValueAtTime(0, now);
      }
    }

    const cleanupDelayMs = Math.max(0, Math.round((fadeSec + 0.02) * 1000));
    const stopAll = () => {
      this._stopVoicesForKey("shoot", 0);
      this._stopVoicesForKey("explosion", 0);
      this._stopVoicesForKey("power", 0);
      this._stopAllSynthNodes();
    };

    if (cleanupDelayMs === 0) {
      stopAll();
    } else {
      this._fadeTimerId = setTimeout(() => {
        this._fadeTimerId = null;
        stopAll();
      }, cleanupDelayMs);
    }
  }

  playShoot() {
    if (!this._canPlay() || this._gameOverPlayed) return false;
    const nowMs = this._nowFn();
    if (nowMs - this._lastShootSoundMs < SOUND_SETTINGS.shoot.minIntervalMs) {
      return false;
    }
    this._lastShootSoundMs = nowMs;
    return this._playSample("shoot", this._sfxBus, 0);
  }

  /**
   * Plays explosion.mp3 once per destroyed enemy (staggered slightly on multi-kills).
   * @param {number} [killCount=1]
   */
  playExplosion(killCount = 1) {
    if (!this._canPlay() || this._gameOverPlayed) return 0;
    const count = Math.min(Math.max(0, Math.floor(killCount)), SOUND_SETTINGS.explosion.maxVoices);
    let played = 0;
    for (let i = 0; i < count; i++) {
      if (this._playSample("explosion", this._sfxBus, i * 0.045)) {
        played += 1;
      }
    }
    return played;
  }

  /**
   * Plays power.mp3 once when the weapon power-up activates.
   */
  playPowerUp() {
    if (!this._canPlay() || this._gameOverPlayed) return false;
    const nowMs = this._nowFn();
    if (nowMs - this._lastPowerSoundMs < SOUND_SETTINGS.power.minIntervalMs) {
      return false;
    }
    this._lastPowerSoundMs = nowMs;

    if (this.buffers.has("power")) {
      return this._playSample("power", this._sfxBus, 0);
    }

    const pending = this._ensureDecode("power");
    if (pending) {
      pending.then((buf) => {
        if (buf && !this.muted && !this._gameOverPlayed) {
          this._playSample("power", this._sfxBus, 0);
        }
      });
    }
    return false;
  }

  /**
   * Stops/fades ongoing gameplay audio & music, and plays over.mp3 once on Game Over.
   */
  playRoundEnd() {
    if (this._gameOverPlayed) return false;
    this._gameOverPlayed = true;

    this.stopMusic({ fadeMs: 140 });
    this.stopGameplayAudio({ fadeSec: 0.08 });
    if (!this._canPlay()) return false;

    if (this.buffers.has("over")) {
      return this._playSample("over", this._overBus, 0.04);
    }

    const pending = this._ensureDecode("over");
    if (pending) {
      pending.then((buf) => {
        if (buf && !this.muted && this._gameOverPlayed) {
          this._playSample("over", this._overBus, 0);
        }
      });
    }
    return false;
  }

  playHit(combo = 1) {
    if (!this._canPlay() || this._gameOverPlayed) return;
    const nowMs = this._nowFn();
    if (nowMs - this._lastHitSoundMs < 55) return;
    this._lastHitSoundMs = nowMs;

    const now = this.ctx.currentTime;
    const semitoneBoost = Math.min(Math.max(0, combo - 1), 10);
    const baseFreq = 520 * Math.pow(2, semitoneBoost / 12);

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = "triangle";
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.35, now + 0.08);

    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

    osc.connect(gain);
    gain.connect(this._sfxBus || this.ctx.destination);

    this._trackSynthNode(osc);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  playPlayerDamage() {
    if (!this._canPlay()) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(150, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.22);

    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

    osc.connect(gain);
    gain.connect(this._sfxBus || this.ctx.destination);
    this._trackSynthNode(osc);
    osc.start(now);
    osc.stop(now + 0.25);
  }

  playHeal() {
    if (!this._canPlay() || this._gameOverPlayed) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 783.99];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.06;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, t);

      gain.gain.setValueAtTime(0.11, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);

      osc.connect(gain);
      gain.connect(this._sfxBus || this.ctx.destination);
      this._trackSynthNode(osc);
      osc.start(t);
      osc.stop(t + 0.17);
    });
  }

  _canPlay() {
    if (this.muted || !this.supported) return false;
    if (!this.ctx) {
      this.unlock();
    }
    return Boolean(this.ctx && this.ctx.state === "running");
  }

  _setupGraph() {
    if (!this.ctx) return;
    const masterGain = this.ctx.createGain();
    masterGain.gain.setValueAtTime(this.muted ? 0 : 1, this.ctx.currentTime);
    masterGain.connect(this.ctx.destination);
    this._masterGain = masterGain;

    // Independent SFX master gain (controlled cleanly by sfxVolume 0..100%)
    const sfxMasterGain = this.ctx.createGain();
    sfxMasterGain.gain.setValueAtTime(this.sfxVolume, this.ctx.currentTime);
    sfxMasterGain.connect(masterGain);
    this._sfxMasterGain = sfxMasterGain;

    let sfxDest = sfxMasterGain;
    if (typeof this.ctx.createDynamicsCompressor === "function") {
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold?.setValueAtTime?.(-10, this.ctx.currentTime);
      comp.knee?.setValueAtTime?.(12, this.ctx.currentTime);
      comp.ratio?.setValueAtTime?.(6, this.ctx.currentTime);
      comp.attack?.setValueAtTime?.(0.003, this.ctx.currentTime);
      comp.release?.setValueAtTime?.(0.12, this.ctx.currentTime);
      comp.connect(sfxMasterGain);
      this._compressor = comp;
      sfxDest = comp;
    }

    const sfxBus = this.ctx.createGain();
    sfxBus.gain.setValueAtTime(1, this.ctx.currentTime);
    sfxBus.connect(sfxDest);
    this._sfxBus = sfxBus;

    const overBus = this.ctx.createGain();
    overBus.gain.setValueAtTime(1, this.ctx.currentTime);
    overBus.connect(sfxMasterGain);
    this._overBus = overBus;
  }

  _getOrCreateMusicTrack(key) {
    if (this._musicTracks[key]) return this._musicTracks[key];
    const url = MUSIC_ASSET_URLS[key];
    if (!url || typeof this._createAudioEl !== "function") return null;
    try {
      const el = this._createAudioEl(url, key);
      if (el) {
        el.loop = true;
        this._musicTracks[key] = el;
      }
      return el;
    } catch {
      return null;
    }
  }

  _stopMusicTrack(key, { fadeMs = 140, resetPos = true } = {}) {
    const track = this._musicTracks[key];
    if (!track) return;

    this._clearMusicFadeInterval(key);
    const startScalar = this._musicFadeScalars.get(key) ?? (track.volume > 0 ? 1 : 0);

    const finalize = () => {
      this._musicFadeScalars.set(key, 0);
      this._applyTrackVolume(key);
      try {
        track.pause?.();
        if (resetPos) {
          track.currentTime = 0;
        }
      } catch {
        // Ignore pause/seek errors on uninitialized elements
      }
    };

    if (fadeMs <= 0 || startScalar <= 0.01) {
      finalize();
      return;
    }

    this._animateTrackScalar(key, startScalar, 0, fadeMs, () => {
      if (this._desiredMusicKey !== key) {
        finalize();
      }
    });
  }

  _animateTrackScalar(key, from, to, durationMs, onDone = null) {
    this._clearMusicFadeInterval(key);
    const stepMs = 25;
    const steps = Math.max(1, Math.round(durationMs / stepMs));
    let tick = 0;

    this._musicFadeScalars.set(key, from);
    this._applyTrackVolume(key);

    const timer = setInterval(() => {
      tick += 1;
      const t = Math.min(1, tick / steps);
      const val = from + (to - from) * t;
      this._musicFadeScalars.set(key, val);
      this._applyTrackVolume(key);

      if (t >= 1) {
        this._clearMusicFadeInterval(key);
        onDone?.();
      }
    }, stepMs);

    this._musicFadeIntervals.set(key, timer);
  }

  _clearMusicFadeInterval(key) {
    const existing = this._musicFadeIntervals.get(key);
    if (existing !== undefined) {
      clearInterval(existing);
      this._musicFadeIntervals.delete(key);
    }
  }

  _applyActiveMusicVolumes() {
    for (const key of Object.keys(MUSIC_ASSET_URLS)) {
      this._applyTrackVolume(key);
    }
  }

  _applyTrackVolume(key) {
    const track = this._musicTracks[key];
    if (!track) return;
    const scalar = this._musicFadeScalars.get(key) ?? 0;
    const vol = this.muted ? 0 : clamp01(this.musicVolume * this._musicDuckFactor * scalar, 0);
    try {
      track.volume = vol;
    } catch {
      // Ignore read-only volume in non-standard mocks
    }
  }

  _loadSettings() {
    try {
      if (typeof window === "undefined" || !window.localStorage) return {};
      const raw = window.localStorage.getItem(AUDIO_STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  _saveSettings() {
    if (!this._persistEnabled) return;
    try {
      if (typeof window === "undefined" || !window.localStorage) return;
      window.localStorage.setItem(
        AUDIO_STORAGE_KEY,
        JSON.stringify({
          musicVolume: Number(this.musicVolume.toFixed(2)),
          sfxVolume: Number(this.sfxVolume.toFixed(2)),
          muted: this.muted,
        })
      );
    } catch {
      // Ignore storage errors in restricted browsing contexts
    }
  }

  _fetchAsset(key, url) {
    if (this._rawBuffers.has(key)) {
      return Promise.resolve(this._rawBuffers.get(key));
    }
    if (this._fetchPromises.has(key)) {
      return this._fetchPromises.get(key);
    }

    const promise = Promise.resolve()
      .then(() => this._fetchFn(url))
      .then((res) => {
        if (!res || res.ok === false) return null;
        return res.arrayBuffer();
      })
      .then((arrBuf) => {
        if (arrBuf) {
          this._rawBuffers.set(key, arrBuf);
        }
        return arrBuf;
      })
      .catch(() => null);

    this._fetchPromises.set(key, promise);
    return promise;
  }

  _decodeAllPending() {
    if (!this.ctx) return Promise.resolve();
    const tasks = Object.keys(AUDIO_ASSET_URLS).map((key) => this._ensureDecode(key));
    return Promise.all(tasks);
  }

  _ensureDecode(key) {
    if (!this.ctx || typeof this.ctx.decodeAudioData !== "function") return null;
    if (this.buffers.has(key)) {
      return Promise.resolve(this.buffers.get(key));
    }
    if (this._decodePromises.has(key)) {
      return this._decodePromises.get(key);
    }

    const raw = this._rawBuffers.get(key);
    const waitRaw = raw ? Promise.resolve(raw) : this._fetchAsset(key, AUDIO_ASSET_URLS[key]);

    const decodePromise = waitRaw
      .then((buf) => {
        if (!buf || !this.ctx) return null;
        const copy = typeof buf.slice === "function" ? buf.slice(0) : buf;
        return new Promise((resolve) => {
          try {
            const ret = this.ctx.decodeAudioData(
              copy,
              (decoded) => resolve(decoded),
              () => resolve(null)
            );
            if (ret && typeof ret.then === "function") {
              ret.then(resolve, () => resolve(null));
            }
          } catch {
            resolve(null);
          }
        });
      })
      .then((decoded) => {
        if (decoded) {
          this.buffers.set(key, decoded);
        } else {
          this._decodePromises.delete(key);
        }
        return decoded;
      });

    this._decodePromises.set(key, decodePromise);
    return decodePromise;
  }

  _playSample(key, busNode, delaySec = 0) {
    const buffer = this.buffers.get(key);
    if (!buffer || !this.ctx) return false;

    const settings = SOUND_SETTINGS[key] || { gain: 0.4, maxVoices: 2 };
    const voiceList = this._voices[key] || (this._voices[key] = []);
    const now = this.ctx.currentTime;
    const when = now + Math.max(0, delaySec);

    while (voiceList.length >= settings.maxVoices) {
      const oldest = voiceList.shift();
      this._fadeAndStopVoice(oldest, 0.02);
    }

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;

    const gainNode = this.ctx.createGain();
    gainNode.gain.setValueAtTime(settings.gain, when);

    source.connect(gainNode);
    gainNode.connect(busNode || this.ctx.destination);

    const entry = { source, gainNode, startTime: when };
    voiceList.push(entry);

    source.onended = () => {
      const idx = voiceList.indexOf(entry);
      if (idx >= 0) voiceList.splice(idx, 1);
    };

    source.start(when);
    return true;
  }

  _fadeAndStopVoice(entry, fadeSec = 0.02) {
    if (!entry || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      const g = entry.gainNode?.gain;
      if (g) {
        g.cancelScheduledValues?.(now);
        g.setValueAtTime(Math.max(g.value ?? 0.2, 0.0001), now);
        if (fadeSec > 0 && typeof g.linearRampToValueAtTime === "function") {
          g.linearRampToValueAtTime(0.0001, now + fadeSec);
        } else {
          g.setValueAtTime(0, now);
        }
      }
      const stopAt = Math.max(entry.startTime ?? now, now + fadeSec + 0.005);
      entry.source?.stop?.(stopAt);
    } catch {
      // Ignore already-stopped AudioBufferSourceNode errors
    }
  }

  _stopVoicesForKey(key, fadeSec = 0) {
    const list = this._voices[key];
    if (!list || list.length === 0) return;
    while (list.length > 0) {
      const entry = list.shift();
      this._fadeAndStopVoice(entry, fadeSec);
    }
  }

  _trackSynthNode(node) {
    this._activeSynthNodes.add(node);
    node.onended = () => {
      this._activeSynthNodes.delete(node);
    };
  }

  _stopAllSynthNodes() {
    for (const node of this._activeSynthNodes) {
      try {
        node.stop?.();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    this._activeSynthNodes.clear();
  }

  _clearFadeTimer() {
    if (this._fadeTimerId !== null) {
      clearTimeout(this._fadeTimerId);
      this._fadeTimerId = null;
    }
  }
}
