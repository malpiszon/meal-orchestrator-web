import { useRef, useState } from "react";
import { notOrderedErrorMessage, postNotOrdered } from "@/components/hooks/useNotOrdered";
import { formatSavedAt } from "@/lib/plans";
import type { MealType } from "@/types";

/** The radio-group key of a meal slot: one per day and meal type, e.g. `2026-10-12:lunch`. */
export function slotKey(date: string, mealType: string): string {
  return `${date}:${mealType}`;
}

const LOCKED_MESSAGE = "This plan has started and can't be changed anymore. Reload to see it as this week's plan.";
const SIGNED_OUT_MESSAGE = "You're signed out. Reload the page and sign in again to save your plan.";
const FAILED_MESSAGE = "Couldn't save your plan. Please try again.";
// A 404 after a re-delivery: MO replaced the week's options, so the page's option ids no longer exist.
const UPDATED_MESSAGE = "This plan was updated. Reload to see the latest version.";

interface UsePlanChoicesOptions {
  planId: string;
  /** Slot key (`slotKey`) → the chosen option id, as rendered by the server. */
  initialChosen: Record<string, string>;
  /** `formatSavedAt` of the plan's `saved_at`, or `null` when never saved. */
  initialSavedAtLabel: string | null;
  /** Option id → last earlier planned date (`YYYY-MM-DD`). */
  initialRecency: Record<string, string>;
  /** Slot keys (`slotKey`) of the slots marked not ordered, as rendered by the server. */
  initialNotOrdered: string[];
}

type SaveResult = { ok: true; savedAt: string; recency: Record<string, string> | null } | { ok: false; status: number };

/** POST a plan write and narrow its answer; a network failure counts as status 0. */
async function postSave(path: string, body: Record<string, string>): Promise<SaveResult> {
  try {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      return { ok: false, status: response.status };
    }
    const data = (await response.json()) as { saved_at?: unknown; recency?: unknown };
    if (typeof data.saved_at !== "string") {
      return { ok: false, status: 0 };
    }
    const recency =
      data.recency !== null && typeof data.recency === "object" ? (data.recency as Record<string, string>) : null;
    return { ok: true, savedAt: data.saved_at, recency };
  } catch {
    return { ok: false, status: 0 };
  }
}

/**
 * The upcoming week's choices, saved on every change through `/api/plans/choose` and `/api/plans/confirm`,
 * and its not-ordered marks, through `/api/plans/not-ordered`. A mark updates from the 200 answer (not
 * optimistically) and never changes the "Saved" state: a mark isn't a save.
 * Choices update optimistically and revert on error. Only one request is in flight at a time (`pending`
 * disables every input), so two quick taps can't resolve out of order. A 409 means the week has started:
 * `locked` stays true and the inputs stay disabled. A 404 from a swap means MO re-delivered the week and its
 * options were re-created: the page asks for a reload but stays interactive. A confirm on such a stale page
 * isn't detected (the plan id survives a re-delivery) and saves the new delivery's choices.
 */
export function usePlanChoices({
  planId,
  initialChosen,
  initialSavedAtLabel,
  initialRecency,
  initialNotOrdered,
}: UsePlanChoicesOptions) {
  const [chosen, setChosen] = useState(initialChosen);
  const [notOrdered, setNotOrdered] = useState<ReadonlySet<string>>(() => new Set(initialNotOrdered));
  const [savedAtLabel, setSavedAtLabel] = useState(initialSavedAtLabel);
  const [recency, setRecency] = useState(initialRecency);
  // What is in flight: a plan save shows "Saving…" in the status line, a mark doesn't.
  const [pending, setPending] = useState<"save" | "mark" | null>(null);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // State updates land on the next render; the ref blocks a second tap in the same tick.
  const inFlight = useRef(false);

  async function save(path: string, body: Record<string, string>, revert?: () => void): Promise<void> {
    inFlight.current = true;
    setPending("save");
    setError(null);
    const result = await postSave(path, body);
    if (result.ok) {
      setSavedAtLabel(formatSavedAt(result.savedAt));
      if (result.recency) {
        setRecency(result.recency);
      }
    } else {
      revert?.();
      if (result.status === 409) {
        setLocked(true);
        setError(LOCKED_MESSAGE);
      } else if (result.status === 404) {
        setError(UPDATED_MESSAGE);
      } else {
        setError(result.status === 401 ? SIGNED_OUT_MESSAGE : FAILED_MESSAGE);
      }
    }
    setPending(null);
    inFlight.current = false;
  }

  /**
   * Marks the slot of `date` and `mealType` not ordered (`value` true) or undoes it; with `mealType: null`
   * every slot of the day, whose keys the caller gives in `keys`.
   */
  async function markNotOrdered(
    date: string,
    mealType: MealType | null,
    keys: string[],
    value: boolean,
  ): Promise<void> {
    if (inFlight.current || locked) return;
    inFlight.current = true;
    setPending("mark");
    setError(null);
    const result = await postNotOrdered({ planId, date, mealType, notOrdered: value });
    if (result.ok) {
      setNotOrdered((current) => {
        const next = new Set(current);
        for (const key of keys) {
          if (result.notOrdered) {
            next.add(key);
          } else {
            next.delete(key);
          }
        }
        return next;
      });
    } else {
      // Unlike a swap's, a 409 here (`mark_locked`) doesn't set `locked`: that would show "the plan has started".
      // An upcoming week is always inside the mark window, so it isn't expected.
      setError(notOrderedErrorMessage(result.status));
    }
    setPending(null);
    inFlight.current = false;
  }

  function choose(key: string, optionId: string): void {
    const previous = chosen[key];
    if (inFlight.current || locked || previous === optionId) return;
    setChosen((current) => ({ ...current, [key]: optionId }));
    void save("/api/plans/choose", { planId, optionId }, () => {
      setChosen((current) => ({ ...current, [key]: previous }));
    });
  }

  function confirm(): void {
    if (inFlight.current || locked) return;
    void save("/api/plans/confirm", { planId });
  }

  return {
    chosen,
    notOrdered,
    savedAtLabel,
    recency,
    pending: pending !== null,
    saving: pending === "save",
    locked,
    error,
    choose,
    confirm,
    markNotOrdered,
  };
}
