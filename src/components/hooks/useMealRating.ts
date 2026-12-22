import { useRef, useState } from "react";
import { announceRating } from "@/components/hooks/useRatedOptions";
import { NOT_EATEN, ratingFace, type StoredRating } from "@/lib/ratings";

const CLOSED_MESSAGE = "Rating for this meal has closed.";
const SIGNED_OUT_MESSAGE = "You're signed out. Reload the page and sign in again to rate your meal.";
const FAILED_MESSAGE = "Couldn't save your rating. Please try again.";

type RateResult = { ok: true; rating: StoredRating | null } | { ok: false; status: number };

/** Whether `value` is a real rating, which marking the meal not ordered asks about: "not eaten" isn't one. */
const isRating = (value: StoredRating | null): boolean => value !== null && value !== NOT_EATEN;

/**
 * POST a rating or the "not eaten" mark (or `null` to clear either) and narrow the answer; a network failure
 * counts as status 0.
 */
async function postRating(optionId: string, rating: StoredRating | null): Promise<RateResult> {
  try {
    const response = await fetch("/api/ratings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ optionId, rating }),
    });
    if (!response.ok) {
      return { ok: false, status: response.status };
    }
    const data = (await response.json()) as { rating?: unknown };
    if (data.rating === null || data.rating === NOT_EATEN) {
      return { ok: true, rating: data.rating };
    }
    const face = typeof data.rating === "number" ? ratingFace(data.rating) : undefined;
    return face ? { ok: true, rating: face.value } : { ok: false, status: 0 };
  } catch {
    return { ok: false, status: 0 };
  }
}

/**
 * One meal's rating or "not eaten" mark, saved on every tap through `/api/ratings`. The value updates
 * optimistically and reverts on error; tapping the pressed choice clears it. Only one request is in flight at a
 * time (`pending` marks the buttons aria-disabled; the in-flight ref ignores further taps). A 409 means the rating
 * window has closed: `locked` stays true and the buttons stay disabled.
 */
export function useMealRating(optionId: string, initialRating: StoredRating | null) {
  const [rating, setRating] = useState(initialRating);
  const [pending, setPending] = useState(false);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // State updates land on the next render; the ref blocks a second tap in the same tick.
  const inFlight = useRef(false);
  // A save whose outcome is unknown may have stored a rating; it stays "maybe stored" until a save succeeds.
  const maybeStored = useRef(false);

  async function rate(value: StoredRating): Promise<void> {
    if (inFlight.current || locked) return;
    inFlight.current = true;
    const previous = rating;
    const next = previous === value ? null : value;
    setRating(next);
    setPending(true);
    setError(null);
    // While the request runs, the rating may already be stored: tell the not-ordered menu the meal counts as
    // rated if it was or will be, so a mark asks first. The answer below announces the real state.
    const mayBeRated = isRating(next) || isRating(previous);
    announceRating(optionId, mayBeRated || maybeStored.current);
    const result = await postRating(optionId, next);
    if (result.ok) {
      maybeStored.current = false;
      setRating(result.rating);
      announceRating(optionId, isRating(result.rating));
    } else {
      setRating(previous);
      // No or an unreadable answer (status 0), or a server error (5xx: the write may have committed before the
      // failure), leaves unknown whether the rating was stored. Keep the menu asking until a save succeeds.
      if ((result.status === 0 || result.status >= 500) && mayBeRated) {
        maybeStored.current = true;
      }
      announceRating(optionId, isRating(previous) || maybeStored.current);
      if (result.status === 409) {
        setLocked(true);
        setError(CLOSED_MESSAGE);
      } else {
        setError(result.status === 401 ? SIGNED_OUT_MESSAGE : FAILED_MESSAGE);
      }
    }
    setPending(false);
    inFlight.current = false;
  }

  return { rating, pending, locked, error, rate };
}
