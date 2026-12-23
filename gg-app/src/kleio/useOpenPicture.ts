import { useCallback } from "react";
import { openImageDataUrl } from "../agent";
import { useViewerActions } from "./viewerContext";

/**
 * Opens a picture the app already holds (a data URL: one attached to a
 * message, or about to be) in the viewer, on every device. Outside
 * FileViewerProvider it opens in its own app, as before.
 */
export function useOpenPicture(): (src: string, name: string) => void {
  const viewer = useViewerActions();
  return useCallback(
    (src: string, name: string): void => {
      if (viewer) viewer.view({ kind: "picture", name, picture: { src } });
      else void openImageDataUrl(src);
    },
    [viewer],
  );
}
