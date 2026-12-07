# CAM SHOOT

A browser-based multiplayer webcam vision arcade game where players aim using real-time **finger-gun** hand gestures and automatically fire bullets at incoming targets—no Spacebar required! Supports simultaneous multi-person, multi-hand tracking (4+ hands at once). All camera frames and hand-tracking inference stay **100% local** in your browser—no frames are ever uploaded, recorded, or stored.

## Features

- **Real-time multi-person, multi-hand tracking**: Powered by MediaPipe `HandLandmarker` (`@mediapipe/tasks-vision`) served from local WASM and model assets in `vendor/mediapipe/`, tracking up to 8 hands simultaneously (`MAX_TRACKED_HANDS`) with persistent IDs across frames.
- **Continuous automatic shooting**: No Spacebar or button press required—every armed hand maintains its own independent aiming direction, firing cooldown, crosshair, and bullet stream.
- **Finger-gun gesture recognition**: Combines 3D joint angles and relative landmark distances with confidence thresholds and frame debounce hysteresis so aiming doesn't flicker.
- **Space-survival combat & 3 enemy tiers**: Approaching enemies spawn in deep space, grow larger as they near the cockpit, and damage player hull health on impact (`Green` Scout: low HP/slow/low damage; `Yellow` Viper: fast erratic evasion/low damage; `Red` Heavy: high HP/aggressive/high damage).
- **Direct crosshair-targeted auto-fire**: No Spacebar required—armed hands aim directly with mirrored fingertip crosshairs and fire continuous bullets straight to their crosshair coordinates.
- **Pixel-art holographic cockpit HUD**: Retro bitmap typography (`Silkscreen`, `Press Start 2P`), vibrating `cockpit.png` overlay over animated `background.gif`, player hull health bar, score, high score, and survival timer.
- **Mouse Fallback Mode**: Playable anytime without a webcam (or automatically on permission denial / missing camera) using your mouse to aim with automatic firing.
- **Modular architecture**: Clean separation across `CameraManager`, `HandTracker`, `GestureDetector`, `MultiHandManager`, `InputManager`, `GameState`, `Renderer`, and `AudioManager`.

## Project Structure

- `index.html` — Game shell, HUD overlay, start/pause/results screens, and mirrored preview panel.
- `styles.css` — Dark, high-contrast neon arcade styling and responsive layout.
- `server.mjs` — Zero-dependency Node HTTP static server (`http://localhost:4173`).
- `scripts/setup-mediapipe.mjs` — Copies MediaPipe JS/WASM files and downloads `hand_landmarker.task` into `vendor/mediapipe/`.
- `src/config.js` — Centralized tunable constants for gestures, smoothing, timer, difficulty, scoring, and cooldown.
- `src/CameraManager.js` — Requests local `getUserMedia` stream and handles permission/device errors.
- `src/HandTracker.js` — Initializes local MediaPipe `HandLandmarker` (GPU with CPU fallback) and detects landmarks.
- `src/GestureDetector.js` — Evaluates finger extension/curl, applies debounce, mirrors/maps coordinates with finger-tilt reach, and smooths aim.
- `src/MultiHandManager.js` — Maintains persistent hand identities (`H1`, `H2`, ...) and independent state across arbitrary numbers of simultaneous hands.
- `src/InputManager.js` — Handles `P`/`Esc`, `R`, `M`, `Enter`, Spacebar scroll-prevention, and mouse fallback aim.
- `src/GameState.js` — Manages round phases, 60s timer, per-hand independent auto-fire cooldowns, projectile bullets, target spawning/movement, hit detection, score, and combos.
- `src/Renderer.js` — High-DPI Canvas renderer for targets, laser trails, particles, crosshair, and webcam skeleton overlay.
- `src/AudioManager.js` — Web Audio API sound synthesizer with graceful fallback and mute support.
- `src/main.js` — Coordinates all subsystems and runs the `requestAnimationFrame` loop.
- `tests/` — Automated Node unit tests for gesture recognition, game state, and input handling.

## Setup and Launch Instructions

> **Note:** Local MediaPipe assets are already populated in `vendor/mediapipe/`. If you ever want to re-download or refresh them after installing dependencies, run `npm run setup`.

1. **Install dependencies** (only needed if `node_modules` isn't present or when refreshing MediaPipe assets):
   ```bash
   npm install
   npm run setup
   ```
2. **Start the local web server**:
   ```bash
   npm start
   ```
   (Or with Python: `python3 -m http.server 4173`)
3. **Open in your desktop browser**:
   Visit `http://localhost:4173`.
4. **Run automated unit tests**:
   ```bash
   npm test
   ```

## How to Grant Camera Permission

1. Click **Start Game (Camera)** on the title screen.
2. When your browser displays a permission prompt asking to use your camera for `localhost:4173`, click **Allow**.
3. If you previously clicked **Block** or **Deny**, click the camera/lock icon in the left side of your browser's address bar, change Camera permission to **Allow**, and click **Retry Camera** (or reload the page).
4. **No webcam?** Click **Play with Mouse (No Camera)**—or switch anytime using the **Mode** button in the top HUD—to aim with your mouse and auto-fire continuously.

## Supported Browser Assumptions

- **Modern desktop browsers**: Chrome 102+, Edge 102+, Firefox 111+, or Safari 16+ with WebAssembly, ES Modules, `requestAnimationFrame`, and `navigator.mediaDevices.getUserMedia` enabled.
- **Secure context required for webcam**: Must be served from `http://localhost`, `http://127.0.0.1`, or `https://` (opening `index.html` directly via `file://` is blocked by browser security rules for webcam and ES modules).
- **WebGL2 / GPU acceleration**: Recommended for smoothest real-time MediaPipe inference; `HandTracker` automatically falls back to CPU delegate if WebGL2 is unavailable.

## Tuning Gameplay & Gesture Thresholds

All adjustable gameplay and vision constants live in [`src/config.js`](src/config.js):

- **Multi-hand & gesture tuning**: `TRACKING_CONFIG.MAX_TRACKED_HANDS`, `HAND_MATCH_MAX_DISTANCE`, `INDEX_MIN_PIP_ANGLE_DEG`, `FOLDED_MAX_PIP_ANGLE_DEG`, `GESTURE_CONFIDENCE_THRESHOLD`, `GESTURE_ENTER_FRAMES`, `GESTURE_EXIT_GRACE_FRAMES`.
- **Enemy variants, player HP & depth approach**: `GAME_CONFIG.PLAYER_MAX_HP`, `GAME_CONFIG.ENEMY_TYPES` (`green`, `red`, `yellow`), `DEPTH_SCALE_MIN`/`MAX`, `DIFFICULTY_RAMP_SEC`.
- **Aim mapping & smoothing**: `TRACKING_CONFIG.MIRROR_HORIZONTAL`, `ACTIVE_ZONE_MARGIN_X`, `ACTIVE_ZONE_MARGIN_Y`, `AIM_SMOOTH_MIN_CUTOFF_HZ`, `AIM_SMOOTH_MAX_CUTOFF_HZ`.
- **Bullets & firing cadence**: `GAME_CONFIG.FIRE_COOLDOWN_MS`, `BULLET_SPEED_NORM_PER_SEC`, `COMBO_TIMEOUT_SEC`.
- **Score & combo values**: `GAME_CONFIG.BASE_HIT_SCORE`, `GAME_CONFIG.COMBO_STEP_FOR_MULTIPLIER`, `GAME_CONFIG.MAX_COMBO_MULTIPLIER`.
- **Target difficulty**: `GAME_CONFIG.INITIAL_TARGET_COUNT`, `MAX_TARGET_COUNT`, `TARGET_RADIUS_START_RATIO`, `TARGET_RADIUS_END_RATIO`, `TARGET_SPEED_START_MIN/MAX`, `TARGET_SPEED_END_MIN/MAX`, `RESPAWN_DELAY_START_MS/END_MS`.

## Manual Verification Test Checklist

- [ ] **Camera permission**: Launch `http://localhost:4173`, click **Start Game (Camera)**, verify browser permission prompt appears; verify denying permission displays a helpful message and smoothly activates Mouse Mode.
- [ ] **Preview & privacy**: Verify webcam preview displays mirrored video with a **Local Only** label, **Hide Camera** / **Show Camera** toggles visibility cleanly, and the Network tab shows zero outbound uploads of video frames.
- [ ] **Multi-person tracking**: Have 1–4+ people show hands simultaneously in front of the camera; verify each hand gets its own persistent label/color (`H1`, `H2`, `H3`, `H4`...) and skeleton in the preview overlay without identities swapping when hands cross.
- [ ] **Continuous automatic shooting**: Verify bullets automatically fire from every armed hand toward its targeted crosshair/balls without pressing `Spacebar` or any button, and that each hand fires independently on its own cooldown.
- [ ] **Enemy types & health bars**: Verify Green (2 HP, slow), Yellow (3 HP, fast erratic dodging), and Red (6 HP, heavy/fast) grow larger as they approach the cockpit, with scaled pixel-art health bars above each enemy that decrease per hit and disappear on destruction.
- [ ] **Player health & Game Over**: Let an enemy reach the cockpit impact zone -> verify brief red screen flash, HUD damage jolt, hull HP reduction proportional to enemy type, removal of the attacking enemy, and transition to **GAME OVER** at `0` HP with Score, High Score, Survival Time, and **PLAY AGAIN**.
- [ ] **Pause & Restart**: Press `P` / `Esc` or click **PAUSE** -> timer, bullets, and approaching enemies freeze; **RESUME** continues smoothly. Press `R` or click **RESET** -> resets Hull HP to `100/100`, Score to `0`, and Survival Time to `00:00`.
- [ ] **Mouse fallback**: Click **Play with Mouse (No Camera)** (or toggle **Mode: Mouse**) -> mouse pointer controls the crosshair and bullets automatically fire toward your cursor.
