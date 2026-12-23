// Whatever is open over the page closes on Escape before the page hears it, so
// one press never also stops a run or closes what is underneath.

import { useEffect, useRef } from "react";

interface Layer {
  el: () => Element | null;
  close: () => void;
}
const layers: Layer[] = [];

function onKey(event: KeyboardEvent): void {
  if (event.key !== "Escape" || event.isComposing) return;
  const top = layers[layers.length - 1];
  if (!top) return;
  // A modal opened since then handles its own Escape.
  const modal = event.target instanceof Element && event.target.closest('[aria-modal="true"]');
  const el = top.el();
  if (modal && el && !modal.contains(el) && !el.contains(modal)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  top.close();
}

/** While `open`, Escape calls `close`: the last one opened first. `el` finds what is open. */
export function useEscapeLayer(open: boolean, el: () => Element | null, close: () => void): void {
  const latest = useRef({ el, close });
  useEffect(() => {
    latest.current = { el, close };
  }, [el, close]);
  useEffect(() => {
    if (!open) return;
    const layer: Layer = {
      el: () => latest.current.el(),
      close: () => latest.current.close(),
    };
    if (!layers.length) window.addEventListener("keydown", onKey, true);
    layers.push(layer);
    return () => {
      layers.splice(layers.indexOf(layer), 1);
      if (!layers.length) window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);
}

/** While `open`, a press outside everything `inside` finds calls `close`. */
export function usePressOutside(
  open: boolean,
  inside: () => readonly (Element | null)[],
  close: () => void,
): void {
  const latest = useRef({ inside, close });
  useEffect(() => {
    latest.current = { inside, close };
  }, [inside, close]);
  useEffect(() => {
    if (!open) return;
    const press = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (latest.current.inside().some((el) => el?.contains(target))) return;
      latest.current.close();
    };
    // Capture: a control that stops its own press still counts as outside.
    document.addEventListener("pointerdown", press, true);
    return () => document.removeEventListener("pointerdown", press, true);
  }, [open]);
}
