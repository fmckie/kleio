import { invoke as native } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { isolateClipboard } from "./clipboard";
import { profile, simulation } from "./simulation";
export { Channel } from "@tauri-apps/api/core";

if (!import.meta.env.DEV || !import.meta.env.KLEIO_ISOLATED || !("__KLEIO_OFFLINE__" in window)) {
  throw new Error("Expected the isolated Kleio Dev onboarding window");
}
isolateClipboard(navigator);
// Native selection shortcuts must not export the demo ticket either.
for (const action of ["copy", "cut"]) {
  window.addEventListener(action, (event) => event.preventDefault(), true);
}
// Keep the app's preferences transient across launches but intact across relaunch and HMR.
const state = profile(localStorage, sessionStorage, import.meta.env.KLEIO_ONBOARDING === "resume");
Object.defineProperty(window, "localStorage", { value: sessionStorage });
const request = simulation(
  state,
  () => native("onboarding_providers"),
  (event) => emit("agent-event", event),
);
export function invoke(command: string, args?: Parameters<typeof request>[1]) {
  if (command === "local_webview_ready") return native(command);
  return request(command, args);
}
export async function relaunch() {
  await new Promise((resolve) => setTimeout(resolve, 750));
  location.reload();
}
window.addEventListener(
  "keydown",
  (e) => {
    if (e.ctrlKey && e.altKey && !e.repeat && state.control(e.code, () => location.reload())) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  },
  true,
);
