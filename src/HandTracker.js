/**
 * HandTracker
 *
 * Wraps MediaPipe HandLandmarker using purely local WASM + model assets.
 * Supports simultaneous multi-person, multi-hand detection (configured via
 * numHands / MAX_TRACKED_HANDS) and returns normalized landmarks, metric world
 * landmarks, confidence scores, and handedness for every detected hand.
 */

export class HandTracker {
  /**
   * @param {object} config
   * @param {string} config.wasmBasePath
   * @param {string} config.modelAssetPath
   * @param {number} [config.numHands=8]
   * @param {number} [config.minHandDetectionConfidence=0.48]
   * @param {number} [config.minHandPresenceConfidence=0.48]
   * @param {number} [config.minTrackingConfidence=0.48]
   */
  constructor(config) {
    this.config = config;
    /** @type {import('@mediapipe/tasks-vision').HandLandmarker | null} */
    this.landmarker = null;
    this.status = "uninitialized"; // 'uninitialized' | 'loading' | 'ready' | 'error'
    this.errorMessage = "";
    this.delegate = "GPU";
    this._lastVideoTime = -1;
    this._lastTimestampMs = -1;
    this._lastResult = {
      hands: [],
    };
  }

  /**
   * Loads the local MediaPipe vision bundle, WASM runtime, and hand model.
   * Attempts GPU acceleration first and falls back to CPU if WebGL2/GPU fails.
   * @returns {Promise<{ ok: boolean, message: string }>}
   */
  async init() {
    if (this.landmarker && this.status === "ready") {
      return { ok: true, message: "Hand tracker ready." };
    }

    this.status = "loading";
    this.errorMessage = "";

    try {
      const visionModule = await import("../vendor/mediapipe/vision_bundle.mjs");
      const { FilesetResolver, HandLandmarker } = visionModule;

      const filesetResolver = await FilesetResolver.forVisionTasks(this.config.wasmBasePath);

      const baseOptions = {
        modelAssetPath: this.config.modelAssetPath,
      };

      const commonOptions = {
        runningMode: "VIDEO",
        numHands: this.config.numHands ?? 8,
        minHandDetectionConfidence: this.config.minHandDetectionConfidence,
        minHandPresenceConfidence: this.config.minHandPresenceConfidence,
        minTrackingConfidence: this.config.minTrackingConfidence,
      };

      try {
        this.landmarker = await HandLandmarker.createFromOptions(filesetResolver, {
          ...commonOptions,
          baseOptions: { ...baseOptions, delegate: "GPU" },
        });
        this.delegate = "GPU";
      } catch (gpuError) {
        console.warn("[HandTracker] GPU delegate unavailable, falling back to CPU:", gpuError);
        this.landmarker = await HandLandmarker.createFromOptions(filesetResolver, {
          ...commonOptions,
          baseOptions: { ...baseOptions, delegate: "CPU" },
        });
        this.delegate = "CPU";
      }

      this.status = "ready";
      return { ok: true, message: `Hand tracker initialized (${this.delegate}).` };
    } catch (err) {
      this.status = "error";
      this.errorMessage =
        err instanceof Error
          ? `Hand tracking model failed to load (${err.message}). Switched to Mouse Mode.`
          : "Hand tracking model failed to load. Switched to Mouse Mode.";
      return { ok: false, message: this.errorMessage };
    }
  }

  /**
   * Runs multi-hand landmark inference on a live HTMLVideoElement.
   * Skips duplicate video frames to avoid redundant inference work.
   *
   * @param {HTMLVideoElement} videoElement
   * @param {number} timestampMs Monotonic timestamp in milliseconds (e.g., performance.now()).
   * @returns {{
   *   hands: Array<{
   *     landmarks: Array<{x: number, y: number, z: number}>,
   *     worldLandmarks: Array<{x: number, y: number, z: number}> | null,
   *     confidence: number,
   *     handedness: string | null,
   *   }>
   * }}
   */
  detect(videoElement, timestampMs) {
    if (
      this.status !== "ready" ||
      !this.landmarker ||
      !videoElement ||
      videoElement.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      videoElement.videoWidth === 0
    ) {
      return this._lastResult;
    }

    // Avoid re-running inference when the webcam hasn't produced a new frame yet.
    if (videoElement.currentTime === this._lastVideoTime) {
      return this._lastResult;
    }
    this._lastVideoTime = videoElement.currentTime;

    // MediaPipe VIDEO mode strictly requires monotonically increasing timestamps.
    const safeTimestamp = Math.max(Math.round(timestampMs), this._lastTimestampMs + 1);
    this._lastTimestampMs = safeTimestamp;

    try {
      const result = this.landmarker.detectForVideo(videoElement, safeTimestamp);
      const allLandmarks = result?.landmarks ?? [];
      const allWorldLandmarks = result?.worldLandmarks ?? [];
      const allHandedness = result?.handedness ?? result?.handednesses ?? [];

      const hands = [];
      for (let i = 0; i < allLandmarks.length; i++) {
        const landmarks = allLandmarks[i];
        if (!landmarks || landmarks.length < 21) continue;

        const worldLandmarks = allWorldLandmarks[i] ?? null;
        const handednessEntry = allHandedness[i]?.[0] ?? null;

        hands.push({
          landmarks,
          worldLandmarks,
          confidence:
            typeof handednessEntry?.score === "number" ? handednessEntry.score : 0.75,
          handedness: handednessEntry?.categoryName ?? null,
        });
      }

      this._lastResult = { hands };
    } catch (err) {
      console.warn("[HandTracker] Frame inference warning:", err);
    }

    return this._lastResult;
  }

  /**
   * Releases WASM/WebGL resources.
   */
  dispose() {
    if (this.landmarker && typeof this.landmarker.close === "function") {
      this.landmarker.close();
    }
    this.landmarker = null;
    this.status = "uninitialized";
  }
}
