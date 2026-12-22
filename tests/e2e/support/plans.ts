// Plan state for e2e, written through PostgREST with the service-role key (past RLS).
import { expect } from "@playwright/test";
import { findUser } from "./users";

/**
 * Saves the plan of `email` for the week starting on `weekStart` (a Monday, `YYYY-MM-DD`), as if the user had
 * kept its picks the evening before the week started. A started week can't be saved in the app, and one never
 * saved is unknown: its meals can't be rated. Call it after delivering the week.
 */
export async function saveWeek(email: string, weekStart: string): Promise<void> {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to save e2e weeks");
  const user = await findUser(email);
  if (!user) throw new Error(`No auth user for ${email}; deliver a week first`);

  const savedAt = new Date(Date.parse(`${weekStart}T00:00:00Z`) - 6 * 3_600_000).toISOString();
  const query = new URLSearchParams({ user_id: `eq.${user.id}`, week_start: `eq.${weekStart}` });
  const response = await fetch(`${url}/rest/v1/weekly_plans?${query.toString()}`, {
    method: "PATCH",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: JSON.stringify({ saved_at: savedAt }),
  });
  const body = await response.text();
  expect(response.ok, `Saving the week of ${weekStart} answered ${response.status}: ${body}`).toBe(true);
  expect((JSON.parse(body) as unknown[]).length, `plans saved for ${weekStart}`).toBe(1);
}
