/**
 * InputManager
 *
 * Centralizes keyboard shortcuts (Pause, Restart, Mute, Enter) and mouse/pointer
 * fallback aiming over the game canvas.
 *
 * Continuous automatic shooting means Spacebar is no longer required to shoot;
 * Spacebar default scrolling/button activation is still safely suppressed during
 * active play so accidental key presses never disrupt the round.
 */

export class InputManager {
  /**
   * @param {object} options
   * @param {HTMLCanvasElement} options.canvas
   * @param {() => boolean} [options.shouldPreventSpace]
   * @param {() => void} [options.onTogglePause]
   * @param {() => void} [options.onRestart]
   * @param {() => void} [options.onToggleMute]
   * @param {() => void} [options.onPrimaryAction]
   * @param {() => void} [options.onFirstUserGesture]
   */
  constructor({
    canvas,
    shouldPreventSpace = () => true,
    onTogglePause = () => {},
    onRestart = () => {},
    onToggleMute = () => {},
    onPrimaryAction = () => {},
    onFirstUserGesture = () => {},
  }) {
    this.canvas = canvas;
    this.shouldPreventSpace = shouldPreventSpace;
    this.onTogglePause = onTogglePause;
    this.onRestart = onRestart;
    this.onToggleMute = onToggleMute;
    this.onPrimaryAction = onPrimaryAction;
    this.onFirstUserGesture = onFirstUserGesture;

    this.hasMousePosition = false;
    this.mouseAim = { x: 0.5, y: 0.5 };

    this._onKeyDown = this._handleKeyDown.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerDown = this._handlePointerDown.bind(this);
  }

  attach() {
    window.addEventListener("keydown", this._onKeyDown);
    this.canvas.addEventListener("pointermove", this._onPointerMove);
    this.canvas.addEventListener("pointerdown", this._onPointerDown);
  }

  detach() {
    window.removeEventListener("keydown", this._onKeyDown);
    this.canvas.removeEventListener("pointermove", this._onPointerMove);
    this.canvas.removeEventListener("pointerdown", this._onPointerDown);
  }

  _handleKeyDown(event) {
    this.onFirstUserGesture();

    const target = event.target;
    const isEditable =
      target instanceof HTMLElement &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable);

    if (isEditable) return;

    if (event.code === "Space" || event.key === " ") {
      if (this.shouldPreventSpace()) {
        event.preventDefault();
      }
      return;
    }

    if (event.repeat) return;

    const code = event.code;
    if (code === "KeyP" || code === "Escape") {
      event.preventDefault();
      this.onTogglePause();
    } else if (code === "KeyR") {
      event.preventDefault();
      this.onRestart();
    } else if (code === "KeyM") {
      event.preventDefault();
      this.onToggleMute();
    } else if (code === "Enter") {
      if (target instanceof HTMLButtonElement) return;
      event.preventDefault();
      this.onPrimaryAction();
    }
  }

  _handlePointerMove(event) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const nx = (event.clientX - rect.left) / rect.width;
    const ny = (event.clientY - rect.top) / rect.height;

    this.mouseAim = {
      x: Math.max(0, Math.min(1, nx)),
      y: Math.max(0, Math.min(1, ny)),
    };
    this.hasMousePosition = true;
  }

  _handlePointerDown(event) {
    this.onFirstUserGesture();
    this._handlePointerMove(event);
  }
}
