// Which model a specialist thinks with, and how hard. Pressing it opens its form, where both are set.

import { useEffect, useState } from "react";
import { listModels, type Blob, type BlobThinking, type ModelList } from "../../kleioApi";

const THINKING: Record<BlobThinking, string> = {
  off: "thinking off",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Very high",
  max: "Max",
  ultra: "Ultra",
};

/** "Sonnet 5.6, Medium", what to do when its model is gone, or null when the host doesn't say. */
export function modelWords(blob: Blob, list: ModelList | null): string | null {
  const model = list?.models.find((m) => m.id === (blob.model ?? list.defaultBlobModel));
  if (list && list.models.length > 0 && !model) return "Choose a model";
  const name = blob.model ? model?.label : "Kleio picks";
  if (!name) return null;
  const level = blob.thinking && model?.thinking?.includes(blob.thinking) ? blob.thinking : null;
  return level ? `${name}, ${THINKING[level]}` : name;
}

export function TalkModel({
  blob,
  onEdit,
}: {
  blob: Blob;
  /** Opens the specialist's form. Without it, the model is only named. */
  onEdit?: () => void;
}): React.ReactElement | null {
  const [list, setList] = useState<ModelList | null>(null);
  useEffect(() => {
    let live = true;
    listModels().then(
      (l) => live && setList(l),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  const words = modelWords(blob, list);
  if (!words) return null;
  if (!onEdit)
    return (
      <span className="rf-talk-model" title={words}>
        <span>{words}</span>
      </span>
    );
  return (
    <button
      type="button"
      className="rf-text rf-talk-model"
      title={words}
      aria-label={words === "Choose a model" ? words : `Model: ${words}. Change it`}
      onClick={onEdit}
    >
      <span>{words}</span>
    </button>
  );
}
