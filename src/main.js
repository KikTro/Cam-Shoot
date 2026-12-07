/**
 * Application Coordinator (main.js)
 *
 * Connects CameraManager, HandTracker, MultiHandManager, InputManager,
 * GameState, Renderer, and AudioManager into a smooth requestAnimationFrame loop
 * supporting multi-person, multi-hand tracking and continuous automatic shooting.
 */

import { GAME_CONFIG, TRACKING_CONFIG } from "./config.js";
import { CameraManager } from "./CameraManager.js";
import { HandTracker } from "./HandTracker.js";
import { MultiHandManager } from "./MultiHandManager.js";
import { InputManager } from "./InputManager.js";
import { GameState } from "./GameState.js";
import { Renderer } from "./Renderer.js";
import { AudioManager } from "./AudioManager.js";

// DOM references
const canvas = document.getElementById("game-canvas");
const blastLayer = document.getElementById("blast-layer");
const powerUpCenterBanner = document.getElementById("powerup-center-banner");
const webcamVideo = document.getElementById("webcam-video");
const previewOverlay = document.getElementById("preview-overlay");
const previewPlaceholder = document.getElementById("preview-placeholder");
const cameraPanel = document.getElementById("camera-panel");
const cameraFeedWrap = document.getElementById("camera-feed-wrap");

const hudBar = document.getElementById("hud-bar");
const hudScore = document.getElementById("hud-score");
const hudHighScore = document.getElementById("hud-highscore");
const hudHpCell = document.querySelector(".holo-hp-cell");
const hudHpFill = document.getElementById("hud-hp-fill");
const hudHpText = document.getElementById("hud-hp-text");
const hudHealTag = document.getElementById("hud-heal-tag");
const hudHpTrack = document.querySelector(".pixel-hp-track");
const hudPowerUp = document.getElementById("hud-powerup");
const hudPowerUpTimer = document.getElementById("hud-powerup-timer");
const hudTimer = document.getElementById("hud-timer");

const statusStrip = document.getElementById("status-strip");
const gestureBadge = document.getElementById("gesture-badge");
const gestureStatusText = document.getElementById("gesture-status-text");

const startScreen = document.getElementById("start-screen");
const settingsScreen = document.getElementById("settings-screen");
const pauseScreen = document.getElementById("pause-screen");
const resultsScreen = document.getElementById("results-screen");

const cameraStatusBox = document.getElementById("camera-status-box");
const cameraStatusMsg = document.getElementById("camera-status-msg");
const btnRetryCamera = document.getElementById("btn-retry-camera");

const btnStartCamera = document.getElementById("btn-start-camera");
const btnOpenSettings = document.getElementById("btn-open-settings");
const btnStartMouse = document.getElementById("btn-start-mouse");
const btnModeToggle = document.getElementById("btn-mode-toggle");
const btnPause = document.getElementById("btn-pause");
const btnRestart = document.getElementById("btn-restart");
const btnMute = document.getElementById("btn-mute");
const btnTogglePreview = document.getElementById("btn-toggle-preview");

const sliderMusicVol = document.getElementById("slider-music-vol");
const valMusicVol = document.getElementById("val-music-vol");
const sliderSfxVol = document.getElementById("slider-sfx-vol");
const valSfxVol = document.getElementById("val-sfx-vol");
const btnSettingsMute = document.getElementById("btn-settings-mute");
const btnSettingsBack = document.getElementById("btn-settings-back");

const btnResume = document.getElementById("btn-resume");
const btnPauseRestart = document.getElementById("btn-pause-restart");
const btnPauseMenu = document.getElementById("btn-pause-menu");

const resScore = document.getElementById("res-score");
const resHighScore = document.getElementById("res-highscore");
const resSurvivalTime = document.getElementById("res-survival-time");
const btnPlayAgain = document.getElementById("btn-play-again");
const btnResultsMenu = document.getElementById("btn-results-menu");

function formatSurvivalTime(totalSec) {
  const whole = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

const HIGH_SCORE_STORAGE_KEY = "cam_shoot_high_score";

function loadHighScore() {
  try {
    const raw = window.localStorage.getItem(HIGH_SCORE_STORAGE_KEY);
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
  } catch {
    return 0;
  }
}

function saveHighScore(value) {
  try {
    window.localStorage.setItem(HIGH_SCORE_STORAGE_KEY, String(Math.floor(value)));
  } catch {
    // Ignore storage errors in restricted browsing contexts
  }
}

// Instantiate core systems
const cameraManager = new CameraManager({
  videoElement: webcamVideo,
  width: TRACKING_CONFIG.CAMERA_WIDTH,
  height: TRACKING_CONFIG.CAMERA_HEIGHT,
  facingMode: TRACKING_CONFIG.CAMERA_FACING_MODE,
});

const handTracker = new HandTracker({
  wasmBasePath: TRACKING_CONFIG.WASM_BASE_PATH,
  modelAssetPath: TRACKING_CONFIG.MODEL_ASSET_PATH,
  numHands: TRACKING_CONFIG.MAX_TRACKED_HANDS,
  minHandDetectionConfidence: TRACKING_CONFIG.MIN_HAND_DETECTION_CONFIDENCE,
  minHandPresenceConfidence: TRACKING_CONFIG.MIN_HAND_PRESENCE_CONFIDENCE,
  minTrackingConfidence: TRACKING_CONFIG.MIN_TRACKING_CONFIDENCE,
});

const multiHandManager = new MultiHandManager(TRACKING_CONFIG, GAME_CONFIG.HAND_PALETTE);
const gameState = new GameState(GAME_CONFIG);
const renderer = new Renderer(canvas, blastLayer);
const audio = new AudioManager();

const appState = {
  inputMode: "camera", // 'camera' | 'mouse'
  cameraAvailable: false,
  cameraBooting: false,
  settingsOpen: false,
  previewVisible: true,
  highScore: loadHighScore(),
  lastFrameMs: performance.now(),
  lastPowerUpBannerToken: 0,
};

const inputManager = new InputManager({
  canvas,
  shouldPreventSpace: () => gameState.phase === "playing",
  onTogglePause: () => {
    if (appState.settingsOpen && gameState.phase === "start") {
      closeSettings();
      return;
    }
    if (gameState.phase === "playing" || gameState.phase === "paused") {
      gameState.togglePause();
      audio.setMusicDuck(gameState.phase === "paused" ? 0.35 : 1);
      syncScreens();
    }
  },
  onRestart: () => {
    if (gameState.phase === "playing" || gameState.phase === "paused" || gameState.phase === "gameover") {
      startNewRound();
    }
  },
  onToggleMute: () => toggleMute(),
  onPrimaryAction: () => {
    if (gameState.phase === "start" && !appState.settingsOpen) {
      startWithCameraOrFallback();
    } else if (gameState.phase === "gameover") {
      startNewRound();
    }
  },
  onFirstUserGesture: () => audio.unlock(),
});

inputManager.attach();
window.addEventListener("pointerdown", () => audio.unlock(), { passive: true });

const resizeObserver = new ResizeObserver(() => renderer.resize());
resizeObserver.observe(canvas);
window.addEventListener("resize", () => renderer.resize());

document.addEventListener("visibilitychange", () => {
  if (document.hidden && gameState.phase === "playing") {
    gameState.pause();
    audio.setMusicDuck(0.35);
    syncScreens();
  }
});

// ---------------------------------------------------------------------------
// Camera & Tracker Initialization
// ---------------------------------------------------------------------------
async function ensureCameraAndTracker() {
  if (appState.cameraBooting) return false;
  appState.cameraBooting = true;

  setStartCameraStatus("STARTING LOCAL WEBCAM AND MULTI-HAND MODEL...", "neutral", false);
  updateGestureBadge("CAMERA STARTING...", "state-adjust");

  const camRes = await cameraManager.start();
  if (!camRes.ok) {
    appState.cameraAvailable = false;
    appState.inputMode = "mouse";
    appState.cameraBooting = false;
    setStartCameraStatus(camRes.message, "warning", camRes.status !== "unavailable");
    syncModeUI();
    return false;
  }

  const trackerRes = await handTracker.init();
  appState.cameraBooting = false;

  if (!trackerRes.ok) {
    cameraManager.stop();
    appState.cameraAvailable = false;
    appState.inputMode = "mouse";
    setStartCameraStatus(trackerRes.message, "warning", true);
    syncModeUI();
    return false;
  }

  appState.cameraAvailable = true;
  appState.inputMode = "camera";
  setStartCameraStatus(
    `SENSOR ONLINE (${handTracker.delegate} // UP TO ${TRACKING_CONFIG.MAX_TRACKED_HANDS} HANDS). AIM TO AUTO-SHOOT!`,
    "ok",
    false
  );
  syncModeUI();
  return true;
}

async function startWithCameraOrFallback() {
  audio.unlock();
  audio.stopMusic({ fadeMs: 180 });
  appState.settingsOpen = false;
  btnStartCamera.disabled = true;
  btnStartCamera.textContent = "STARTING...";

  const ok = await ensureCameraAndTracker();
  btnStartCamera.disabled = false;
  btnStartCamera.textContent = "PLAY";

  if (!ok) {
    appState.inputMode = "mouse";
  }
  startNewRound();
}

function startWithMouseMode() {
  audio.unlock();
  appState.settingsOpen = false;
  appState.inputMode = "mouse";
  syncModeUI();
  startNewRound();
}

function startNewRound() {
  appState.settingsOpen = false;
  audio.resetGameplayAudio();
  audio.setMusicDuck(1);
  audio.playMusic("play", { fadeMs: 240, restart: true });
  multiHandManager.reset();
  gameState.startRound(renderer.width, renderer.height);
  syncModeUI();
  syncScreens();
  syncHud();
}

function toggleMute() {
  audio.unlock();
  audio.toggleMute();
  syncAudioUI();
  btnMute.blur();
}

function syncAudioUI() {
  const musicPct = Math.round(audio.musicVolume * 100);
  const sfxPct = Math.round(audio.sfxVolume * 100);
  if (sliderMusicVol) sliderMusicVol.value = String(musicPct);
  if (valMusicVol) valMusicVol.textContent = `${musicPct}%`;
  if (sliderSfxVol) sliderSfxVol.value = String(sfxPct);
  if (valSfxVol) valSfxVol.textContent = `${sfxPct}%`;
  if (btnSettingsMute) {
    btnSettingsMute.textContent = audio.muted ? "MUTE ALL: ON" : "MUTE ALL: OFF";
  }
  if (btnMute) {
    btnMute.textContent = audio.muted ? "SND:OFF" : "SND:ON";
  }
}

function openSettings() {
  audio.unlock();
  appState.settingsOpen = true;
  syncAudioUI();
  syncScreens();
}

function closeSettings() {
  appState.settingsOpen = false;
  syncScreens();
}

async function toggleInputMode() {
  audio.unlock();
  if (appState.inputMode === "camera") {
    appState.inputMode = "mouse";
    syncModeUI();
  } else {
    if (!cameraManager.isReady() || handTracker.status !== "ready") {
      const ok = await ensureCameraAndTracker();
      if (!ok) return;
    }
    appState.inputMode = "camera";
    multiHandManager.reset();
    syncModeUI();
  }
  btnModeToggle.blur();
}

function togglePreviewVisibility() {
  appState.previewVisible = !appState.previewVisible;
  cameraFeedWrap.classList.toggle("is-hidden", !appState.previewVisible);
  cameraPanel.classList.toggle("is-collapsed", !appState.previewVisible);
  btnTogglePreview.textContent = appState.previewVisible ? "HIDE" : "SHOW";
  btnTogglePreview.blur();
}

// ---------------------------------------------------------------------------
// UI State Synchronization
// ---------------------------------------------------------------------------
function setStartCameraStatus(message, tone, showRetry) {
  cameraStatusMsg.textContent = message;
  cameraStatusBox.classList.toggle("is-warning", tone === "warning");
  cameraStatusBox.classList.toggle("is-ok", tone === "ok");
  btnRetryCamera.classList.toggle("is-hidden", !showRetry);
}

function syncModeUI() {
  const isCam = appState.inputMode === "camera";
  btnModeToggle.textContent = isCam ? "CAM" : "MOUSE";
  previewPlaceholder.classList.toggle("is-hidden", isCam && cameraManager.isReady());
}

function syncScreens() {
  const phase = gameState.phase;
  startScreen.classList.toggle("is-hidden", phase !== "start");
  if (settingsScreen) {
    settingsScreen.classList.toggle("is-hidden", !(phase === "start" && appState.settingsOpen));
  }
  pauseScreen.classList.toggle("is-hidden", phase !== "paused");
  resultsScreen.classList.toggle("is-hidden", phase !== "gameover");

  const showInGameHud = phase === "playing" || phase === "paused";
  hudBar.classList.toggle("is-hidden", !showInGameHud);
  statusStrip.classList.toggle("is-hidden", !showInGameHud);
  cameraPanel.classList.toggle("is-hidden", !showInGameHud);

  if (phase === "playing" && appState.inputMode === "mouse" && inputManager.hasMousePosition) {
    canvas.style.cursor = "none";
  } else {
    canvas.style.cursor = "default";
  }

  if (phase === "gameover") {
    if (gameState.score > appState.highScore) {
      appState.highScore = gameState.score;
    }
    saveHighScore(appState.highScore);
    resScore.textContent = String(gameState.score);
    resHighScore.textContent = String(appState.highScore);
    resSurvivalTime.textContent = formatSurvivalTime(gameState.elapsedSec);
    hudBar.classList.remove("is-damaged");
  }

  if (powerUpCenterBanner && phase !== "playing") {
    powerUpCenterBanner.classList.add("is-hidden");
    powerUpCenterBanner.classList.remove("is-animating");
    powerUpCenterBanner.style.opacity = "";
  }
}

function syncHud() {
  if (gameState.score > appState.highScore) {
    appState.highScore = gameState.score;
  }
  hudScore.textContent = String(gameState.score).padStart(6, "0");
  hudHighScore.textContent = String(appState.highScore).padStart(6, "0");

  const maxHp = Math.max(1, gameState.playerMaxHp);
  const hp = Math.max(0, gameState.playerHp);
  const hpPct = Math.round((hp / maxHp) * 100);
  hudHpFill.style.width = `${hpPct}%`;
  hudHpFill.classList.toggle("hp-high", hpPct > 60);
  hudHpFill.classList.toggle("hp-mid", hpPct > 25 && hpPct <= 60);
  hudHpFill.classList.toggle("hp-low", hpPct <= 25);
  hudHpText.textContent = `${hp}/${maxHp}`;
  if (hudHpTrack) {
    hudHpTrack.setAttribute("aria-valuenow", String(hp));
    hudHpTrack.setAttribute("aria-valuemax", String(maxHp));
  }

  const isHealing =
    gameState.phase === "playing" &&
    (gameState.hudHealFlashSec ?? 0) > 0 &&
    (gameState.lastHealAmount ?? 0) > 0;
  if (hudHpCell) {
    hudHpCell.classList.toggle("is-healing", isHealing);
  }
  if (hudHealTag) {
    hudHealTag.classList.toggle("hidden", !isHealing);
    if (isHealing) {
      hudHealTag.textContent = `+${gameState.lastHealAmount}`;
    }
  }

  const powerUpRem =
    gameState.phase === "playing" ? Math.max(0, gameState.powerUpRemainingSec ?? 0) : 0;
  const isPowerUp = powerUpRem > 0;
  if (hudPowerUp && hudPowerUpTimer) {
    hudPowerUp.classList.toggle("hidden", !isPowerUp);
    hudPowerUp.classList.toggle(
      "is-activating",
      isPowerUp && (gameState.powerUpActivationFlashSec ?? 0) > 0
    );
    if (isPowerUp) {
      hudPowerUpTimer.textContent = `${powerUpRem.toFixed(1)}S`;
    }
  }

  hudBar.classList.toggle(
    "is-damaged",
    gameState.phase === "playing" && (gameState.hudDamageFlashSec ?? 0) > 0
  );
  hudBar.classList.toggle("is-healing", isHealing);
  hudBar.classList.toggle("is-powerup", isPowerUp);

  if (powerUpCenterBanner) {
    const showCenterBanner =
      gameState.phase === "playing" && (gameState.powerUpBannerSec ?? 0) > 0;
    if (showCenterBanner) {
      if (appState.lastPowerUpBannerToken !== gameState.powerUpBannerToken) {
        appState.lastPowerUpBannerToken = gameState.powerUpBannerToken;
        powerUpCenterBanner.classList.remove("is-hidden", "is-animating");
        void powerUpCenterBanner.offsetWidth;
        powerUpCenterBanner.classList.add("is-animating");
      } else {
        powerUpCenterBanner.classList.remove("is-hidden");
      }
      const fade = Math.min(1, (gameState.powerUpBannerSec ?? 0) / 0.25);
      powerUpCenterBanner.style.opacity = fade.toFixed(2);
    } else {
      powerUpCenterBanner.classList.add("is-hidden");
      powerUpCenterBanner.classList.remove("is-animating");
      powerUpCenterBanner.style.opacity = "";
    }
  }

  hudTimer.textContent = formatSurvivalTime(gameState.elapsedSec);
  btnPause.textContent = gameState.phase === "paused" ? "RESUME" : "PAUSE";
}

function updateGestureBadge(text, stateClass) {
  if (gestureStatusText.textContent !== text) {
    gestureStatusText.textContent = text;
  }
  gestureBadge.classList.remove("state-ready", "state-adjust", "state-missing", "state-mouse", "state-starting");
  gestureBadge.classList.add(stateClass);
}

// ---------------------------------------------------------------------------
// Button Event Bindings
// ---------------------------------------------------------------------------
function bindClick(el, handler) {
  el.addEventListener("click", () => {
    el.blur();
    handler();
  });
}

bindClick(btnStartCamera, startWithCameraOrFallback);
if (btnOpenSettings) bindClick(btnOpenSettings, openSettings);
if (btnSettingsBack) bindClick(btnSettingsBack, closeSettings);
if (btnSettingsMute) {
  bindClick(btnSettingsMute, () => {
    toggleMute();
    btnSettingsMute.blur();
  });
}
if (sliderMusicVol) {
  sliderMusicVol.addEventListener("input", () => {
    audio.unlock();
    audio.setMusicVolume(Number(sliderMusicVol.value) / 100);
    syncAudioUI();
  });
}
if (sliderSfxVol) {
  sliderSfxVol.addEventListener("input", () => {
    audio.unlock();
    audio.setSfxVolume(Number(sliderSfxVol.value) / 100);
    syncAudioUI();
  });
}
bindClick(btnStartMouse, startWithMouseMode);
bindClick(btnRetryCamera, ensureCameraAndTracker);
bindClick(btnModeToggle, toggleInputMode);
bindClick(btnPause, () => {
  gameState.togglePause();
  audio.setMusicDuck(gameState.phase === "paused" ? 0.35 : 1);
  syncScreens();
  syncHud();
});
bindClick(btnRestart, startNewRound);
bindClick(btnMute, toggleMute);
bindClick(btnTogglePreview, togglePreviewVisibility);
bindClick(btnResume, () => {
  gameState.resume();
  audio.setMusicDuck(1);
  syncScreens();
  syncHud();
});
bindClick(btnPauseRestart, startNewRound);
bindClick(btnPauseMenu, () => {
  audio.stopGameplayAudio({ fadeSec: 0.05 });
  gameState.returnToMenu();
  appState.settingsOpen = false;
  audio.setMusicDuck(1);
  audio.playMusic("home", { fadeMs: 220, restart: true });
  syncScreens();
});
bindClick(btnPlayAgain, startNewRound);
bindClick(btnResultsMenu, () => {
  audio.stopGameplayAudio({ fadeSec: 0.05 });
  gameState.returnToMenu();
  appState.settingsOpen = false;
  audio.setMusicDuck(1);
  audio.playMusic("home", { fadeMs: 220, restart: true });
  syncScreens();
});

// ---------------------------------------------------------------------------
// Main requestAnimationFrame Loop
// ---------------------------------------------------------------------------
function frame(nowMs) {
  const dtSec = Math.min((nowMs - appState.lastFrameMs) / 1000, GAME_CONFIG.MAX_FRAME_DT_SEC);
  appState.lastFrameMs = nowMs;

  let shooters = [];
  let trackedHands = [];
  const isActivelyPlaying = gameState.phase === "playing";

  // 1. Update Multi-Hand Vision Tracking OR Mouse Aim ONLY during active play
  if (isActivelyPlaying && appState.inputMode === "camera") {
    if (appState.cameraBooting) {
      updateGestureBadge("CAMERA STARTING...", "state-adjust");
    } else if (cameraManager.isReady() && handTracker.status === "ready") {
      const trackingResult = handTracker.detect(webcamVideo, nowMs);
      trackedHands = multiHandManager.update(trackingResult.hands, nowMs, dtSec);
      shooters = trackedHands;

      const totalCount = trackedHands.length;
      const readyCount = trackedHands.reduce((n, h) => n + (h.isReady ? 1 : 0), 0);

      if (totalCount === 0) {
        updateGestureBadge("TRK // SHOW HANDS", "state-missing");
      } else if (readyCount > 0) {
        const text =
          totalCount === 1
            ? "TRK // 1 HAND READY - AUTO-FIRE"
            : readyCount === totalCount
            ? `TRK // ${readyCount} HANDS READY - AUTO-FIRE`
            : `TRK // ${readyCount}/${totalCount} HANDS READY`;
        updateGestureBadge(text, "state-ready");
      } else {
        const hint = (trackedHands[0]?.statusLabel || "POINT INDEX FINGER").toUpperCase();
        const text = totalCount === 1 ? `TRK // ${hint}` : `TRK // ${totalCount} HANDS: ${hint}`;
        updateGestureBadge(text, "state-adjust");
      }
    } else if (!cameraManager.isReady()) {
      if (cameraManager.status === "unavailable" || cameraManager.status === "denied") {
        appState.inputMode = "mouse";
        syncModeUI();
      } else {
        updateGestureBadge("CAMERA STARTING...", "state-adjust");
      }
    }
  }

  if (isActivelyPlaying && appState.inputMode === "mouse") {
    const aim = inputManager.mouseAim;
    const isMouseActive = inputManager.hasMousePosition;
    shooters = [
      {
        id: "mouse",
        label: "MOUSE",
        color: "#2eeeff",
        aimPoint: aim,
        originPoint: { x: 0.5 + (aim.x - 0.5) * 0.45, y: 1.02 },
        isReady: isMouseActive,
        hasHand: true,
      },
    ];
    updateGestureBadge(
      isMouseActive ? "SYS // MOUSE AUTO-FIRE" : "SYS // MOVE MOUSE TO AIM",
      "state-mouse"
    );
  }

  // Update webcam skeleton preview overlay only when playing & preview visible
  if (isActivelyPlaying && appState.previewVisible && !cameraPanel.classList.contains("is-hidden")) {
    renderer.renderPreviewOverlay(
      previewOverlay,
      appState.inputMode === "camera" ? trackedHands : [],
      TRACKING_CONFIG.MIRROR_HORIZONTAL
    );
  }

  // 2. Advance Game Simulation & Continuous Automatic Shooting
  const simResult = gameState.update(dtSec, renderer.width, renderer.height, shooters);
  if (simResult.shotsFiredCount > 0) {
    audio.playShoot();
  }
  const killsGained = simResult.killsGained ?? 0;
  if (killsGained > 0) {
    audio.playExplosion(killsGained);
  } else if (simResult.hitsCount > 0) {
    audio.playHit(simResult.maxHitCombo);
  }
  if ((simResult.healedAmount ?? 0) > 0) {
    audio.playHeal();
  }
  if (simResult.powerUpActivated) {
    audio.playPowerUp();
  }
  if (simResult.damageTaken > 0 && !simResult.roundEnded) {
    audio.playPlayerDamage();
  }
  if (simResult.roundEnded) {
    audio.playRoundEnd();
    syncScreens();
  }

  // 3. Keep Mouse Cursor Hidden while Playing in Mouse Mode
  if (gameState.phase === "playing" && appState.inputMode === "mouse" && inputManager.hasMousePosition) {
    canvas.style.cursor = "none";
  } else if (canvas.style.cursor !== "default") {
    canvas.style.cursor = "default";
  }

  // 4. Render Frame & Sync HUD
  renderer.render({
    gameState,
    shooters,
    inputMode: appState.inputMode,
    dtSec,
  });

  if (gameState.phase === "playing" || gameState.phase === "paused") {
    syncHud();
  }

  requestAnimationFrame(frame);
}

// Initial boot
syncAudioUI();
syncModeUI();
syncScreens();
audio.playMusic("home", { fadeMs: 260, restart: true });
requestAnimationFrame(frame);
