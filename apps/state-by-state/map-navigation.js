"use strict";

function createMapNavigation(board, clip, controls, onChange, isPieceDragging) {
  const zoomStep = 1.6;
  const maxZoom = 20000;
  const pointers = new Map();
  let full;
  let view;
  let gesture;
  let moved = false;

  const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
  const centerOf = ([x, y, width, height]) => new DOMPoint(x + width / 2, y + height / 2);
  const matchesFull = () => view.every((value, i) => value === full[i]);

  function setView(next, manual = false) {
    const [left, top, maxWidth, maxHeight] = full;
    const [x, y, w, h] = next;
    const width = clamp(w, maxWidth / maxZoom, maxWidth);
    const height = clamp(h, maxHeight / maxZoom, maxHeight);
    const bounded = [
      clamp(x, left, left + maxWidth - width),
      clamp(y, top, top + maxHeight - height),
      width, height,
    ];
    if (view?.every((value, index) => value === bounded[index])) return false;
    view = bounded;
    board.setAttribute("viewBox", view.join(" "));
    ["x", "y", "width", "height"].forEach((attribute, index) => clip.setAttribute(attribute, view[index]));
    const zoomed = !matchesFull();
    board.classList.toggle("is-zoomed", zoomed);
    controls.in.disabled = Math.max(maxWidth / width, maxHeight / height) >= maxZoom;
    controls.out.disabled = !zoomed;
    controls.fit.disabled = !zoomed;
    onChange(manual);
    return true;
  }

  function fit(manual = false) {
    return setView(full, manual);
  }

  function configure(bounds) {
    for (const id of pointers.keys()) {
      if (board.hasPointerCapture(id)) board.releasePointerCapture(id);
    }
    pointers.clear();
    gesture = null;
    moved = false;
    board.classList.remove("is-panning");
    full = [...bounds];
    view = null;
    fit();
  }

  function scaledView(base, factor, point) {
    const [left, top, width, height] = base;
    const remainingZoom = maxZoom / Math.max(full[2] / width, full[3] / height);
    const ratio = Math.min(remainingZoom, factor);
    if (ratio <= Math.max(width / full[2], height / full[3])) return [...full];
    return [
      point.x + (left - point.x) / ratio,
      point.y + (top - point.y) / ratio,
      width / ratio, height / ratio,
    ];
  }

  function zoom(factor, point = centerOf(view)) {
    return setView(scaledView(view, factor, point), true);
  }

  function focus(point, magnification) {
    const width = full[2] / Math.min(magnification, maxZoom);
    const height = full[3] / Math.min(magnification, maxZoom);
    return setView([point.x - width / 2, point.y - height / 2, width, height]);
  }

  function pan(dx, dy) {
    return setView([view[0] + dx * view[2], view[1] + dy * view[3], view[2], view[3]], true);
  }

  function boardPoint(x, y, matrix = board.getScreenCTM()) {
    return matrix ? new DOMPoint(x, y).matrixTransform(matrix.inverse()) : centerOf(view);
  }

  function anchorAt(x, y, matrix, base = view) {
    const point = boardPoint(x, y, matrix);
    return new DOMPoint(clamp(point.x, base[0], base[0] + base[2]), clamp(point.y, base[1], base[1] + base[3]));
  }

  function pointerCenter() {
    const [a, b = a] = pointers.values();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) };
  }

  function startGesture() {
    const mid = pointerCenter();
    const matrix = board.getScreenCTM();
    gesture = { ...mid, anchor: anchorAt(mid.x, mid.y, matrix), scale: matrix?.a || 1, start: [...view] };
  }

  board.addEventListener("pointerdown", event => {
    if (!view || event.button !== 0 || pointers.size >= 2 || isPieceDragging()) return;
    if (pointers.size === 0) moved = false;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    board.setPointerCapture(event.pointerId);
    startGesture();
    if (pointers.size === 2) moved = true;
  });

  board.addEventListener("pointermove", event => {
    if (!pointers.has(event.pointerId) || !gesture) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const mid = pointerCenter();
    const dx = mid.x - gesture.x;
    const dy = mid.y - gesture.y;
    if (!moved && Math.hypot(dx, dy) < 6) return;
    moved = true;
    board.classList.add("is-panning");
    const next = pointers.size === 2 && gesture.distance > 4
      ? scaledView(gesture.start, Math.max(mid.distance, 4) / gesture.distance, gesture.anchor)
      : [...gesture.start];
    const scale = gesture.scale * gesture.start[2] / next[2];
    next[0] -= dx / scale;
    next[1] -= dy / scale;
    setView(next, true);
  });

  function stopPointer(event) {
    if (!pointers.delete(event.pointerId)) return;
    if (pointers.size) {
      startGesture();
    } else {
      gesture = null;
      board.classList.remove("is-panning");
    }
  }

  for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) {
    board.addEventListener(event, stopPointer);
  }

  board.addEventListener("click", event => {
    if (moved && event.detail > 0) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);

  board.addEventListener("wheel", event => {
    if (!view || isPieceDragging()) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 320 : 1;
    const dx = event.deltaX * unit;
    const dy = event.deltaY * unit;
    const scale = board.getScreenCTM()?.a || 1;
    const panning = !event.ctrlKey && (event.shiftKey || Math.abs(dx) > Math.abs(dy));
    const changed = panning
      ? pan((dx || dy) / scale / view[2], event.shiftKey ? 0 : dy / scale / view[3])
      : zoom(Math.exp(clamp(-dy * 0.002, -1, 1)), anchorAt(event.clientX, event.clientY));
    if (changed) event.preventDefault();
  }, { passive: false });

  controls.in.addEventListener("click", () => zoom(zoomStep));
  controls.out.addEventListener("click", () => zoom(1 / zoomStep));
  controls.fit.addEventListener("click", () => fit(true));

  return {
    get view() { return view; },
    get zoomed() { return Boolean(view && !matchesFull()); },
    get panning() { return moved && pointers.size > 0; },
    configure, fit, focus, pan, setView, zoom,
  };
}
