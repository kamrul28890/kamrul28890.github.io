"use strict";

const svgNS = "http://www.w3.org/2000/svg";
const geometry = new Map();
const snapMargin = 0.25;
const tileColors = [
  ["#e2eee0", "#477760"],
  ["#ffebc7", "#9a6325"],
  ["#deedf5", "#45728c"],
  ["#f5e5dc", "#995e49"],
  ["#eae5f4", "#746497"],
  ["#e4eed5", "#657b44"],
];
const directions = new Map([
  ["ArrowLeft", [-1, 0]],
  ["ArrowRight", [1, 0]],
  ["ArrowUp", [0, -1]],
  ["ArrowDown", [0, 1]],
]);

const byId = id => document.getElementById(id);
const board = byId("map");
const slots = byId("map-shapes");
const cursorMarker = byId("map-focus");
const hintMarker = byId("map-hint");
const mapLabels = byId("map-labels");
const callout = byId("map-callout");
const namesButton = byId("names");
const namesDialog = byId("names-dialog");
const holder = byId("pieces");
const status = byId("board-status");
const meter = byId("progress-meter");
const zoomPreset = byId("zoom-preset");
const layerSelector = byId("map-layer");
const satelliteTexture = byId("satellite-texture");
const hintButton = byId("hint");
const winDialog = byId("win-dialog");
const resetDialog = byId("reset-dialog");
const preview = byId("drag-preview");
const dragSvg = byId("drag-svg");
const dragShape = byId("drag-shape");
const dragName = byId("drag-name");
const countrySelect = byId("country");
const countryStatus = byId("country-status");
const playButton = byId("play-country");
const initialMessage = "Drag your piece onto the map or tap its location.";

let cursor;
let assistedView = false;
let overlayFrame;
let layerRequest = 0;
let drag = null;
let suppressPointerClick = false;
let hintPoint = null;
let hintTimer;
let winTimer;
let mapCode;
let puzzle;
let placed;
let order;
let currentId;
let lastPlacedId;
let pinnedNameId = null;
let hoveredNameId = null;
let inlineNames = new Set();
let mapRequest = 0;
let loadingCode = null;

const navigation = createMapNavigation(board, byId("window-rect"), {
  in: byId("zoom-in"),
  out: byId("zoom-out"),
  fit: byId("fit-map"),
}, viewChanged, () => Boolean(drag));

function shuffled(ids) {
  const result = [...ids];
  for (let index = result.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

function newOrder() {
  return puzzle.phases.flatMap(phase => shuffled(phase.ids));
}

function knownIds(value) {
  return Array.isArray(value) ? [...new Set(value.filter(id => puzzle.piecesById.has(id)))] : [];
}

function readSave(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

function loadGame() {
  const saved = readSave(puzzle.storageKey);
  const legacy = saved || !puzzle.legacyStorageKey ? null : readSave(puzzle.legacyStorageKey);
  const knownOrder = new Set(knownIds(saved?.order));
  const priorPlacements = new Set(knownIds((saved ?? legacy)?.placed));
  const savedOrder = knownOrder.size
    ? puzzle.phases.flatMap(({ ids }) => [
      ...[...knownOrder].filter(id => ids.includes(id)),
      ...shuffled(ids.filter(id => !knownOrder.has(id))),
    ])
    : newOrder();
  return { placed: priorPlacements, order: savedOrder };
}

function saveGame() {
  try {
    localStorage.setItem(puzzle.storageKey, JSON.stringify({ placed: [...placed], order }));
  } catch {
    // Keep the current round available in memory.
  }
}

function nextId() {
  return order.find(id => !placed.has(id)) ?? null;
}

function svgElement(tag, attributes = {}) {
  const element = document.createElementNS(svgNS, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
}

function icon(name) {
  const element = svgElement("svg", { class: "icon", "aria-hidden": "true" });
  element.append(svgElement("use", { href: "#i-" + name }));
  return element;
}

function buildBoard() {
  geometry.clear();
  slots.replaceChildren();
  byId("coastline").setAttribute("d", puzzle.outline);
  byId("land-outline").setAttribute("d", puzzle.outline);
  for (const state of puzzle.pieces) {
    const path = svgElement("path", {
      d: state.path,
      class: "slot",
      "data-id": state.id,
    });
    path.classList.toggle("placed", placed.has(state.id));
    geometry.set(state.id, path);
    slots.append(path);
  }
}

function buildPiece(id) {
  const state = puzzle.piecesById.get(id);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "piece";
  button.dataset.id = id;

  const [left, top, right, bottom] = state.bounds;
  const width = right - left;
  const height = bottom - top;
  const pad = Math.max(width, height) * 0.06;
  const silhouette = document.createElement("span");
  silhouette.className = "silhouette";
  const [tile, shape] = tileColors[puzzle.pieces.indexOf(state) % tileColors.length];
  silhouette.style.setProperty("--tile", tile);
  silhouette.style.setProperty("--shape", shape);
  const thumbnail = svgElement("svg", {
    viewBox: [left - pad, top - pad, width + pad * 2, height + pad * 2].join(" "),
    "aria-hidden": "true",
  });
  thumbnail.append(svgElement("path", { d: state.path }));
  silhouette.append(thumbnail);

  const name = document.createElement("span");
  name.textContent = state.name;
  const grip = icon("grip");
  grip.classList.add("grip");
  button.append(silhouette, name, grip);
  return button;
}

function renderPiece() {
  const piece = currentId ? buildPiece(currentId) : null;
  if (piece) {
    holder.replaceChildren(piece);
  } else {
    const message = document.createElement("div");
    message.className = "empty-tray";
    const replay = document.createElement("button");
    replay.type = "button";
    replay.className = "button button-border";
    replay.textContent = "Play again";
    replay.addEventListener("click", restart);
    message.append(icon("check"), "Every piece is on the map.", replay);
    holder.replaceChildren(message);
  }
  board.classList.toggle("can-place", Boolean(currentId));
}

function updateProgress() {
  const count = placed.size;
  const remaining = puzzle.pieces.length - count;
  const activePhase = puzzle.phaseById.get(currentId);
  byId("placed-count").textContent = count;
  meter.value = count;
  meter.textContent = count + " of " + puzzle.pieces.length;
  byId("remaining-count").textContent = remaining + " left to place";
  hintButton.disabled = !remaining;
  namesButton.disabled = !count;

  const rows = puzzle.phases.map((phase, index) => {
    const total = phase.ids.length;
    const finished = phase.ids.filter(id => placed.has(id)).length;
    const row = document.createElement("li");
    if (phase === activePhase) row.setAttribute("aria-current", "step");
    const badge = document.createElement("span");
    badge.className = "phase-number";
    badge.setAttribute("aria-hidden", "true");
    badge.append(total > 0 && finished === total ? icon("check") : String(index + 1));
    const title = document.createElement("span");
    title.className = "phase-title";
    title.textContent = phase.title;
    const detail = document.createElement("span");
    detail.className = "phase-count";
    detail.textContent = total === 0 ? "No pieces" : finished === total ? "Done" : finished + "/" + total;
    row.append(badge, title, detail);
    return row;
  });
  byId("phases").replaceChildren(...rows);
}

function announce(message, symbol = "info") {
  status.textContent = message;
  byId("status-icon").replaceChildren(icon(symbol));
}

function clearHint() {
  clearTimeout(hintTimer);
  hintPoint = null;
  hintMarker.setAttribute("hidden", "");
}

function activeView() {
  return navigation.view;
}

function inView(point, view = activeView()) {
  const [left, top, width, height] = view;
  return point.x >= left && point.x <= left + width && point.y >= top && point.y <= top + height;
}

function stateAnchor(id) {
  const [x, y] = puzzle.piecesById.get(id).anchor;
  return new DOMPoint(x, y);
}

function updateMarkers() {
  const scale = board.getScreenCTM()?.a || 1;
  cursorMarker.setAttribute("transform", "translate(" + cursor.x + " " + cursor.y + ") scale(" + 1 / scale + ")");
  if (hintPoint) {
    hintMarker.setAttribute("transform", "translate(" + hintPoint.x + " " + hintPoint.y + ") scale(" + 1 / scale + ")");
  }
}

function viewChanged(manual) {
  if (manual) {
    assistedView = false;
    hoveredNameId = null;
  }
  if (!cursor || !inView(cursor)) {
    const [x, y, width, height] = activeView();
    cursor = new DOMPoint(x + width / 2, y + height / 2);
  }
  if (overlayFrame !== undefined) return;
  overlayFrame = requestAnimationFrame(() => {
    overlayFrame = undefined;
    refreshMapOverlays();
  });
}

async function showMapLayer() {
  const request = ++layerRequest;
  const credit = byId("satellite-credit");
  satelliteTexture.setAttribute("hidden", "");
  satelliteTexture.removeAttribute("href");
  board.classList.remove("satellite-on");
  credit.hidden = true;
  if (layerSelector.value !== "satellite") return;

  const image = new Image();
  image.src = "assets/satellite/" + mapCode + ".webp";
  try {
    await image.decode();
  } catch {
    if (request === layerRequest) {
      layerSelector.value = "plain";
      announce("Satellite imagery didn’t load. Select Satellite to try again.");
    }
    return;
  }
  if (request !== layerRequest) return;
  for (const [index, attribute] of ["x", "y", "width", "height"].entries()) {
    satelliteTexture.setAttribute(attribute, puzzle.fullView[index]);
  }
  satelliteTexture.setAttribute("href", image.src);
  satelliteTexture.removeAttribute("hidden");
  board.classList.add("satellite-on");
  credit.hidden = false;
}

function screenPoint(event) {
  const matrix = board.getScreenCTM();
  if (!matrix) return null;
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
  return inView(point) ? point : null;
}

function refreshMapOverlays() {
  updateMarkers();
  renderLabels();
  renderCallout();
}

function renderLabels() {
  inlineNames = new Set();
  const scale = board.getScreenCTM()?.a || 1;
  const labels = [];
  for (const id of placed) {
    const point = stateAnchor(id);
    if (!inView(point)) continue;
    const group = svgElement("g", {
      transform: "translate(" + point.x + " " + point.y + ") scale(" + 1 / scale + ")",
      "data-id": id,
    });
    const text = svgElement("text", { "text-anchor": "middle", "dominant-baseline": "central" });
    text.textContent = puzzle.piecesById.get(id).name;
    group.append(text);
    labels.push({ id, point, group, text });
  }
  mapLabels.replaceChildren(...labels.map(label => label.group));

  const halfHeight = 7 / scale;
  const gap = 3 / scale;
  // Rank text that fits naturally first, then protect nearby markers and names.
  const candidates = labels.map(label => {
    const { id, point, text } = label;
    const halfWidth = (text.getComputedTextLength() / 2 + 2) / scale;
    const shape = geometry.get(id);
    let samplesInside = 0;
    for (const dx of [-halfWidth, -halfWidth / 2, 0, halfWidth / 2, halfWidth]) {
      for (const dy of [-halfHeight, 0, halfHeight]) {
        if (shape.isPointInFill(new DOMPoint(point.x + dx, point.y + dy))) samplesInside += 1;
      }
    }
    return { ...label, halfWidth, samplesInside };
  }).sort((a, b) => b.samplesInside - a.samplesInside || a.halfWidth - b.halfWidth);

  const visible = [];
  for (const { id, point, group, halfWidth, samplesInside } of candidates) {
    const fitsView = inView({ x: point.x - halfWidth, y: point.y - halfHeight }) &&
      inView({ x: point.x + halfWidth, y: point.y + halfHeight });
    const overlapsMarker = labels.some(other => other.id !== id &&
      Math.abs(other.point.x - point.x) < halfWidth + gap && Math.abs(other.point.y - point.y) < halfHeight + gap);
    const overlapsName = visible.some(other =>
      Math.abs(other.point.x - point.x) < other.halfWidth + halfWidth + gap &&
      Math.abs(other.point.y - point.y) < 2 * halfHeight + gap);
    if (samplesInside >= 7 && fitsView && !overlapsMarker && !overlapsName) {
      inlineNames.add(id);
      visible.push({ point, halfWidth });
    } else {
      group.replaceChildren(svgElement("circle", { r: 3.2 }));
    }
  }
}

function renderCallout() {
  const id = hoveredNameId ?? pinnedNameId ?? lastPlacedId;
  if (!id || (!pinnedNameId && inlineNames.has(id)) || !inView(stateAnchor(id))) {
    callout.setAttribute("hidden", "");
    return;
  }
  const point = stateAnchor(id);
  const scale = board.getScreenCTM()?.a || 1;
  const [left, top, width] = activeView();
  const [line, , pill, label] = callout.children;
  callout.removeAttribute("hidden");
  callout.setAttribute("transform", "translate(" + point.x + " " + point.y + ") scale(" + 1 / scale + ")");
  label.textContent = puzzle.piecesById.get(id).name;
  const pillWidth = label.getComputedTextLength() + 22;
  // Center the callout when possible and keep it in view near the map edge.
  const x = Math.max((left - point.x) * scale + 5, Math.min(-pillWidth / 2, (left + width - point.x) * scale - pillWidth - 5));
  const y = (point.y - top) * scale >= 46 ? -43 : 16;
  pill.setAttribute("width", pillWidth);
  pill.setAttribute("x", x);
  pill.setAttribute("y", y);
  label.setAttribute("x", x + pillWidth / 2);
  label.setAttribute("y", y + 12.5);
  line.setAttribute("x2", Math.max(x + 7, Math.min(0, x + pillWidth - 7)));
  line.setAttribute("y2", y < 0 ? y + 25 : y);
}

function hoverName(id) {
  if (id === hoveredNameId) return;
  hoveredNameId = id;
  renderCallout();
}

function placedAt(point, nearMarker = true) {
  if (!point) return null;
  let closest = null;
  let distance = 9 / (board.getScreenCTM()?.a || 1);
  for (const id of placed) {
    const { bounds: [left, top, right, bottom], anchor: [x, y] } = puzzle.piecesById.get(id);
    if (point.x >= left && point.x <= right && point.y >= top && point.y <= bottom &&
        geometry.get(id).isPointInFill(point)) return id;
    if (!nearMarker || inlineNames.has(id) || !inView({ x, y })) continue;
    const offset = Math.hypot(point.x - x, point.y - y);
    if (offset < distance) {
      closest = id;
      distance = offset;
    }
  }
  return closest;
}

function announceMiss() {
  if (currentId) announce(puzzle.piecesById.get(currentId).name + " didn’t fit there. Give it another try.");
}

function showPlacedName(id) {
  hoveredNameId = null;
  pinnedNameId = id;
  renderCallout();
  announce(puzzle.piecesById.get(id).name + " is on the map.", "check");
}

function tryBoardPoint(point, input) {
  // A click inside an already placed piece inspects it. The drag gesture
  // always follows the snap region, even when it reaches a neighboring piece.
  const alreadyPlaced = placedAt(point, false);
  if (!alreadyPlaced && place(point, input)) return;
  const id = alreadyPlaced ?? placedAt(point);
  if (id) showPlacedName(id);
  else announceMiss();
}

function withinSnapRange(id, point) {
  const { bounds: [left, top, right, bottom], anchor: [x, y] } = puzzle.piecesById.get(id);
  const horizontal = (point.x - x) / ((right - left) * snapMargin);
  const vertical = (point.y - y) / ((bottom - top) * snapMargin);
  return Math.hypot(horizontal, vertical) <= 1 + 1e-9;
}

function place(point, input) {
  const id = currentId;
  if (!id) return false;
  const { name } = puzzle.piecesById.get(id);
  const path = geometry.get(id);
  const closeEnough = point && (
    withinSnapRange(id, point) || (input !== "drag" && path.isPointInFill(point))
  );
  if (!closeEnough) return false;

  clearHint();
  placed.add(id);
  lastPlacedId = id;
  pinnedNameId = null;
  hoveredNameId = null;
  path.classList.add("placed", "just-placed");
  path.addEventListener("animationend", () => path.classList.remove("just-placed"), { once: true });
  currentId = nextId();
  if (!currentId || (assistedView && !inView(stateAnchor(currentId)))) {
    navigation.fit();
    assistedView = false;
  }
  renderPiece();
  updateProgress();
  saveGame();
  renderLabels();
  renderCallout();

  if (!currentId) {
    announce(name + " fits! All " + puzzle.pieces.length + " " + puzzle.plural + " are in place.", "check");
    winDialog.returnValue = "";
    winTimer = setTimeout(() => {
      if (!document.querySelector("dialog[open]")) winDialog.showModal();
    }, 450);
    return true;
  }
  const nextPhase = puzzle.phaseById.get(currentId);
  const phaseNotice = nextPhase !== puzzle.phaseById.get(id) ? nextPhase.title + " phase. " : "";
  announce(name + " fits! " + phaseNotice + "Next up: " + puzzle.piecesById.get(currentId).name + ".", "check");
  if (input === "keyboard") holder.querySelector(".piece").focus();
  return true;
}

function moveCursor(direction, fine) {
  const [x, y, width, height] = activeView();
  const [dx, dy] = direction;
  const step = Math.min(width, height) * (fine ? 0.003 : 0.033);
  cursor = new DOMPoint(
    Math.max(x, Math.min(x + width, cursor.x + dx * step)),
    Math.max(y, Math.min(y + height, cursor.y + dy * step)),
  );
  updateMarkers();
}

function updatePreview(event) {
  const state = puzzle.piecesById.get(drag.id);
  const [left, top, right, bottom] = state.bounds;
  const [x, y] = state.anchor;
  const width = right - left;
  const height = bottom - top;
  const matrix = board.getScreenCTM();
  const boardScale = matrix?.a || 1;
  const point = screenPoint(event);
  const near = point && withinSnapRange(drag.id, point);
  const position = near ? new DOMPoint(x, y).matrixTransform(matrix) : { x: event.clientX, y: event.clientY };
  const scale = near ? boardScale : Math.min(boardScale, 220 / Math.max(width, height));
  dragSvg.style.width = width * scale + "px";
  dragSvg.style.height = height * scale + "px";
  dragSvg.style.left = (left - x) * scale + "px";
  dragSvg.style.top = (top - y) * scale + "px";
  preview.classList.toggle("near-target", Boolean(near));
  preview.style.transform = "translate3d(" + position.x + "px," + position.y + "px,0)";
}

function endDrag(event, cancelled = false) {
  if (!drag || drag.pointerId !== event.pointerId) return;
  const { id, button, started } = drag;
  drag = null;
  button.classList.remove("is-dragging");
  preview.hidden = true;
  if (!started) return;
  suppressPointerClick = true;
  if (!cancelled && id === currentId && !place(screenPoint(event), "drag")) announceMiss();
}

holder.addEventListener("pointerdown", event => {
  const button = event.target.closest(".piece");
  if (!button || event.button !== 0 || !event.isPrimary || drag) return;
  suppressPointerClick = false;
  drag = {
    id: button.dataset.id,
    button,
    pointerId: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    started: false,
  };
  button.setPointerCapture(event.pointerId);
});

holder.addEventListener("pointermove", event => {
  if (!drag || drag.pointerId !== event.pointerId) return;
  if (!drag.started) {
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 7) return;
    drag.started = true;
    drag.button.classList.add("is-dragging");
    const state = puzzle.piecesById.get(drag.id);
    const [left, top, right, bottom] = state.bounds;
    dragSvg.setAttribute("viewBox", [left, top, right - left, bottom - top].join(" "));
    dragShape.setAttribute("d", state.path);
    dragName.textContent = state.name;
    preview.hidden = false;
  }
  updatePreview(event);
});

holder.addEventListener("pointerup", event => endDrag(event));
holder.addEventListener("pointercancel", event => endDrag(event, true));
holder.addEventListener("lostpointercapture", event => endDrag(event, true));

holder.addEventListener("click", event => {
  if (!event.target.closest(".piece") || (event.detail && suppressPointerClick)) return;
  board.focus({ preventScroll: true });
  announce(puzzle.piecesById.get(currentId).name + " is ready. Choose its location on the map.");
});

board.addEventListener("click", event => tryBoardPoint(screenPoint(event), "tap"));
board.addEventListener("pointermove", event => {
  if (!drag && !navigation.panning && event.pointerType === "mouse") hoverName(placedAt(screenPoint(event)));
});
board.addEventListener("pointerleave", () => hoverName(null));
board.addEventListener("keydown", event => {
  const direction = directions.get(event.key);
  if (direction) {
    event.preventDefault();
    moveCursor(direction, event.shiftKey);
    hoverName(placedAt(cursor));
  } else if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    tryBoardPoint(cursor, "keyboard");
  } else if (event.key === "Escape" && currentId) {
    holder.querySelector(".piece").focus();
  } else if (!event.metaKey && !event.ctrlKey && !event.altKey) {
    const key = event.key.toLowerCase();
    const panKeys = { w: [0, -.2], a: [-.2, 0], s: [0, .2], d: [.2, 0] };
    if (key === "+" || key === "=") navigation.zoom(1.6, cursor);
    else if (key === "-" || key === "_") navigation.zoom(1 / 1.6, cursor);
    else if (key === "0") navigation.fit(true);
    else if (Object.hasOwn(panKeys, key)) navigation.pan(...panKeys[key]);
    else return;
    event.preventDefault();
  }
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape" && drag) endDrag({ pointerId: drag.pointerId }, true);
});

zoomPreset.addEventListener("click", () => {
  clearHint();
  hoveredNameId = null;
  if (puzzle.closeup) navigation.setView(puzzle.closeup, true);
});

layerSelector.addEventListener("change", showMapLayer);

hintButton.addEventListener("click", () => {
  if (!currentId) return;
  clearHint();
  hoveredNameId = null;
  pinnedNameId = null;
  const point = stateAnchor(currentId);
  const isSmallPiece = puzzle.phases[2].ids.includes(currentId);
  const [left, top, right, bottom] = puzzle.piecesById.get(currentId).bounds;
  const scale = board.getScreenCTM()?.a || 1;
  const shortSide = Math.min(right - left, bottom - top) * scale;
  const needsCloseup = isSmallPiece && !navigation.zoomed;
  if (needsCloseup && puzzle.closeup && inView(point, puzzle.closeup)) {
    assistedView = navigation.setView(puzzle.closeup);
  } else if (!inView(point) || needsCloseup || shortSide < 9) {
    const view = activeView();
    const fullScale = Math.min(view[2] / puzzle.fullView[2], view[3] / puzzle.fullView[3]);
    assistedView = navigation.focus(point, Math.max(2.8, 28 / (shortSide * fullScale)));
  }
  hintPoint = point;
  hintMarker.removeAttribute("hidden");
  updateMarkers();
  renderCallout();
  hintTimer = setTimeout(clearHint, 2250);
  announce("Look for the gold marker for " + puzzle.piecesById.get(currentId).name + ".", "hint");
});

namesButton.addEventListener("click", () => {
  const entries = puzzle.pieces.filter(piece => placed.has(piece.id)).map(({ id, name }) => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button button-border";
    button.textContent = name;
    button.addEventListener("click", () => {
      namesDialog.close();
      const point = stateAnchor(id);
      if (!inView(point)) navigation.fit(true);
      cursor = point;
      updateMarkers();
      showPlacedName(id);
      board.focus({ preventScroll: true });
    });
    item.append(button);
    return item;
  });
  byId("placed-names").replaceChildren(...entries);
  namesDialog.showModal();
});

function restart() {
  clearTimeout(winTimer);
  clearHint();
  if (drag) endDrag({ pointerId: drag.pointerId }, true);
  placed.clear();
  lastPlacedId = null;
  pinnedNameId = null;
  hoveredNameId = null;
  order = newOrder();
  currentId = nextId();
  for (const path of geometry.values()) path.classList.remove("placed", "just-placed");
  assistedView = false;
  navigation.fit();
  renderPiece();
  updateProgress();
  saveGame();
  announce(initialMessage);
  holder.querySelector(".piece").focus();
}

byId("help").addEventListener("click", () => byId("help-dialog").showModal());
byId("restart").addEventListener("click", () => {
  resetDialog.returnValue = "";
  resetDialog.showModal();
});
resetDialog.addEventListener("close", () => {
  if (resetDialog.returnValue === "reset") restart();
});
winDialog.addEventListener("close", () => {
  if (winDialog.returnValue === "again") restart();
  else board.focus();
});

function selectedMap() {
  const code = location.hash.slice(1).toLowerCase();
  return Object.hasOwn(worldCatalog, code) ? code : "united-states";
}

function renderPuzzle(code, nextPuzzle) {
  if (drag) endDrag({ pointerId: drag.pointerId }, true);
  clearTimeout(winTimer);
  clearHint();
  document.querySelector("dialog[open]")?.close();
  mapCode = code;
  puzzle = nextPuzzle;
  document.body.dataset.map = code;
  document.body.classList.toggle("portrait-map", puzzle.fullView[3] > puzzle.fullView[2] * 1.07);
  ({ placed, order } = loadGame());
  currentId = nextId();
  cursor = null;
  assistedView = false;
  lastPlacedId = [...placed].at(-1) ?? null;
  pinnedNameId = null;
  hoveredNameId = null;

  const total = puzzle.pieces.length;
  const capitalPlural = puzzle.plural[0].toUpperCase() + puzzle.plural.slice(1);
  document.title = "State by State — " + puzzle.title + " Map Puzzle";
  byId("title-text").textContent = "Fit the " + capitalPlural;
  byId("game-summary").textContent = "One piece at a time. Find where all " + total + " " + puzzle.plural + " fit on a borderless map.";
  byId("board-title").textContent = puzzle.boardTitle;
  board.setAttribute("aria-label", "Borderless " + puzzle.title + " puzzle board");
  byId("insets").toggleAttribute("hidden", !puzzle.insets);
  zoomPreset.hidden = !puzzle.closeup;
  zoomPreset.querySelector("span").textContent = puzzle.closeupTitle ?? "";
  byId("progress-label").textContent = capitalPlural + " placed";
  byId("total-count").textContent = " / " + total;
  meter.max = total;
  namesButton.setAttribute("aria-label", "View placed " + puzzle.plural + " names");
  byId("names-title").textContent = "Placed " + puzzle.plural;
  byId("reset-description").textContent = "This clears your " + puzzle.title + " placements and draws a new order for each phase.";
  byId("win-title").textContent = "All " + total + " " + puzzle.plural + " fit!";
  byId("win-description").textContent = "You completed the " + puzzle.title + " map.";
  byId("map-source").href = puzzle.sourceUrl;
  byId("map-source").textContent = "Map data by " + puzzle.sourceName;
  const sourceDetail = byId("source-detail");
  const sourceDownload = byId("source-download");
  sourceDetail.textContent = puzzle.sourceDetail ?? "";
  sourceDetail.hidden = !puzzle.sourceDetail;
  sourceDownload.hidden = !puzzle.sourceDownload;
  if (puzzle.sourceDownload) sourceDownload.href = puzzle.sourceDownload;

  buildBoard();
  navigation.configure(puzzle.fullView);
  renderPiece();
  updateProgress();
  saveGame();
  showMapLayer();
  announce(currentId ? initialMessage : "All " + total + " " + puzzle.plural + " are in place.");
}

function updateCountryMenu(error) {
  const code = countrySelect.value;
  const entry = worldCatalog[code];
  const loading = code === loadingCode;
  playButton.disabled = Boolean(loading || entry.unavailable);
  playButton.querySelector("span").textContent = loading ? "Loading…" : "Play";
  const summary = code !== mapCode && entry.size
    ? entry.size + " " + (entry.plural ?? puzzleMaps[code].plural) + " to place."
    : "";
  countryStatus.textContent = error ?? entry.unavailable ?? summary;
  countryStatus.hidden = !countryStatus.textContent;
}

async function openMap() {
  const code = selectedMap();
  const request = ++mapRequest;
  countrySelect.value = code;
  loadingCode = null;
  if (code === mapCode || worldCatalog[code].unavailable) {
    updateCountryMenu();
    return;
  }
  loadingCode = code;
  updateCountryMenu();
  try {
    const nextPuzzle = await loadPuzzleMap(code);
    if (request !== mapRequest) return;
    renderPuzzle(code, nextPuzzle);
    loadingCode = null;
    updateCountryMenu();
  } catch {
    if (request !== mapRequest) return;
    loadingCode = null;
    updateCountryMenu(countrySelect.value === code ? "The map couldn’t load. Press Play to try again." : undefined);
  }
}

const countries = Object.keys(worldCatalog).map(code => ({ code, name: countryName(code) }));
countries.sort((a, b) => a.name.localeCompare(b.name, "en"));
countrySelect.replaceChildren(...countries.map(({ code, name }) => new Option(name, code)));
countrySelect.addEventListener("change", () => updateCountryMenu());
byId("country-picker").addEventListener("submit", event => {
  event.preventDefault();
  const code = countrySelect.value;
  if (worldCatalog[code].unavailable || code === loadingCode) return;
  if (code === selectedMap()) {
    if (code === mapCode) (holder.querySelector(".piece") ?? board).focus();
    else openMap();
  } else {
    location.hash = code;
  }
});

window.addEventListener("hashchange", openMap);
renderPuzzle("united-states", puzzleMaps["united-states"]);
openMap();
new ResizeObserver(refreshMapOverlays).observe(board);
document.fonts.ready.then(refreshMapOverlays);
