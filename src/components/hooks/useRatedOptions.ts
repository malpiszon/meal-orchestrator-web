import { useEffect, useState } from "react";

// Islands don't share React state: a saved rating is announced on `window` so the not-ordered menu of the meal's
// day knows, without a reload, that marking it would delete a rating.
const RATED_EVENT = "mo:meal-rated";

interface RatedDetail {
  optionId: string;
  rated: boolean;
}

// Ratings announced on this page so far. Islands share this module, so a menu that hydrates after a rating (e.g.
// `client:visible` with its day header off-screen) still starts from it rather than the server's stale list.
const announced = new Map<string, boolean>();

/** Announces a saved rating (or its clear) of `optionId` to every island on the page. */
export function announceRating(optionId: string, rating: number | null): void {
  announced.set(optionId, rating !== null);
  window.dispatchEvent(new CustomEvent<RatedDetail>(RATED_EVENT, { detail: { optionId, rated: rating !== null } }));
}

/**
 * Which of `optionIds` are rated: starts from the server-rendered `ratedOptionIds` with the ratings announced on
 * this page before mounting laid over them, and follows the ones announced since.
 */
export function useRatedOptions(optionIds: string[], ratedOptionIds: string[]): ReadonlySet<string> {
  const [rated, setRated] = useState<ReadonlySet<string>>(() => {
    const initial = new Set(ratedOptionIds);
    for (const [optionId, isRated] of announced) {
      if (isRated) initial.add(optionId);
      else initial.delete(optionId);
    }
    return initial;
  });

  useEffect(() => {
    function onRated(event: Event): void {
      const { optionId, rated: isRated } = (event as CustomEvent<RatedDetail>).detail;
      if (!optionIds.includes(optionId)) return;
      setRated((previous) => {
        const next = new Set(previous);
        if (isRated) next.add(optionId);
        else next.delete(optionId);
        return next;
      });
    }
    window.addEventListener(RATED_EVENT, onRated);
    return () => {
      window.removeEventListener(RATED_EVENT, onRated);
    };
  }, [optionIds]);

  return rated;
}
