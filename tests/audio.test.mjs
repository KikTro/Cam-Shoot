import test from "node:test";
import assert from "node:assert/strict";
import { AUDIO_ASSET_URLS, AudioManager } from "../src/AudioManager.js";

function createFakeAudioEnv() {
  const startedSources = [];
  const gainEvents = [];

  class FakeGainParam {
    constructor(label, initial = 1) {
      this.label = label;
      this.value = initial;
    }
    setValueAtTime(v, t) {
      this.value = v;
      gainEvents.push({ label: this.label, op: "set", v, t });
    }
    linearRampToValueAtTime(v, t) {
      this.value = v;
      gainEvents.push({ label: this.label, op: "ramp", v, t });
    }
    cancelScheduledValues(t) {
      gainEvents.push({ label: this.label, op: "cancel", t });
    }
  }

  class FakeAudioContext {
    constructor() {
      this.state = "running";
      this.currentTime = 1.0;
      this.destination = { kind: "dest" };
      this._gainIdx = 0;
    }
    resume() {
      this.state = "running";
      return Promise.resolve();
    }
    createGain() {
      this._gainIdx += 1;
      return {
        gain: new FakeGainParam(`gain-${this._gainIdx}`, 1),
        connect() {},
      };
    }
    createDynamicsCompressor() {
      return {
        threshold: { setValueAtTime() {} },
        knee: { setValueAtTime() {} },
        ratio: { setValueAtTime() {} },
        attack: { setValueAtTime() {} },
        release: { setValueAtTime() {} },
        connect() {},
      };
    }
    createOscillator() {
      return {
        type: "sine",
        frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
        start() {},
        stop() {},
      };
    }
    createBufferSource() {
      const entry = {
        buffer: null,
        startedAt: null,
        stoppedAt: null,
        onended: null,
        connect() {},
        start(when = 0) {
          this.startedAt = when;
          startedSources.push(entry);
        },
        stop(when = 0) {
          this.stoppedAt = when;
        },
      };
      return entry;
    }
    decodeAudioData(arrBuf) {
      const text = new TextDecoder().decode(arrBuf);
      return Promise.resolve({ tag: text });
    }
  }

  const fetchedUrls = [];
  const fetchFn = async (url) => {
    fetchedUrls.push(url);
    return {
      ok: true,
      async arrayBuffer() {
        return new TextEncoder().encode(`buf:${url}`).buffer;
      },
    };
  };

  return { FakeAudioContext, fetchFn, fetchedUrls, startedSources, gainEvents };
}

test("AudioManager preloads all 4 MP3 assets cleanly and throttles multi-hand laser fire", async () => {
  let fakeNowMs = 1000;
  const env = createFakeAudioEnv();
  const audio = new AudioManager({
    AudioCtx: env.FakeAudioContext,
    fetchFn: env.fetchFn,
    nowFn: () => fakeNowMs,
  });

  await audio.preload();
  assert.deepEqual(env.fetchedUrls.sort(), Object.values(AUDIO_ASSET_URLS).sort());

  audio.unlock();
  await audio.preload();
  for (const key of ["shoot", "explosion", "power", "over"]) {
    assert.ok(audio.buffers.has(key), `Missing decoded buffer for ${key}`);
  }

  // First laser fires immediately
  assert.equal(audio.playShoot(), true);
  assert.equal(env.startedSources.length, 1);
  assert.equal(env.startedSources[0].buffer.tag, "buf:./lazer.mp3");

  // Rapid multi-hand triggers inside 110ms throttle window are suppressed cleanly
  fakeNowMs += 40;
  assert.equal(audio.playShoot(), false);
  fakeNowMs += 50;
  assert.equal(audio.playShoot(), false);
  assert.equal(env.startedSources.length, 1);

  // Trigger after throttle interval plays cleanly, and >maxVoices fades oldest voice
  fakeNowMs += 50;
  assert.equal(audio.playShoot(), true);
  fakeNowMs += 150;
  assert.equal(audio.playShoot(), true);
  assert.equal(env.startedSources.length, 3);
  assert.ok(env.startedSources[0].stoppedAt !== null);
});

test("AudioManager plays explosion, single power-up, and single Game Over fade properly", async () => {
  let fakeNowMs = 5000;
  const env = createFakeAudioEnv();
  const audio = new AudioManager({
    AudioCtx: env.FakeAudioContext,
    fetchFn: env.fetchFn,
    nowFn: () => fakeNowMs,
  });

  await audio.preload();
  audio.unlock();
  await Promise.all(audio._decodePromises.values());

  // Explosion triggers cleanly once per kill (including simultaneous multi-kills staggered)
  const exploded = audio.playExplosion(2);
  assert.equal(exploded, 2);
  const expSources = env.startedSources.filter((s) => s.buffer.tag === "buf:./explosion.mp3");
  assert.equal(expSources.length, 2);
  assert.ok(expSources[1].startedAt > expSources[0].startedAt);

  // Power-up plays power.mp3 cleanly once per activation and rejects immediate re-triggers
  assert.equal(audio.playPowerUp(), true);
  assert.equal(audio.playPowerUp(), false);
  const powerSources = env.startedSources.filter((s) => s.buffer.tag === "buf:./power.mp3");
  assert.equal(powerSources.length, 1);

  // Game Over stops/fades gameplay SFX and plays over.mp3 strictly once
  assert.equal(audio.playRoundEnd(), true);
  assert.equal(audio.playRoundEnd(), false);
  const overSources = env.startedSources.filter((s) => s.buffer.tag === "buf:./over.mp3");
  assert.equal(overSources.length, 1);

  // Subsequent gameplay SFX during Game Over are ignored
  fakeNowMs += 1000;
  assert.equal(audio.playShoot(), false);
  assert.equal(audio.playExplosion(1), 0);
  assert.equal(audio.playPowerUp(), false);

  // Wait for cleanup timer, then resetGameplayAudio restores SFX bus for next round
  await new Promise((r) => setTimeout(r, 120));
  audio.resetGameplayAudio();
  assert.equal(audio._gameOverPlayed, false);
  assert.equal(audio.playShoot(), true);
});

test("AudioManager handles home.mp3 & play.mp3 switching without overlap, autoplay queue, and independent volumes", async () => {
  const env = createFakeAudioEnv();
  const fakeTracks = {};
  let blockNextAutoplay = true;

  const createAudioEl = (url, key) => {
    const el = {
      url,
      key,
      loop: true,
      volume: 0,
      currentTime: 0,
      paused: true,
      play() {
        if (blockNextAutoplay) {
          blockNextAutoplay = false;
          return Promise.reject(new Error("NotAllowedError"));
        }
        this.paused = false;
        return Promise.resolve();
      },
      pause() {
        this.paused = true;
      },
    };
    fakeTracks[key] = el;
    return el;
  };

  const audio = new AudioManager({
    AudioCtx: env.FakeAudioContext,
    fetchFn: env.fetchFn,
    createAudioEl,
    storage: false,
    musicVolume: 0.8,
    sfxVolume: 0.9,
  });

  await audio.preload();
  assert.equal(fakeTracks.home.url, "./home.mp3");
  assert.equal(fakeTracks.play.url, "./play.mp3");
  assert.equal(fakeTracks.home.loop, true);
  assert.equal(fakeTracks.play.loop, true);

  // Simulate autoplay rejection before first user gesture
  audio.playMusic("home", { fadeMs: 0 });
  await Promise.resolve();
  assert.equal(audio._pendingMusicKey, "home");

  // User gesture via unlock() automatically launches queued home.mp3
  audio.unlock();
  await audio.preload();
  assert.equal(fakeTracks.home.paused, false);
  assert.equal(fakeTracks.play.paused, true);
  assert.ok(Math.abs(fakeTracks.home.volume - 0.8) < 1e-6);

  // Starting gameplay transitions cleanly to play.mp3 and stops home.mp3 (never both playing)
  audio.playMusic("play", { fadeMs: 0, restart: true });
  assert.equal(fakeTracks.play.paused, false);
  assert.equal(fakeTracks.home.paused, true);
  assert.equal(fakeTracks.play.volume, 0.8);

  // Changing music volume does NOT touch SFX master gain; changing SFX does NOT touch music volume
  audio.setMusicVolume(0.25);
  assert.ok(Math.abs(fakeTracks.play.volume - 0.25) < 1e-6);
  assert.equal(audio.sfxVolume, 0.9);
  assert.ok(Math.abs(audio._sfxMasterGain.gain.value - 0.9) < 1e-6);

  audio.setSfxVolume(0.35);
  assert.ok(Math.abs(audio._sfxMasterGain.gain.value - 0.35) < 1e-6);
  assert.equal(audio.musicVolume, 0.25);
  assert.ok(Math.abs(fakeTracks.play.volume - 0.25) < 1e-6);

  // Muting silences both while preserving independent volume slider settings
  audio.setMuted(true);
  assert.equal(fakeTracks.play.volume, 0);
  assert.equal(audio._masterGain.gain.value, 0);
  audio.setMuted(false);
  assert.ok(Math.abs(fakeTracks.play.volume - 0.25) < 1e-6);
  assert.ok(Math.abs(audio._sfxMasterGain.gain.value - 0.35) < 1e-6);

  // Game Over stops play.mp3 cleanly while triggering over.mp3
  assert.equal(audio.playRoundEnd(), true);
  await new Promise((r) => setTimeout(r, 170));
  assert.equal(fakeTracks.play.paused, true);
});
