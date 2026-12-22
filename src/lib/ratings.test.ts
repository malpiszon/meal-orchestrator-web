import { describe, expect, it } from "vitest";
import {
  isDayFullyRated,
  isDayNotEaten,
  isDayNotOrdered,
  isDayNotRecorded,
  isMarkable,
  isRateable,
  NOT_EATEN,
  RATING_FACES,
  ratingFace,
  storedRating,
  type StoredRating,
} from "@/lib/ratings";
import type { MealType, PlanDay, PlanMealOption, PlanSlot } from "@/types";

describe("RATING_FACES", () => {
  it("lists the scale worst first, values 1 to 5", () => {
    expect(RATING_FACES.map((face) => [face.value, face.emoji, face.label])).toEqual([
      [1, "🤢", "Never again"],
      [2, "😕", "Meh"],
      [3, "😐", "Fine"],
      [4, "🙂", "Tasty"],
      [5, "😋", "Chef's kiss"],
    ]);
  });
});

describe("ratingFace", () => {
  it("finds the face of each value on the scale", () => {
    expect(ratingFace(1)?.label).toBe("Never again");
    expect(ratingFace(3)?.emoji).toBe("😐");
    expect(ratingFace(5)?.label).toBe("Chef's kiss");
  });

  it("returns undefined off the scale", () => {
    expect(ratingFace(0)).toBeUndefined();
    expect(ratingFace(6)).toBeUndefined();
  });
});

describe("storedRating", () => {
  it("reads a rating, the mark, and no row", () => {
    expect(storedRating({ meal_ratings: { rating: 1, not_eaten: false } })).toBe(1);
    expect(storedRating({ meal_ratings: { rating: null, not_eaten: true } })).toBe(NOT_EATEN);
    expect(storedRating({ meal_ratings: null })).toBeNull();
  });
});

describe("isRateable", () => {
  // Wednesday 2026-10-14: the window is 2026-10-07 .. 2026-10-14.
  const today = "2026-10-14";

  it("today is rateable", () => {
    expect(isRateable("2026-10-14", today)).toBe(true);
  });

  it("today - 7 is rateable", () => {
    expect(isRateable("2026-10-07", today)).toBe(true);
  });

  it("today + 1 is not rateable", () => {
    expect(isRateable("2026-10-15", today)).toBe(false);
  });

  it("today - 8 is not rateable", () => {
    expect(isRateable("2026-10-06", today)).toBe(false);
  });

  it("works across a month boundary: on 2026-11-03 the window starts 2026-10-27", () => {
    expect(isRateable("2026-10-27", "2026-11-03")).toBe(true);
    expect(isRateable("2026-10-26", "2026-11-03")).toBe(false);
    expect(isRateable("2026-11-01", "2026-11-03")).toBe(true);
  });
});

describe("isDayFullyRated", () => {
  const date = "2026-10-12";

  function option(id: string, rating: StoredRating | null, is_chosen = false): PlanMealOption {
    return {
      id,
      meal_date: date,
      meal_type: "lunch",
      variant_index: 0,
      provider_meal_id: id,
      name: id,
      composition: null,
      nutrition: null,
      score: 5,
      justifications: [],
      is_recommended: false,
      is_chosen,
      meal_ratings:
        rating === null ? null : { rating: rating === NOT_EATEN ? null : rating, not_eaten: rating === NOT_EATEN },
    };
  }

  /** A slot whose chosen option has `rating` (or the mark), plus an option that isn't chosen with `otherRating`. */
  function slot(mealType: MealType, rating: StoredRating | null, otherRating: StoredRating | null = null): PlanSlot {
    const chosen = option(`${mealType}/chosen`, rating, true);
    const other = option(`${mealType}/other`, otherRating);
    return {
      mealType,
      chosen,
      others: [other],
      options: [chosen, other],
      starredIds: [chosen.id],
      notOrdered: false,
      unknown: false,
    };
  }

  /** An unrated slot marked not ordered. */
  function marked(mealType: MealType): PlanSlot {
    return { ...slot(mealType, null), notOrdered: true };
  }

  /** An unrated slot of a never-saved started week. */
  function unknown(mealType: MealType): PlanSlot {
    return { ...slot(mealType, null), unknown: true };
  }

  function day(...slots: PlanSlot[]): PlanDay {
    return { date, slots };
  }

  it("every chosen meal rated is fully rated", () => {
    expect(isDayFullyRated(day(slot("breakfast", 5), slot("lunch", 3)))).toBe(true);
  });

  it("one chosen meal unrated is not fully rated", () => {
    expect(isDayFullyRated(day(slot("breakfast", 5), slot("lunch", null)))).toBe(false);
  });

  it("a rated option that isn't chosen doesn't count", () => {
    expect(isDayFullyRated(day(slot("breakfast", 5), slot("lunch", null, 4)))).toBe(false);
  });

  it("a day with no slots is not fully rated", () => {
    expect(isDayFullyRated(day())).toBe(false);
  });

  it("the lowest rating, 1, counts as rated", () => {
    expect(isDayFullyRated(day(slot("breakfast", 1), slot("lunch", 1)))).toBe(true);
  });

  it("a mix of rated and not-ordered slots is settled", () => {
    expect(isDayFullyRated(day(slot("breakfast", 4), marked("lunch")))).toBe(true);
  });

  it("a not-ordered slot beside an unrated, unmarked one is not settled", () => {
    expect(isDayFullyRated(day(marked("breakfast"), slot("lunch", null)))).toBe(false);
  });

  it("every slot unknown is settled", () => {
    expect(isDayFullyRated(day(unknown("breakfast"), unknown("lunch")))).toBe(true);
  });

  it("unknown and not-ordered slots together are settled", () => {
    expect(isDayFullyRated(day(unknown("breakfast"), marked("lunch")))).toBe(true);
  });

  describe("isDayNotEaten, and whether the day is settled", () => {
    it.each<[string, PlanDay, { notEaten: boolean; settled: boolean }]>([
      [
        "every meal not eaten",
        day(slot("breakfast", NOT_EATEN), slot("lunch", NOT_EATEN)),
        { notEaten: true, settled: true },
      ],
      [
        "not eaten and not ordered",
        day(slot("breakfast", NOT_EATEN), marked("lunch")),
        { notEaten: true, settled: true },
      ],
      ["not eaten and rated", day(slot("breakfast", NOT_EATEN), slot("lunch", 4)), { notEaten: false, settled: true }],
      [
        "not eaten and unrated",
        day(slot("breakfast", NOT_EATEN), slot("lunch", null)),
        { notEaten: false, settled: false },
      ],
      [
        "a mark on an option that isn't chosen",
        day(slot("breakfast", null, NOT_EATEN)),
        { notEaten: false, settled: false },
      ],
      ["every slot not ordered", day(marked("breakfast"), marked("lunch")), { notEaten: false, settled: true }],
      ["no slots", day(), { notEaten: false, settled: false }],
    ])("%s", (_name, planDay, expected) => {
      expect({ notEaten: isDayNotEaten(planDay), settled: isDayFullyRated(planDay) }).toEqual(expected);
    });
  });

  describe("isDayNotRecorded", () => {
    it("every slot unknown is not recorded", () => {
      expect(isDayNotRecorded(day(unknown("breakfast"), unknown("lunch")))).toBe(true);
    });

    it("unknown and not-ordered slots together are not recorded", () => {
      expect(isDayNotRecorded(day(unknown("breakfast"), marked("lunch")))).toBe(true);
    });

    it("every slot not ordered is not 'not recorded'", () => {
      expect(isDayNotRecorded(day(marked("breakfast"), marked("lunch")))).toBe(false);
    });

    it("a rated slot beside an unknown one is not", () => {
      expect(isDayNotRecorded(day(unknown("breakfast"), slot("lunch", 5)))).toBe(false);
    });

    it("a day with no slots is not", () => {
      expect(isDayNotRecorded(day())).toBe(false);
    });
  });

  describe("isDayNotOrdered", () => {
    it("every slot marked is a not-ordered day", () => {
      expect(isDayNotOrdered(day(marked("breakfast"), marked("lunch")))).toBe(true);
    });

    it("some slots marked is not", () => {
      expect(isDayNotOrdered(day(marked("breakfast"), slot("lunch", 5)))).toBe(false);
    });

    it("a day with no slots is not", () => {
      expect(isDayNotOrdered(day())).toBe(false);
    });
  });
});

describe("isMarkable", () => {
  // Wednesday 2026-10-14: marks are open from 2026-10-07 on.
  const today = "2026-10-14";

  it("today - 7 is markable", () => {
    expect(isMarkable("2026-10-07", today)).toBe(true);
  });

  it("today - 8 is not markable", () => {
    expect(isMarkable("2026-10-06", today)).toBe(false);
  });

  it("today and future days are markable", () => {
    expect(isMarkable("2026-10-14", today)).toBe(true);
    expect(isMarkable("2026-10-26", today)).toBe(true);
  });

  it("works across a month boundary: on 2026-11-03 marks open 2026-10-27", () => {
    expect(isMarkable("2026-10-27", "2026-11-03")).toBe(true);
    expect(isMarkable("2026-10-26", "2026-11-03")).toBe(false);
  });
});
