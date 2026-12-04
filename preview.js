"use strict";

const SRGB = "sRGB IEC61966-2.1";
const FIT_WIDTH = 192;
const FIT_HEIGHT = 144;
const DETAIL_WIDTH = 176;
const DETAIL_HEIGHT = 128;
const DEBOUNCE_MS = 140;
const STALE = Symbol("stale preview");
const BACKGROUNDS = {
  white: [255, 255, 255],
  gray: [128, 128, 128],
  black: [0, 0, 0]
};

const widthOf = (bounds) => bounds.right - bounds.left;
const heightOf = (bounds) => bounds.bottom - bounds.top;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function intersect(first, second) {
  const overlap = {
    left: Math.max(first.left, second.left),
    top: Math.max(first.top, second.top),
    right: Math.min(first.right, second.right),
    bottom: Math.min(first.bottom, second.bottom)
  };
  return widthOf(overlap) > 0 && heightOf(overlap) > 0 ? overlap : null;
}

function layerBounds(layer) {
  const raw = layer.boundsNoEffects;
  if (!raw || ![raw.left, raw.top, raw.right, raw.bottom].every(Number.isFinite)) {
    throw new Error("Photoshop did not provide the layer bounds.");
  }
  return {
    left: Math.floor(raw.left),
    top: Math.floor(raw.top),
    right: Math.ceil(raw.right),
    bottom: Math.ceil(raw.bottom)
  };
}

function clampPoint(point, bounds) {
  return {
    x: clamp(point.x, bounds.left, bounds.right - 1),
    y: clamp(point.y, bounds.top, bounds.bottom - 1)
  };
}

function makeView(bounds, point, mode) {
  if (mode === "detail") {
    const width = Math.min(DETAIL_WIDTH, widthOf(bounds));
    const height = Math.min(DETAIL_HEIGHT, heightOf(bounds));
    const left = clamp(point.x - Math.floor(width / 2), bounds.left, bounds.right - width);
    const top = clamp(point.y - Math.floor(height / 2), bounds.top, bounds.bottom - height);
    return { region: { left, top, right: left + width, bottom: top + height }, width, height, scale: 1 };
  }

  const scale = Math.min(1, FIT_WIDTH / widthOf(bounds), FIT_HEIGHT / heightOf(bounds));
  return {
    region: bounds,
    width: Math.max(1, Math.round(widthOf(bounds) * scale)),
    height: Math.max(1, Math.round(heightOf(bounds) * scale)),
    scale
  };
}

function parseHex(value) {
  let hex = String(value).trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(hex)) hex = hex.replace(/./g, (digit) => digit + digit);
  if (!/^[0-9a-f]{6}$/i.test(hex)) return null;
  return [0, 2, 4].map((offset) => parseInt(hex.slice(offset, offset + 2), 16));
}

function targetSize(bounds, scale) {
  const width = widthOf(bounds);
  const height = heightOf(bounds);
  const longest = Math.max(width, height);
  const scaled = Math.max(1, Math.round(longest * scale));
  if (scaled >= longest) return undefined;
  return width >= height ? { width: scaled } : { height: scaled };
}

function documentBoundsForRead(bounds, level) {
  if (!bounds || !Number.isInteger(level) || level < 0 || level > 30 ||
      ![bounds.left, bounds.top, bounds.right, bounds.bottom].every(Number.isInteger)) {
    throw new Error("Photoshop returned invalid pixel coordinates.");
  }
  // With a pyramid read Photoshop reports the source rectangle in cache coordinates.
  const factor = 2 ** level;
  return {
    left: bounds.left * factor,
    top: bounds.top * factor,
    right: bounds.right * factor,
    bottom: bounds.bottom * factor
  };
}

async function readImage(request, { mask, unscaled, checkCurrent }) {
  let result;
  try {
    result = await request();
  } catch (error) {
    checkCurrent();
    if (String(error).includes("No pixels in the requested area")) return null;
    throw error;
  }
  const image = result.imageData;
  try {
    checkCurrent();
    const { width, height, components, componentSize } = image;
    if (width === 0 || height === 0) return null;
    if (!Number.isInteger(width) || !Number.isInteger(height) ||
        width < 0 || height < 0 || width > FIT_WIDTH || height > FIT_WIDTH ||
        (mask ? components !== 1 : components !== 3 && components !== 4) ||
        componentSize !== 8) {
      throw new Error("Photoshop returned an unsupported preview pixel format or size.");
    }
    if (!mask && image.colorProfile && image.colorProfile !== SRGB) {
      throw new Error("Photoshop did not return pixels in the requested sRGB profile.");
    }

    const level = mask && result.level == null ? 0 : result.level;
    const bounds = documentBoundsForRead(result.sourceBounds, level);
    if (widthOf(bounds) <= 0 || heightOf(bounds) <= 0 ||
        (unscaled && (level !== 0 || width !== widthOf(bounds) || height !== heightOf(bounds)))) {
      throw new Error("Photoshop did not return a 1:1 pixel region.");
    }

    const data = await image.getData({ chunky: true });
    checkCurrent();
    if (data.BYTES_PER_ELEMENT !== 1 || data.length !== width * height * components) {
      throw new Error("Photoshop returned incomplete preview pixels.");
    }
    // Own the bytes before releasing Photoshop's memory.
    return { bounds, width, height, components, data: Uint8Array.from(data) };
  } finally {
    if (image) image.dispose();
  }
}

async function readLayer(imaging, docId, layer, bounds, scale, checkCurrent) {
  const size = targetSize(bounds, scale);
  const options = {
    documentID: docId,
    layerID: layer.id,
    sourceBounds: bounds,
    colorSpace: "RGB",
    colorProfile: SRGB,
    componentSize: 8,
    applyAlpha: false
  };
  if (size) options.targetSize = size;
  const pixels = await readImage(() => imaging.getPixels(options), {
    mask: false,
    unscaled: !size,
    checkCurrent
  });
  const clip = pixels && intersect(pixels.bounds, bounds);
  return clip ? { ...pixels, clip } : null;
}

function pixelIndex(image, x, y) {
  const clip = image.clip || image.bounds;
  if (x < clip.left || y < clip.top || x >= clip.right || y >= clip.bottom) return -1;

  const left = (x - image.bounds.left) * image.width / widthOf(image.bounds);
  const top = (y - image.bounds.top) * image.height / heightOf(image.bounds);
  return (Math.floor(top) * image.width + Math.floor(left)) * image.components;
}

async function readCutout(imaging, snapshot, view, inspectCutout, checkCurrent) {
  if (!snapshot.cutout || !inspectCutout) return null;

  const info = await inspectCutout(snapshot.document, snapshot.cutout);
  checkCurrent();
  if (!info || !["none", "raw-user-mask", "applied-user-mask"].includes(info.mask) ||
      !Number.isFinite(info.opacityPct) || info.opacityPct < 0 || info.opacityPct > 100) {
    return null;
  }

  const area = intersect(view.region, layerBounds(snapshot.cutout));
  const result = { pixels: null, mask: null, opacity: info.opacityPct / 100 };
  if (!area || result.opacity === 0) return result;
  // Pair the pixel and mask at source resolution before sampling the output view.
  const rawMask = info.mask === "raw-user-mask";
  if (rawMask && (widthOf(area) > FIT_WIDTH || heightOf(area) > FIT_WIDTH)) return null;

  result.pixels = await readLayer(imaging, snapshot.document.id, snapshot.cutout, area,
    rawMask ? 1 : view.scale, checkCurrent);
  if (!result.pixels || info.mask !== "raw-user-mask") return result;

  const clip = result.pixels.clip;
  const mask = await readImage(() => imaging.getLayerMask({
    documentID: snapshot.document.id,
    layerID: snapshot.cutout.id,
    sourceBounds: clip,
    kind: "user"
  }), { mask: true, unscaled: true, checkCurrent });

  // Unknown mask samples outside the returned rectangle cannot be treated as white or black.
  if (!mask || mask.bounds.left > clip.left || mask.bounds.top > clip.top ||
      mask.bounds.right < clip.right || mask.bounds.bottom < clip.bottom) {
    return null;
  }
  result.mask = mask;
  return result;
}

function estimatedShadowRGB(rgb, strength) {
  const lightness = (Math.min(...rgb) + Math.max(...rgb)) / 2;
  const saturation = strength / 100;
  return rgb.map((channel) => lightness + (channel - lightness) * saturation);
}

function composite(view, source, overlay, background, snapshot, unmix, transformShadowRGB) {
  const data = new Uint8Array(view.width * view.height * 3);
  const { options, shadowColorPct, product } = snapshot;
  const alterShadowColor = product && shadowColorPct < 100;
  for (let row = 0, offset = 0; row < view.height; row++) {
    const y = view.region.top + (row + 0.5) * heightOf(view.region) / view.height;
    for (let column = 0; column < view.width; column++, offset += 3) {
      const x = view.region.left + (column + 0.5) * widthOf(view.region) / view.width;
      const sourceIndex = source ? pixelIndex(source, x, y) : -1;
      const overlayIndex = overlay && overlay.pixels ? pixelIndex(overlay.pixels, x, y) : -1;
      let shadow = background;
      let alpha = 0;

      if (sourceIndex >= 0) {
        const { data: pixels, components } = source;
        const r = pixels[sourceIndex];
        const g = pixels[sourceIndex + 1];
        const b = pixels[sourceIndex + 2];
        const a = components === 4 ? pixels[sourceIndex + 3] : 255;
        if (a > 0) {
          const recovered = unmix(r, g, b, a, options.targetRGB, options);
          shadow = recovered.changed ? recovered.rgb : [r, g, b];
          alpha = (recovered.changed ? recovered.alpha : a) / 255;
          if (alterShadowColor && alpha > 0) shadow = transformShadowRGB(shadow, shadowColorPct);
        }
      }

      let cutoutAlpha = 0;
      if (overlayIndex >= 0) {
        const { data: pixels, components } = overlay.pixels;
        const maskAlpha = overlay.mask ? overlay.mask.data[pixelIndex(overlay.mask, x, y)] / 255 : 1;
        cutoutAlpha = overlay.opacity * maskAlpha * (components === 4 ? pixels[overlayIndex + 3] / 255 : 1);
      }

      for (let c = 0; c < 3; c++) {
        const under = shadow[c] * alpha + background[c] * (1 - alpha);
        const over = cutoutAlpha ? overlay.pixels.data[overlayIndex + c] : under;
        data[offset + c] = Math.round(clamp(over * cutoutAlpha + under * (1 - cutoutAlpha), 0, 255));
      }
    }
  }
  return data;
}

async function encode(imaging, data, view, checkCurrent) {
  const image = await imaging.createImageDataFromBuffer(data, {
    width: view.width, height: view.height, colorSpace: "RGB", colorProfile: SRGB,
    components: 3, chunky: true
  });
  try {
    checkCurrent();
    const jpeg = await imaging.encodeImageData({ imageData: image, base64: true });
    checkCurrent();
    if (typeof jpeg !== "string" || jpeg.length === 0) throw new Error("Photoshop did not encode the preview.");
    return "data:image/jpeg;base64," + jpeg;
  } finally {
    image.dispose();
  }
}

function createPreview({
  app, imaging, unmixFromTargetRGB, getState,
  panelDocument = globalThis.document,
  isPanelVisible = () => true,
  inspectCutout,
  transformShadowRGB,
  withReadScope = (read) => read()
}) {
  const element = (part) => {
    const node = panelDocument.getElementById("cu-preview-" + part);
    if (!node) throw new Error("Missing preview control: " + part);
    return node;
  };
  const toggle = element("toggle");
  const caret = element("caret");
  const body = element("body");
  const fit = element("fit");
  const detail = element("detail");
  const frame = element("frame");
  const marker = element("marker");
  const pointLabel = element("point");
  const status = element("status");
  const customRow = element("custom-row");
  const customHex = element("hex");
  const backgroundButtons = Object.keys(BACKGROUNDS).concat("custom")
    .map((name) => [name, element("bg-" + name)]);
  const listeners = [];
  let expanded = false;
  let mode = "fit";
  let backgroundName = "gray";
  let point;
  let pointOwner;
  let displayed;
  let image;
  let generation = 0;
  let timer = null;
  let queued = false;
  let running = false;
  let disposed = false;

  function on(node, event, handler) {
    node.addEventListener(event, handler);
    listeners.push(() => node.removeEventListener(event, handler));
  }

  function usable() {
    return !disposed && expanded && isPanelVisible();
  }

  function clearFrame() {
    if (image) frame.removeChild(image);
    image = null;
    displayed = null;
    marker.style.display = "none";
    frame.style.display = "none";
    pointLabel.textContent = "";
  }

  function invalidate() {
    if (disposed) return;
    generation++;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    queued = false;
    clearFrame();
    status.textContent = "";
    if (!usable()) return;
    status.textContent = "Updating preview…";
    timer = setTimeout(() => {
      timer = null;
      queued = true;
      void render();
    }, DEBOUNCE_MS);
  }

  function getSnapshot() {
    const state = getState();
    if (!state || !state.document || !state.source || !state.options || !state.options.targetRGB) return null;
    const doc = state.document;
    let active;
    try {
      active = app.activeDocument;
    } catch (_) {
      return null;
    }
    if (!active || active.id !== doc.id) return null;
    const { targetRGB, tolerancePct, targetLabel } = state.options;
    if (![targetRGB.r, targetRGB.g, targetRGB.b].every((v) => Number.isInteger(v) && v >= 0 && v <= 255) ||
        !Number.isFinite(tolerancePct) || tolerancePct < 0 || tolerancePct > 100) return null;
    const { width, height, colorProfileName } = doc;
    let historyId;
    try {
      historyId = doc.activeHistoryState?.id;
    } catch (_) {
      // The governor also invalidates on relevant host notifications.
    }
    const shadowColorPct = Number.isFinite(state.shadowColorPct) ? clamp(state.shadowColorPct, 0, 100) : 100;
    const product = Boolean(state.cutout || state.productMode);
    const key = JSON.stringify([
      doc.id, state.source.id, state.cutout?.id, product, width, height, colorProfileName, historyId,
      targetRGB.r, targetRGB.g, targetRGB.b, tolerancePct, targetLabel, shadowColorPct
    ]);
    return {
      document: doc, source: state.source, cutout: state.cutout, shadowColorPct, product, key,
      width, height, colorProfileName,
      options: { targetRGB: { ...targetRGB }, tolerancePct, targetLabel }
    };
  }

  function updatePointLabel() {
    if (!displayed) return;
    const { view } = displayed;
    pointLabel.textContent = "Detail point X " + point.x + ", Y " + point.y;
    if (mode !== "fit") return;
    marker.style.left = ((point.x + 0.5 - view.region.left) * view.width / widthOf(view.region) - 5) + "px";
    marker.style.top = ((point.y + 0.5 - view.region.top) * view.height / heightOf(view.region) - 5) + "px";
    marker.style.display = "block";
  }

  function showFrame(src, view, token, checkCurrent) {
    const next = panelDocument.createElement("img");
    next.alt = "Color Unmix preview";
    next.style.width = view.width + "px";
    next.style.height = view.height + "px";
    next.style.maxWidth = "none";
    next.style.display = "block";
    next.addEventListener("error", () => {
      if (image !== next || token !== generation) return;
      try {
        checkCurrent();
      } catch (_) {
        return;
      }
      clearFrame();
      status.textContent = "The panel could not display the preview image.";
    });
    frame.style.width = view.width + "px";
    frame.style.height = view.height + "px";
    frame.style.cursor = mode === "fit" ? "crosshair" : "default";
    frame.style.display = "block";
    frame.appendChild(next);
    image = next;
    displayed = { view };
    updatePointLabel();
    next.src = src;
  }

  async function render() {
    if (running || !queued || !usable()) return;
    running = true;
    queued = false;
    const token = generation;
    let snapshot;

    function sameRequest() {
      if (token !== generation || !usable()) return false;
      if (!snapshot) return true;
      let current;
      try {
        current = getSnapshot();
      } catch (_) {
        // A closed/changed document can invalidate DOM objects between awaits.
      }
      if (current && current.key === snapshot.key) return true;
      invalidate();
      return false;
    }

    function checkCurrent() {
      if (!sameRequest()) throw STALE;
    }

    try {
      const background = backgroundName === "custom" ? parseHex(customHex.value) : BACKGROUNDS[backgroundName];
      if (!background) {
        status.textContent = "Enter a 3- or 6-digit hex background.";
        return;
      }
      snapshot = getSnapshot();
      if (!snapshot) {
        status.textContent = "Select a valid source and enter a valid target.";
        return;
      }
      const doc = snapshot.document;
      const bounds = intersect(
        { left: 0, top: 0, right: snapshot.width, bottom: snapshot.height },
        layerBounds(snapshot.source)
      );
      if (!bounds) {
        status.textContent = "The source has no pixels inside the canvas.";
        return;
      }

      const owner = JSON.stringify([doc.id, snapshot.source.id]);
      if (pointOwner !== owner) {
        pointOwner = owner;
        point = {
          x: Math.floor(bounds.left + widthOf(bounds) / 2),
          y: Math.floor(bounds.top + heightOf(bounds) / 2)
        };
      }
      point = clampPoint(point, bounds);
      const view = makeView(bounds, point, mode);
      let overlay = null;
      const src = await withReadScope(async () => {
        checkCurrent();
        const source = await readLayer(imaging, doc.id, snapshot.source, view.region, view.scale, checkCurrent);
        if (snapshot.product) {
          try {
            overlay = await readCutout(imaging, snapshot, view, inspectCutout, checkCurrent);
          } catch (error) {
            if (error === STALE) throw error;
            // Keep the shadow preview when a cutout-specific read cannot be trusted.
          }
        }
        checkCurrent();

        const rgb = composite(view, source, overlay, background, snapshot,
          unmixFromTargetRGB, transformShadowRGB || estimatedShadowRGB);
        return encode(imaging, rgb, view, checkCurrent);
      });
      checkCurrent();

      const notes = [];
      if (snapshot.product) {
        notes.push(overlay ? "Product + shadow preview." : "Shadow only. Try 100% for masked cutouts.");
        if (!transformShadowRGB && snapshot.shadowColorPct < 100) notes.push("Shadow saturation is estimated.");
      }
      if (snapshot.colorProfileName !== SRGB) notes.push("sRGB preview. Document-profile output may differ.");
      notes.push(mode === "detail" ? "1 CSS px per source pixel. JPEG display." :
        (view.scale < 1 ? "Fit resamples. Click or use arrows and Enter for detail." :
          "Click or use arrows and Enter for detail."));
      status.textContent = notes.join(" ");
      showFrame(src, view, token, checkCurrent);
    } catch (error) {
      if (error === STALE || !sameRequest()) return;
      clearFrame();
      status.textContent = "Preview unavailable. " + (error?.message || String(error));
    } finally {
      running = false;
      if (queued) void render();
    }
  }

  function setMode(next) {
    if (next === mode) return;
    mode = next;
    fit.setAttribute("aria-pressed", String(mode === "fit"));
    detail.setAttribute("aria-pressed", String(mode === "detail"));
    invalidate();
  }

  on(toggle, "click", () => {
    expanded = !expanded;
    toggle.setAttribute("aria-expanded", String(expanded));
    caret.textContent = expanded ? "▾" : "▸";
    body.style.display = expanded ? "block" : "none";
    invalidate();
  });
  on(fit, "click", () => setMode("fit"));
  on(detail, "click", () => setMode("detail"));

  for (const [name, button] of backgroundButtons) {
    on(button, "click", () => {
      if (backgroundName === name) return;
      backgroundName = name;
      for (const [value, control] of backgroundButtons) {
        control.setAttribute("aria-pressed", String(value === name));
      }
      customRow.style.display = name === "custom" ? "block" : "none";
      invalidate();
    });
  }
  on(customHex, "input", invalidate);
  on(customHex, "change", invalidate);

  on(frame, "click", (event) => {
    if (!displayed || mode !== "fit") return;
    const rect = frame.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0) ||
        !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
    const bounds = displayed.view.region;
    point = clampPoint({
      x: bounds.left + Math.floor((event.clientX - rect.left) * widthOf(bounds) / rect.width),
      y: bounds.top + Math.floor((event.clientY - rect.top) * heightOf(bounds) / rect.height)
    }, bounds);
    setMode("detail");
  });

  on(frame, "keydown", (event) => {
    if (!displayed || mode !== "fit") return;
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (direction) {
      event.preventDefault();
      const bounds = displayed.view.region;
      const view = displayed.view;
      const step = event.shiftKey ? 8 : 1;
      point = clampPoint({
        x: point.x + direction[0] * step * Math.max(1, Math.round(widthOf(bounds) / view.width)),
        y: point.y + direction[1] * step * Math.max(1, Math.round(heightOf(bounds) / view.height))
      }, bounds);
      updatePointLabel();
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      detail.focus();
      setMode("detail");
    }
  });

  // Each controller can bind an existing panel after a hide/destroy cycle.
  toggle.setAttribute("aria-expanded", "false");
  caret.textContent = "▸";
  body.style.display = "none";
  fit.setAttribute("aria-pressed", "true");
  detail.setAttribute("aria-pressed", "false");
  for (const [name, button] of backgroundButtons) button.setAttribute("aria-pressed", String(name === "gray"));
  customRow.style.display = "none";
  clearFrame();

  function dispose() {
    if (disposed) return;
    disposed = true;
    generation++;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    queued = false;
    for (const remove of listeners) remove();
    clearFrame();
    status.textContent = "";
  }

  return { invalidate, dispose };
}

module.exports = { createPreview };
