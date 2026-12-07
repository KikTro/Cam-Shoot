import test from "node:test";
import assert from "node:assert/strict";

import { GAME_CONFIG, TRACKING_CONFIG } from "../src/config.js";
import { MultiHandManager } from "../src/MultiHandManager.js";

function makeFingerGunAt(cx, cy) {
  const pts = Array.from({ length: 21 }, () => ({ x: cx, y: cy, z: 0 }));
  pts[0] = { x: cx, y: cy + 0.1, z: 0 }; // wrist
  pts[1] = { x: cx - 0.03, y: cy + 0.07, z: 0 };
  pts[2] = { x: cx - 0.05, y: cy + 0.03, z: 0 };
  pts[3] = { x: cx - 0.06, y: cy - 0.01, z: 0 };
  pts[4] = { x: cx - 0.07, y: cy - 0.04, z: 0 };

  // Index extended
  pts[5] = { x: cx - 0.03, y: cy - 0.02, z: 0 };
  pts[6] = { x: cx - 0.03, y: cy - 0.08, z: 0 };
  pts[7] = { x: cx - 0.03, y: cy - 0.13, z: 0 };
  pts[8] = { x: cx - 0.03, y: cy - 0.18, z: 0 };

  // Middle, ring, pinky folded
  for (const [mcp, offset] of [
    [9, 0],
    [13, 0.03],
    [17, 0.06],
  ]) {
    pts[mcp] = { x: cx + offset, y: cy - 0.02, z: 0 };
    pts[mcp + 1] = { x: cx + offset, y: cy - 0.05, z: -0.02 };
    pts[mcp + 2] = { x: cx + offset, y: cy + 0.0, z: -0.04 };
    pts[mcp + 3] = { x: cx + offset, y: cy + 0.04, z: -0.01 };
  }

  return pts;
}

test("MultiHandManager tracks 4+ simultaneous hands independently with unique IDs and colors", () => {
  const manager = new MultiHandManager(TRACKING_CONFIG, GAME_CONFIG.HAND_PALETTE);
  const positions = [0.15, 0.38, 0.62, 0.85, 0.5];
  const dets = positions.map((x, idx) => {
    const lm = makeFingerGunAt(x, idx === 4 ? 0.3 : 0.65);
    return { landmarks: lm, worldLandmarks: lm, confidence: 0.9, handedness: "Right" };
  });

  let tracked = [];
  let t = 1000;
  for (let frame = 0; frame < TRACKING_CONFIG.GESTURE_ENTER_FRAMES + 1; frame++) {
    t += 16;
    tracked = manager.update(dets, t, 0.016);
  }

  assert.equal(tracked.length, 5);
  const ids = new Set(tracked.map((h) => h.id));
  const labels = new Set(tracked.map((h) => h.label));
  assert.equal(ids.size, 5);
  assert.equal(labels.size, 5);
  assert.ok(tracked.every((h) => h.isReady === true));
  assert.ok(tracked.every((h) => h.aimPoint !== null && h.originPoint !== null));
});

test("MultiHandManager preserves hand identity even when MediaPipe shuffles array order", () => {
  const manager = new MultiHandManager(TRACKING_CONFIG, GAME_CONFIG.HAND_PALETTE);

  const handA = makeFingerGunAt(0.2, 0.6);
  const handB = makeFingerGunAt(0.5, 0.6);
  const handC = makeFingerGunAt(0.8, 0.6);

  const initial = manager.update(
    [
      { landmarks: handA, worldLandmarks: handA, confidence: 0.9, handedness: "Right" },
      { landmarks: handB, worldLandmarks: handB, confidence: 0.9, handedness: "Left" },
      { landmarks: handC, worldLandmarks: handC, confidence: 0.9, handedness: "Right" },
    ],
    1000,
    0.016
  );

  const idA = initial[0].id;
  const idB = initial[1].id;
  const idC = initial[2].id;

  // Shuffle order completely and shift positions slightly
  const handAMoved = makeFingerGunAt(0.22, 0.61);
  const handBMoved = makeFingerGunAt(0.49, 0.59);
  const handCMoved = makeFingerGunAt(0.79, 0.6);

  const shuffled = manager.update(
    [
      { landmarks: handCMoved, worldLandmarks: handCMoved, confidence: 0.9, handedness: "Right" },
      { landmarks: handAMoved, worldLandmarks: handAMoved, confidence: 0.9, handedness: "Right" },
      { landmarks: handBMoved, worldLandmarks: handBMoved, confidence: 0.9, handedness: "Left" },
    ],
    1016,
    0.016
  );

  assert.equal(shuffled.length, 3);
  const byId = new Map(shuffled.map((h) => [h.id, h]));
  assert.ok(byId.get(idA).aimPoint.x > 0.7, "Hand A keeps its mirrored right-side aim");
  assert.ok(
    byId.get(idB).aimPoint.x > 0.35 && byId.get(idB).aimPoint.x < 0.65,
    "Hand B keeps its center aim"
  );
  assert.ok(byId.get(idC).aimPoint.x < 0.3, "Hand C keeps its mirrored left-side aim");
});

test("MultiHandManager holds slot briefly on momentary dropout without losing identity", () => {
  const manager = new MultiHandManager(TRACKING_CONFIG, GAME_CONFIG.HAND_PALETTE);
  const handA = makeFingerGunAt(0.25, 0.6);
  const handB = makeFingerGunAt(0.75, 0.6);

  const first = manager.update(
    [
      { landmarks: handA, worldLandmarks: handA, confidence: 0.9, handedness: "Right" },
      { landmarks: handB, worldLandmarks: handB, confidence: 0.9, handedness: "Right" },
    ],
    1000,
    0.016
  );
  const idB = first[1].id;

  // Hand B disappears for 40ms (within TRACKING_LOSS_GRACE_MS)
  const dropped = manager.update(
    [{ landmarks: handA, worldLandmarks: handA, confidence: 0.9, handedness: "Right" }],
    1040,
    0.04
  );
  assert.equal(dropped.length, 2);

  // Hand B reappears -> keeps exact same persistent ID
  const recovered = manager.update(
    [
      { landmarks: handA, worldLandmarks: handA, confidence: 0.9, handedness: "Right" },
      { landmarks: handB, worldLandmarks: handB, confidence: 0.9, handedness: "Right" },
    ],
    1060,
    0.02
  );
  assert.equal(recovered[1].id, idB);

  // Hand B disappears past grace period -> cleanly retired
  const expired = manager.update(
    [{ landmarks: handA, worldLandmarks: handA, confidence: 0.9, handedness: "Right" }],
    1060 + TRACKING_CONFIG.TRACKING_LOSS_GRACE_MS + 50,
    0.05
  );
  assert.equal(expired.length, 1);
});

test("MultiHandManager keeps stable identities when two hands cross paths", () => {
  const manager = new MultiHandManager(TRACKING_CONFIG, GAME_CONFIG.HAND_PALETTE);

  let t = 1000;
  let idLeft;
  let idRight;

  // Move Hand Left rightward (+x in raw coords) and Hand Right leftward (-x in raw coords)
  for (let step = 0; step <= 10; step++) {
    t += 30;
    const xL = 0.2 + step * 0.06; // 0.20 -> 0.80
    const xR = 0.8 - step * 0.06; // 0.80 -> 0.20
    const res = manager.update(
      [
        {
          landmarks: makeFingerGunAt(xL, 0.55),
          worldLandmarks: makeFingerGunAt(xL, 0.55),
          confidence: 0.9,
          handedness: "Left",
        },
        {
          landmarks: makeFingerGunAt(xR, 0.58),
          worldLandmarks: makeFingerGunAt(xR, 0.58),
          confidence: 0.9,
          handedness: "Right",
        },
      ],
      t,
      0.03
    );

    if (step === 0) {
      idLeft = res[0].id;
      idRight = res[1].id;
    } else if (step === 10) {
      const byId = new Map(res.map((h) => [h.id, h]));
      assert.ok(byId.get(idLeft).aimPoint.x < 0.35, "Left-starting hand kept its ID across crossover");
      assert.ok(byId.get(idRight).aimPoint.x > 0.65, "Right-starting hand kept its ID across crossover");
    }
  }
});
