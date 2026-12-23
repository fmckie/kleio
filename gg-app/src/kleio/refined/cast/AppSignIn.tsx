// Signing in to one app a specialist is waiting for: how it stands, and the one button for it.

import { connectionState } from "../../connectionState";
import { useConnectedApps, type ConnectedApps } from "../../useConnectedApps";
import "./app-sign-in.css";

interface Step {
  words: string;
  /** It is on you, or it went wrong. */
  you?: boolean;
  failed?: boolean;
  press?: { label: string; quiet?: boolean; act?: () => void };
}

function stepOf(apps: ConnectedApps, slug: string, name: string, admin: boolean): Step {
  const waitingFor = { words: `Waiting for ${name}`, you: true };
  const signIn = (): void => void apps.connect(slug);
  if (apps.configured === null)
    return apps.listFailed
      ? {
          words: `Couldn’t check if ${name} is connected.`,
          failed: true,
          press: { label: "Try again", quiet: true, act: () => void apps.refresh() },
        }
      : waitingFor;
  if (!apps.configured)
    return {
      words: admin
        ? `${name} needs a Composio key first. Add one on the Apps page.`
        : `${name} needs a Composio key first. Only an admin device can add one.`,
      you: true,
    };
  const states = apps.connections
    .filter((c) => c.toolkit.toLowerCase() === slug.toLowerCase())
    .map((c) => connectionState(c.status));
  if (states.includes("connected")) return { words: `${name} is connected` };
  if (apps.noSignIn.has(slug)) return { words: `${name} is ready. It needs no sign-in.` };
  if (apps.pending !== null)
    return { words: "Opening your browser", press: { label: "Opening…", quiet: true } };
  // The host's own word for a device that may not do this.
  if (apps.connectError?.text === "forbidden")
    return { words: `This device isn’t allowed to sign in to ${name}.`, failed: true };
  if (apps.connectError)
    return {
      words: apps.connectError.text,
      failed: true,
      press: { label: "Try again", quiet: true, act: signIn },
    };
  if (states.includes("pending"))
    return {
      words: `Finish signing in to ${name} in your browser`,
      you: true,
      press: { label: "Open it again", quiet: true, act: signIn },
    };
  return { ...waitingFor, press: { label: `Sign in to ${name}`, act: signIn } };
}

export function AppSignIn({
  slug,
  name,
  admin,
}: {
  /** Composio's id for the app, as the host sent it. */
  slug: string;
  name: string;
  /** This device may add the Composio key. */
  admin: boolean;
}): React.ReactElement {
  const { words, you, failed, press } = stepOf(useConnectedApps(), slug, name, admin);
  return (
    <div className="rf-signin">
      <p className={you || failed ? "is-you" : undefined} role={failed ? "alert" : "status"}>
        {words}
      </p>
      {press && (
        <button
          type="button"
          className={press.quiet ? "rf-quiet" : "rf-go"}
          disabled={!press.act}
          onClick={press.act}
        >
          {press.label}
        </button>
      )}
    </div>
  );
}
