import { useRef, useState } from "react";
import type { MealType } from "@/types";

export const MARK_LOCKED_MESSAGE = "This day can no longer be changed.";
const SIGNED_OUT_MESSAGE = "You're signed out. Reload the page and sign in again to change your plan.";
const FAILED_MESSAGE = "Couldn't save the change. Please try again.";
// A 404: the plan or the slot is gone, e.g. MO re-delivered the week without it.
const UPDATED_MESSAGE = "This plan was updated. Reload to see the latest version.";

/** One call of `POST /api/plans/not-ordered`: a meal, or with `mealType: null` every meal of the day. */
export interface NotOrderedRequest {
  planId: string;
  date: string;
  mealType: MealType | null;
  notOrdered: boolean;
}

export type NotOrderedResult = { ok: true; notOrdered: boolean } | { ok: false; status: number };

/** POST a not-ordered mark (or its undo) and narrow the answer; a network failure counts as status 0. */
export async function postNotOrdered({
  planId,
  date,
  mealType,
  notOrdered,
}: NotOrderedRequest): Promise<NotOrderedResult> {
  try {
    const response = await fetch("/api/plans/not-ordered", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // The route reads a missing `mealType` as the whole day.
      body: JSON.stringify(mealType ? { planId, date, mealType, notOrdered } : { planId, date, notOrdered }),
    });
    if (!response.ok) {
      return { ok: false, status: response.status };
    }
    const data = (await response.json()) as { not_ordered?: unknown };
    if (typeof data.not_ordered !== "boolean") {
      return { ok: false, status: 0 };
    }
    return { ok: true, notOrdered: data.not_ordered };
  } catch {
    return { ok: false, status: 0 };
  }
}

/** The message for a failed mark: 409 `mark_locked`, 401, 404 or anything else. */
export function notOrderedErrorMessage(status: number): string {
  switch (status) {
    case 409:
      return MARK_LOCKED_MESSAGE;
    case 401:
      return SIGNED_OUT_MESSAGE;
    case 404:
      return UPDATED_MESSAGE;
    default:
      return FAILED_MESSAGE;
  }
}

/**
 * Marks or undoes marks on a server-rendered week ("This week", `/history/<id>`): on success the page reloads,
 * so the server renders the day cards again. `pending` stays true until the reload; only one request is in
 * flight at a time. A 409 means the day left the window: `locked` stays true and the control stays disabled.
 */
export function useNotOrdered() {
  const [pending, setPending] = useState(false);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // State updates land on the next render; the ref blocks a second tap in the same tick.
  const inFlight = useRef(false);

  async function submit(request: NotOrderedRequest): Promise<void> {
    if (inFlight.current || locked) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    const result = await postNotOrdered(request);
    if (result.ok) {
      window.location.reload();
      return;
    }
    if (result.status === 409) {
      setLocked(true);
    }
    setError(notOrderedErrorMessage(result.status));
    setPending(false);
    inFlight.current = false;
  }

  return { pending, locked, error, submit };
}
