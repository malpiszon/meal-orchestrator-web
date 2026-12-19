import type { APIRoute } from "astro";
import { z } from "zod";
import { json, readJsonRequest } from "@/lib/json-request";
import { reportHandledError } from "@/lib/report-handled-error";
import { PlanMarkError, setNotOrdered } from "@/lib/services/plans";
import { MEAL_TYPES } from "@/types";

export const prerender = false;

// set_not_ordered checks the plan's real owner, that it offers the slot, and the cut-off. `notOrdered` is
// required: a null mark raises 22004 in SQL. Without `mealType` the call applies to every slot of the day.
const notOrderedSchema = z.object({
  planId: z.uuid(),
  date: z.iso.date(),
  mealType: z.enum(MEAL_TYPES).optional(),
  notOrdered: z.boolean(),
});

const STATUS_BY_KIND = { not_found: 404, mark_locked: 409, failed: 500 } as const;
const ERROR_BY_KIND = { not_found: "not_found", mark_locked: "mark_locked", failed: "save_failed" } as const;

/**
 * Mark a meal, or with no `mealType` a whole day, of a plan as not ordered, or undo the mark (cookie
 * session). Not a plan save (`handlePlanSave`): a mark doesn't change `saved_at`. Answers 200
 * `{ not_ordered, slots }`, where `slots` is the number of slots the call applied to. Errors: 400
 * `invalid_request`, 401 `unauthorized`, 404 `not_found`, 409 `mark_locked`, 413 `payload_too_large`
 * (over 4 KiB), 503 `not_configured`, 500 `save_failed`.
 */
export const POST: APIRoute = async (context) => {
  // 1-3. Configuration, authentication, body (see `readJsonRequest`).
  const request = await readJsonRequest(context, notOrderedSchema);
  if (!request.ok) {
    return request.response;
  }
  const {
    supabase,
    input: { planId, date, mealType, notOrdered },
  } = request;

  // 4. Write. The database function checks the real owner, the slot and the cut-off.
  try {
    const slots = await setNotOrdered(supabase, { planId, date, mealType: mealType ?? null, notOrdered });
    return json({ not_ordered: notOrdered, slots }, 200);
  } catch (error) {
    const kind = error instanceof PlanMarkError ? error.kind : "failed";
    if (kind === "failed") {
      reportHandledError("plan_mark.write", error);
    }
    return json({ error: ERROR_BY_KIND[kind] }, STATUS_BY_KIND[kind]);
  }
};
