/**
 * CameraManager
 *
 * Manages local webcam access via navigator.mediaDevices.getUserMedia, binds the
 * stream to a <video> element, supports toggling mirrored preview visibility,
 * and translates browser permission/hardware errors into clear user messages.
 *
 * Privacy guarantee: Camera frames stay strictly inside the local browser memory.
 * Nothing is uploaded, recorded, or transmitted to any server.
 */

export class CameraManager {
  /**
   * @param {object} options
   * @param {HTMLVideoElement} options.videoElement
   * @param {number} [options.width=640]
   * @param {number} [options.height=480]
   * @param {string} [options.facingMode='user']
   */
  constructor({ videoElement, width = 640, height = 480, facingMode = "user" }) {
    this.videoElement = videoElement;
    this.width = width;
    this.height = height;
    this.facingMode = facingMode;

    /** @type {MediaStream | null} */
    this.stream = null;
    this.status = "idle"; // 'idle' | 'requesting' | 'active' | 'denied' | 'unavailable' | 'error'
    this.errorMessage = "";
  }

  /**
   * Checks whether the current browser context supports webcam capture.
   * @returns {{ supported: boolean, reason: string }}
   */
  static checkSupport() {
    if (typeof window === "undefined" || typeof navigator === "undefined") {
      return { supported: false, reason: "Browser environment unavailable." };
    }
    if (!window.isSecureContext) {
      return {
        supported: false,
        reason:
          "Camera access requires a secure context (http://localhost or https://). Mouse fallback is enabled.",
      };
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
      return {
        supported: false,
        reason:
          "This browser does not support webcam capture (getUserMedia). Mouse fallback is enabled.",
      };
    }
    return { supported: true, reason: "" };
  }

  /**
   * Requests webcam permission and starts playing the local video stream.
   * @returns {Promise<{ ok: boolean, status: string, message: string }>}
   */
  async start() {
    const support = CameraManager.checkSupport();
    if (!support.supported) {
      this.status = "unavailable";
      this.errorMessage = support.reason;
      return { ok: false, status: this.status, message: this.errorMessage };
    }

    if (this.stream && this.isReady()) {
      this.status = "active";
      return { ok: true, status: this.status, message: "Camera active." };
    }

    this.stop();
    this.status = "requesting";
    this.errorMessage = "";

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          width: { ideal: this.width },
          height: { ideal: this.height },
          facingMode: this.facingMode,
        },
      });

      this.stream = stream;
      this.videoElement.srcObject = stream;
      this.videoElement.muted = true;
      this.videoElement.playsInline = true;

      await this._waitForVideoReady();
      this.status = "active";

      // Detect unexpected camera disconnection mid-session.
      const [track] = stream.getVideoTracks();
      if (track) {
        track.addEventListener("ended", () => {
          if (this.status === "active") {
            this.status = "unavailable";
            this.errorMessage = "Camera feed disconnected. Switched to Mouse Mode.";
            this.stop();
          }
        });
      }

      return { ok: true, status: this.status, message: "Camera active." };
    } catch (err) {
      const classified = this._classifyError(err);
      this.status = classified.status;
      this.errorMessage = classified.message;
      this.stop();
      return { ok: false, status: this.status, message: this.errorMessage };
    }
  }

  /**
   * Waits until the video element has dimensions and begins playback.
   * @returns {Promise<void>}
   */
  async _waitForVideoReady() {
    if (this.videoElement.readyState < HTMLMediaElement.HAVE_METADATA) {
      await new Promise((resolve, reject) => {
        const onLoaded = () => {
          cleanup();
          resolve();
        };
        const onError = () => {
          cleanup();
          reject(new Error("Video stream metadata failed to load."));
        };
        const cleanup = () => {
          this.videoElement.removeEventListener("loadedmetadata", onLoaded);
          this.videoElement.removeEventListener("error", onError);
        };
        this.videoElement.addEventListener("loadedmetadata", onLoaded);
        this.videoElement.addEventListener("error", onError);
      });
    }

    await this.videoElement.play();
  }

  /**
   * Returns true when a live video frame with valid dimensions is available.
   * @returns {boolean}
   */
  isReady() {
    return (
      Boolean(this.stream) &&
      this.videoElement.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      this.videoElement.videoWidth > 0 &&
      this.videoElement.videoHeight > 0
    );
  }

  /**
   * Stops active media tracks and detaches the stream from the video element.
   */
  stop() {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.videoElement) {
      this.videoElement.srcObject = null;
    }
  }

  /**
   * Maps getUserMedia DOMException names into actionable user messages.
   * @param {unknown} err
   * @returns {{ status: string, message: string }}
   */
  _classifyError(err) {
    const name = err && typeof err === "object" && "name" in err ? String(err.name) : "";
    switch (name) {
      case "NotAllowedError":
      case "PermissionDeniedError":
        return {
          status: "denied",
          message:
            "Camera permission was denied. Allow camera access in your browser address bar to use hand tracking, or play with Mouse Mode.",
        };
      case "NotFoundError":
      case "DevicesNotFoundError":
        return {
          status: "unavailable",
          message: "No webcam was detected on this device. Switched to Mouse Mode.",
        };
      case "NotReadableError":
      case "TrackStartError":
        return {
          status: "error",
          message:
            "Your webcam appears to be in use by another app. Close the other app and retry, or play with Mouse Mode.",
        };
      case "OverconstrainedError":
        return {
          status: "error",
          message: "Webcam could not satisfy requested video settings. Switched to Mouse Mode.",
        };
      default:
        return {
          status: "error",
          message: "Could not start the webcam. Switched to Mouse Mode.",
        };
    }
  }
}
