import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { getPlanRatings, markNotEaten, rateMeal, RatingWriteError, ratingWriteErrorKind } from "@/lib/services/ratings";

describe("ratingWriteErrorKind", () => {
  it("maps rate_meal's deliberate errors", () => {
    expect(ratingWriteErrorKind({ code: "P0002", message: "not_found" })).toBe("not_found");
    expect(ratingWriteErrorKind({ code: "55000", message: "not_rateable" })).toBe("not_rateable");
  });

  it("maps anything else to failed", () => {
    expect(ratingWriteErrorKind({ code: "23514", message: "check constraint violation" })).toBe("failed");
    expect(ratingWriteErrorKind({ code: "P0002", message: "no rows" })).toBe("failed");
    expect(ratingWriteErrorKind({ message: "network" })).toBe("failed");
  });
});

describe("markNotEaten", () => {
  it("calls mark_not_eaten with the option", async () => {
    const rpc = vi.fn(() => Promise.resolve({ data: null, error: null }));

    await expect(markNotEaten({ rpc } as unknown as SupabaseClient, "option-1")).resolves.toBeUndefined();
    expect(rpc).toHaveBeenCalledExactlyOnceWith("mark_not_eaten", { p_option_id: "option-1" });
  });

  it.each([
    ["P0002", "not_found", "not_found"],
    ["55000", "not_rateable", "not_rateable"],
    ["57014", "canceling statement due to statement timeout", "failed"],
  ])("maps %s %s to %s and keeps the cause", async (code, message, kind) => {
    const error = { code, message };
    const supabase = { rpc: () => Promise.resolve({ data: null, error }) } as unknown as SupabaseClient;

    const failure = await markNotEaten(supabase, "option-1").catch((caught: unknown) => caught);

    expect(failure).toBeInstanceOf(RatingWriteError);
    expect(failure).toMatchObject({ kind, message: `mark_not_eaten failed: ${code} ${message}`, cause: error });
  });
});

describe("errors keep the Supabase error as cause", () => {
  const supabaseError = { code: "57014", message: "canceling statement due to statement timeout", hint: null };
  const supabase = {
    rpc: () => Promise.resolve({ data: null, error: supabaseError }),
  } as unknown as SupabaseClient;

  it("on a read", async () => {
    const failure = await getPlanRatings(supabase, "plan-1").catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe(
      "get_plan_ratings failed: 57014 canceling statement due to statement timeout",
    );
    expect((failure as Error).cause).toBe(supabaseError);
  });

  it("on a write", async () => {
    const failure = await rateMeal(supabase, "option-1", 4).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RatingWriteError);
    expect((failure as RatingWriteError).kind).toBe("failed");
    expect((failure as RatingWriteError).cause).toBe(supabaseError);
  });
});
