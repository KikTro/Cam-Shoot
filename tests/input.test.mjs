import test from "node:test";
import assert from "node:assert/strict";

import { InputManager } from "../src/InputManager.js";

function createFakeEnvironment() {
  const windowListeners = new Map();
  const canvasListeners = new Map();

  globalThis.window = {
    addEventListener(type, fn) {
      windowListeners.set(type, fn);
    },
    removeEventListener(type) {
      windowListeners.delete(type);
    },
  };
  globalThis.HTMLElement = class {};
  globalThis.HTMLButtonElement = class extends globalThis.HTMLElement {};

  const canvas = {
    addEventListener(type, fn) {
      canvasListeners.set(type, fn);
    },
    removeEventListener(type) {
      canvasListeners.delete(type);
    },
    getBoundingClientRect() {
      return { left: 100, top: 50, width: 800, height: 400 };
    },
  };

  return { windowListeners, canvasListeners, canvas };
}

test("Spacebar prevents default page scroll without acting as a shoot trigger", () => {
  const { windowListeners, canvas } = createFakeEnvironment();
  const input = new InputManager({ canvas });
  input.attach();

  const keydown = windowListeners.get("keydown");
  let prevented = false;
  keydown({
    code: "Space",
    key: " ",
    repeat: false,
    target: canvas,
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal("consumeShoot" in input, false);

  input.detach();
});

test("mouse pointer movement normalizes coordinates cleanly to [0..1]", () => {
  const { canvasListeners, canvas } = createFakeEnvironment();
  const input = new InputManager({ canvas });
  input.attach();

  const pointerMove = canvasListeners.get("pointermove");
  pointerMove({ clientX: 500, clientY: 250 });
  assert.equal(input.hasMousePosition, true);
  assert.equal(input.mouseAim.x, 0.5);
  assert.equal(input.mouseAim.y, 0.5);

  pointerMove({ clientX: 2000, clientY: -50 });
  assert.equal(input.mouseAim.x, 1);
  assert.equal(input.mouseAim.y, 0);

  input.detach();
});

test("pause, restart, and mute hotkeys invoke callbacks", () => {
  const { windowListeners, canvas } = createFakeEnvironment();
  let paused = 0;
  let restarted = 0;
  let muted = 0;

  const input = new InputManager({
    canvas,
    onTogglePause: () => {
      paused += 1;
    },
    onRestart: () => {
      restarted += 1;
    },
    onToggleMute: () => {
      muted += 1;
    },
  });
  input.attach();

  const keydown = windowListeners.get("keydown");
  keydown({ code: "KeyP", repeat: false, target: canvas, preventDefault() {} });
  keydown({ code: "Escape", repeat: false, target: canvas, preventDefault() {} });
  keydown({ code: "KeyR", repeat: false, target: canvas, preventDefault() {} });
  keydown({ code: "KeyM", repeat: false, target: canvas, preventDefault() {} });

  assert.equal(paused, 2);
  assert.equal(restarted, 1);
  assert.equal(muted, 1);

  input.detach();
});
