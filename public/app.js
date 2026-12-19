"use strict";

const $ = id => document.getElementById(id);
const controls = $("detector"), picker = $("photo"), preview = $("result");
const camVideo = $("camera-video");
let models = [], photo = null, busy = false, imageTicket = 0;
let camStream = null, liveTimer = null, liveScan = false;

function lock() {
  controls.disabled = busy || !models.length;
  picker.disabled = $("confidence").disabled = busy;
  $("detect").disabled = busy || !models.length || !photo;
  $("samples").querySelectorAll("button").forEach(button => button.disabled = busy);
  if ($("toggle-camera")) $("toggle-camera").disabled = busy;
  if ($("capture-frame")) $("capture-frame").disabled = busy || !camStream;
  if ($("live-scan")) $("live-scan").disabled = busy || !camStream;
}

const palette = ["#ffb323","#35dca1","#6cc5ff","#e98cff","#ff8e79"];
function color(label) {
  const example = {person:0, door:1, stairs:2};
  const n = example[label] ?? Array.from(label).reduce((sum,c) => sum + c.codePointAt(0), 0) % palette.length;
  return palette[n];
}

function display(boxes) {
  $("list").replaceChildren();
  $("count").textContent = boxes.length + (boxes.length === 1 ? " object" : " objects");
  if (!photo) return;
  const ratio = Math.min(1, 1600 / Math.max(photo.naturalWidth, photo.naturalHeight));
  preview.width = Math.max(1, Math.round(photo.naturalWidth * ratio));
  preview.height = Math.max(1, Math.round(photo.naturalHeight * ratio));
  const ctx = preview.getContext("2d");
  ctx.drawImage(photo, 0, 0, preview.width, preview.height);
  const sx = preview.width / photo.naturalWidth, sy = preview.height / photo.naturalHeight;
  const font = Math.max(15, Math.round(Math.max(preview.width, preview.height) / 35));
  ctx.font = "bold " + font + "px sans-serif"; ctx.lineWidth = Math.max(3, font / 5);
  for (const box of boxes) {
    const ink = color(box.label);
    const percent = Math.round(box.score * 100) + "%";
    const text = box.label + " " + percent;
    const x = box.left * sx, y = box.top * sy;
    ctx.strokeStyle = ink;
    ctx.strokeRect(x, y, (box.right - box.left) * sx, (box.bottom - box.top) * sy);
    const textWidth = ctx.measureText(text).width + 10;
    const tx = Math.max(0, Math.min(x, preview.width - textWidth));
    const ty = Math.max(0, y - font - 7);
    ctx.fillStyle = ink; ctx.fillRect(tx, ty, textWidth, font + 6);
    ctx.fillStyle = "#132c25"; ctx.fillText(text, tx + 5, ty + font);
    const li = document.createElement("li"), dot = document.createElement("span");
    dot.className = "dot"; dot.style.backgroundColor = ink;
    li.append(dot, document.createTextNode(box.label));
    if (models.length > 1) {
      const from = document.createElement("span"); from.className = "model-name"; from.textContent = box.model; li.append(from);
    }
    const score = document.createElement("strong"); score.textContent = percent; li.append(score);
    $("list").append(li);
  }
}

async function loadPhoto(url, description, isObjectURL = false) {
  const ticket = ++imageTicket;
  photo = null; preview.hidden = true; if ($("empty")) $("empty").hidden = false; display([]); lock();
  try {
    const next = new Image(); next.src = url; await next.decode();
    if (ticket !== imageTicket) return;
    photo = next; preview.hidden = false; if ($("empty")) $("empty").hidden = true;
    $("file-name").textContent = description; display([]);
    $("status").textContent = "Photo ready. Select Detect objects.";
  } catch {
    if (ticket === imageTicket) $("status").textContent = "This image could not be opened. Choose a JPG, PNG or WebP.";
  } finally {
    if (isObjectURL) URL.revokeObjectURL(url);
    lock();
  }
}

function resetResults() {
  if (photo) {display([]); $("status").textContent = "Select Detect objects to apply this setting.";}
}

picker.addEventListener("change", () => {
  const file = picker.files[0];
  if (file) loadPhoto(URL.createObjectURL(file), file.name, true);
});
controls.addEventListener("change", resetResults);
$("confidence").addEventListener("input", () => {
  $("threshold").textContent = $("confidence").value + "%"; resetResults();
});

async function authedApiFetch(path, options = {}) {
  const session = await window.mlLabAuthReady;
  if (!session) return null;
  if (typeof window.apiFetch !== "function") {
    throw new Error("apiFetch is not available. Check /js/authClient.js.");
  }
  return window.apiFetch(path, options);
}

async function runDetection() {
  if (busy || !photo) return;
  busy = true; lock(); display([]);
  const selection = controls.value === "*" ? models : models.filter(m => m.id === controls.value);
  try {
    const boxes = [];
    for (const model of selection) {
      $("status").textContent = "Running " + model.title + "…";
      boxes.push(...await Detector.run(photo, model, Number($("confidence").value) / 100));
    }
    boxes.sort((a, b) => b.score - a.score); display(boxes);
    $("status").textContent = boxes.length ? "Detection complete." : "No objects met this threshold.";
  } catch (e) {
    $("status").textContent = "Detection failed. Check the model file and runtime in Network. " + e.message;
  } finally { busy = false; lock(); }
}
$("detect").addEventListener("click", runDetection);

async function openCameraStream() {
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false
    });
  } catch (err) {
    if (err.name === "OverconstrainedError" || err.name === "NotFoundError") {
      return navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    }
    throw err;
  }
}

async function grabFrameDataUrl() {
  if (!camStream || !camVideo || camVideo.readyState < 2) return null;
  const snap = document.createElement("canvas");
  snap.width = camVideo.videoWidth || 640;
  snap.height = camVideo.videoHeight || 480;
  snap.getContext("2d").drawImage(camVideo, 0, 0, snap.width, snap.height);
  return snap.toDataURL("image/jpeg", 0.85);
}

function stopLiveScan() {
  liveScan = false;
  clearTimeout(liveTimer);
  liveTimer = null;
  if ($("live-scan")) $("live-scan").textContent = "Live scan: Off";
}

function stopCamera() {
  stopLiveScan();
  camStream?.getTracks().forEach(t => t.stop());
  camStream = null;
  if (camVideo) {
    camVideo.srcObject = null;
    camVideo.hidden = true;
  }
  if ($("empty") && !photo) $("empty").hidden = false;
  if ($("toggle-camera")) $("toggle-camera").textContent = "Start camera";
  if ($("camera-status")) $("camera-status").textContent = "";
  lock();
}

$("toggle-camera")?.addEventListener("click", async () => {
  if (camStream) return stopCamera();
  try {
    camStream = await openCameraStream();
    if ($("empty")) $("empty").hidden = true;
    preview.hidden = true;
    camVideo.srcObject = camStream;
    camVideo.hidden = false;
    await camVideo.play().catch(() => {});
    $("toggle-camera").textContent = "Stop camera";
    if ($("camera-status")) $("camera-status").textContent = "Camera ready.";
  } catch (e) {
    if ($("empty") && !photo) $("empty").hidden = false;
    if ($("camera-status")) {
      $("camera-status").textContent = "Camera blocked or unavailable: " + e.name + " - " + e.message;
    }
  }
  lock();
});

$("capture-frame")?.addEventListener("click", async () => {
  const dataUrl = await grabFrameDataUrl();
  if (!dataUrl) {
    if ($("camera-status")) $("camera-status").textContent = "Camera frame not ready yet.";
    return;
  }
  picker.value = "";
  await loadPhoto(dataUrl, "camera-frame.jpg");
  await runDetection();
});

async function liveLoop() {
  if (!liveScan || !camStream) return;
  if (!busy && models.length) {
    const dataUrl = await grabFrameDataUrl();
    if (dataUrl && liveScan && camStream) {
      await loadPhoto(dataUrl, "live-frame.jpg");
      if (liveScan && camStream) await runDetection();
    }
  }
  if (liveScan && camStream) liveTimer = setTimeout(liveLoop, 400);
}

$("live-scan")?.addEventListener("click", () => {
  if (liveScan) {
    stopLiveScan();
    if ($("camera-status")) $("camera-status").textContent = "Live scan stopped.";
  } else {
    liveScan = true;
    $("live-scan").textContent = "Live scan: On";
    if ($("camera-status")) $("camera-status").textContent = "Scanning live frames…";
    liveLoop();
  }
});

window.addEventListener("beforeunload", stopCamera);

async function start() {
  try {
    const session = await window.mlLabAuthReady;
    if (!session) return;

    if (!globalThis.ort) throw new Error("Browser runtime missing from /vendor/.");
    ort.env.wasm.wasmPaths = "/vendor/"; ort.env.wasm.numThreads = 1;

    const loadedModels = typeof window.apiFetch === "function"
      ? await authedApiFetch("/api/models")
      : await (async () => {
          const response = await fetch("/api/models");
          if (!response.ok) throw new Error("The model list could not be loaded.");
          return response.json();
        })();
    if (!loadedModels) return;

    models = loadedModels;
    if (!Array.isArray(models) || !models.length) throw new Error("The model list is empty.");
    if (models.length > 1) controls.add(new Option("All listed detectors", "*"));
    for (const m of models) controls.add(new Option(m.title, m.id));
    $("status").textContent = "Choose a photo or try a sample.";
    const res = await fetch("/samples.json");
    if (res.ok) for (const sample of await res.json()) {
      const button = document.createElement("button"); button.type = "button"; button.textContent = sample.title;
      button.onclick = () => {picker.value = "";loadPhoto(sample.file, sample.description);};
      $("samples").append(button);
    }
  } catch (e) {$("status").textContent = e.message;}
  lock();
}
start();