// Same shape as LazyRemoteHostModal: the picker (and @tauri-apps/plugin-process
// behind its Open Kleio button) stays out of the initial chunk. Only a Mac
// that isn't paired shows it.
import { lazy, Suspense, type ComponentProps, type ReactNode } from "react";

const Content = lazy(() =>
  import("./WhereKleioLives").then((m) => ({ default: m.WhereKleioLives })),
);

export function WhereKleioLives({
  ready,
  ...props
}: ComponentProps<typeof Content> & { ready?: ReactNode }): React.ReactElement {
  return (
    <Suspense fallback={null}>
      <Content {...props} />
      {ready}
    </Suspense>
  );
}
