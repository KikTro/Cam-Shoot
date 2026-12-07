/**
 * GameState
 *
 * Pure simulation state machine for CAM SHOOT (Space Survival Mode).
 * Manages player hull health, 3D depth-approaching enemies (Green/Red/Yellow),
 * per-shooter independent automatic firing cooldowns, exact crosshair-targeted
 * projectile trajectories, impact attacks, and Game Over on 0 HP.
 */

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function lerp(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}

function closestPointOnSegment(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const apx = px - ax;
  const apy = py - ay;
  const abLenSq = abx * abx + aby * aby;
  if (abLenSq <= 1e-9) {
    return { x: ax, y: ay, distSq: apx * apx + apy * apy };
  }
  const t = clamp((apx * abx + apy * aby) / abLenSq, 0, 1);
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  const dx = px - cx;
  const dy = py - cy;
  return { x: cx, y: cy, distSq: dx * dx + dy * dy };
}

function distPointToSegmentSq(px, py, ax, ay, bx, by) {
  return closestPointOnSegment(px, py, ax, ay, bx, by).distSq;
}

export class GameState {
  /**
   * @param {object} config GAME_CONFIG object
   * @param {() => number} [randomFn=Math.random] Optional RNG for deterministic tests
   */
  constructor(config, randomFn = Math.random) {
    this.config = config;
    this.random = randomFn;

    this.phase = "start"; // 'start' | 'playing' | 'paused' | 'gameover'
    this.elapsedSec = 0;

    this.playerMaxHp = config.PLAYER_MAX_HP ?? 100;
    this.playerHp = this.playerMaxHp;
    this.hudDamageFlashSec = 0;
    this.hudHealFlashSec = 0;
    this.healScreenFlashSec = 0;
    this.lastHealAmount = 0;

    this.score = 0;
    this.kills = 0;
    this.powerUpKills = 0;
    this.combo = 0;
    this.comboTimerSec = 0;

    this.powerUpRemainingSec = 0;
    this.powerUpCooldownSec = 0;
    this.powerUpActivationFlashSec = 0;
    this.powerUpBannerSec = 0;
    this.powerUpBannerToken = 0;

    /** Per-shooter independent firing cooldowns in ms: Map<string|number, number> */
    this.shooterCooldowns = new Map();
    this._nextTargetId = 1;
    this._nextBlastId = 1;

    /** @type {Array<object>} */
    this.targets = [];
    /** @type {Array<number>} */
    this.pendingSpawnsMs = [];
    /** @type {Array<object>} */
    this.bullets = [];

    // Transient visual effects
    this.shots = [];
    this.blasts = [];
    this.healArrowBursts = [];
    this.effects = [];
    this.particles = [];
    this.popups = [];
    this.screenShake = 0;
    this.flash = { intensity: 0, color: "#ff2244" };
  }

  /**
   * Starts a fresh space survival round.
   * @param {number} [viewportWidth=1280]
   * @param {number} [viewportHeight=720]
   */
  startRound(viewportWidth = 1280, viewportHeight = 720) {
    this.phase = "playing";
    this.elapsedSec = 0;

    this.playerMaxHp = this.config.PLAYER_MAX_HP ?? 100;
    this.playerHp = this.playerMaxHp;
    this.hudDamageFlashSec = 0;
    this.hudHealFlashSec = 0;
    this.healScreenFlashSec = 0;
    this.lastHealAmount = 0;

    this.score = 0;
    this.kills = 0;
    this.powerUpKills = 0;
    this.combo = 0;
    this.comboTimerSec = 0;

    this.powerUpRemainingSec = 0;
    this.powerUpCooldownSec = 0;
    this.powerUpActivationFlashSec = 0;
    this.powerUpBannerSec = 0;

    this.shooterCooldowns.clear();
    this.targets = [];
    this.pendingSpawnsMs = [];
    this.bullets = [];
    this.shots = [];
    this.blasts = [];
    this.healArrowBursts = [];
    this.effects = [];
    this.particles = [];
    this.popups = [];
    this.screenShake = 0;
    this.flash = { intensity: 0, color: "#ff2244" };

    for (let i = 0; i < this.config.INITIAL_TARGET_COUNT; i++) {
      // Stagger initial spawn depths slightly so enemies arrive at varied ranges
      const initialType = i === 0 ? "green" : null;
      const target = this._spawnTarget(viewportWidth, viewportHeight, initialType);
      target.depth = clamp(0.05 + i * 0.14, 0.02, 0.45);
    }
  }

  pause() {
    if (this.phase === "playing") {
      this.phase = "paused";
    }
  }

  resume() {
    if (this.phase === "paused") {
      this.phase = "playing";
    }
  }

  togglePause() {
    if (this.phase === "playing") {
      this.phase = "paused";
    } else if (this.phase === "paused") {
      this.phase = "playing";
    }
    return this.phase;
  }

  returnToMenu() {
    this.phase = "start";
    this.shooterCooldowns.clear();
    this.targets = [];
    this.pendingSpawnsMs = [];
    this.bullets = [];
    this.shots = [];
    this.blasts = [];
    this.healArrowBursts = [];
    this.effects = [];
    this.particles = [];
    this.popups = [];
    this.screenShake = 0;
    this.hudDamageFlashSec = 0;
    this.hudHealFlashSec = 0;
    this.healScreenFlashSec = 0;
    this.lastHealAmount = 0;
    this.powerUpKills = 0;
    this.powerUpRemainingSec = 0;
    this.powerUpCooldownSec = 0;
    this.powerUpActivationFlashSec = 0;
    this.powerUpBannerSec = 0;
    this.flash.intensity = 0;
  }

  /**
   * Survival difficulty progress [0..1] ramping smoothly over DIFFICULTY_RAMP_SEC.
   */
  getDifficultyProgress() {
    const ramp = Math.max(this.config.DIFFICULTY_RAMP_SEC ?? 90, 1);
    return clamp(this.elapsedSec / ramp, 0, 1);
  }

  /**
   * Visual radius in pixels for a specific enemy (scaled by 3D depth & variant)
   * or baseline radius if no target is supplied.
   */
  getTargetRadiusPx(viewportWidth, viewportHeight, target = null) {
    const minDim = Math.max(Math.min(viewportWidth, viewportHeight), 320);
    const basePx = minDim * (this.config.TARGET_BASE_RADIUS_RATIO ?? 0.048);

    if (!target) {
      return clamp(
        basePx,
        this.config.TARGET_RADIUS_MIN_PX ?? 14,
        this.config.TARGET_RADIUS_MAX_PX ?? 68
      );
    }

    const depthNorm = clamp(target.depth ?? 0.5, 0, 1);
    const depthCurve = Math.pow(depthNorm, 1.15);
    const depthScale = lerp(
      this.config.DEPTH_SCALE_MIN ?? 0.34,
      this.config.DEPTH_SCALE_MAX ?? 1.55,
      depthCurve
    );
    const typeScale = target.sizeScale ?? 1.0;

    return clamp(
      basePx * depthScale * typeScale,
      this.config.TARGET_RADIUS_MIN_PX ?? 14,
      this.config.TARGET_RADIUS_MAX_PX ?? 68
    );
  }

  getMultiplier() {
    if (this.combo <= 0) return 1;
    const tier = Math.floor((this.combo - 1) / this.config.COMBO_STEP_FOR_MULTIPLIER);
    return Math.min(this.config.MAX_COMBO_MULTIPLIER, 1 + tier);
  }

  /** Whether the temporary weapon power-up is currently active. */
  isPowerUpActive() {
    return (this.powerUpRemainingSec ?? 0) > 0;
  }

  /** Effective automatic-fire cooldown in ms (+28% faster during power-up). */
  getFireCooldownMs() {
    const base = this.config.FIRE_COOLDOWN_MS ?? 220;
    if (!this.isPowerUpActive()) return base;
    const mult = Math.max(this.config.POWERUP_FIRE_RATE_MULT ?? 1.28, 1);
    return base / mult;
  }

  /** Effective bullet damage (+28% stronger during power-up). */
  getBulletDamage() {
    const base = this.config.BASE_BULLET_DAMAGE ?? 1;
    if (!this.isPowerUpActive()) return base;
    const mult = Math.max(this.config.POWERUP_DAMAGE_MULT ?? 1.28, 1);
    return Number((base * mult).toFixed(3));
  }

  /** Effective bullet travel speed in normalized arena units per second. */
  getBulletSpeedNormPerSec() {
    const base = this.config.BULLET_SPEED_NORM_PER_SEC ?? 3.6;
    if (!this.isPowerUpActive()) return base;
    const mult = Math.max(this.config.POWERUP_BULLET_SPEED_MULT ?? 1.18, 1);
    return base * mult;
  }

  getCooldownProgress(shooterId = "default") {
    const cooldownMs = this.getFireCooldownMs();
    if (cooldownMs <= 0) return 1;
    const rem = this.shooterCooldowns.get(shooterId) ?? 0;
    return clamp(1 - rem / cooldownMs, 0, 1);
  }

  /**
   * Spawns a specific enemy variant cleanly (useful for waves and deterministic tests).
   */
  spawnEnemy(type = null, viewportWidth = 1280, viewportHeight = 720) {
    return this._spawnTarget(viewportWidth, viewportHeight, type);
  }

  /**
   * Advances simulation by dtSec: moves/approaches enemies in 3D, resolves
   * cockpit impact attacks & player HP, fires independent automatic bullets,
   * and evaluates crosshair-targeted collisions.
   *
   * @param {number} rawDtSec
   * @param {number} viewportWidth
   * @param {number} viewportHeight
   * @param {Array<{
   *   id: string | number,
   *   color?: string,
   *   aimPoint: { x: number, y: number } | null,
   *   originPoint?: { x: number, y: number } | null,
   *   isReady: boolean,
   * }>} [shooters=[]]
   * @returns {{
   *   roundEnded: boolean,
   *   shotsFiredCount: number,
   *   hitsCount: number,
   *   maxHitCombo: number,
   *   damageTaken: number,
   * }}
   */
  update(rawDtSec, viewportWidth, viewportHeight, shooters = []) {
    const dt = clamp(rawDtSec || 0, 0, this.config.MAX_FRAME_DT_SEC);

    if (this.phase === "paused" || this.phase === "start") {
      return {
        roundEnded: false,
        shotsFiredCount: 0,
        hitsCount: 0,
        maxHitCombo: this.combo,
        damageTaken: 0,
        healedAmount: 0,
        killsGained: 0,
        powerUpActivated: false,
      };
    }

    this._updateEffects(dt);
    this.hudDamageFlashSec = Math.max(0, this.hudDamageFlashSec - dt);
    this.hudHealFlashSec = Math.max(0, this.hudHealFlashSec - dt);
    this.healScreenFlashSec = Math.max(0, this.healScreenFlashSec - dt);
    this.powerUpActivationFlashSec = Math.max(0, this.powerUpActivationFlashSec - dt);

    if (this.phase !== "playing") {
      return {
        roundEnded: false,
        shotsFiredCount: 0,
        hitsCount: 0,
        maxHitCombo: this.combo,
        damageTaken: 0,
        healedAmount: 0,
        killsGained: 0,
        powerUpActivated: false,
      };
    }

    // Active 5s power-up timer and independent 20s cooldown advance only during active play
    if (this.powerUpRemainingSec > 0) {
      const nextRem = this.powerUpRemainingSec - dt;
      this.powerUpRemainingSec = nextRem <= 1e-6 ? 0 : nextRem;
    }
    if (this.powerUpBannerSec > 0) {
      const nextBanner = this.powerUpBannerSec - dt;
      this.powerUpBannerSec = nextBanner <= 1e-6 ? 0 : nextBanner;
    }
    if (this.powerUpCooldownSec > 0) {
      const nextCd = this.powerUpCooldownSec - dt;
      if (nextCd <= 1e-6) {
        this.powerUpCooldownSec = 0;
        this.powerUpKills = 0;
      } else {
        this.powerUpCooldownSec = nextCd;
      }
    }

    // Tick per-shooter cooldowns independently
    for (const [id, cdMs] of this.shooterCooldowns.entries()) {
      const next = cdMs - dt * 1000;
      if (next <= 0) {
        this.shooterCooldowns.delete(id);
      } else {
        this.shooterCooldowns.set(id, next);
      }
    }

    // Decay kill-streak multiplier if no hits within COMBO_TIMEOUT_SEC
    if (this.combo > 0) {
      this.comboTimerSec -= dt;
      if (this.comboTimerSec <= 0) {
        this.combo = 0;
        this.comboTimerSec = 0;
      }
    }

    this.elapsedSec += dt;

    // Desired active enemies ramps gently with survival time and active hands
    const baseDesired = Math.min(
      this.config.MAX_TARGET_COUNT,
      this.config.INITIAL_TARGET_COUNT + Math.floor(this.elapsedSec / 25)
    );
    const readyCount = shooters.reduce((count, s) => count + (s.isReady ? 1 : 0), 0);
    const desiredTargets = Math.max(
      baseDesired,
      Math.min(this.config.MAX_MULTIPLAYER_TARGETS ?? 6, readyCount + 2)
    );

    // Tick pending spawn timers
    const remainingPending = [];
    for (const timerMs of this.pendingSpawnsMs) {
      const nextMs = timerMs - dt * 1000;
      if (nextMs <= 0) {
        if (this.targets.length < desiredTargets) {
          this._spawnTarget(viewportWidth, viewportHeight);
        }
      } else {
        remainingPending.push(nextMs);
      }
    }
    this.pendingSpawnsMs = remainingPending;

    while (this.targets.length + this.pendingSpawnsMs.length < desiredTargets) {
      this._spawnTarget(viewportWidth, viewportHeight);
    }

    // Move enemies in 3D space toward the cockpit impact zone
    const bounds = this._getSafeBounds(viewportWidth, viewportHeight);
    let damageTaken = 0;
    const survivingTargets = [];

    for (const target of this.targets) {
      this._updateTargetMotion(target, dt, bounds);

      // Enemy reaches cockpit impact zone -> deal damage once and remove enemy
      if (target.depth >= 1.0) {
        const dmg = target.damage ?? 10;
        this.playerHp = Math.max(0, this.playerHp - dmg);
        damageTaken += dmg;

        this.hudDamageFlashSec = 0.36;
        this.screenShake = Math.min(18, Math.max(this.screenShake, 10 + dmg * 0.25));
        this.flash = { intensity: 0.46, color: "#ff1e3c" };

        this.effects.push({
          x: target.x,
          y: target.y,
          radiusPx: this.getTargetRadiusPx(viewportWidth, viewportHeight, target) * 1.15,
          kind: "hit",
          color: "#ff2e4c",
          life: 0.32,
          maxLife: 0.32,
        });

        this.popups.push({
          x: clamp(target.x, 0.2, 0.8),
          y: clamp(target.y, 0.36, 0.65),
          text: `-${dmg} HP`,
          color: "#ff4769",
          life: 0.75,
          maxLife: 0.75,
        });

        this._scheduleReplacementSpawn();
        continue;
      }

      survivingTargets.push(target);
    }
    this.targets = survivingTargets;
    this._syncBlastsToTargets(viewportWidth, viewportHeight);

    if (this.playerHp <= 0) {
      this.playerHp = 0;
      this.powerUpBannerSec = 0;
      this.phase = "gameover";
      return {
        roundEnded: true,
        shotsFiredCount: 0,
        hitsCount: 0,
        maxHitCombo: this.combo,
        damageTaken,
        healedAmount: 0,
        killsGained: 0,
        powerUpActivated: false,
      };
    }

    // Continuous automatic shooting per ready hand (completely independent per shooter)
    let shotsFiredCount = 0;
    const cooldownMs = this.getFireCooldownMs();
    for (const shooter of shooters) {
      if (!shooter || !shooter.isReady || !shooter.aimPoint) continue;
      const shooterId = shooter.id ?? "default";
      const cd = this.shooterCooldowns.get(shooterId) ?? 0;
      if (cd <= 0) {
        this._spawnAutoBullet(shooter, viewportWidth, viewportHeight);
        this.shooterCooldowns.set(shooterId, cooldownMs);
        shotsFiredCount += 1;
      }
    }

    // Advance flying bullets and resolve collisions against enemies
    const hitSummary = this._updateBullets(dt, viewportWidth, viewportHeight);

    return {
      roundEnded: false,
      shotsFiredCount,
      hitsCount: hitSummary.hitsCount,
      maxHitCombo: hitSummary.maxHitCombo,
      damageTaken,
      healedAmount: hitSummary.healedAmount,
      killsGained: hitSummary.killsGained,
      powerUpActivated: hitSummary.powerUpActivated,
    };
  }

  /**
   * Direct hitscan shot helper (kept for deterministic unit tests).
   */
  fireShot({
    shooterId = "default",
    aimPoint,
    isGestureValid,
    viewportWidth,
    viewportHeight,
    originPoint = null,
    color = "#2eeeff",
  }) {
    if (this.phase !== "playing") {
      return { fired: false, reason: "not_playing" };
    }
    if ((this.shooterCooldowns.get(shooterId) ?? 0) > 0) {
      return { fired: false, reason: "cooldown" };
    }
    if (!isGestureValid || !aimPoint) {
      return { fired: false, reason: "invalid_gesture" };
    }

    const bulletDamage = this.getBulletDamage();
    const boosted = this.isPowerUpActive();
    this.shooterCooldowns.set(shooterId, this.getFireCooldownMs());

    const axPx = aimPoint.x * viewportWidth;
    const ayPx = aimPoint.y * viewportHeight;

    let hitIndex = -1;
    let bestDepth = -Infinity;

    for (let i = 0; i < this.targets.length; i++) {
      const target = this.targets[i];
      const radiusPx = this.getTargetRadiusPx(viewportWidth, viewportHeight, target);
      const hitThresholdPx = radiusPx + this.config.HIT_RADIUS_BONUS_PX;
      const dist = Math.hypot(axPx - target.x * viewportWidth, ayPx - target.y * viewportHeight);
      if (dist <= hitThresholdPx && (target.depth ?? 0) > bestDepth) {
        bestDepth = target.depth ?? 0;
        hitIndex = i;
      }
    }

    const tracerFrom = originPoint || {
      x: aimPoint.x,
      y: Math.min(1.0, Math.max(0.75, aimPoint.y + 0.16)),
    };

    if (hitIndex >= 0) {
      const hitResult = this._registerTargetHit(
        hitIndex,
        tracerFrom,
        aimPoint,
        viewportWidth,
        viewportHeight,
        bulletDamage,
        boosted
      );
      return { fired: true, hit: true, ...hitResult };
    }

    this.shots.push({
      fromX: tracerFrom.x,
      fromY: tracerFrom.y,
      toX: aimPoint.x,
      toY: aimPoint.y,
      color: boosted ? "#ffd94a" : color,
      boosted,
      hit: false,
      life: 0.12,
      maxLife: 0.12,
    });

    return {
      fired: true,
      hit: false,
      destroyed: false,
      points: 0,
      combo: this.combo,
      multiplier: this.getMultiplier(),
    };
  }

  _updateTargetMotion(target, dt, bounds) {
    target.spawnAnim = Math.min(1, target.spawnAnim + dt * 5.2);
    target.hitFlash = Math.max(0, (target.hitFlash || 0) - dt * 6);
    target.bobPhase += dt * (target.type === "yellow" ? 8.5 : target.type === "red" ? 5.2 : 2.6);

    // Advance toward cockpit along Z depth
    target.depth = (target.depth ?? 0) + (target.approachSpeed ?? 0.085) * dt;

    // Type-specific steering / evasiveness behaviors
    target.behaviorTimer = (target.behaviorTimer ?? 0) - dt;
    const spec = this.config.ENEMY_TYPES[target.type] || this.config.ENEMY_TYPES.green;

    if (target.type === "yellow") {
      // Evasive interceptor: frequent sharp erratic direction reversals
      if (target.behaviorTimer <= 0) {
        target.behaviorTimer = 0.28 + this.random() * 0.36;
        const speed = lerp(spec.lateralSpeedMin, spec.lateralSpeedMax, this.random());
        const turnAngle = this.random() * Math.PI * 2;
        target.vx = Math.cos(turnAngle) * speed;
        target.vy = Math.sin(turnAngle) * speed;
      }
    } else if (target.type === "red") {
      // Aggressive heavy threat: sudden burst lunges toward center windshield + lateral jukes
      if (target.behaviorTimer <= 0) {
        target.behaviorTimer = 0.5 + this.random() * 0.55;
        const speed = lerp(spec.lateralSpeedMin, spec.lateralSpeedMax, this.random());
        const toCenterX = 0.5 - target.x;
        const toCenterY = 0.52 - target.y;
        const baseAngle = Math.atan2(toCenterY, toCenterX);
        const offsetAngle = (this.random() - 0.5) * 2.1; // wide aggressive weave toward cockpit
        const angle = baseAngle + offsetAngle;
        target.vx = Math.cos(angle) * speed;
        target.vy = Math.sin(angle) * speed;
      }
    } else {
      // Green scout: gentle curved drift with subtle sinusoidal sway
      const sway = Math.sin(target.bobPhase) * 0.025 * dt;
      target.vx += sway;
      target.vy += Math.cos(target.bobPhase * 0.8) * 0.02 * dt;
      const maxSpeed = spec.lateralSpeedMax;
      const curSpeed = Math.hypot(target.vx, target.vy);
      if (curSpeed > maxSpeed) {
        target.vx = (target.vx / curSpeed) * maxSpeed;
        target.vy = (target.vy / curSpeed) * maxSpeed;
      }
    }

    // Subtle inward pull as enemy closes in on the cockpit impact zone
    if (target.depth > 0.55) {
      const pullStrength = target.type === "red" ? 0.45 : 0.22;
      target.x += (0.5 - target.x) * pullStrength * dt;
      target.y += (0.52 - target.y) * pullStrength * dt;
    }

    target.x += target.vx * dt;
    target.y += target.vy * dt;

    if (target.x < bounds.minX) {
      target.x = bounds.minX;
      target.vx = Math.abs(target.vx);
    } else if (target.x > bounds.maxX) {
      target.x = bounds.maxX;
      target.vx = -Math.abs(target.vx);
    }

    if (target.y < bounds.minY) {
      target.y = bounds.minY;
      target.vy = Math.abs(target.vy);
    } else if (target.y > bounds.maxY) {
      target.y = bounds.maxY;
      target.vy = -Math.abs(target.vy);
    }

    // Velocity-driven continuous space-tumble rotation with smooth inertia
    const vxGain = this.config.ENEMY_ROTATION_VX_GAIN ?? 11.5;
    const respHz = this.config.ENEMY_ROTATION_RESPONSE_HZ ?? 4.2;
    const desiredOmega =
      target.vx * vxGain * (target.spinFactor ?? 1) + (target.baseSpin ?? 0) * 0.25;
    const spinAlpha = 1 - Math.exp(-respHz * dt);
    const currentOmega = target.angularVelocity ?? desiredOmega;
    target.angularVelocity = currentOmega + (desiredOmega - currentOmega) * spinAlpha;
    target.rotation = (target.rotation ?? 0) + target.angularVelocity * dt;
  }

  _spawnAutoBullet(shooter, viewportWidth, viewportHeight) {
    const aim = shooter.aimPoint;
    const origin = shooter.originPoint || {
      x: aim.x,
      y: Math.min(1.0, Math.max(0.75, aim.y + 0.16)),
    };

    const oxPx = origin.x * viewportWidth;
    const oyPx = origin.y * viewportHeight;
    const axPx = aim.x * viewportWidth;
    const ayPx = aim.y * viewportHeight;

    const dxPx = axPx - oxPx;
    const dyPx = ayPx - oyPx;
    const totalDistPx = Math.hypot(dxPx, dyPx);

    const scalePx = Math.hypot(viewportWidth, viewportHeight) * 0.72;
    const speedPx = this.getBulletSpeedNormPerSec() * scalePx;
    const boosted = this.isPowerUpActive();
    const damage = this.getBulletDamage();

    let vx = 0;
    let vy = 0;
    if (totalDistPx >= 1) {
      const ux = dxPx / totalDistPx;
      const uy = dyPx / totalDistPx;
      vx = (ux * speedPx) / Math.max(viewportWidth, 1);
      vy = (uy * speedPx) / Math.max(viewportHeight, 1);
    }

    if (this.bullets.length >= (this.config.MAX_ACTIVE_BULLETS ?? 96)) {
      this.bullets.shift();
    }

    this.bullets.push({
      shooterId: shooter.id ?? "default",
      color: boosted ? "#ffd94a" : shooter.color || "#2eeeff",
      baseColor: shooter.color || "#2eeeff",
      boosted,
      damage,
      originX: origin.x,
      originY: origin.y,
      prevX: origin.x,
      prevY: origin.y,
      x: origin.x,
      y: origin.y,
      targetX: aim.x,
      targetY: aim.y,
      vx,
      vy,
      stepPxPerSec: speedPx,
      remainingDistPx: totalDistPx,
      life: 0.9,
    });
  }

  _updateBullets(dt, viewportWidth, viewportHeight) {
    const bulletRadius = this.config.BULLET_RADIUS_PX ?? 3;
    const bonusPx = this.config.HIT_RADIUS_BONUS_PX ?? 2;

    const surviving = [];
    let hitsCount = 0;
    let maxHitCombo = this.combo;
    let healedAmount = 0;
    let killsGained = 0;
    let powerUpActivated = false;

    for (const bullet of this.bullets) {
      bullet.prevX = bullet.x;
      bullet.prevY = bullet.y;

      const movePx = bullet.stepPxPerSec * dt;
      let reachedCrosshair = false;

      if (movePx >= bullet.remainingDistPx) {
        bullet.x = bullet.targetX;
        bullet.y = bullet.targetY;
        bullet.remainingDistPx = 0;
        reachedCrosshair = true;
      } else {
        bullet.x += bullet.vx * dt;
        bullet.y += bullet.vy * dt;
        bullet.remainingDistPx -= movePx;
      }
      bullet.life -= dt;

      const ax = bullet.prevX * viewportWidth;
      const ay = bullet.prevY * viewportHeight;
      const bx = bullet.x * viewportWidth;
      const by = bullet.y * viewportHeight;

      let hitIndex = -1;
      let bestDepth = -Infinity;
      let hitImpactPx = null;

      for (let i = 0; i < this.targets.length; i++) {
        const target = this.targets[i];
        const radiusPx = this.getTargetRadiusPx(viewportWidth, viewportHeight, target);
        const hitThresholdSq = Math.pow(radiusPx + bonusPx + bulletRadius, 2);
        const seg = closestPointOnSegment(
          target.x * viewportWidth,
          target.y * viewportHeight,
          ax,
          ay,
          bx,
          by
        );
        if (seg.distSq <= hitThresholdSq && (target.depth ?? 0) > bestDepth) {
          bestDepth = target.depth ?? 0;
          hitIndex = i;
          hitImpactPx = { x: seg.x, y: seg.y };
        }
      }

      if (hitIndex >= 0) {
        const impactNorm = {
          x: (hitImpactPx?.x ?? bx) / Math.max(viewportWidth, 1),
          y: (hitImpactPx?.y ?? by) / Math.max(viewportHeight, 1),
        };
        const hitResult = this._registerTargetHit(
          hitIndex,
          { x: bullet.originX, y: bullet.originY },
          impactNorm,
          viewportWidth,
          viewportHeight,
          bullet.damage,
          Boolean(bullet.boosted)
        );
        hitsCount += 1;
        maxHitCombo = Math.max(maxHitCombo, this.combo);
        healedAmount += hitResult.healedAmount ?? 0;
        if (hitResult.destroyed) {
          killsGained += 1;
        }
        if (hitResult.powerUpActivated) {
          powerUpActivated = true;
        }
        continue;
      }

      if (reachedCrosshair || bullet.life <= 0) {
        continue;
      }

      surviving.push(bullet);
    }

    this.bullets = surviving;
    return { hitsCount, maxHitCombo, healedAmount, killsGained, powerUpActivated };
  }

  _registerTargetHit(
    hitIndex,
    tracerFrom,
    impactPoint,
    viewportWidth,
    viewportHeight,
    damage = null,
    boosted = false
  ) {
    const target = this.targets[hitIndex];
    const maxHp = target.maxHp ?? 2;
    const hitDamage = Math.max(0.1, damage ?? this.getBulletDamage());
    const nextHp = Number(((target.hp ?? maxHp) - hitDamage).toFixed(3));
    target.hp = nextHp <= 0.001 ? 0 : nextHp;
    target.hitFlash = 1;

    const radiusPx = this.getTargetRadiusPx(viewportWidth, viewportHeight, target);
    this.comboTimerSec = this.config.COMBO_TIMEOUT_SEC ?? 4.0;

    const enemyColor = target.palette.fill;
    const shotColor = boosted ? "#ffd94a" : enemyColor;
    const hitXPx = target.x * viewportWidth;
    const hitYPx = target.y * viewportHeight;

    this.shots.push({
      fromX: tracerFrom.x,
      fromY: tracerFrom.y,
      toX: impactPoint.x,
      toY: impactPoint.y,
      color: shotColor,
      boosted,
      hit: true,
      life: 0.14,
      maxLife: 0.14,
    });

    if (target.hp > 0) {
      return this._onEnemyHit(target, impactPoint, radiusPx, hitXPx, hitYPx, maxHp, boosted);
    }

    return this._onEnemyDestroyed(target, hitIndex, radiusPx, hitXPx, hitYPx, maxHp);
  }

  /**
   * Handles non-lethal enemy hit feedback (enemyHit event).
   * Never spawns the death blast animation.
   */
  _onEnemyHit(target, impactPoint, radiusPx, hitXPx, hitYPx, maxHp, boosted) {
    const multiplier = this.getMultiplier();
    const chipPoints = (this.config.HIT_DAMAGE_SCORE ?? 20) * multiplier;
    this.score += chipPoints;

    this.effects.push({
      x: impactPoint.x,
      y: impactPoint.y,
      radiusPx: Math.max(8, radiusPx * 0.35),
      kind: "hit",
      color: boosted ? "#ffd94a" : "#ffffff",
      life: 0.15,
      maxLife: 0.15,
    });
    this.screenShake = Math.max(this.screenShake, 2.0);

    return {
      destroyed: false,
      hp: target.hp,
      maxHp,
      points: chipPoints,
      combo: this.combo,
      multiplier,
      healedAmount: 0,
      powerUpActivated: false,
      kills: this.kills,
      hitPositionPx: { x: hitXPx, y: hitYPx },
    };
  }

  /**
   * Handles complete enemy destruction (enemyDestroyed event).
   * Spawns the blast.gif explosion exclusively once at the enemy's final position.
   */
  _onEnemyDestroyed(target, hitIndex, radiusPx, hitXPx, hitYPx, maxHp) {
    const enemyColor = target.palette.fill;

    // Remove target immediately from active collision/attack list; explosion plays independently
    this.targets.splice(hitIndex, 1);
    this.combo += 1;
    this.kills += 1;

    const multiplier = this.getMultiplier();
    const baseKillScore = target.scoreValue ?? 100;
    const points = baseKillScore * multiplier;
    this.score += points;

    // Trigger blast.gif exclusively on enemyDestroyed at enemy's final position & current scale
    const blastDur = this.config.BLAST_DURATION_SEC ?? 1.15;
    const maxBlasts = this.config.MAX_ACTIVE_BLASTS ?? 16;
    if (this.blasts.length >= maxBlasts) {
      this.blasts.shift();
    }
    this.blasts.push({
      id: this._nextBlastId++,
      targetId: null,
      targetType: target.type,
      x: target.x,
      y: target.y,
      offsetX: 0,
      offsetY: 0,
      radiusPx,
      life: blastDur,
      maxLife: blastDur,
    });

    this._spawnHitParticles(target.x, target.y, enemyColor);

    const label = multiplier > 1 ? `+${points} x${multiplier}` : `+${points}`;
    this.popups.push({
      x: target.x,
      y: target.y,
      text: label,
      color: enemyColor,
      life: 0.65,
      maxLife: 0.65,
    });

    // Red enemy kill reward: restore ~18% of max HP cleanly once per kill
    let healedAmount = 0;
    if (target.type === "red") {
      const healRatio = this.config.RED_KILL_HEAL_RATIO ?? 0.18;
      const rawHeal = Math.max(1, Math.round(this.playerMaxHp * healRatio));
      const nextPlayerHp = Math.min(this.playerMaxHp, this.playerHp + rawHeal);
      healedAmount = Math.max(0, nextPlayerHp - this.playerHp);
      this.playerHp = nextPlayerHp;

      if (healedAmount > 0) {
        const healAnimDur = this.config.HEAL_ANIM_DURATION_SEC ?? 1.35;
        const healFlashDur = this.config.HEAL_SCREEN_FLASH_SEC ?? 0.55;
        this.hudHealFlashSec = healAnimDur;
        this.healScreenFlashSec = healFlashDur;
        this.lastHealAmount = healedAmount;
        this.healArrowBursts.push({
          life: healAnimDur,
          maxLife: healAnimDur,
        });
        this.effects.push({
          x: target.x,
          y: target.y,
          radiusPx: radiusPx * 1.15,
          kind: "heal",
          color: "#3dff8f",
          life: 0.42,
          maxLife: 0.42,
        });
        this._spawnHitParticles(target.x, target.y, "#3dff8f");
        this.popups.push({
          x: target.x,
          y: Math.max(0.12, target.y - 0.065),
          text: `+${healedAmount} HP`,
          color: "#3dff8f",
          life: 0.8,
          maxLife: 0.8,
        });
      }
    }

    // Weapon power-up: 5 kills to activate, then 20s cooldown before kill counter resets
    let powerUpActivated = false;
    const killInterval = Math.max(1, this.config.POWERUP_KILL_INTERVAL ?? 5);
    this.powerUpKills += 1;
    if (this.powerUpCooldownSec <= 0 && this.powerUpKills >= killInterval) {
      this.powerUpRemainingSec = this.config.POWERUP_DURATION_SEC ?? 5;
      this.powerUpCooldownSec = this.config.POWERUP_COOLDOWN_SEC ?? 20;
      this.powerUpKills = 0;
      this.powerUpActivationFlashSec = 0.55;
      this.powerUpBannerSec = this.config.POWERUP_BANNER_DURATION_SEC ?? 1.0;
      this.powerUpBannerToken += 1;
      powerUpActivated = true;
      this.effects.push({
        x: target.x,
        y: target.y,
        radiusPx: radiusPx * 1.35,
        kind: "powerup",
        color: "#ffd94a",
        life: 0.45,
        maxLife: 0.45,
      });
    }

    this.screenShake = Math.min(10, 4.5 + multiplier * 0.8);
    if (healedAmount > 0) {
      this.flash = { intensity: 0, color: "#3dff8f" };
    } else if (powerUpActivated) {
      this.flash = { intensity: 0.22, color: "#ffd94a" };
    } else {
      this.flash = { intensity: 0.18, color: enemyColor };
    }

    this._scheduleReplacementSpawn();

    return {
      destroyed: true,
      hp: 0,
      maxHp,
      points,
      combo: this.combo,
      multiplier,
      healedAmount,
      powerUpActivated,
      kills: this.kills,
      hitPositionPx: { x: hitXPx, y: hitYPx },
    };
  }

  _scheduleReplacementSpawn() {
    const delayMs = lerp(
      this.config.RESPAWN_DELAY_START_MS,
      this.config.RESPAWN_DELAY_END_MS,
      this.getDifficultyProgress()
    );
    const effectiveDelay = this.targets.length === 0 ? Math.min(delayMs, 140) : delayMs;
    this.pendingSpawnsMs.push(effectiveDelay);
  }

  _pickEnemyType() {
    const progress = this.getDifficultyProgress();
    const activeRed = this.targets.reduce((n, t) => n + (t.type === "red" ? 1 : 0), 0);
    const maxRed =
      progress >= 0.45
        ? this.config.MAX_ACTIVE_RED_LATE ?? 2
        : this.config.MAX_ACTIVE_RED_EARLY ?? 1;

    const wGreen = lerp(0.65, 0.30, progress);
    const wYellow = lerp(0.25, 0.42, progress);
    const wRed = activeRed >= maxRed ? 0 : lerp(0.10, 0.28, progress);
    const total = wGreen + wYellow + wRed;

    const roll = this.random() * total;
    if (roll < wGreen) return "green";
    if (roll < wGreen + wYellow) return "yellow";
    return "red";
  }

  _getSafeBounds(viewportWidth, viewportHeight) {
    const w = Math.max(viewportWidth, 320);
    const h = Math.max(viewportHeight, 240);
    const radiusPx = this.getTargetRadiusPx(w, h);
    const padX = Math.max(this.config.SAFE_ARENA_MARGIN_X, (radiusPx + 12) / w);
    const padTop = Math.max(this.config.SAFE_ARENA_MARGIN_Y_TOP, (radiusPx + 14) / h);
    const padBottom = Math.max(this.config.SAFE_ARENA_MARGIN_Y_BOTTOM, (radiusPx + 14) / h);

    return {
      minX: clamp(padX, 0.05, 0.45),
      maxX: clamp(1 - padX, 0.55, 0.95),
      minY: clamp(padTop, 0.08, 0.45),
      maxY: clamp(1 - padBottom, 0.55, 0.92),
    };
  }

  _spawnTarget(viewportWidth, viewportHeight, forcedType = null) {
    const type =
      forcedType && this.config.ENEMY_TYPES[forcedType]
        ? forcedType
        : this._pickEnemyType();
    const spec = this.config.ENEMY_TYPES[type];

    const bounds = this._getSafeBounds(viewportWidth, viewportHeight);
    const progress = this.getDifficultyProgress();
    const minSepNorm = 0.14;

    let bestX = lerp(bounds.minX, bounds.maxX, this.random());
    let bestY = lerp(bounds.minY, bounds.maxY, this.random());

    for (let attempt = 0; attempt < 12; attempt++) {
      const cx = lerp(bounds.minX, bounds.maxX, this.random());
      const cy = lerp(bounds.minY, bounds.maxY, this.random());
      const tooClose = this.targets.some((t) => Math.hypot(t.x - cx, t.y - cy) < minSepNorm);
      if (!tooClose) {
        bestX = cx;
        bestY = cy;
        break;
      }
    }

    const lateralSpeed = lerp(spec.lateralSpeedMin, spec.lateralSpeedMax, this.random());
    const angle = this.random() * Math.PI * 2;
    const vx = Math.cos(angle) * lateralSpeed;
    const vy = Math.sin(angle) * lateralSpeed;
    const depth = lerp(
      this.config.SPAWN_DEPTH_MIN ?? 0.02,
      this.config.SPAWN_DEPTH_MAX ?? 0.18,
      this.random()
    );
    const approachSpeed = spec.approachSpeed * lerp(0.95, 1.25, progress * 0.65 + this.random() * 0.35);
    const spinFactor = 0.8 + this.random() * 0.45;
    const baseSpin = (this.random() < 0.5 ? -1 : 1) * (0.25 + this.random() * 0.35);
    const initialOmega =
      vx * (this.config.ENEMY_ROTATION_VX_GAIN ?? 11.5) * spinFactor + baseSpin * 0.25;

    const target = {
      id: this._nextTargetId++,
      type,
      x: bestX,
      y: bestY,
      depth,
      approachSpeed,
      vx,
      vy,
      rotation: this.random() * Math.PI * 2,
      angularVelocity: initialOmega,
      spinFactor,
      baseSpin,
      behaviorTimer: 0.25 + this.random() * 0.45,
      hp: spec.maxHp,
      maxHp: spec.maxHp,
      damage: spec.damage,
      scoreValue: spec.score,
      sizeScale: spec.sizeScale,
      hitFlash: 0,
      palette: spec.palette,
      spawnAnim: 0,
      bobPhase: this.random() * Math.PI * 2,
    };

    this.targets.push(target);
    return target;
  }

  _spawnHitParticles(nx, ny, color) {
    const count = 12;
    if (this.particles.length > 140) {
      this.particles.splice(0, this.particles.length - 120);
    }
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (this.random() - 0.5) * 0.35;
      const speed = 0.18 + this.random() * 0.32;
      this.particles.push({
        x: nx,
        y: ny,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 2.5 + this.random() * 3.5,
        color,
        life: 0.35 + this.random() * 0.15,
        maxLife: 0.5,
      });
    }
  }

  _syncBlastsToTargets(viewportWidth, viewportHeight) {
    if (this.blasts.length === 0) return;
    const byId = new Map();
    for (const target of this.targets) {
      byId.set(target.id, target);
    }
    for (const blast of this.blasts) {
      if (blast.targetId == null) continue;
      const target = byId.get(blast.targetId);
      if (!target) {
        blast.targetId = null;
        continue;
      }
      blast.x = target.x + blast.offsetX;
      blast.y = target.y + blast.offsetY;
      blast.radiusPx = Math.max(
        blast.radiusPx,
        this.getTargetRadiusPx(viewportWidth, viewportHeight, target)
      );
    }
  }

  _updateEffects(dt) {
    this.screenShake = Math.max(0, this.screenShake - dt * 38);
    this.flash.intensity = Math.max(0, this.flash.intensity - dt * 1.5);

    this.shots = this.shots.filter((s) => {
      s.life -= dt;
      return s.life > 0;
    });

    this.blasts = this.blasts.filter((b) => {
      b.life -= dt;
      return b.life > 0;
    });

    this.healArrowBursts = this.healArrowBursts.filter((burst) => {
      burst.life -= dt;
      return burst.life > 0;
    });

    this.effects = this.effects.filter((ef) => {
      ef.life -= dt;
      return ef.life > 0;
    });

    this.particles = this.particles.filter((pt) => {
      pt.life -= dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= 0.94;
      pt.vy *= 0.94;
      return pt.life > 0;
    });

    this.popups = this.popups.filter((pop) => {
      pop.life -= dt;
      pop.y -= dt * 0.055;
      return pop.life > 0;
    });
  }
}
