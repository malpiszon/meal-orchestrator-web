import { useEffect, useState } from "react";

// Islands don't share React state: a saved rating is announced on `window` so the not-ordered menu of the meal's
// day knows, without a reload, that marking it would delete a rating.
const RATED_EVENT = "mo:meal-rated";

interface RatedDetail {
  optionId: string;
  rated: boolean;
}

/** Announces a saved rating (or its clear) of `optionId` to every island on the page. */
export function announceRating(optionId: string, rating: number | null): void {
  window.dispatchEvent(new CustomEvent<RatedDetail>(RATED_EVENT, { detail: { optionId, rated: rating !== null } }));
}

/**
 * Which of `optionIds` are rated: starts from the server-rendered `ratedOptionIds` and follows the ratings saved
 * on this page since.
 */
export function useRatedOptions(optionIds: string[], ratedOptionIds: string[]): ReadonlySet<string> {
  const [rated, setRated] = useState<ReadonlySet<string>>(() => new Set(ratedOptionIds));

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
