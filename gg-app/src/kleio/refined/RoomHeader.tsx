// The head of a section's page: the way back, the section's own pixel scene, and
// its plate, which opens the introduction again.

import { lazy, Suspense } from "react";
import { ArrowLeftIcon } from "@phosphor-icons/react";
import { KleioPlate } from "../KleioPlate";
import type { WelcomeSection } from "../welcomeSeen";
import "./refined.css";

const Scene = lazy(() => import("../welcome/Scene").then((m) => ({ default: m.Scene })));

export function BackButton({
  to = "Home",
  onClick,
}: {
  to?: string;
  onClick: () => void;
}): React.ReactElement {
  return (
    <button type="button" className="rf-back" aria-label={`Back to ${to}`} onClick={onClick}>
      <ArrowLeftIcon size={18} aria-hidden="true" />
      <span>{to}</span>
    </button>
  );
}

export function RoomHeader({
  section,
  name,
  backTo,
  onBack,
  onAbout,
  children,
}: {
  section: WelcomeSection;
  name: string;
  backTo?: string;
  onBack: () => void;
  /** Shows the section's introduction again. */
  onAbout: () => void;
  /** Controls at the top right. */
  children?: React.ReactNode;
}): React.ReactElement {
  return (
    <>
      {/* Its own row, so it stays when the scene has scrolled away. */}
      <div className="rf-bar" data-tauri-drag-region>
        <BackButton to={backTo} onClick={onBack} />
        {children && <div className="rf-band-end">{children}</div>}
      </div>
      <header className="rf-band" data-tauri-drag-region>
        <Suspense fallback={<div className="rf-band-scene" />}>
          <Scene section={section} className="rf-band-scene" scale={1.5} restAfter={8} />
        </Suspense>
        <h1 className="rf-sr">{name}</h1>
        <KleioPlate
          className="rf-band-plate"
          label={name}
          aria-label={`${name}: about this section`}
          title={`About ${name}`}
          onClick={onAbout}
        />
      </header>
    </>
  );
}
