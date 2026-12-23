import { hostAway } from "../../connectionDiagnosis";
import { useHostReach, useHostReachWords } from "../../hostReach";

const SILENT = {
  label: "Your host isn't answering",
  detail: "Your host isn't answering. Open Devices to see why.",
};

/** What to say while the host is silent. Paired by address, nothing says why, only that it is. */
export function useHostAway(): { label: string; detail: string } | null {
  const reach = useHostReach();
  const words = useHostReachWords();
  return words || reach !== "disconnected" ? hostAway(words) : SILENT;
}
