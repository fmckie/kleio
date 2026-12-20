import { QuestionIcon } from "@phosphor-icons/react";
import { HomeDither } from "../HomeDither";
import { KLEIO_BACKGROUND, KLEIO_WAVES } from "./kleioWaves";

export function FirstRunBackdrop({ paused = false }: { paused?: boolean }) {
  return (
    <HomeDither
      className="fr-waves"
      waveColor={KLEIO_WAVES}
      backgroundColor={KLEIO_BACKGROUND}
      paused={paused}
    />
  );
}

export function HelpButton({ onClick }: { onClick: () => void }) {
  return (
    <button className="fr-steel fr-help" type="button" aria-label="Setup help" onClick={onClick}>
      <QuestionIcon size={19} aria-hidden="true" />
    </button>
  );
}
