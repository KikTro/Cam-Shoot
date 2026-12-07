import test from "node:test";
import assert from "node:assert/strict";

import { TRACKING_CONFIG } from "../src/config.js";
import { GestureDetector, jointAngleDeg } from "../src/GestureDetector.js";

/**
 * Helper to build a synthetic 21-point hand landmark array.
 * Wrist at (0.5, 0.75, 0). Each finger can be 'extended', 'folded', or 'forward' (toward camera -z).
 */
function makeHand({
  index = "extended",
  middle = "folded",
  ring = "folded",
  pinky = "folded",
  thumb = "up",
  shiftX = 0,
  shiftY = 0,
} = {}) {
  const pts = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));

  const wrist = { x: 0.5 + shiftX, y: 0.75 + shiftY, z: 0 };
  pts[0] = wrist;

  // Thumb (1..4)
  if (thumb === "up") {
    pts[1] = { x: wrist.x - 0.04, y: wrist.y - 0.04, z: 0 };
    pts[2] = { x: wrist.x - 0.07, y: wrist.y - 0.10, z: 0 };
    pts[3] = { x: wrist.x - 0.09, y: wrist.y - 0.16, z: 0 };
    pts[4] = { x: wrist.x - 0.10, y: wrist.y - 0.21, z: 0 };
  } else {
    pts[1] = { x: wrist.x - 0.04, y: wrist.y - 0.04, z: 0 };
    pts[2] = { x: wrist.x - 0.05, y: wrist.y - 0.09, z: 0 };
    pts[3] = { x: wrist.x - 0.02, y: wrist.y - 0.11, z: 0 };
    pts[4] = { x: wrist.x + 0.02, y: wrist.y - 0.10, z: 0 };
  }

  const placeFinger = (mcpIdx, xOffset, state) => {
    const mcp = { x: wrist.x + xOffset, y: wrist.y - 0.16, z: 0 };
    pts[mcpIdx] = mcp;

    if (state === "extended") {
      pts[mcpIdx + 1] = { x: mcp.x, y: mcp.y - 0.07, z: 0 };
      pts[mcpIdx + 2] = { x: mcp.x, y: mcp.y - 0.13, z: 0 };
      pts[mcpIdx + 3] = { x: mcp.x, y: mcp.y - 0.18, z: 0 };
    } else if (state === "forward") {
      // Pointed straight toward the webcam (-z), foreshortened in x/y
      pts[mcpIdx + 1] = { x: mcp.x, y: mcp.y - 0.02, z: -0.07 };
      pts[mcpIdx + 2] = { x: mcp.x, y: mcp.y - 0.03, z: -0.13 };
      pts[mcpIdx + 3] = { x: mcp.x, y: mcp.y - 0.04, z: -0.18 };
    } else {
      // Folded tightly toward palm
      pts[mcpIdx + 1] = { x: mcp.x, y: mcp.y - 0.04, z: -0.02 };
      pts[mcpIdx + 2] = { x: mcp.x, y: mcp.y + 0.01, z: -0.04 };
      pts[mcpIdx + 3] = { x: mcp.x, y: mcp.y + 0.05, z: -0.01 };
    }
  };

  placeFinger(5, -0.045, index);
  placeFinger(9, -0.01, middle);
  placeFinger(13, 0.025, ring);
  placeFinger(17, 0.06, pinky);

  return pts;
}

test("jointAngleDeg computes straight ~180 deg and curled < 110 deg", () => {
  const straight = jointAngleDeg(
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 1, z: 0 },
    { x: 0, y: 2, z: 0 }
  );
  assert.ok(Math.abs(straight - 180) < 0.01);

  const rightAngle = jointAngleDeg(
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 1, z: 0 },
    { x: 1, y: 1, z: 0 }
  );
  assert.ok(Math.abs(rightAngle - 90) < 0.01);
});

test("recognizes valid finger-gun pose regardless of thumb position", () => {
  const detector = new GestureDetector(TRACKING_CONFIG);

  const poseThumbUp = makeHand({ index: "extended", thumb: "up" });
  assert.equal(detector.classifyFingerGun(poseThumbUp).rawValid, true);

  const poseThumbTucked = makeHand({ index: "extended", thumb: "tucked" });
  assert.equal(detector.classifyFingerGun(poseThumbTucked).rawValid, true);

  const posePointingForward = makeHand({ index: "forward", thumb: "up" });
  assert.equal(detector.classifyFingerGun(posePointingForward).rawValid, true);
});

test("rejects open palm, peace sign, and closed fist", () => {
  const detector = new GestureDetector(TRACKING_CONFIG);

  const openPalm = makeHand({
    index: "extended",
    middle: "extended",
    ring: "extended",
    pinky: "extended",
  });
  assert.equal(detector.classifyFingerGun(openPalm).rawValid, false);

  const peaceSign = makeHand({
    index: "extended",
    middle: "extended",
    ring: "folded",
    pinky: "folded",
  });
  assert.equal(detector.classifyFingerGun(peaceSign).rawValid, false);

  const fist = makeHand({
    index: "folded",
    middle: "folded",
    ring: "folded",
    pinky: "folded",
  });
  const fistResult = detector.classifyFingerGun(fist);
  assert.equal(fistResult.rawValid, false);
  assert.equal(fistResult.fingerStates.indexExtended, false);
});

test("enforces debounce hysteresis before entering and exiting Ready state", () => {
  const detector = new GestureDetector(TRACKING_CONFIG);
  const gun = makeHand();
  const fist = makeHand({ index: "folded" });

  let t = 1000;
  // First (ENTER - 1) frames should still be stabilizing, not ready
  for (let i = 0; i < TRACKING_CONFIG.GESTURE_ENTER_FRAMES - 1; i++) {
    t += 16;
    const res = detector.evaluate(
      { hasHand: true, landmarks: gun, worldLandmarks: gun, confidence: 0.9 },
      t,
      0.016
    );
    assert.equal(res.isReady, false);
  }

  // Enter threshold frame triggers ready
  t += 16;
  const readyRes = detector.evaluate(
    { hasHand: true, landmarks: gun, worldLandmarks: gun, confidence: 0.9 },
    t,
    0.016
  );
  assert.equal(readyRes.isReady, true);
  assert.equal(readyRes.statusCode, "ready");

  // Single invalid flicker frame should NOT drop ready state
  t += 16;
  const flickerRes = detector.evaluate(
    { hasHand: true, landmarks: fist, worldLandmarks: fist, confidence: 0.9 },
    t,
    0.016
  );
  assert.equal(flickerRes.isReady, true);

  // Sustained invalid frames eventually drop ready state
  let finalRes = flickerRes;
  for (let i = 0; i < TRACKING_CONFIG.GESTURE_EXIT_GRACE_FRAMES; i++) {
    t += 16;
    finalRes = detector.evaluate(
      { hasHand: true, landmarks: fist, worldLandmarks: fist, confidence: 0.9 },
      t,
      0.016
    );
  }
  assert.equal(finalRes.isReady, false);
  assert.equal(finalRes.statusCode, "point_index");
});

test("mirrors horizontal coordinates so moving hand left moves aim left", () => {
  const detector = new GestureDetector(TRACKING_CONFIG);
  const rightRawHand = makeHand({ shiftX: 0.25 }); // player moved hand to their left => raw x increases
  const leftRawHand = makeHand({ shiftX: -0.25 });

  // Stabilize on rightRawHand
  let resA;
  let t = 100;
  for (let i = 0; i < 20; i++) {
    t += 16;
    resA = detector.evaluate(
      { hasHand: true, landmarks: rightRawHand, worldLandmarks: rightRawHand, confidence: 0.95 },
      t,
      0.016
    );
  }

  // Move to leftRawHand
  let resB;
  for (let i = 0; i < 20; i++) {
    t += 16;
    resB = detector.evaluate(
      { hasHand: true, landmarks: leftRawHand, worldLandmarks: leftRawHand, confidence: 0.95 },
      t,
      0.016
    );
  }

  assert.ok(resA.aimPoint.x < resB.aimPoint.x, "Higher raw x must mirror to lower canvas x");
});

test("clears aimPoint and ready state after tracking-loss grace period", () => {
  const detector = new GestureDetector(TRACKING_CONFIG);
  const gun = makeHand();

  let t = 1000;
  for (let i = 0; i < TRACKING_CONFIG.GESTURE_ENTER_FRAMES + 1; i++) {
    t += 16;
    detector.evaluate(
      { hasHand: true, landmarks: gun, worldLandmarks: gun, confidence: 0.9 },
      t,
      0.016
    );
  }

  // Missing for 50ms: still within grace
  const briefDrop = detector.evaluate({ hasHand: false }, t + 50, 0.05);
  assert.ok(briefDrop.aimPoint !== null);

  // Missing past TRACKING_LOSS_GRACE_MS: fully cleared
  const longDrop = detector.evaluate(
    { hasHand: false },
    t + TRACKING_CONFIG.TRACKING_LOSS_GRACE_MS + 50,
    0.05
  );
  assert.equal(longDrop.aimPoint, null);
  assert.equal(longDrop.isReady, false);
  assert.equal(longDrop.statusCode, "no_hand");
});

test("hand tilt alone does not shift crosshair coordinates away from fingertip", () => {
  const detectorLeftTilt = new GestureDetector(TRACKING_CONFIG);
  const detectorRightTilt = new GestureDetector(TRACKING_CONFIG);

  const baseNormalized = makeHand();

  // Different 3D finger angles in worldLandmarks with identical fingertip normalized position
  const tiltedLeftWorld = makeHand();
  tiltedLeftWorld[5] = { x: tiltedLeftWorld[8].x - 0.12, y: tiltedLeftWorld[8].y + 0.10, z: 0 };
  const tiltedRightWorld = makeHand();
  tiltedRightWorld[5] = { x: tiltedRightWorld[8].x + 0.12, y: tiltedRightWorld[8].y + 0.10, z: 0 };

  const resLeft = detectorLeftTilt.evaluate(
    { hasHand: true, landmarks: baseNormalized, worldLandmarks: tiltedLeftWorld, confidence: 0.9 },
    1000,
    0.016
  );
  const resRight = detectorRightTilt.evaluate(
    { hasHand: true, landmarks: baseNormalized, worldLandmarks: tiltedRightWorld, confidence: 0.9 },
    1000,
    0.016
  );

  assert.equal(resLeft.aimPoint.x, resRight.aimPoint.x);
  assert.equal(resLeft.aimPoint.y, resRight.aimPoint.y);
});
