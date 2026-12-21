import { useMemo, useSyncExternalStore } from "react";

// Islands don't share React state: a saved rating is announced on `window` so the not-ordered menu of the meal's
// day knows, without a reload, that marking it would delete a rating.
const RATED_EVENT = "mo:meal-rated";

// Ratings announced on this page so far. Islands share this module, so a menu that hydrates after a rating (e.g.
// `client:visible` with its day header off-screen) still starts from it rather than the server's stale list.
const announced = new Map<string, boolean>();
// Bumped on every announcement: the snapshot `useSyncExternalStore` compares, which also catches an announcement
// made between an island's first render and its subscription.
let version = 0;

/** Announces to every island on the page whether `optionId` counts as rated (or may be, while unknown). */
export function announceRating(optionId: string, isRated: boolean): void {
  announced.set(optionId, isRated);
  version += 1;
  window.dispatchEvent(new Event(RATED_EVENT));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(RATED_EVENT, onChange);
  return () => {
    window.removeEventListener(RATED_EVENT, onChange);
  };
}

const getVersion = (): number => version;
const getServerVersion = (): number => 0;

/**
 * Which of `optionIds` are rated: the server-rendered `ratedOptionIds` with the ratings announced on this page laid
 * over them, following every later announcement.
 */
export function useRatedOptions(optionIds: string[], ratedOptionIds: string[]): ReadonlySet<string> {
  const current = useSyncExternalStore(subscribe, getVersion, getServerVersion);
  return useMemo(() => {
    const rated = new Set(ratedOptionIds);
    if (current === 0) return rated;
    for (const [optionId, isRated] of announced) {
      if (!optionIds.includes(optionId)) continue;
      if (isRated) rated.add(optionId);
      else rated.delete(optionId);
    }
    return rated;
  }, [current, optionIds, ratedOptionIds]);
}
