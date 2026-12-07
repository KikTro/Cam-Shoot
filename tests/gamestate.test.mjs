import test from "node:test";
import assert from "node:assert/strict";

import { GAME_CONFIG } from "../src/config.js";
import { GameState } from "../src/GameState.js";

test("startRound initializes player health, survival timer, and deep-space enemies", () => {
  const state = new GameState(GAME_CONFIG, () => 0.5);
  state.startRound(1280, 720);

  assert.equal(state.phase, "playing");
  assert.equal(state.playerHp, GAME_CONFIG.PLAYER_MAX_HP);
  assert.equal(state.playerMaxHp, GAME_CONFIG.PLAYER_MAX_HP);
  assert.equal(state.elapsedSec, 0);
  assert.equal(state.score, 0);
  assert.equal(state.targets.length, GAME_CONFIG.INITIAL_TARGET_COUNT);

  for (const target of state.targets) {
    assert.ok(target.depth >= 0 && target.depth < 0.6);
    assert.ok(target.hp > 0 && target.hp === target.maxHp);
    assert.ok(target.x >= GAME_CONFIG.SAFE_ARENA_MARGIN_X && target.x <= 1 - GAME_CONFIG.SAFE_ARENA_MARGIN_X);
    assert.ok(target.y >= GAME_CONFIG.SAFE_ARENA_MARGIN_Y_TOP && target.y <= 1 - GAME_CONFIG.SAFE_ARENA_MARGIN_Y_BOTTOM);
  }
});

test("three enemy variants have distinct HP, speed, damage, and score values", () => {
  const state = new GameState(GAME_CONFIG, () => 0.5);
  state.startRound(1280, 720);
  state.targets = [];

  const green = state.spawnEnemy("green", 1280, 720);
  const yellow = state.spawnEnemy("yellow", 1280, 720);
  const red = state.spawnEnemy("red", 1280, 720);

  assert.equal(green.maxHp, 2);
  assert.equal(yellow.maxHp, 3);
  assert.equal(red.maxHp, 6);

  assert.ok(red.damage > yellow.damage && red.damage > green.damage);
  assert.ok(red.approachSpeed > green.approachSpeed);
  assert.ok(Math.hypot(yellow.vx, yellow.vy) > Math.hypot(green.vx, green.vy));
  assert.ok(red.scoreValue > yellow.scoreValue && yellow.scoreValue > green.scoreValue);
});

test("enemies grow in visual size as depth approaches cockpit", () => {
  const state = new GameState(GAME_CONFIG, () => 0.5);
  state.startRound(1280, 720);
  const enemy = state.targets[0];

  enemy.depth = 0.05;
  const farRadius = state.getTargetRadiusPx(1280, 720, enemy);

  enemy.depth = 0.5;
  const midRadius = state.getTargetRadiusPx(1280, 720, enemy);

  enemy.depth = 0.95;
  const nearRadius = state.getTargetRadiusPx(1280, 720, enemy);

  assert.ok(midRadius > farRadius);
  assert.ok(nearRadius > midRadius);
});

test("enemy damages player only upon reaching impact zone, is removed, and triggers Game Over at 0 HP", () => {
  const state = new GameState(GAME_CONFIG, () => 0.5);
  state.startRound(1000, 800);
  state.targets = [];
  state.pendingSpawnsMs = [99999];

  const red = state.spawnEnemy("red", 1000, 800);
  red.depth = 0.7;

  // Passing by at depth < 1.0 deals zero damage
  const beforeImpact = state.update(0.05, 1000, 800, []);
  assert.equal(beforeImpact.damageTaken, 0);
  assert.equal(state.playerHp, 100);

  // Advance to impact zone (depth >= 1.0)
  red.depth = 0.999;
  const impact = state.update(0.05, 1000, 800, []);
  assert.equal(impact.damageTaken, GAME_CONFIG.ENEMY_TYPES.red.damage);
  assert.equal(state.playerHp, 100 - GAME_CONFIG.ENEMY_TYPES.red.damage);
  assert.equal(state.flash.color, "#ff1e3c");
  assert.ok(state.hudDamageFlashSec > 0);
  assert.equal(state.targets.some((t) => t.id === red.id), false, "Enemy removed after attack");

  // One more heavy impact when player has <= damage HP triggers Game Over
  state.playerHp = 20;
  const finisher = state.spawnEnemy("red", 1000, 800);
  finisher.depth = 0.999;
  const finalTick = state.update(0.05, 1000, 800, []);
  assert.equal(finalTick.roundEnded, true);
  assert.equal(state.phase, "gameover");
  assert.equal(state.playerHp, 0);
});

test("enemy health decreases per hit and removes target when HP reaches zero", () => {
  const state = new GameState(GAME_CONFIG, () => 0.5);
  state.startRound(1000, 800);
  state.targets = [];
  const enemy = state.spawnEnemy("yellow", 1000, 800);
  enemy.depth = 0.6;
  const targetId = enemy.id;
  assert.equal(enemy.hp, 3);

  const r1 = state.fireShot({
    shooterId: 1,
    aimPoint: { x: enemy.x, y: enemy.y },
    isGestureValid: true,
    viewportWidth: 1000,
    viewportHeight: 800,
  });
  assert.equal(r1.destroyed, false);
  assert.equal(enemy.hp, 2);

  state.shooterCooldowns.clear();
  const r2 = state.fireShot({
    shooterId: 1,
    aimPoint: { x: enemy.x, y: enemy.y },
    isGestureValid: true,
    viewportWidth: 1000,
    viewportHeight: 800,
  });
  assert.equal(r2.destroyed, false);
  assert.equal(enemy.hp, 1);

  state.shooterCooldowns.clear();
  const r3 = state.fireShot({
    shooterId: 1,
    aimPoint: { x: enemy.x, y: enemy.y },
    isGestureValid: true,
    viewportWidth: 1000,
    viewportHeight: 800,
  });
  assert.equal(r3.destroyed, true);
  assert.equal(r3.hp, 0);
  assert.equal(state.targets.some((t) => t.id === targetId), false);
  assert.ok(state.score >= GAME_CONFIG.ENEMY_TYPES.yellow.score);
});

test("bullets travel strictly to crosshair coordinates without overshooting or auto-aim", () => {
  const state = new GameState(GAME_CONFIG, () => 0.5);
  state.startRound(1000, 800);
  state.targets = [];
  state.pendingSpawnsMs = [99999];

  const enemy = state.spawnEnemy("red", 1000, 800);
  enemy.x = 0.5;
  enemy.y = 0.35;
  enemy.vx = 0;
  enemy.vy = 0;
  enemy.depth = 0.55;
  enemy.approachSpeed = 0;
  enemy.behaviorTimer = 999;

  // Aim BELOW enemy at (0.5, 0.58): bullet must stop at crosshair and not overshoot
  const offTargetShooter = [
    {
      id: 1,
      color: "#2eeeff",
      aimPoint: { x: 0.5, y: 0.58 },
      originPoint: { x: 0.5, y: 0.88 },
      isReady: true,
    },
  ];
  for (let i = 0; i < 15; i++) {
    state.update(0.025, 1000, 800, offTargetShooter);
  }
  assert.equal(enemy.hp, 6);

  // Aim beside enemy at (0.66, 0.35): zero auto-aim redirection
  const sideShooter = [
    {
      id: 1,
      color: "#2eeeff",
      aimPoint: { x: 0.66, y: 0.35 },
      originPoint: { x: 0.66, y: 0.88 },
      isReady: true,
    },
  ];
  for (let i = 0; i < 15; i++) {
    state.update(0.025, 1000, 800, sideShooter);
  }
  assert.equal(enemy.hp, 6);

  // Aim directly over enemy -> takes repeated damage and is destroyed
  const onTargetShooter = [
    {
      id: 1,
      color: "#2eeeff",
      aimPoint: { x: 0.5, y: 0.35 },
      originPoint: { x: 0.5, y: 0.88 },
      isReady: true,
    },
  ];
  for (let i = 0; i < 65; i++) {
    state.update(0.025, 1000, 800, onTargetShooter);
  }
  assert.equal(state.targets.some((t) => t.id === enemy.id), false);
});

test("multiple hands shoot simultaneously and independently across separate enemies", () => {
  const state = new GameState(GAME_CONFIG, () => 0.5);
  state.startRound(1280, 720);
  state.targets = [];
  state.pendingSpawnsMs = [99999];

  const xs = [0.2, 0.4, 0.6, 0.8];
  const enemies = xs.map((x) => {
    const e = state.spawnEnemy("green", 1280, 720);
    e.x = x;
    e.y = 0.4;
    e.vx = 0;
    e.vy = 0;
    e.depth = 0.65;
    e.approachSpeed = 0;
    return e;
  });

  const fourShooters = xs.map((x, idx) => ({
    id: idx + 1,
    color: GAME_CONFIG.HAND_PALETTE[idx],
    aimPoint: { x, y: 0.4 },
    originPoint: { x, y: 0.78 },
    isReady: true,
  }));

  // Hand 1 on cooldown -> remaining 3 shoot immediately
  state.shooterCooldowns.set(1, 50);
  const res = state.update(0.016, 1280, 720, fourShooters);
  assert.equal(res.shotsFiredCount, 3);

  for (let i = 0; i < 25; i++) {
    state.update(0.025, 1280, 720, fourShooters);
  }

  for (const e of enemies) {
    assert.equal(state.targets.some((t) => t.id === e.id), false);
  }
});

test("pause freezes survival time and approaching enemies cleanly", () => {
  const state = new GameState(GAME_CONFIG, () => 0.5);
  state.startRound(1000, 800);
  const initialDepth = state.targets[0].depth;

  state.pause();
  assert.equal(state.phase, "paused");
  state.update(0.05, 1000, 800, []);
  assert.equal(state.elapsedSec, 0);
  assert.equal(state.targets[0].depth, initialDepth);

  state.resume();
  assert.equal(state.phase, "playing");
  state.update(0.05, 1000, 800, []);
  assert.ok(state.elapsedSec > 0);
  assert.ok(state.targets[0].depth > initialDepth);
});

test("enemies rotate in opposite directions for left-right vs right-left motion with smooth inertia", () => {
  const state = new GameState(GAME_CONFIG, () => 0.5);
  state.startRound(1280, 720);
  state.targets = [];
  state.pendingSpawnsMs = [99999];

  // Moving left-to-right (vx > 0) -> positive angularVelocity
  const rightMover = state.spawnEnemy("yellow", 1280, 720);
  rightMover.x = 0.3;
  rightMover.y = 0.5;
  rightMover.vx = 0.3;
  rightMover.vy = 0;
  rightMover.baseSpin = 0;
  rightMover.spinFactor = 1;
  rightMover.behaviorTimer = 999;
  rightMover.angularVelocity = 0;
  const startAngleR = rightMover.rotation;

  for (let i = 0; i < 10; i++) {
    state.update(0.03, 1280, 720, []);
  }
  assert.ok(rightMover.angularVelocity > 0);
  assert.ok(rightMover.rotation > startAngleR);

  // Reverse direction abruptly (vx < 0) -> angularVelocity transitions gradually, does not snap in 1 frame
  const omegaBeforeFlip = rightMover.angularVelocity;
  rightMover.vx = -0.3;
  state.update(0.016, 1280, 720, []);
  assert.ok(
    rightMover.angularVelocity < omegaBeforeFlip && rightMover.angularVelocity > 0,
    "Rotation speed should decelerate smoothly rather than snapping immediately"
  );

  // Over subsequent frames it reverses cleanly into negative rotation
  for (let i = 0; i < 25; i++) {
    state.update(0.03, 1280, 720, []);
  }
  assert.ok(rightMover.angularVelocity < 0);
});

test("faster horizontal velocity causes faster rotation and collision ignores rotation angle", () => {
  const state = new GameState(GAME_CONFIG, () => 0.5);
  state.startRound(1280, 720);
  state.targets = [];
  state.pendingSpawnsMs = [99999];

  const slowEnemy = state.spawnEnemy("green", 1280, 720);
  slowEnemy.vx = 0.05;
  slowEnemy.vy = 0;
  slowEnemy.baseSpin = 0;
  slowEnemy.spinFactor = 1;
  slowEnemy.angularVelocity = 0;
  slowEnemy.depth = 0.5;

  const fastEnemy = state.spawnEnemy("yellow", 1280, 720);
  fastEnemy.vx = 0.35;
  fastEnemy.vy = 0;
  fastEnemy.baseSpin = 0;
  fastEnemy.spinFactor = 1;
  fastEnemy.behaviorTimer = 999;
  fastEnemy.angularVelocity = 0;
  fastEnemy.depth = 0.5;

  for (let i = 0; i < 15; i++) {
    state.update(0.03, 1280, 720, []);
  }
  assert.ok(Math.abs(fastEnemy.angularVelocity) > Math.abs(slowEnemy.angularVelocity) * 3);

  // Collision works regardless of sprite rotation angle
  slowEnemy.rotation = Math.PI * 0.73;
  const hitRes = state.fireShot({
    shooterId: 1,
    aimPoint: { x: slowEnemy.x, y: slowEnemy.y },
    isGestureValid: true,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(hitRes.hit, true);
});

test("red enemy kills restore 15-20% max HP once per kill and cap at max HP", () => {
  const state = new GameState(GAME_CONFIG, () => 0.5);
  state.startRound(1280, 720);
  state.targets = [];
  state.pendingSpawnsMs = [99999];
  state.playerHp = 50;

  // Green enemy kill should NOT heal player
  const green = state.spawnEnemy("green", 1280, 720);
  green.x = 0.4;
  green.y = 0.5;
  green.hp = 1;
  state.fireShot({
    shooterId: "h1",
    aimPoint: { x: green.x, y: green.y },
    isGestureValid: true,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(state.playerHp, 50);
  assert.equal(state.kills, 1);
  assert.equal(state.hudHealFlashSec, 0);

  // Red enemy non-lethal hit should NOT heal or increment kills
  const red = state.spawnEnemy("red", 1280, 720);
  red.x = 0.6;
  red.y = 0.5;
  red.hp = 2;
  const chip = state.fireShot({
    shooterId: "h2",
    aimPoint: { x: red.x, y: red.y },
    isGestureValid: true,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(chip.destroyed, false);
  assert.equal(state.playerHp, 50);
  assert.equal(state.kills, 1);

  // Killing red enemy restores 18% of 100 HP (+18 HP) once
  const kill = state.fireShot({
    shooterId: "h3",
    aimPoint: { x: red.x, y: red.y },
    isGestureValid: true,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(kill.destroyed, true);
  assert.equal(kill.healedAmount, 18);
  assert.equal(state.playerHp, 68);
  assert.equal(state.kills, 2);
  assert.ok(state.hudHealFlashSec > 0);
  assert.equal(state.lastHealAmount, 18);
  assert.ok(state.effects.some((e) => e.kind === "heal"));
  assert.ok(state.popups.some((p) => p.text === "+18 HP"));

  // Near max HP: clamps cleanly to playerMaxHp without overflowing
  state.playerHp = 92;
  const red2 = state.spawnEnemy("red", 1280, 720);
  red2.x = 0.5;
  red2.y = 0.5;
  red2.hp = 1;
  const killCap = state.fireShot({
    shooterId: "h4",
    aimPoint: { x: red2.x, y: red2.y },
    isGestureValid: true,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(killCap.healedAmount, 8);
  assert.equal(state.playerHp, state.playerMaxHp);

  // Already at max HP: stays capped and does not show heal flash
  state.hudHealFlashSec = 0;
  const red3 = state.spawnEnemy("red", 1280, 720);
  red3.x = 0.5;
  red3.y = 0.5;
  red3.hp = 1;
  const killFull = state.fireShot({
    shooterId: "h5",
    aimPoint: { x: red3.x, y: red3.y },
    isGestureValid: true,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(killFull.healedAmount, 0);
  assert.equal(state.playerHp, state.playerMaxHp);
  assert.equal(state.hudHealFlashSec, 0);
});

test("5 kills activate 5s ~28% power-up, enforce 20s cooldown, reset kill counter, and restore base stats cleanly", () => {
  const state = new GameState(GAME_CONFIG, () => 0.5);
  state.startRound(1280, 720);
  state.targets = [];
  state.pendingSpawnsMs = [99999];

  const baseCooldown = state.getFireCooldownMs();
  const baseDamage = state.getBulletDamage();
  const baseSpeed = state.getBulletSpeedNormPerSec();
  assert.equal(state.isPowerUpActive(), false);
  assert.equal(state.powerUpCooldownSec, 0);

  // Kills 1..4 do not trigger power-up
  for (let i = 1; i <= 4; i++) {
    const enemy = state.spawnEnemy("green", 1280, 720);
    enemy.x = 0.5;
    enemy.y = 0.5;
    enemy.hp = 1;
    const res = state.fireShot({
      shooterId: `k-${i}`,
      aimPoint: { x: enemy.x, y: enemy.y },
      isGestureValid: true,
      viewportWidth: 1280,
      viewportHeight: 720,
    });
    assert.equal(res.destroyed, true);
    assert.equal(state.kills, i);
    assert.equal(state.powerUpKills, i);
    assert.equal(state.isPowerUpActive(), false);
  }

  // 5th kill activates 5s power-up (~28% boost) and starts independent 20s cooldown
  const fifth = state.spawnEnemy("green", 1280, 720);
  fifth.x = 0.5;
  fifth.y = 0.5;
  fifth.hp = 1;
  const res5 = state.fireShot({
    shooterId: "k-5",
    aimPoint: { x: fifth.x, y: fifth.y },
    isGestureValid: true,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(res5.powerUpActivated, true);
  assert.equal(state.kills, 5);
  assert.equal(state.powerUpKills, 0);
  assert.equal(state.isPowerUpActive(), true);
  assert.equal(state.powerUpRemainingSec, 5);
  assert.equal(state.powerUpCooldownSec, 20);
  assert.ok(Math.abs(state.getFireCooldownMs() - baseCooldown / 1.28) < 1e-6);
  assert.equal(state.getBulletDamage(), 1.28);
  assert.ok(state.getBulletSpeedNormPerSec() > baseSpeed);

  // Boosted shots work independently across multiple hands & damage is +28% (1.28 per hit)
  const yellow = state.spawnEnemy("yellow", 1280, 720);
  yellow.x = 0.45;
  yellow.y = 0.5;
  yellow.vx = 0;
  yellow.vy = 0;
  yellow.behaviorTimer = 999;

  const autoRes = state.update(0.016, 1280, 720, [
    { id: "hand-a", isReady: true, aimPoint: { x: 0.2, y: 0.2 }, color: "#2eeeff" },
    { id: "hand-b", isReady: true, aimPoint: { x: 0.8, y: 0.2 }, color: "#ff7a45" },
  ]);
  assert.equal(autoRes.shotsFiredCount, 2);
  assert.equal(state.bullets.length, 2);
  assert.equal(state.bullets[0].boosted, true);
  assert.equal(state.bullets[1].boosted, true);
  assert.equal(state.bullets[0].damage, 1.28);

  const yHit1 = state.fireShot({
    shooterId: "y1",
    aimPoint: { x: yellow.x, y: yellow.y },
    isGestureValid: true,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(yHit1.destroyed, false);
  assert.equal(yellow.hp, 1.72);

  // Pause must NOT advance power-up duration or 20s cooldown
  const pausedRem = state.powerUpRemainingSec;
  const pausedCd = state.powerUpCooldownSec;
  state.pause();
  state.update(1.0, 1280, 720, []);
  assert.equal(state.powerUpRemainingSec, pausedRem);
  assert.equal(state.powerUpCooldownSec, pausedCd);
  state.resume();

  // Advance 5.0s total -> 5s power-up expires and restores base stats, while ~15s cooldown remains
  for (let i = 0; i < 100; i++) {
    state.pendingSpawnsMs = [99999];
    state.update(0.05, 1280, 720, []);
  }
  assert.equal(state.isPowerUpActive(), false);
  assert.equal(state.powerUpRemainingSec, 0);
  assert.ok(state.powerUpCooldownSec > 14 && state.powerUpCooldownSec < 16);
  assert.equal(state.getFireCooldownMs(), baseCooldown);
  assert.equal(state.getBulletDamage(), baseDamage);
  assert.equal(state.getBulletSpeedNormPerSec(), baseSpeed);

  // Subsequent auto-fired bullets return to normal unboosted state
  state.update(0.016, 1280, 720, [
    { id: "hand-c", isReady: true, aimPoint: { x: 0.25, y: 0.3 }, color: "#2eeeff" },
  ]);
  assert.equal(state.bullets[state.bullets.length - 1].boosted, false);
  assert.equal(state.bullets[state.bullets.length - 1].damage, 1);

  // Additional kills during the 20s cooldown must NOT trigger power-up or stack modifiers
  for (let i = 1; i <= 7; i++) {
    const enemy = state.spawnEnemy("green", 1280, 720);
    enemy.x = 0.5;
    enemy.y = 0.5;
    enemy.hp = 1;
    const res = state.fireShot({
      shooterId: `cd-k-${i}`,
      aimPoint: { x: enemy.x, y: enemy.y },
      isGestureValid: true,
      viewportWidth: 1280,
      viewportHeight: 720,
    });
    assert.equal(res.destroyed, true);
    assert.equal(res.powerUpActivated, false);
    assert.equal(state.isPowerUpActive(), false);
  }
  assert.equal(state.kills, 12);

  // Advance remaining ~15s so the 20s cooldown expires and resets the power-up kill counter
  for (let i = 0; i < 305; i++) {
    state.targets = [];
    state.pendingSpawnsMs = [99999];
    state.update(0.05, 1280, 720, []);
  }
  state.targets = [];
  assert.equal(state.powerUpCooldownSec, 0);
  assert.equal(state.powerUpKills, 0);

  // Player must earn 5 fresh kills after cooldown to activate next power-up
  for (let i = 1; i <= 4; i++) {
    state.targets = [];
    const enemy = state.spawnEnemy("green", 1280, 720);
    enemy.x = 0.5;
    enemy.y = 0.5;
    enemy.hp = 1;
    const res = state.fireShot({
      shooterId: `c2-k-${i}`,
      aimPoint: { x: enemy.x, y: enemy.y },
      isGestureValid: true,
      viewportWidth: 1280,
      viewportHeight: 720,
    });
    assert.equal(res.destroyed, true);
    assert.equal(res.powerUpActivated, false);
    assert.equal(state.isPowerUpActive(), false);
  }

  state.targets = [];
  const cycle2Fifth = state.spawnEnemy("green", 1280, 720);
  cycle2Fifth.x = 0.5;
  cycle2Fifth.y = 0.5;
  cycle2Fifth.hp = 1;
  const resCycle2 = state.fireShot({
    shooterId: "c2-k-5",
    aimPoint: { x: cycle2Fifth.x, y: cycle2Fifth.y },
    isGestureValid: true,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(resCycle2.powerUpActivated, true);
  assert.equal(state.isPowerUpActive(), true);
  assert.equal(state.powerUpRemainingSec, 5);
  assert.equal(state.powerUpCooldownSec, 20);
  assert.equal(state.powerUpKills, 0);
  assert.equal(state.getBulletDamage(), 1.28);
});

test("death blast spawns strictly once on enemyDestroyed (never on enemyHit) across all variants and finishes cleanly", () => {
  const state = new GameState(GAME_CONFIG, () => 0.5);
  state.startRound(1280, 720);
  state.targets = [];
  state.pendingSpawnsMs = [99999];

  // Non-lethal hits on green, yellow, and red must NOT spawn any blast animation
  const green = state.spawnEnemy("green", 1280, 720);
  green.x = 0.35;
  green.y = 0.5;
  green.depth = 0.5;
  green.vx = 0;
  green.vy = 0;
  green.behaviorTimer = 999;

  const hitG1 = state.fireShot({
    shooterId: "g1",
    aimPoint: { x: green.x + 0.01, y: green.y },
    isGestureValid: true,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(hitG1.destroyed, false);
  assert.equal(state.blasts.length, 0);

  const yellow = state.spawnEnemy("yellow", 1280, 720);
  yellow.x = 0.52;
  yellow.y = 0.48;
  yellow.depth = 0.5;
  yellow.vx = 0;
  yellow.vy = 0;
  yellow.behaviorTimer = 999;

  const hitY1 = state.fireShot({
    shooterId: "y1",
    aimPoint: { x: yellow.x, y: yellow.y },
    isGestureValid: true,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(hitY1.destroyed, false);
  assert.equal(state.blasts.length, 0);

  const red = state.spawnEnemy("red", 1280, 720);
  red.x = 0.72;
  red.y = 0.52;
  red.depth = 0.75;
  red.vx = 0;
  red.vy = 0;
  red.behaviorTimer = 999;
  red.hp = 2;

  const hitR1 = state.fireShot({
    shooterId: "r1",
    aimPoint: { x: red.x, y: red.y },
    isGestureValid: true,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(hitR1.destroyed, false);
  assert.equal(state.blasts.length, 0);

  // Killing hits trigger exactly 1 explosion per enemy death at the enemy's final position & size
  const killG = state.fireShot({
    shooterId: "g2",
    aimPoint: { x: green.x, y: green.y },
    isGestureValid: true,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(killG.destroyed, true);
  assert.equal(state.blasts.length, 1);
  assert.equal(state.blasts[0].x, green.x);
  assert.equal(state.blasts[0].y, green.y);
  assert.equal(state.blasts[0].targetType, "green");

  yellow.hp = 1;
  const killY = state.fireShot({
    shooterId: "y2",
    aimPoint: { x: yellow.x, y: yellow.y },
    isGestureValid: true,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(killY.destroyed, true);

  const expectedRedRadius = state.getTargetRadiusPx(1280, 720, red);
  const killR = state.fireShot({
    shooterId: "r2",
    aimPoint: { x: red.x, y: red.y },
    isGestureValid: true,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(killR.destroyed, true);

  assert.equal(state.targets.length, 0);
  assert.equal(state.blasts.length, 3);
  assert.deepEqual(
    state.blasts.map((b) => b.targetType),
    ["green", "yellow", "red"]
  );
  assert.equal(state.blasts[2].x, red.x);
  assert.equal(state.blasts[2].y, red.y);
  assert.equal(state.blasts[2].radiusPx, expectedRedRadius);
  assert.ok(state.blasts[2].radiusPx > state.blasts[0].radiusPx);

  // Mid-playback (0.5s): blasts still finish playing after enemies were removed
  for (let i = 0; i < 10; i++) {
    state.targets = [];
    state.pendingSpawnsMs = [99999];
    state.update(0.05, 1280, 720, []);
  }
  assert.equal(state.blasts.length, 3);

  // Advance past BLAST_DURATION_SEC (total 1.5s) -> all blasts finish and clean up
  for (let i = 0; i < 20; i++) {
    state.targets = [];
    state.pendingSpawnsMs = [99999];
    state.update(0.05, 1280, 720, []);
  }
  assert.equal(state.blasts.length, 0);
});

test("heal arrows, prominent green heal flash, and central POWER UP banner trigger strictly on valid rewards", () => {
  const state = new GameState(GAME_CONFIG, () => 0.5);
  state.startRound(1280, 720);
  state.targets = [];
  state.pendingSpawnsMs = [99999];

  // Killing red at full HP does NOT trigger heal arrows or green screen flash
  const fullRed = state.spawnEnemy("red", 1280, 720);
  fullRed.x = 0.5;
  fullRed.y = 0.5;
  fullRed.hp = 1;
  state.fireShot({
    shooterId: "h-full",
    aimPoint: { x: fullRed.x, y: fullRed.y },
    isGestureValid: true,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(state.healArrowBursts.length, 0);
  assert.equal(state.healScreenFlashSec, 0);

  // Killing injured player's red enemy restores HP, spawns green heal arrows + prominent green flash
  state.playerHp = 60;
  const injuredRed = state.spawnEnemy("red", 1280, 720);
  injuredRed.x = 0.5;
  injuredRed.y = 0.5;
  injuredRed.hp = 1;
  state.fireShot({
    shooterId: "h-heal",
    aimPoint: { x: injuredRed.x, y: injuredRed.y },
    isGestureValid: true,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(state.healArrowBursts.length, 1);
  assert.equal(state.healArrowBursts[0].maxLife, 1.35);
  assert.ok(state.healScreenFlashSec >= 0.5);

  // 2 kills so far -> center banner NOT active yet; kills 3..4 stay 0, 5th triggers banner
  assert.equal(state.powerUpBannerSec, 0);
  for (let i = 3; i <= 4; i++) {
    state.targets = [];
    const g = state.spawnEnemy("green", 1280, 720);
    g.x = 0.5;
    g.y = 0.5;
    g.hp = 1;
    state.fireShot({
      shooterId: `b-${i}`,
      aimPoint: { x: g.x, y: g.y },
      isGestureValid: true,
      viewportWidth: 1280,
      viewportHeight: 720,
    });
    assert.equal(state.powerUpBannerSec, 0);
  }

  state.targets = [];
  const fifth = state.spawnEnemy("green", 1280, 720);
  fifth.x = 0.5;
  fifth.y = 0.5;
  fifth.hp = 1;
  state.fireShot({
    shooterId: "b-5",
    aimPoint: { x: fifth.x, y: fifth.y },
    isGestureValid: true,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(state.powerUpBannerSec, 1.0);
  assert.equal(state.powerUpBannerToken, 1);

  // Advance 1.4s -> green heal flash, heal arrows, and central POWER UP banner all expire cleanly
  for (let i = 0; i < 28; i++) {
    state.targets = [];
    state.pendingSpawnsMs = [99999];
    state.update(0.05, 1280, 720, []);
  }
  assert.equal(state.healScreenFlashSec, 0);
  assert.equal(state.healArrowBursts.length, 0);
  assert.equal(state.powerUpBannerSec, 0);

  // Kills during cooldown do not re-trigger central POWER UP banner
  state.targets = [];
  const cdKill = state.spawnEnemy("green", 1280, 720);
  cdKill.x = 0.5;
  cdKill.y = 0.5;
  cdKill.hp = 1;
  state.fireShot({
    shooterId: "b-cd",
    aimPoint: { x: cdKill.x, y: cdKill.y },
    isGestureValid: true,
    viewportWidth: 1280,
    viewportHeight: 720,
  });
  assert.equal(state.powerUpBannerSec, 0);
  assert.equal(state.powerUpBannerToken, 1);
});
