// Shadow the browser API only inside the offline webview. No clipboard contents are kept.
export function isolateClipboard(target: Navigator) {
  Object.defineProperty(target, "clipboard", {
    value: Object.freeze({
      async writeText() {},
      async readText() {
        return "";
      },
    }),
  });
}
