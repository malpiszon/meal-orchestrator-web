import { addDays } from "@/lib/plans";
import type { PlanDay, PlanMealOption } from "@/types";

/**
 * Pure rating helpers shared by the rating island and the server. No `astro:env` import, so Vitest can
 * load this module.
 */

/** A rating on the five-step scale, 1 (Never again) to 5 (Chef's kiss), as `meal_ratings.rating` stores it. */
export type RatingValue = 1 | 2 | 3 | 4 | 5;

/** One step of the rating scale: its stored value, its face and its label. */
export interface RatingFace {
  value: RatingValue;
  emoji: string;
  label: string;
}

/** The rating scale, worst first. */
export const RATING_FACES: readonly RatingFace[] = [
  { value: 1, emoji: "🤢", label: "Never again" },
  { value: 2, emoji: "😕", label: "Meh" },
  { value: 3, emoji: "😐", label: "Fine" },
  { value: 4, emoji: "🙂", label: "Tasty" },
  { value: 5, emoji: "😋", label: "Chef's kiss" },
];

/** The face of a stored rating, e.g. `5` → 😋 Chef's kiss; `undefined` for a value off the scale. */
export function ratingFace(value: number): RatingFace | undefined {
  return RATING_FACES.find((face) => face.value === value);
}

/** The mark of a chosen meal the user didn't have, as `POST /api/ratings` takes and returns it. Not a rating. */
export const NOT_EATEN = "not_eaten";

/** The label of the `NOT_EATEN` mark. */
export const NOT_EATEN_LABEL = "Didn't eat";

/** What the user recorded for a meal: a rating or the `NOT_EATEN` mark, never both. */
export type StoredRating = RatingValue | typeof NOT_EATEN;

/** What the user recorded for `option`, read from its `meal_ratings` row; `null` when there is none. */
export function storedRating({ meal_ratings: row }: Pick<PlanMealOption, "meal_ratings">): StoredRating | null {
  if (row === null) return null;
  if (row.not_eaten) return NOT_EATEN;
  return row.rating === null ? null : (ratingFace(row.rating)?.value ?? null);
}

/**
 * Whether a chosen meal on `mealDate` can be rated on `today` (both `YYYY-MM-DD`, `today` from
 * `todayInWarsaw`): `today - 7 <= mealDate <= today`, both ends inclusive, as `public.rate_meal` checks.
 */
export function isRateable(mealDate: string, today: string): boolean {
  // `YYYY-MM-DD` strings compare chronologically.
  return addDays(today, -7) <= mealDate && mealDate <= today;
}

/**
 * Whether a slot on `mealDate` can be marked or unmarked not ordered on `today` (both `YYYY-MM-DD`, `today`
 * from `todayInWarsaw`): `mealDate >= today - 7`, the start of the rating window; future days always can, as
 * `public.set_not_ordered` checks.
 */
export function isMarkable(mealDate: string, today: string): boolean {
  // `YYYY-MM-DD` strings compare chronologically.
  return addDays(today, -7) <= mealDate;
}

/**
 * Whether `day` is settled: every slot is marked not ordered, unknown (nothing left to rate) or its chosen meal
 * has a stored rating (any value, 1 included) or is marked "Didn't eat". Ratings and marks on options that aren't
 * chosen don't count; a day with no slots is not fully rated.
 */
export function isDayFullyRated(day: PlanDay): boolean {
  return (
    day.slots.length > 0 &&
    day.slots.every((slot) => slot.notOrdered || slot.unknown || slot.chosen.meal_ratings != null)
  );
}

/**
 * Whether `day` collapses as "Not recorded": every slot is unknown or marked not ordered, and at least one is
 * unknown. Check `isDayNotOrdered` first; a day with no slots is not.
 */
export function isDayNotRecorded(day: PlanDay): boolean {
  return day.slots.some((slot) => slot.unknown) && day.slots.every((slot) => slot.unknown || slot.notOrdered);
}

/**
 * Whether `day` collapses as "Not eaten": every slot's chosen meal is marked "Didn't eat" or the slot is marked
 * not ordered, and at least one is not eaten. A day with no slots is not.
 */
export function isDayNotEaten(day: PlanDay): boolean {
  const notEaten = (slot: PlanDay["slots"][number]) => !slot.notOrdered && storedRating(slot.chosen) === NOT_EATEN;
  return day.slots.some(notEaten) && day.slots.every((slot) => slot.notOrdered || notEaten(slot));
}

/** Whether every slot of `day` is marked not ordered; a day with no slots is not. */
export function isDayNotOrdered(day: PlanDay): boolean {
  return day.slots.length > 0 && day.slots.every((slot) => slot.notOrdered);
}
