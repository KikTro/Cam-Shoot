/**
 * MultiHandManager
 *
 * Maintains persistent, stable identities across frames for arbitrary numbers of
 * simultaneously tracked hands (belonging to 1, 2, 3, 4+ people in front of the
 * camera). MediaPipe's detection array order can shuffle whenever hands enter,
 * leave, or cross paths; this tracker matches each detection to its persistent
 * hand slot via velocity-predicted palm-center nearest-neighbor association so
 * each hand preserves its own smoother, gesture debounce state, ID, and color.
 */

import { GestureDetector, computePalmAnchor } from "./GestureDetector.js";

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export class MultiHandManager {
  /**
   * @param {object} trackingConfig TRACKING_CONFIG object
   * @param {string[]} handPalette Distinct hex colors per hand slot
   */
  constructor(trackingConfig, handPalette) {
    this.config = trackingConfig;
    this.handPalette = handPalette && handPalette.length > 0 ? handPalette : ["#00f0ff"];

    /** @type {Array<object>} */
    this.slots = [];
    this._nextHandId = 1;
  }

  reset() {
    this.slots = [];
  }

  /**
   * Updates all tracked hand slots from the current frame's detected hands.
   *
   * @param {Array<{
   *   landmarks: Array<{x: number, y: number, z: number}>,
   *   worldLandmarks: Array<{x: number, y: number, z: number}> | null,
   *   confidence: number,
   *   handedness: string | null,
   * }>} detectedHands
   * @param {number} nowMs
   * @param {number} dtSec
   * @returns {Array<{
   *   id: number,
   *   slotIndex: number,
   *   label: string,
   *   color: string,
   *   landmarks: Array<{x: number, y: number, z: number}> | null,
   *   hasHand: boolean,
   *   isReady: boolean,
   *   statusCode: string,
   *   statusLabel: string,
   *   aimPoint: { x: number, y: number } | null,
   *   originPoint: { x: number, y: number } | null,
   *   confidence: number,
   * }>}
   */
  update(detectedHands, nowMs, dtSec) {
    const safeDt = clamp(dtSec || 1 / 60, 0.001, 0.1);
    const detections = (detectedHands || []).map((hand, idx) => ({
      idx,
      hand,
      anchor: computePalmAnchor(hand.landmarks, this.config.MIRROR_HORIZONTAL),
    }));

    // Build cost pairs between active slots (with velocity prediction) and detections.
    const candidates = [];
    for (let s = 0; s < this.slots.length; s++) {
      const slot = this.slots[s];
      const unseenSec = Math.max(0, (nowMs - slot.lastSeenMs) / 1000);
      const predX = clamp(slot.palmX + slot.vx * Math.min(safeDt, 0.08), 0, 1);
      const predY = clamp(slot.palmY + slot.vy * Math.min(safeDt, 0.08), 0, 1);
      const maxDist =
        this.config.HAND_MATCH_MAX_DISTANCE + Math.min(0.14, unseenSec * 0.45);

      for (let d = 0; d < detections.length; d++) {
        const det = detections[d];
        const dist = Math.hypot(det.anchor.x - predX, det.anchor.y - predY);
        if (dist > maxDist) continue;

        // Soft tie-breaker if handedness matches when hands pass close together.
        let handednessPenalty = 0;
        if (
          slot.handedness &&
          det.hand.handedness &&
          det.hand.confidence > 0.7 &&
          slot.handedness !== det.hand.handedness
        ) {
          handednessPenalty = 0.04;
        }

        candidates.push({
          slotIdx: s,
          detIdx: d,
          cost: dist + handednessPenalty,
        });
      }
    }

    candidates.sort((a, b) => a.cost - b.cost);

    const matchedSlotToDet = new Map();
    const matchedDet = new Set();

    for (const pair of candidates) {
      if (matchedSlotToDet.has(pair.slotIdx) || matchedDet.has(pair.detIdx)) continue;
      matchedSlotToDet.set(pair.slotIdx, pair.detIdx);
      matchedDet.add(pair.detIdx);
    }

    // 1. Update matched slots
    const survivingSlots = [];
    for (let s = 0; s < this.slots.length; s++) {
      const slot = this.slots[s];
      if (matchedSlotToDet.has(s)) {
        const det = detections[matchedSlotToDet.get(s)];
        const instVx = (det.anchor.x - slot.palmX) / safeDt;
        const instVy = (det.anchor.y - slot.palmY) / safeDt;
        slot.vx = slot.vx * 0.55 + clamp(instVx, -3, 3) * 0.45;
        slot.vy = slot.vy * 0.55 + clamp(instVy, -3, 3) * 0.45;
        slot.palmX = det.anchor.x;
        slot.palmY = det.anchor.y;
        slot.handedness = det.hand.handedness || slot.handedness;
        slot.lastSeenMs = nowMs;
        slot.lastLandmarks = det.hand.landmarks;

        slot.lastEval = slot.detector.evaluate(
          {
            hasHand: true,
            landmarks: det.hand.landmarks,
            worldLandmarks: det.hand.worldLandmarks,
            confidence: det.hand.confidence,
          },
          nowMs,
          safeDt
        );
        survivingSlots.push(slot);
      } else {
        // Hold briefly during occlusion/crossing grace window
        slot.vx *= 0.82;
        slot.vy *= 0.82;
        slot.palmX = clamp(slot.palmX + slot.vx * safeDt, 0, 1);
        slot.palmY = clamp(slot.palmY + slot.vy * safeDt, 0, 1);
        slot.lastLandmarks = null;
        slot.lastEval = slot.detector.evaluate({ hasHand: false }, nowMs, safeDt);

        if (nowMs - slot.lastSeenMs <= this.config.TRACKING_LOSS_GRACE_MS) {
          survivingSlots.push(slot);
        }
      }
    }

    // 2. Spawn persistent slots for newly appearing hands
    const usedSlotIndices = new Set(survivingSlots.map((s) => s.slotIndex));
    for (let d = 0; d < detections.length; d++) {
      if (matchedDet.has(d)) continue;
      const det = detections[d];

      let slotIndex = 0;
      while (usedSlotIndices.has(slotIndex)) {
        slotIndex += 1;
      }
      usedSlotIndices.add(slotIndex);

      const detector = new GestureDetector(this.config);
      const evaluation = detector.evaluate(
        {
          hasHand: true,
          landmarks: det.hand.landmarks,
          worldLandmarks: det.hand.worldLandmarks,
          confidence: det.hand.confidence,
        },
        nowMs,
        safeDt
      );

      survivingSlots.push({
        id: this._nextHandId++,
        slotIndex,
        label: `H${slotIndex + 1}`,
        color: this.handPalette[slotIndex % this.handPalette.length],
        detector,
        palmX: det.anchor.x,
        palmY: det.anchor.y,
        vx: 0,
        vy: 0,
        handedness: det.hand.handedness,
        lastSeenMs: nowMs,
        lastLandmarks: det.hand.landmarks,
        lastEval: evaluation,
      });
    }

    // Keep deterministic order by slotIndex
    survivingSlots.sort((a, b) => a.slotIndex - b.slotIndex);
    this.slots = survivingSlots;

    return this.slots.map((slot) => ({
      id: slot.id,
      slotIndex: slot.slotIndex,
      label: slot.label,
      color: slot.color,
      landmarks: slot.lastLandmarks,
      hasHand: slot.lastEval.hasHand,
      isReady: slot.lastEval.isReady,
      statusCode: slot.lastEval.statusCode,
      statusLabel: slot.lastEval.statusLabel,
      aimPoint: slot.lastEval.aimPoint,
      originPoint: slot.lastEval.originPoint,
      confidence: slot.lastEval.confidence,
    }));
  }
}
