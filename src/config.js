/**
 * Central configuration for CAM SHOOT.
 *
 * Adjust values here to tune gesture sensitivity, multi-hand tracking limits,
 * smoothing, enemy variants (Green / Red / Yellow), 3D approach speed,
 * player hull health, scoring, and automatic firing cadence.
 */

export const GAME_CONFIG = {
  // ---------------------------------------------------------------------------
  // Survival Pace & Automatic Firing
  // ---------------------------------------------------------------------------
  /** Seconds elapsed until survival spawn intensity reaches peak threat mix. */
  DIFFICULTY_RAMP_SEC: 90,

  /**
   * Per-hand automatic firing cooldown in milliseconds.
   * Each tracked hand maintains its own independent timer so multiple players
   * shoot simultaneously without interfering with each other.
   */
  FIRE_COOLDOWN_MS: 220,

  /** Speed of fired projectile bullets in normalized arena units per second. */
  BULLET_SPEED_NORM_PER_SEC: 3.6,

  /** Bullet collision radius in pixels (strictly matched to visual bolt). */
  BULLET_RADIUS_PX: 3,

  /** Maximum active projectile bullets rendered/simulated at once (perf cap). */
  MAX_ACTIVE_BULLETS: 96,

  /** Maximum simulation delta step in seconds (caps lag spikes cleanly). */
  MAX_FRAME_DT_SEC: 0.05,

  // ---------------------------------------------------------------------------
  // Player Health & Damage System
  // ---------------------------------------------------------------------------
  /** Base damage dealt per standard projectile hit. */
  BASE_BULLET_DAMAGE: 1,

  /** Player hull health points (significantly higher than any enemy HP). */
  PLAYER_MAX_HP: 100,

  /** Fraction of max player health restored when destroying a red enemy (15-20%). */
  RED_KILL_HEAL_RATIO: 0.18,

  /** Enemy kills required per power-up cycle after cooldown expires. */
  POWERUP_KILL_INTERVAL: 5,

  /** Duration in seconds of the temporary weapon power-up. */
  POWERUP_DURATION_SEC: 5,

  /** Cooldown in seconds started upon power-up activation before next cycle resets. */
  POWERUP_COOLDOWN_SEC: 20,

  /** Fire-rate multiplier while weapon power-up is active (+28%). */
  POWERUP_FIRE_RATE_MULT: 1.28,

  /** Bullet damage multiplier while weapon power-up is active (+28%). */
  POWERUP_DAMAGE_MULT: 1.28,

  /** Bullet travel speed multiplier while weapon power-up is active. */
  POWERUP_BULLET_SPEED_MULT: 1.18,

  // ---------------------------------------------------------------------------
  // Scoring & Combo Values
  // ---------------------------------------------------------------------------
  /** Points awarded on non-lethal damage hit before combo multiplier. */
  HIT_DAMAGE_SCORE: 20,

  /** Number of consecutive enemy kills required per +1x score multiplier tier. */
  COMBO_STEP_FOR_MULTIPLIER: 3,

  /** Maximum score multiplier (e.g., 5 => up to 5x points). */
  MAX_COMBO_MULTIPLIER: 5,

  /** Seconds allowed between enemy hits before kill streak resets. */
  COMBO_TIMEOUT_SEC: 4.0,

  // ---------------------------------------------------------------------------
  // Enemy Spawning, 3D Depth Approach & Safe Windshield Bounds
  // ---------------------------------------------------------------------------
  /** Initial number of simultaneous enemies in space for 1-2 hands. */
  INITIAL_TARGET_COUNT: 3,

  /** Maximum simultaneous enemies for solo play at high survival duration. */
  MAX_TARGET_COUNT: 5,

  /** Upper enemy cap when 3+ hands are actively playing simultaneously. */
  MAX_MULTIPLAYER_TARGETS: 6,

  /** Maximum simultaneous heavy Red enemies allowed on screen at once. */
  MAX_ACTIVE_RED_EARLY: 1,
  MAX_ACTIVE_RED_LATE: 2,

  /** Base visual radius as a fraction of min(canvasWidth, canvasHeight) at depth=0.65. */
  TARGET_BASE_RADIUS_RATIO: 0.048,
  TARGET_RADIUS_MIN_PX: 14,
  TARGET_RADIUS_MAX_PX: 68,

  /** Perspective scale range as an enemy approaches from deep space (0) to cockpit (1). */
  DEPTH_SCALE_MIN: 0.34,
  DEPTH_SCALE_MAX: 1.55,

  /** Initial spawn depth range [0..1] in deep space. */
  SPAWN_DEPTH_MIN: 0.02,
  SPAWN_DEPTH_MAX: 0.18,

  /** Delay before spawning a replacement enemy after destruction/impact (ms). */
  RESPAWN_DELAY_START_MS: 450,
  RESPAWN_DELAY_END_MS: 200,

  /** Safe edge padding (normalized) keeping enemies inside the cockpit windshield. */
  SAFE_ARENA_MARGIN_X: 0.15,
  SAFE_ARENA_MARGIN_Y_TOP: 0.35, // clears upper holographic HUD and canopy strut
  SAFE_ARENA_MARGIN_Y_BOTTOM: 0.31, // stays above cockpit instrument dashboard

  /** Tight hitbox tolerance added to visual enemy radius (no aim assist). */
  HIT_RADIUS_BONUS_PX: 2,

  /** Velocity-driven space-tumble rotation constants. */
  ENEMY_ROTATION_VX_GAIN: 11.5, // rad/s per normalized horizontal unit/sec
  ENEMY_ROTATION_RESPONSE_HZ: 4.2, // smoothing rate when changing direction

  // ---------------------------------------------------------------------------
  // Three Distinct Enemy Variants (Green / Red / Yellow)
  // ---------------------------------------------------------------------------
  ENEMY_TYPES: {
    green: {
      id: "green",
      label: "SCOUT",
      spritePath: "./small.png",
      maxHp: 2,
      damage: 10,
      score: 100,
      approachSpeed: 0.082, // slow steady approach (~11-12s to reach cockpit)
      lateralSpeedMin: 0.045,
      lateralSpeedMax: 0.085,
      sizeScale: 1.0,
      palette: {
        fill: "#22ff66",
        glow: "rgba(34, 255, 102, 0.52)",
        core: "#e8ffef",
        accent: "#0b6e32",
      },
    },
    red: {
      id: "red",
      label: "HEAVY",
      spritePath: "./large.png",
      maxHp: 6,
      damage: 28,
      score: 300,
      approachSpeed: 0.128, // aggressive fast approach
      lateralSpeedMin: 0.16,
      lateralSpeedMax: 0.26,
      sizeScale: 1.18,
      palette: {
        fill: "#ff2e4c",
        glow: "rgba(255, 46, 76, 0.6)",
        core: "#ffe5ea",
        accent: "#7a0c20",
      },
    },
    yellow: {
      id: "yellow",
      label: "VIPER",
      spritePath: "./medium.png",
      maxHp: 3,
      damage: 12,
      score: 200,
      approachSpeed: 0.102, // moderate approach, extreme lateral evasiveness
      lateralSpeedMin: 0.28,
      lateralSpeedMax: 0.42,
      sizeScale: 0.92,
      palette: {
        fill: "#ffd91a",
        glow: "rgba(255, 217, 26, 0.55)",
        core: "#fffbe0",
        accent: "#7a5c00",
      },
    },
  },

  /** Cockpit HUD overlay & subtle continuous flight vibration settings. */
  COCKPIT_IMAGE_PATH: "./cockpit.png",
  COCKPIT_OVERSCAN_SCALE: 1.03,
  COCKPIT_VIBRATION_AMP_X_PX: 3.8,
  COCKPIT_VIBRATION_AMP_Y_PX: 3.2,
  COCKPIT_VIBRATION_ROT_RAD: 0.0022,

  /** Animated GIF & pixel-art visual feedback durations / limits. */
  BLAST_GIF_PATH: "./blast.gif",
  BLAST_DURATION_SEC: 1.15,
  MAX_ACTIVE_BLASTS: 16,
  HEAL_ANIM_DURATION_SEC: 1.35,
  HEAL_SCREEN_FLASH_SEC: 0.55,
  POWERUP_BANNER_DURATION_SEC: 1.0,

  /** Distinct neon colors assigned per tracked hand/player slot. */
  HAND_PALETTE: [
    "#2eeeff", // H1 Cyan
    "#ff3b9a", // H2 Magenta
    "#a3ff12", // H3 Lime
    "#ffb800", // H4 Amber
    "#a855f7", // H5 Violet
    "#38bdf8", // H6 Sky
    "#fb7185", // H7 Coral
    "#2dd4bf", // H8 Teal
  ],
};

export const TRACKING_CONFIG = {
  // ---------------------------------------------------------------------------
  // Camera Stream Settings (Processed 100% Locally)
  // ---------------------------------------------------------------------------
  CAMERA_WIDTH: 640,
  CAMERA_HEIGHT: 480,
  CAMERA_FACING_MODE: "user",

  /** Mirror horizontal webcam input so moving hand left moves aim left. */
  MIRROR_HORIZONTAL: true,

  // ---------------------------------------------------------------------------
  // MediaPipe Multi-Hand Landmarker Configuration
  // ---------------------------------------------------------------------------
  WASM_BASE_PATH: "./vendor/mediapipe/wasm",
  MODEL_ASSET_PATH: "./vendor/mediapipe/hand_landmarker.task",

  /** Maximum simultaneous hands tracked by MediaPipe (4+ players supported). */
  MAX_TRACKED_HANDS: 8,

  MIN_HAND_DETECTION_CONFIDENCE: 0.48,
  MIN_HAND_PRESENCE_CONFIDENCE: 0.48,
  MIN_TRACKING_CONFIDENCE: 0.48,

  /** Minimum handedness score required by GestureDetector before trusting pose. */
  GESTURE_CONFIDENCE_THRESHOLD: 0.45,

  // ---------------------------------------------------------------------------
  // Finger-Gun Gesture Thresholds (Tune Here)
  // ---------------------------------------------------------------------------
  INDEX_MIN_PIP_ANGLE_DEG: 135,
  INDEX_MIN_DIP_ANGLE_DEG: 128,
  INDEX_MIN_WRIST_RATIO: 1.22,
  INDEX_MIN_FORWARD_DOT: 0.18,

  FOLDED_MAX_PIP_ANGLE_DEG: 128,
  FOLDED_MAX_AVG_ANGLE_DEG: 136,
  FOLDED_MAX_WRIST_RATIO: 1.13,
  FOLDED_MAX_PALM_TIP_RATIO: 0.99,

  /** Hysteresis / Debounce frames so gesture does not flicker on and off. */
  GESTURE_ENTER_FRAMES: 3,
  GESTURE_EXIT_GRACE_FRAMES: 6,

  /** Hold tracked hand identity & aim briefly (ms) during occlusion/crossing. */
  TRACKING_LOSS_GRACE_MS: 280,

  /** Maximum palm-center distance per frame to associate the same hand ID. */
  HAND_MATCH_MAX_DISTANCE: 0.22,

  // ---------------------------------------------------------------------------
  // Aim Coordinate Remapping & Smoothing Filter
  // ---------------------------------------------------------------------------
  ACTIVE_ZONE_MARGIN_X: 0.08,
  ACTIVE_ZONE_MARGIN_Y: 0.10,

  AIM_SMOOTH_MIN_CUTOFF_HZ: 5.5,
  AIM_SMOOTH_MAX_CUTOFF_HZ: 24.0,
  AIM_SMOOTH_SPEED_GAIN: 20.0,

  /** Blend factor between index fingertip (8) and DIP joint (7) for aim stability. */
  AIM_TIP_WEIGHT: 0.88,
};
