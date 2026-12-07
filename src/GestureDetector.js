/**
 * GestureDetector
 *
 * Evaluates MediaPipe 21-point hand landmarks for a single tracked hand to
 * recognize a "finger-gun" pose:
 *   - Index finger extended and pointing away from the palm.
 *   - Middle, ring, and little fingers folded toward the palm.
 *   - Thumb allowed in any natural position (cocked up or relaxed).
 *
 * Supports multi-person/multi-hand play by combining mirrored fingertip
 * position with 3D finger-pointing tilt so players standing anywhere across the
 * camera frame can steer independently across the entire arena, smoothed with
 * a framerate-independent adaptive low-pass filter and debounced hysteresis.
 */

const LANDMARK = {
  WRIST: 0,
  INDEX_MCP: 5,
  INDEX_PIP: 6,
  INDEX_DIP: 7,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_PIP: 10,
  MIDDLE_DIP: 11,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_PIP: 14,
  RING_DIP: 15,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_PIP: 18,
  PINKY_DIP: 19,
  PINKY_TIP: 20,
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function dist3(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = (a.z ?? 0) - (b.z ?? 0);
  return Math.hypot(dx, dy, dz);
}

function sub3(a, b) {
  return {
    x: a.x - b.x,
    y: a.y - b.y,
    z: (a.z ?? 0) - (b.z ?? 0),
  };
}

function normalize3(v) {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-6) return { x: 0, y: 0, z: 0 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function dot3(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/**
 * Computes the interior angle (degrees, 0..180) at vertex B formed by A-B-C.
 * Straight finger joint ~ 170-180 deg; tightly curled joint ~ 40-100 deg.
 */
export function jointAngleDeg(a, b, c) {
  const ba = sub3(a, b);
  const bc = sub3(c, b);
  const lenBA = Math.hypot(ba.x, ba.y, ba.z);
  const lenBC = Math.hypot(bc.x, bc.y, bc.z);
  if (lenBA < 1e-6 || lenBC < 1e-6) return 0;
  const cos = clamp(dot3(ba, bc) / (lenBA * lenBC), -1, 1);
  return (Math.acos(cos) * 180) / Math.PI;
}

/**
 * Computes a stable mirrored palm-center anchor [0..1] for multi-hand tracking.
 */
export function computePalmAnchor(landmarks, mirrorHorizontal = true) {
  const indices = [
    LANDMARK.WRIST,
    LANDMARK.INDEX_MCP,
    LANDMARK.MIDDLE_MCP,
    LANDMARK.PINKY_MCP,
  ];
  let sumX = 0;
  let sumY = 0;
  for (const idx of indices) {
    sumX += landmarks[idx].x;
    sumY += landmarks[idx].y;
  }
  const avgX = sumX / indices.length;
  const avgY = sumY / indices.length;
  return {
    x: mirrorHorizontal ? 1 - avgX : avgX,
    y: avgY,
  };
}

export class GestureDetector {
  /**
   * @param {object} config TRACKING_CONFIG compatible configuration object.
   */
  constructor(config) {
    this.config = config;

    this._validStreak = 0;
    this._invalidStreak = 0;
    this._isReady = false;

    this._hasSmoothedAim = false;
    this._aimX = 0.5;
    this._aimY = 0.5;
    this._originX = 0.5;
    this._originY = 0.72;
    this._lastSeenMs = -Infinity;
  }

  /**
   * Resets internal smoothing and debounce state (e.g., on mode switch or restart).
   */
  reset() {
    this._validStreak = 0;
    this._invalidStreak = 0;
    this._isReady = false;
    this._hasSmoothedAim = false;
    this._lastSeenMs = -Infinity;
  }

  /**
   * Evaluates one tracking sample and returns gesture state + smoothed aim & origin points.
   *
   * @param {object} trackingResult Single hand observation { hasHand, landmarks, worldLandmarks, confidence }
   * @param {number} nowMs Current monotonic timestamp in ms
   * @param {number} dtSec Elapsed frame delta in seconds
   * @returns {{
   *   hasHand: boolean,
   *   isReady: boolean,
   *   rawValid: boolean,
   *   statusCode: 'no_hand' | 'low_confidence' | 'point_index' | 'fold_fingers' | 'stabilizing' | 'ready',
   *   statusLabel: string,
   *   aimPoint: { x: number, y: number } | null,
   *   originPoint: { x: number, y: number } | null,
   *   confidence: number,
   *   fingerStates: { indexExtended: boolean, middleFolded: boolean, ringFolded: boolean, pinkyFolded: boolean } | null,
   * }}
   */
  evaluate(trackingResult, nowMs, dtSec) {
    const safeDt = clamp(dtSec || 1 / 60, 0.001, 0.1);
    const { hasHand, landmarks, worldLandmarks, confidence } = trackingResult || {};

    if (!hasHand || !landmarks || landmarks.length < 21) {
      return this._handleMissingHand(nowMs);
    }

    if (confidence < this.config.GESTURE_CONFIDENCE_THRESHOLD) {
      this._updateDebounce(false);
      return {
        hasHand: true,
        isReady: this._isReady,
        rawValid: false,
        statusCode: this._isReady ? "ready" : "low_confidence",
        statusLabel: this._isReady ? "Ready to shoot" : "Move hand clearer into view",
        aimPoint: this._hasSmoothedAim ? { x: this._aimX, y: this._aimY } : null,
        originPoint: this._hasSmoothedAim ? { x: this._originX, y: this._originY } : null,
        confidence,
        fingerStates: null,
      };
    }

    this._lastSeenMs = nowMs;

    // Use metric 3D worldLandmarks for pose classification if present, else normalized landmarks.
    const posePoints = worldLandmarks && worldLandmarks.length >= 21 ? worldLandmarks : landmarks;
    const { aimPoint, originPoint } = this._updateSmoothedAim(landmarks, safeDt);
    const pose = this.classifyFingerGun(posePoints);

    this._updateDebounce(pose.rawValid);

    let statusCode;
    let statusLabel;

    if (this._isReady) {
      statusCode = "ready";
      statusLabel = "Ready to shoot";
    } else if (!pose.fingerStates.indexExtended) {
      statusCode = "point_index";
      statusLabel = "Point your index finger";
    } else if (
      !pose.fingerStates.middleFolded ||
      !pose.fingerStates.ringFolded ||
      !pose.fingerStates.pinkyFolded
    ) {
      statusCode = "fold_fingers";
      statusLabel = "Fold middle, ring & pinky";
    } else {
      statusCode = "stabilizing";
      statusLabel = "Hold finger gun steady...";
    }

    return {
      hasHand: true,
      isReady: this._isReady,
      rawValid: pose.rawValid,
      statusCode,
      statusLabel,
      aimPoint,
      originPoint,
      confidence,
      fingerStates: pose.fingerStates,
    };
  }

  /**
   * Pure pose classifier on 21 hand landmarks. Exposed for unit testing.
   *
   * @param {Array<{x: number, y: number, z?: number}>} p
   * @returns {{
   *   rawValid: boolean,
   *   fingerStates: {
   *     indexExtended: boolean,
   *     middleFolded: boolean,
   *     ringFolded: boolean,
   *     pinkyFolded: boolean,
   *   }
   * }}
   */
  classifyFingerGun(p) {
    const wrist = p[LANDMARK.WRIST];
    const palmSize = Math.max(dist3(wrist, p[LANDMARK.MIDDLE_MCP]), 1e-5);

    // 1. Index finger must be extended and pointing away from the palm.
    const indexPipAngle = jointAngleDeg(
      p[LANDMARK.INDEX_MCP],
      p[LANDMARK.INDEX_PIP],
      p[LANDMARK.INDEX_DIP]
    );
    const indexDipAngle = jointAngleDeg(
      p[LANDMARK.INDEX_PIP],
      p[LANDMARK.INDEX_DIP],
      p[LANDMARK.INDEX_TIP]
    );
    const indexWristRatio =
      dist3(wrist, p[LANDMARK.INDEX_TIP]) /
      Math.max(dist3(wrist, p[LANDMARK.INDEX_MCP]), 1e-5);

    const palmToIndexMcp = normalize3(sub3(p[LANDMARK.INDEX_MCP], wrist));
    const indexDir = normalize3(sub3(p[LANDMARK.INDEX_TIP], p[LANDMARK.INDEX_MCP]));
    const indexForwardDot = dot3(palmToIndexMcp, indexDir);

    const indexExtended =
      indexPipAngle >= this.config.INDEX_MIN_PIP_ANGLE_DEG &&
      indexDipAngle >= this.config.INDEX_MIN_DIP_ANGLE_DEG &&
      indexWristRatio >= this.config.INDEX_MIN_WRIST_RATIO &&
      indexForwardDot >= this.config.INDEX_MIN_FORWARD_DOT;

    // 2. Middle, ring, and little (pinky) fingers must be folded.
    const middleFolded = this._isFingerFolded(
      p,
      wrist,
      palmSize,
      LANDMARK.MIDDLE_MCP,
      LANDMARK.MIDDLE_PIP,
      LANDMARK.MIDDLE_DIP,
      LANDMARK.MIDDLE_TIP
    );
    const ringFolded = this._isFingerFolded(
      p,
      wrist,
      palmSize,
      LANDMARK.RING_MCP,
      LANDMARK.RING_PIP,
      LANDMARK.RING_DIP,
      LANDMARK.RING_TIP
    );
    const pinkyFolded = this._isFingerFolded(
      p,
      wrist,
      palmSize,
      LANDMARK.PINKY_MCP,
      LANDMARK.PINKY_PIP,
      LANDMARK.PINKY_DIP,
      LANDMARK.PINKY_TIP
    );

    const rawValid = indexExtended && middleFolded && ringFolded && pinkyFolded;

    return {
      rawValid,
      fingerStates: {
        indexExtended,
        middleFolded,
        ringFolded,
        pinkyFolded,
      },
    };
  }

  _isFingerFolded(p, wrist, palmSize, mcpIdx, pipIdx, dipIdx, tipIdx) {
    const pipAngle = jointAngleDeg(p[mcpIdx], p[pipIdx], p[dipIdx]);
    const dipAngle = jointAngleDeg(p[pipIdx], p[dipIdx], p[tipIdx]);
    const avgAngle = (pipAngle + dipAngle) / 2;

    const wristRatio =
      dist3(wrist, p[tipIdx]) / Math.max(dist3(wrist, p[pipIdx]), 1e-5);
    const palmTipRatio = dist3(p[mcpIdx], p[tipIdx]) / palmSize;

    return (
      pipAngle <= this.config.FOLDED_MAX_PIP_ANGLE_DEG ||
      avgAngle <= this.config.FOLDED_MAX_AVG_ANGLE_DEG ||
      wristRatio <= this.config.FOLDED_MAX_WRIST_RATIO ||
      palmTipRatio <= this.config.FOLDED_MAX_PALM_TIP_RATIO
    );
  }

  _updateDebounce(rawValid) {
    if (rawValid) {
      this._validStreak += 1;
      this._invalidStreak = 0;
      if (this._validStreak >= this.config.GESTURE_ENTER_FRAMES) {
        this._isReady = true;
      }
    } else {
      this._validStreak = 0;
      if (this._isReady) {
        this._invalidStreak += 1;
        if (this._invalidStreak >= this.config.GESTURE_EXIT_GRACE_FRAMES) {
          this._isReady = false;
        }
      }
    }
  }

  _handleMissingHand(nowMs) {
    const withinGrace =
      this._hasSmoothedAim &&
      nowMs - this._lastSeenMs <= this.config.TRACKING_LOSS_GRACE_MS;

    if (!withinGrace) {
      this.reset();
      return {
        hasHand: false,
        isReady: false,
        rawValid: false,
        statusCode: "no_hand",
        statusLabel: "Show your hand",
        aimPoint: null,
        originPoint: null,
        confidence: 0,
        fingerStates: null,
      };
    }

    // Hold last valid pose briefly during single-frame occlusion/motion blur.
    this._updateDebounce(false);
    return {
      hasHand: false,
      isReady: this._isReady,
      rawValid: false,
      statusCode: this._isReady ? "ready" : "no_hand",
      statusLabel: this._isReady ? "Ready to shoot" : "Show your hand",
      aimPoint: { x: this._aimX, y: this._aimY },
      originPoint: { x: this._originX, y: this._originY },
      confidence: 0,
      fingerStates: null,
    };
  }

  _mapFramePoint(rawX, rawY) {
    const mirroredX = this.config.MIRROR_HORIZONTAL ? 1 - rawX : rawX;
    const marginX = this.config.ACTIVE_ZONE_MARGIN_X;
    const marginY = this.config.ACTIVE_ZONE_MARGIN_Y;
    return {
      x: clamp((mirroredX - marginX) / Math.max(1 - 2 * marginX, 0.1), 0, 1),
      y: clamp((rawY - marginY) / Math.max(1 - 2 * marginY, 0.1), 0, 1),
    };
  }

  _updateSmoothedAim(landmarks, dtSec) {
    const tip = landmarks[LANDMARK.INDEX_TIP];
    const dip = landmarks[LANDMARK.INDEX_DIP];
    const w = this.config.AIM_TIP_WEIGHT;

    const rawTipX = tip.x * w + dip.x * (1 - w);
    const rawTipY = tip.y * w + dip.y * (1 - w);
    const mappedTip = this._mapFramePoint(rawTipX, rawTipY);

    // Crosshair tracks physical mirrored fingertip position directly;
    // finger angle never redirects aim or bullets.
    const targetX = mappedTip.x;
    const targetY = mappedTip.y;

    // Shooter origin sits along the player's own horizontal cockpit position below
    // the crosshair so bullets always travel straight toward the exact crosshair.
    const wrist = landmarks[LANDMARK.WRIST];
    const mcp = landmarks[LANDMARK.INDEX_MCP];
    const mappedBase = this._mapFramePoint(
      wrist.x * 0.55 + mcp.x * 0.45,
      wrist.y * 0.55 + mcp.y * 0.45
    );
    const rawOriginX = clamp(mappedBase.x, 0.05, 0.95);
    const rawOriginY = clamp(Math.max(mappedBase.y, targetY + 0.14), 0.74, 1.0);

    if (!this._hasSmoothedAim) {
      this._aimX = targetX;
      this._aimY = targetY;
      this._originX = rawOriginX;
      this._originY = rawOriginY;
      this._hasSmoothedAim = true;
      return {
        aimPoint: { x: this._aimX, y: this._aimY },
        originPoint: { x: this._originX, y: this._originY },
      };
    }

    // Adaptive framerate-independent low-pass filter: steady at rest, fast on sweeps.
    const speed = Math.hypot(targetX - this._aimX, targetY - this._aimY) / dtSec;
    const cutoffHz = clamp(
      this.config.AIM_SMOOTH_MIN_CUTOFF_HZ + speed * this.config.AIM_SMOOTH_SPEED_GAIN,
      this.config.AIM_SMOOTH_MIN_CUTOFF_HZ,
      this.config.AIM_SMOOTH_MAX_CUTOFF_HZ
    );
    const alpha = 1 - Math.exp(-2 * Math.PI * cutoffHz * dtSec);

    this._aimX += (targetX - this._aimX) * alpha;
    this._aimY += (targetY - this._aimY) * alpha;

    const originAlpha = 1 - Math.exp(-2 * Math.PI * 10 * dtSec);
    this._originX += (rawOriginX - this._originX) * originAlpha;
    this._originY += (rawOriginY - this._originY) * originAlpha;

    return {
      aimPoint: { x: this._aimX, y: this._aimY },
      originPoint: { x: this._originX, y: this._originY },
    };
  }
}
