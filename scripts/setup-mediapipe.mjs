/**
 * Copies the MediaPipe Tasks Vision browser bundle and WASM files from node_modules
 * and downloads the hand_landmarker.task model locally so the game runs without
 * relying on external CDNs or sending any frames off-device.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const sourcePkgDir = path.join(rootDir, "node_modules", "@mediapipe", "tasks-vision");
const targetDir = path.join(rootDir, "vendor", "mediapipe");
const targetWasmDir = path.join(targetDir, "wasm");
const modelTargetPath = path.join(targetDir, "hand_landmarker.task");
const targetFontsDir = path.join(rootDir, "vendor", "fonts");

const FONT_FILES = [
  {
    src: path.join(
      rootDir,
      "node_modules",
      "@fontsource",
      "silkscreen",
      "files",
      "silkscreen-latin-400-normal.woff2"
    ),
    dest: "silkscreen-400.woff2",
  },
  {
    src: path.join(
      rootDir,
      "node_modules",
      "@fontsource",
      "silkscreen",
      "files",
      "silkscreen-latin-700-normal.woff2"
    ),
    dest: "silkscreen-700.woff2",
  },
  {
    src: path.join(
      rootDir,
      "node_modules",
      "@fontsource",
      "press-start-2p",
      "files",
      "press-start-2p-latin-400-normal.woff2"
    ),
    dest: "press-start-2p-400.woff2",
  },
];

const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

async function main() {
  const force = process.argv.includes("--force");

  if (!fs.existsSync(sourcePkgDir)) {
    throw new Error(
      "Missing node_modules/@mediapipe/tasks-vision. Run `npm install` first."
    );
  }

  fs.mkdirSync(targetWasmDir, { recursive: true });

  // Copy browser ES module bundle
  const bundleSrc = path.join(sourcePkgDir, "vision_bundle.mjs");
  const bundleDest = path.join(targetDir, "vision_bundle.mjs");
  fs.copyFileSync(bundleSrc, bundleDest);

  // Copy WASM runtime files
  const wasmSrcDir = path.join(sourcePkgDir, "wasm");
  for (const entry of fs.readdirSync(wasmSrcDir)) {
    fs.copyFileSync(path.join(wasmSrcDir, entry), path.join(targetWasmDir, entry));
  }

  // Download hand_landmarker.task model if not already present (or if --force)
  if (!force && fs.existsSync(modelTargetPath) && fs.statSync(modelTargetPath).size > 1_000_000) {
    console.log("[setup] Local hand_landmarker.task already present.");
  } else {
    console.log(`[setup] Downloading hand_landmarker.task from ${MODEL_URL} ...`);
    const response = await fetch(MODEL_URL);
    if (!response.ok) {
      throw new Error(`Failed to download model: HTTP ${response.status} ${response.statusText}`);
    }
    const arrayBuffer = await response.arrayBuffer();
    fs.writeFileSync(modelTargetPath, Buffer.from(arrayBuffer));
    console.log(`[setup] Saved model (${(arrayBuffer.byteLength / (1024 * 1024)).toFixed(2)} MB).`);
  }

  console.log("[setup] MediaPipe local assets ready in vendor/mediapipe/");

  fs.mkdirSync(targetFontsDir, { recursive: true });
  for (const font of FONT_FILES) {
    if (fs.existsSync(font.src)) {
      fs.copyFileSync(font.src, path.join(targetFontsDir, font.dest));
    }
  }
  console.log("[setup] Pixel fonts ready in vendor/fonts/");
}

main().catch((err) => {
  console.error("[setup] Error:", err.message);
  process.exitCode = 1;
});
