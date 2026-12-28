# Code from other projects

Files here are copied in unchanged, so the app still needs no npm or build
step. Don't edit them; to update one, replace the file with the new release.

| File | What | Version | Licence | From |
| --- | --- | --- | --- | --- |
| `jsQR.js` | Reads QR codes from a camera frame. Used by the Scan page only on browsers with no built-in scanner (every browser on iPhone). | 1.4.0 | Apache-2.0 (`jsQR-LICENSE.txt`) | npm package `jsqr`, `dist/jsQR.js` |
| `occt-import-js.js`, `occt-import-js.wasm` | Reads STEP files (3D parts). Used by `js/step-worker.js` to draw a picture of a custom part. It's 7.6 MB, so it only loads when someone picks a STEP file. | 0.0.23 | LGPL-2.1 (`occt-import-js-LICENSE.txt`, and `occt-LICENSE.txt` for the Open CASCADE code inside it) | npm package `occt-import-js`, `dist/` |
| `ort.wasm.min.mjs`, `ort-wasm-simd-threaded.mjs`, `ort-wasm-simd-threaded.wasm` | ONNX Runtime Web: runs small AI models in the browser. Used by `js/background-worker.js`. The .wasm file is 14.8 MB (about 4 MB to download), so it only loads when someone presses "Remove background". | 1.31.1 | MIT (`onnxruntime-LICENSE.txt`) | npm package `onnxruntime-web`, `dist/` |
| `u2netp.onnx` | U²-Net (small version): the AI model that finds the part in a photo, 4.6 MB. Used with ONNX Runtime by `js/background-worker.js`. | u2netp | Apache-2.0 (`u2net-LICENSE.txt`) | [rembg](https://github.com/danielgatis/rembg) release `v0.0.0`, from [U-2-Net](https://github.com/xuebinqin/U-2-Net) |
