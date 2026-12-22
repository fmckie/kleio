// The welcomes load the first time one is owed, keeping their art out of the app's first load.
import { lazy, Suspense, useState } from "react";
import type { WelcomeProps } from "./Welcome";

type Shown = (props: WelcomeProps) => React.ReactElement;

let ready: Shown | null = null;
/** Has it here beforehand, so a plate can travel straight into it. */
export const loadWelcome = async (): Promise<Shown> =>
  (ready ??= (await import("./Welcome")).Welcome);
const Loaded = lazy(async () => ({ default: await loadWelcome() }));

export function Welcome(props: WelcomeProps): React.ReactElement {
  // Chosen once: changing over later would start it again.
  const [Now] = useState(() => ready);
  if (Now) return <Now {...props} />;
  return (
    <Suspense fallback={null}>
      <Loaded {...props} />
    </Suspense>
  );
}
