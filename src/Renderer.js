/**
 * Renderer
 *
 * High-DPI Canvas renderer for the space arena backdrop, moving starfield,
 * glowing targets, flying projectile bullets, shot laser trails, hit effects,
 * slowly vibrating spaceship cockpit overlay (cockpit.png), floating score
 * popups, independent multi-hand crosshairs, and multi-hand webcam overlay.
 */

import { GAME_CONFIG } from "./config.js";

const HAND_BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4],       // Thumb
  [0, 5], [5, 6], [6, 7], [7, 8],       // Index (highlighted)
  [0, 9], [9, 10], [10, 11], [11, 12],  // Middle
  [0, 13], [13, 14], [14, 15], [15, 16],// Ring
  [0, 17], [17, 18], [18, 19], [19, 20],// Pinky
  [5, 9], [9, 13], [13, 17],            // Palm bridge
];

export class Renderer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {HTMLElement | null} [blastLayer=null]
   */
  constructor(canvas, blastLayer = null) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.blastLayer = blastLayer;
    this.width = 1280;
    this.height = 720;
    this.dpr = 1;
    this._timeSec = 0;
    this._cockpitTimeSec = 0;

    this._blastBlob = null;
    /** @type {Map<number, { img: HTMLImageElement, objectUrl: string | null }>} */
    this._activeBlastNodes = new Map();
    if (typeof fetch === "function" && typeof document !== "undefined") {
      fetch(GAME_CONFIG.BLAST_GIF_PATH || "./blast.gif")
        .then((res) => (res && res.ok ? res.blob() : null))
        .then((blob) => {
          if (blob) this._blastBlob = blob;
        })
        .catch(() => {});
    }

    this.cockpitImage = typeof Image !== "undefined" ? new Image() : null;
    this.cockpitLoaded = false;
    if (this.cockpitImage) {
      this.cockpitImage.addEventListener("load", () => {
        this.cockpitLoaded = true;
      });
      this.cockpitImage.src = GAME_CONFIG.COCKPIT_IMAGE_PATH || "./cockpit.png";
    }

    // Load crisp pixel-art enemy PNG sprites (preserving original appearance & transparency)
    this.enemySprites = {};
    if (typeof Image !== "undefined" && GAME_CONFIG.ENEMY_TYPES) {
      for (const [type, spec] of Object.entries(GAME_CONFIG.ENEMY_TYPES)) {
        if (!spec.spritePath) continue;
        const img = new Image();
        const entry = { img, loaded: false, maskCanvas: null };
        img.addEventListener("load", () => {
          entry.loaded = true;
          entry.maskCanvas = this._createSpriteFlashMask(img);
        });
        img.src = spec.spritePath;
        this.enemySprites[type] = entry;
      }
    }

    this.resize();
  }

  _createSpriteFlashMask(img) {
    if (typeof document === "undefined") return null;
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return null;
    const off = document.createElement("canvas");
    off.width = w;
    off.height = h;
    const octx = off.getContext("2d");
    if (!octx) return null;
    octx.imageSmoothingEnabled = false;
    octx.drawImage(img, 0, 0);
    octx.globalCompositeOperation = "source-in";
    octx.fillStyle = "#ffffff";
    octx.fillRect(0, 0, w, h);
    return off;
  }

  /**
   * Resizes the backing canvas store to match CSS layout dimensions x devicePixelRatio.
   */
  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(320, Math.round(rect.width || this.canvas.clientWidth || 1280));
    const height = Math.max(240, Math.round(rect.height || this.canvas.clientHeight || 720));

    this.width = width;
    this.height = height;
    this.dpr = dpr;

    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
  }

  /**
   * Draws one full game frame supporting arbitrary simultaneous shooters.
   */
  render({ gameState, shooters = [], inputMode, dtSec }) {
    const ctx = this.ctx;
    if (!ctx) return;

    const safeDt = dtSec || 0;
    const isPaused = gameState.phase === "paused";
    this._timeSec += safeDt;
    if (!isPaused) {
      this._cockpitTimeSec += safeDt;
    }

    const w = this.width;
    const h = this.height;

    ctx.save();
    // Clear canvas transparently so the animated background.gif behind it remains visible
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // 2. World layer (targets, sightlines, bullets, laser shots, particles)
    ctx.save();
    if (gameState.screenShake > 0.1) {
      const mag = gameState.screenShake;
      const sx = (Math.random() - 0.5) * mag;
      const sy = (Math.random() - 0.5) * mag;
      ctx.translate(sx, sy);
    }

    const sortedTargets = [...gameState.targets].sort(
      (a, b) => (a.depth ?? 0) - (b.depth ?? 0)
    );
    for (const target of sortedTargets) {
      const targetRadius = gameState.getTargetRadiusPx(w, h, target);
      this._drawTarget(ctx, target, targetRadius, w, h);
    }

    if (gameState.phase === "playing" || gameState.phase === "paused") {
      for (const shooter of shooters) {
        if (shooter.isReady && shooter.aimPoint && shooter.originPoint) {
          this._drawSightline(ctx, shooter, w, h);
        }
      }
    }

    for (const bullet of gameState.bullets) {
      this._drawBullet(ctx, bullet, w, h);
    }

    for (const shot of gameState.shots) {
      this._drawShotTrail(ctx, shot, w, h);
    }

    for (const pt of gameState.particles) {
      this._drawParticle(ctx, pt, w, h);
    }
    for (const ef of gameState.effects) {
      this._drawEffect(ctx, ef, w, h);
    }
    ctx.restore();

    // 3. Spaceship cockpit HUD overlay with gentle continuous flight vibration
    this._drawCockpitOverlay(ctx, w, h, gameState);

    // 4. Translucent vibrant green health-restoration screen flash (below crosshairs & HUD)
    if ((gameState.healScreenFlashSec ?? 0) > 0.005) {
      this._drawHealScreenFlash(ctx, w, h, gameState);
    }

    // 5. Large staggered edge pixel-art upward healing arrows (clear of center & crosshairs)
    if (gameState.healArrowBursts && gameState.healArrowBursts.length > 0) {
      for (const burst of gameState.healArrowBursts) {
        this._drawHealArrows(ctx, w, h, burst);
      }
    }

    // 6. Holographic HUD popups & independent multi-hand crosshairs over cockpit glass
    for (const pop of gameState.popups) {
      this._drawPopup(ctx, pop, w, h);
    }

    if (gameState.phase === "playing" || gameState.phase === "paused") {
      for (const shooter of shooters) {
        if (!shooter.aimPoint) continue;
        this._drawCrosshair(ctx, {
          x: shooter.aimPoint.x * w,
          y: shooter.aimPoint.y * h,
          label: shooter.label || "",
          baseColor: shooter.color || "#00f0ff",
          inputMode,
          isReadyToShoot: shooter.isReady,
          hasHand: shooter.hasHand !== false,
          cooldownProgress: gameState.getCooldownProgress(shooter.id),
          isOverTarget: this._isAimOverAnyTarget(gameState, shooter.aimPoint, w, h),
        });
      }
    }

    ctx.restore();

    // 6. Subtle edge flash overlay
    if (gameState.flash.intensity > 0.01) {
      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this._drawEdgeFlash(ctx, w, h, gameState.flash);
      ctx.restore();
    }

    // 7. Synchronize native animated blast.gif overlay nodes at enemy impact points
    this._syncBlastLayer(gameState, w, h);
  }

  /**
   * Renders all live mirrored hands onto the small webcam preview overlay canvas.
   */
  renderPreviewOverlay(overlayCanvas, trackedHands = [], mirrorHorizontal = true) {
    if (!overlayCanvas) return;
    const ctx = overlayCanvas.getContext("2d");
    if (!ctx) return;

    const w = overlayCanvas.width;
    const h = overlayCanvas.height;
    ctx.clearRect(0, 0, w, h);

    if (!trackedHands || trackedHands.length === 0) return;

    const mapX = (x) => (mirrorHorizontal ? (1 - x) * w : x * w);
    const mapY = (y) => y * h;

    for (const hand of trackedHands) {
      const landmarks = hand.landmarks;
      if (!landmarks || landmarks.length < 21) continue;

      const handColor = hand.color || "#00f0ff";

      ctx.lineWidth = 1.8;
      for (const [a, b] of HAND_BONES) {
        const isIndexBone = a >= 5 && a <= 8 && b >= 5 && b <= 8;
        ctx.strokeStyle = isIndexBone
          ? hand.isReady
            ? handColor
            : "#fbbf24"
          : "rgba(255, 255, 255, 0.34)";
        ctx.beginPath();
        ctx.moveTo(mapX(landmarks[a].x), mapY(landmarks[a].y));
        ctx.lineTo(mapX(landmarks[b].x), mapY(landmarks[b].y));
        ctx.stroke();
      }

      for (let i = 0; i < landmarks.length; i++) {
        const lx = mapX(landmarks[i].x);
        const ly = mapY(landmarks[i].y);
        ctx.beginPath();
        if (i === 8) {
          ctx.arc(lx, ly, 4.8, 0, Math.PI * 2);
          ctx.fillStyle = hand.isReady ? handColor : "#fbbf24";
          ctx.fill();
          ctx.strokeStyle = "#080c18";
          ctx.lineWidth = 1.2;
          ctx.stroke();
        } else {
          ctx.arc(lx, ly, 1.8, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(226, 232, 240, 0.8)";
          ctx.fill();
        }
      }

      if (hand.label) {
        const wx = Math.round(mapX(landmarks[0].x));
        const wy = Math.round(Math.max(12, Math.min(h - 6, mapY(landmarks[0].y) + 12)));
        ctx.font = '700 9px "Silkscreen", monospace';
        ctx.textAlign = "center";
        ctx.fillStyle = "#020b18";
        ctx.fillText(hand.label, wx + 1, wy + 1);
        ctx.fillStyle = handColor;
        ctx.fillText(hand.label, wx, wy);
      }
    }
  }

  _drawCockpitOverlay(ctx, w, h, gameState) {
    if (!this.cockpitLoaded || !this.cockpitImage) return;

    const t = this._cockpitTimeSec;
    const ampX = GAME_CONFIG.COCKPIT_VIBRATION_AMP_X_PX ?? 3.8;
    const ampY = GAME_CONFIG.COCKPIT_VIBRATION_AMP_Y_PX ?? 3.2;
    const rotAmp = GAME_CONFIG.COCKPIT_VIBRATION_ROT_RAD ?? 0.0022;
    const overscan = GAME_CONFIG.COCKPIT_OVERSCAN_SCALE ?? 1.03;

    // Slow organic flight drift + subtle engine rumble so ship feels in motion
    const vibX =
      (Math.sin(t * 1.9) * 0.58 +
        Math.sin(t * 5.3) * 0.28 +
        Math.cos(t * 10.7) * 0.14) *
      ampX;
    const vibY =
      (Math.cos(t * 1.5) * 0.56 +
        Math.sin(t * 6.4) * 0.3 +
        Math.sin(t * 12.1) * 0.14) *
      ampY;
    const vibRot =
      (Math.sin(t * 1.25) * 0.72 + Math.cos(t * 4.1) * 0.28) * rotAmp;

    // Gentle cockpit rattle on hits + stronger jolt on hull damage
    const hitKick = gameState.screenShake > 0.1 ? gameState.screenShake * 0.35 : 0;
    const kickX = hitKick > 0 ? (Math.random() - 0.5) * hitKick : 0;
    const kickY = hitKick > 0 ? (Math.random() - 0.5) * hitKick : 0;

    const drawW = w * overscan;
    const drawH = h * overscan;

    ctx.save();
    ctx.translate(w * 0.5 + vibX + kickX, h * 0.5 + vibY + kickY);
    ctx.rotate(vibRot);
    ctx.drawImage(this.cockpitImage, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    ctx.restore();
  }

  _drawTarget(ctx, target, r, w, h) {
    const x = target.x * w;
    const y = target.y * h + Math.sin(target.bobPhase) * 2.5;

    const t = target.spawnAnim;
    const scale = t < 1 ? 0.35 + 0.65 * (1 - Math.pow(1 - t, 3)) : 1;
    const radius = Math.max(8, r * scale);
    const depth = target.depth ?? 0.5;

    ctx.save();
    // Imminent impact warning ring when enemy gets dangerously close to cockpit
    if (depth >= 0.76) {
      const pulse = 0.5 + 0.5 * Math.sin(this._timeSec * 18);
      ctx.strokeStyle = target.type === "red" ? "#ff2e4c" : "#ffbe2e";
      ctx.globalAlpha = 0.45 + pulse * 0.45;
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(x, y, radius + 6 + pulse * 3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }

    const spriteEntry = this.enemySprites[target.type];
    if (spriteEntry && spriteEntry.loaded && spriteEntry.img.naturalHeight > 0) {
      const img = spriteEntry.img;
      const aspect = img.naturalWidth / img.naturalHeight;
      const drawH = radius * 1.95;
      const drawW = drawH * aspect;

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(target.rotation ?? 0);
      ctx.imageSmoothingEnabled = false;

      ctx.drawImage(img, -drawW * 0.5, -drawH * 0.5, drawW, drawH);

      if (target.hitFlash > 0.05 && spriteEntry.maskCanvas) {
        ctx.globalAlpha = Math.min(0.75, target.hitFlash * 0.72);
        ctx.drawImage(spriteEntry.maskCanvas, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
      }
      ctx.restore();
    } else {
      // Minimal placeholder only while PNG finishes initial load
      ctx.fillStyle = target.palette.fill;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();

    // Scaled pixel-art health bar positioned steadily above the rotating sprite
    if ((target.hp ?? 1) > 0 && (target.maxHp ?? 1) > 0) {
      this._drawTargetHealthBar(ctx, x, y, radius * 1.38, target);
    }
  }

  _drawTargetHealthBar(ctx, x, y, r, target) {
    const maxHp = target.maxHp ?? 2;
    const hp = Math.max(0, target.hp ?? maxHp);
    const ratio = hp / maxHp;

    const barW = Math.round(Math.max(26, Math.min(88, r * 1.45)));
    const barH = r > 38 ? 7 : 6;
    const bx = Math.round(x - barW * 0.5);
    const by = Math.round(y - r - (barH + 6));
    const innerW = barW - 2;
    const fillW = Math.round(innerW * ratio);

    ctx.save();
    ctx.fillStyle = "#030914";
    ctx.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
    ctx.fillStyle = "#0b1a2e";
    ctx.fillRect(bx, by, barW, barH);

    if (fillW > 0) {
      ctx.fillStyle =
        target.type === "red"
          ? "#ff2e4c"
          : target.type === "yellow"
          ? "#ffd91a"
          : ratio > 0.6
          ? "#22ff66"
          : ratio > 0.3
          ? "#ffbe2e"
          : "#ff4769";
      ctx.fillRect(bx + 1, by + 1, fillW, barH - 2);

      ctx.fillStyle = "rgba(255, 255, 255, 0.35)";
      ctx.fillRect(bx + 1, by + 1, fillW, 1);
    }

    // Discrete pixel segments reflect heavy vs light enemy durability
    if (maxHp > 1 && maxHp <= 8) {
      ctx.fillStyle = "#030914";
      for (let i = 1; i < maxHp; i++) {
        const divX = Math.round(bx + 1 + (innerW * i) / maxHp);
        ctx.fillRect(divX, by + 1, 1, barH - 2);
      }
    }
    ctx.restore();
  }

  _drawSightline(ctx, shooter, w, h) {
    const ox = shooter.originPoint.x * w;
    const oy = shooter.originPoint.y * h;
    const ax = shooter.aimPoint.x * w;
    const ay = shooter.aimPoint.y * h;

    ctx.save();
    ctx.strokeStyle = shooter.color || "#00f0ff";
    ctx.globalAlpha = 0.24;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ax, ay);
    ctx.stroke();
    ctx.restore();
  }

  _drawBullet(ctx, bullet, w, h) {
    const x = bullet.x * w;
    const y = bullet.y * h;
    const vxPx = bullet.vx * w;
    const vyPx = bullet.vy * h;
    const len = Math.max(Math.hypot(vxPx, vyPx), 1);
    const boosted = Boolean(bullet.boosted);
    const tailLen = boosted ? 28 : 20;
    const tx = x - (vxPx / len) * tailLen;
    const ty = y - (vyPx / len) * tailLen;

    ctx.save();
    ctx.lineCap = "round";

    if (boosted) {
      // Energized electric-blue & golden overdrive bolt during weapon power-up
      ctx.strokeStyle = "#ffd94a";
      ctx.lineWidth = 8.5;
      ctx.globalAlpha = 0.7;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(x, y);
      ctx.stroke();

      ctx.strokeStyle = "#2eeeff";
      ctx.lineWidth = 4.4;
      ctx.globalAlpha = 0.94;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(x, y);
      ctx.stroke();

      ctx.strokeStyle = "#fffbe0";
      ctx.lineWidth = 2.2;
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(x, y);
      ctx.stroke();

      ctx.fillStyle = "#ffd94a";
      ctx.fillRect(Math.round(x - 4), Math.round(y - 4), 8, 8);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(Math.round(x - 2), Math.round(y - 2), 4, 4);
      ctx.restore();
      return;
    }

    ctx.strokeStyle = bullet.color || "#00f0ff";
    ctx.lineWidth = 6;
    ctx.globalAlpha = 0.65;
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(x, y);
    ctx.stroke();

    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2.4;
    ctx.globalAlpha = 0.96;
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(x, y);
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(x, y, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawShotTrail(ctx, shot, w, h) {
    const alpha = Math.max(0, shot.life / shot.maxLife);
    const fx = shot.fromX * w;
    const fy = shot.fromY * h;
    const tx = shot.toX * w;
    const ty = shot.toY * h;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = "round";

    if (shot.boosted) {
      ctx.strokeStyle = "#ffd94a";
      ctx.lineWidth = shot.hit ? 9 * alpha : 5.5 * alpha;
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.lineTo(tx, ty);
      ctx.stroke();
    }

    ctx.strokeStyle = shot.boosted ? "#2eeeff" : shot.color;
    ctx.lineWidth = shot.hit ? 7 * alpha : 4 * alpha;
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.lineTo(tx, ty);
    ctx.stroke();

    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = Math.max(1.5, 2.5 * alpha);
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.lineTo(tx, ty);
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(tx, ty, 6 * alpha, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawParticle(ctx, pt, w, h) {
    const alpha = Math.max(0, pt.life / pt.maxLife);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = pt.color;
    ctx.beginPath();
    ctx.arc(pt.x * w, pt.y * h, pt.size * alpha, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawEffect(ctx, ef, w, h) {
    const progress = 1 - Math.max(0, ef.life / ef.maxLife);
    const alpha = Math.max(0, ef.life / ef.maxLife);
    const x = ef.x * w;
    const y = ef.y * h;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = ef.color;

    if (ef.kind === "hit") {
      ctx.lineWidth = 3 * alpha + 1;
      ctx.beginPath();
      ctx.arc(x, y, ef.radiusPx * (0.7 + progress * 1.1), 0, Math.PI * 2);
      ctx.stroke();
    } else if (ef.kind === "heal") {
      // Pixelated green hull-repair cross & expanding box
      const half = Math.round(Math.max(10, ef.radiusPx * (0.55 + progress * 0.7)));
      const cx = Math.round(x);
      const cy = Math.round(y);
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#3dff8f";
      ctx.strokeRect(cx - half, cy - half, half * 2, half * 2);

      const arm = Math.max(5, Math.round(half * 0.45));
      const thick = 4;
      ctx.fillStyle = "#3dff8f";
      ctx.fillRect(cx - arm, cy - Math.floor(thick / 2), arm * 2, thick);
      ctx.fillRect(cx - Math.floor(thick / 2), cy - arm, thick, arm * 2);
    } else if (ef.kind === "powerup") {
      const half = Math.round(Math.max(14, ef.radiusPx * (0.6 + progress * 0.9)));
      const cx = Math.round(x);
      const cy = Math.round(y);
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#ffd94a";
      ctx.strokeRect(cx - half, cy - half, half * 2, half * 2);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#2eeeff";
      ctx.strokeRect(cx - half + 4, cy - half + 4, Math.max(2, half * 2 - 8), Math.max(2, half * 2 - 8));
    } else {
      const s = 10 + progress * 8;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(x - s, y - s);
      ctx.lineTo(x + s, y + s);
      ctx.moveTo(x + s, y - s);
      ctx.lineTo(x - s, y + s);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawPopup(ctx, pop, w, h) {
    const alpha = Math.min(1, (pop.life / pop.maxLife) * 1.4);
    const x = Math.round(pop.x * w);
    const y = Math.round(pop.y * h);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = '400 12px "Press Start 2P", monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    // Crisp pixel drop-shadow instead of smooth outline stroke
    ctx.fillStyle = "#020a18";
    ctx.fillText(pop.text, x + 2, y + 2);

    ctx.fillStyle = pop.color;
    ctx.fillText(pop.text, x, y);
    ctx.restore();
  }

  _drawCrosshair(
    ctx,
    { x, y, label, baseColor, inputMode, isReadyToShoot, hasHand, cooldownProgress, isOverTarget }
  ) {
    const isCameraReady = inputMode === "mouse" || isReadyToShoot;
    const mainColor = !isCameraReady
      ? hasHand
        ? "#fbbf24"
        : "#94a3b8"
      : isOverTarget
      ? "#a3ff12"
      : baseColor;

    const radius = isOverTarget ? 18 : 22;

    ctx.save();
    ctx.translate(x, y);

    const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, radius * 1.6);
    glow.addColorStop(0, isOverTarget ? "rgba(163, 255, 18, 0.28)" : "rgba(0, 240, 255, 0.16)");
    glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, radius * 1.6, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = mainColor;
    ctx.lineWidth = 2.2;
    if (!isCameraReady) {
      ctx.setLineDash([5, 5]);
    }
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    if (cooldownProgress < 0.99) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.arc(
        0,
        0,
        radius + 6,
        -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * cooldownProgress
      );
      ctx.stroke();
    }

    const inner = 7;
    const outer = radius + 7;
    ctx.strokeStyle = mainColor;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-outer, 0);
    ctx.lineTo(-inner, 0);
    ctx.moveTo(inner, 0);
    ctx.lineTo(outer, 0);
    ctx.moveTo(0, -outer);
    ctx.lineTo(0, -inner);
    ctx.moveTo(0, inner);
    ctx.lineTo(0, outer);
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
    ctx.fill();

    if (label) {
      const ly = Math.round(-radius - 13);
      ctx.font = '700 10px "Silkscreen", monospace';
      ctx.textAlign = "center";
      ctx.fillStyle = "#020a18";
      ctx.fillText(label, 1, ly + 1);
      ctx.fillStyle = mainColor;
      ctx.fillText(label, 0, ly);
    }

    ctx.restore();
  }

  _drawEdgeFlash(ctx, w, h, flash) {
    const isDamage = flash.color === "#ff1e3c";
    if (isDamage) {
      // Brief impactful red hull-damage screen flash without obscuring center targets
      ctx.fillStyle = "rgba(255, 24, 52, 0.24)";
      ctx.globalAlpha = Math.min(1, flash.intensity * 1.6);
      ctx.fillRect(0, 0, w, h);
    }

    const grad = ctx.createRadialGradient(
      w * 0.5,
      h * 0.5,
      Math.min(w, h) * 0.32,
      w * 0.5,
      h * 0.5,
      Math.max(w, h) * 0.75
    );
    grad.addColorStop(0, "rgba(0,0,0,0)");
    grad.addColorStop(1, flash.color);
    ctx.globalAlpha = flash.intensity;
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  _drawHealScreenFlash(ctx, w, h, gameState) {
    const maxSec = Math.max(gameState.config.HEAL_SCREEN_FLASH_SEC ?? 0.55, 0.05);
    const norm = Math.max(0, Math.min(1, (gameState.healScreenFlashSec ?? 0) / maxSec));
    const punch = Math.pow(norm, 0.72);

    ctx.save();
    // Prominent translucent vibrant light-green screen wash (gameplay remains clearly visible)
    ctx.fillStyle = "rgba(84, 255, 154, 0.34)";
    ctx.globalAlpha = punch;
    ctx.fillRect(0, 0, w, h);

    // Vibrant emerald perimeter glow framing the cockpit edges
    const grad = ctx.createRadialGradient(
      w * 0.5,
      h * 0.5,
      Math.min(w, h) * 0.16,
      w * 0.5,
      h * 0.5,
      Math.max(w, h) * 0.72
    );
    grad.addColorStop(0, "rgba(61, 255, 143, 0)");
    grad.addColorStop(0.65, "rgba(61, 255, 143, 0.22)");
    grad.addColorStop(1, "rgba(36, 255, 128, 0.68)");
    ctx.fillStyle = grad;
    ctx.globalAlpha = punch * 0.85;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  _drawHealArrows(ctx, w, h, burst) {
    const progress = 1 - Math.max(0, Math.min(1, burst.life / Math.max(burst.maxLife, 0.01)));
    const unit = Math.max(7, Math.round(Math.min(w, h) * 0.0115));
    const edgeMargin = Math.round(Math.max(52, w * 0.058));
    const startY = h * 0.94;
    const endY = h * 0.08;

    // 4 staggered waves of thick upward pixel arrows flowing along both left & right edges
    const waves = [
      { delay: 0.0, span: 0.52, scale: 1.0 },
      { delay: 0.16, span: 0.52, scale: 0.96 },
      { delay: 0.32, span: 0.52, scale: 0.92 },
      { delay: 0.48, span: 0.52, scale: 0.88 },
    ];

    for (const wave of waves) {
      const localT = (progress - wave.delay) / wave.span;
      if (localT <= 0 || localT >= 1) continue;

      const fadeIn = Math.min(1, localT / 0.14);
      const fadeOut = Math.min(1, (1 - localT) / 0.22);
      const alpha = Math.min(fadeIn, fadeOut) * 0.94;
      if (alpha <= 0.02) continue;

      const cy = Math.round(startY - (startY - endY) * localT);
      const px = Math.max(5, Math.round(unit * wave.scale));

      ctx.save();
      ctx.globalAlpha = alpha;
      this._drawPixelUpArrow(ctx, edgeMargin, cy, px);
      this._drawPixelUpArrow(ctx, w - edgeMargin, cy, px);
      ctx.restore();
    }
  }

  _drawPixelUpArrow(ctx, cx, cy, px) {
    const x = Math.round(cx);
    const y = Math.round(cy);

    // Bold dark emerald pixel border for strong contrast over any background
    ctx.fillStyle = "#032612";
    const outlineRows = [
      { dy: -4, halfCols: 0.5 },
      { dy: -3, halfCols: 1.5 },
      { dy: -2, halfCols: 2.5 },
      { dy: -1, halfCols: 3.5 },
      { dy: 0, halfCols: 4.5 },
      { dy: 1, halfCols: 1.5 },
      { dy: 2, halfCols: 1.5 },
      { dy: 3, halfCols: 1.5 },
    ];
    for (const row of outlineRows) {
      const rw = Math.round(row.halfCols * 2 * px);
      ctx.fillRect(x - Math.floor(rw / 2) - 2, y + row.dy * px - 2, rw + 4, px + 4);
    }

    // Thick bright emerald pixel arrowhead (9px-unit wide) & bold shaft
    ctx.fillStyle = "#29ff84";
    ctx.fillRect(x - Math.floor(px * 0.5), y - px * 4, px, px);
    ctx.fillRect(x - Math.floor(px * 1.5), y - px * 3, px * 3, px);
    ctx.fillRect(x - Math.floor(px * 2.5), y - px * 2, px * 5, px);
    ctx.fillRect(x - Math.floor(px * 3.5), y - px * 1, px * 7, px);
    ctx.fillRect(x - Math.floor(px * 4.5), y, px * 9, px);
    ctx.fillRect(x - Math.floor(px * 1.5), y + px, px * 3, px * 3);

    // Mint-white energized inner highlight core + trailing detached pixel energy bar
    ctx.fillStyle = "#d4ffe8";
    ctx.fillRect(x - Math.floor(px * 0.5), y - px * 3, px, px * 6);
    ctx.fillRect(x - Math.floor(px * 1.5), y - px, px * 3, px);
    ctx.fillStyle = "#29ff84";
    ctx.fillRect(x - Math.floor(px * 1.5), y + px * 5, px * 3, px);
  }

  _syncBlastLayer(gameState, w, h) {
    if (!this.blastLayer) return;

    const showBlasts = gameState.phase === "playing";
    this.blastLayer.classList.toggle("is-hidden", !showBlasts);

    const activeList = showBlasts && Array.isArray(gameState.blasts) ? gameState.blasts : [];
    const activeIds = new Set(activeList.map((b) => b.id));

    for (const [id, entry] of this._activeBlastNodes.entries()) {
      if (!activeIds.has(id)) {
        entry.img.remove();
        if (entry.objectUrl) {
          URL.revokeObjectURL(entry.objectUrl);
        }
        this._activeBlastNodes.delete(id);
      }
    }

    for (const blast of activeList) {
      let entry = this._activeBlastNodes.get(blast.id);
      if (!entry) {
        const img = document.createElement("img");
        img.className = "hit-blast-gif";
        img.alt = "";
        img.setAttribute("aria-hidden", "true");
        let objectUrl = null;
        if (this._blastBlob && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
          objectUrl = URL.createObjectURL(this._blastBlob);
          img.src = objectUrl;
        } else {
          img.src = GAME_CONFIG.BLAST_GIF_PATH || "./blast.gif";
        }
        this.blastLayer.appendChild(img);
        entry = { img, objectUrl };
        this._activeBlastNodes.set(blast.id, entry);
      }

      const sizePx = Math.round(Math.max(54, (blast.radiusPx || 24) * 2.85));
      entry.img.style.left = `${(blast.x * w).toFixed(1)}px`;
      entry.img.style.top = `${(blast.y * h).toFixed(1)}px`;
      entry.img.style.width = `${sizePx}px`;
      entry.img.style.height = `${sizePx}px`;
      entry.img.style.opacity =
        blast.life < 0.08 ? String(Math.max(0, blast.life / 0.08).toFixed(2)) : "1";
    }
  }

  _isAimOverAnyTarget(gameState, aimPoint, w, h) {
    const ax = aimPoint.x * w;
    const ay = aimPoint.y * h;
    const bonus = gameState.config.HIT_RADIUS_BONUS_PX ?? 2;
    return gameState.targets.some((t) => {
      const r = gameState.getTargetRadiusPx(w, h, t);
      return Math.hypot(ax - t.x * w, ay - t.y * h) <= r + bonus;
    });
  }
}
