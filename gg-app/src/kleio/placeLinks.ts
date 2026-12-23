// A reply can offer a part of Kleio as a button: `[Make the video](#kleio-motion "the request")`.
// The General chat's prompt says how (chat-agents/kleio-guide.ts in the sidecar).

const LINK_PLACES = ["code", "motion", "goals", "specialists", "voice", "apps"] as const;
export type LinkPlace = (typeof LINK_PLACES)[number];

export const PLACE_NAMES: Record<LinkPlace, string> = {
  code: "Code",
  motion: "Motion",
  goals: "Goals",
  specialists: "Specialists",
  voice: "Voice agent",
  apps: "Apps",
};

/** As much as a new goal's form takes (GoalForm.tsx). */
export const REQUEST_MAX = 2000;

export function linkedPlace(href: string | undefined): LinkPlace | null {
  return LINK_PLACES.find((place) => href === `#kleio-${place}`) ?? null;
}
