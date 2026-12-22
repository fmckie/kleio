// The welcomes load the first time one is owed, keeping their art out of the app's first load.
import { lazy, Suspense } from "react";
import type { WelcomeProps } from "./Welcome";

const Loaded = lazy(() => import("./Welcome").then((m) => ({ default: m.Welcome })));

export function Welcome(props: WelcomeProps): React.ReactElement {
  return (
    <Suspense fallback={null}>
      <Loaded {...props} />
    </Suspense>
  );
}
