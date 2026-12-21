// S-02 (unknown-unsaved-plans): a week MO delivers after it started and the user never saved is unknown. On
// "This week" it says "Not saved: suggested picks", each day is one closed "Not recorded" line, and opened, each
// meal is its suggested pick, dimmed, with "Suggested, not recorded" and no faces. A meal of it can still be
// marked not ordered (no confirmation: nothing is rated) and undone, which brings the suggested pick back. One new
// user per run, as in rated-days.spec.ts. The rules behind it (rate_meal refusing, which days collapse) are pgTAP,
// smoke and unit-test territory.
import { randomUUID } from "node:crypto";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { todayInWarsaw } from "@/lib/plans";
import { signIn } from "./support/auth";
import { deliverWeek, nextMonday, thisMonday } from "./support/deliveries";
import { openTab } from "./support/tabs";
import { ensureUserWithPassword } from "./support/users";

// A new user: start without the stored session of auth.setup.ts.
test.use({ storageState: { cookies: [], origins: [] } });

const SUGGESTED = "Suggested, not recorded";

/** The day card headed by `weekday` (e.g. "Monday") inside a week's tab panel. */
function dayCard(panel: Locator, weekday: string): Locator {
  return panel
    .locator('[data-slot="card"]')
    .filter({ has: panel.page().getByRole("heading", { name: new RegExp(`^${weekday}\\b`) }) });
}

/** The meal slot of `day` headed by its meal type label, e.g. "Breakfast". */
function mealSlot(day: Locator, mealType: string): Locator {
  return day
    .locator("[data-meal-slot]")
    .filter({ has: day.page().getByRole("heading", { name: mealType, exact: true }) });
}

/** The "How was it?" groups (rating faces) inside `scope`. */
const ratingGroups = (scope: Locator): Locator => scope.getByRole("group", { name: /How was it\?/ });

/** Waits until the island holding `control` has hydrated (Astro removes the island's `ssr` attribute then). */
async function waitForHydration(page: Page, control: Locator): Promise<void> {
  // The nearest island: the outer PlanTabs island would match too, as `control` is chained from its tab panel.
  await expect(control.locator("xpath=ancestor::astro-island[1]")).not.toHaveAttribute("ssr");
}

/** Opens the "…" menu of `day` once its island has hydrated and picks `item` (e.g. "Lunch not ordered"). */
async function pick(page: Page, day: Locator, item: string): Promise<void> {
  const trigger = day.getByRole("button", { name: /^More actions:/ });
  await waitForHydration(page, trigger);
  await trigger.click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

/**
 * Runs `action` and waits for the page reload a saved mark triggers. The reload must stay on "This week" (kept
 * in the URL as `?tab=current`), although an unsaved next week makes "Next week" the default tab.
 */
async function andReload(page: Page, action: () => Promise<void>): Promise<void> {
  // Listen before the action: the reload follows the save's answer.
  const reloaded = page.waitForEvent("load");
  await action();
  await reloaded;
  await expect(page).toHaveURL(/[?&]tab=current\b/);
  await expect(page.getByRole("tab", { name: "This week" })).toHaveAttribute("aria-selected", "true");
}

test("a never-saved started week shows suggested picks without faces, and a meal of it is marked not ordered and undone (unknown-unsaved-plans)", async ({
  page,
  request,
}) => {
  // Two deliveries, a sign-in and two reloads on a cold preview.
  test.slow();
  const email = `e2e-unknown-week-${randomUUID()}@example.com`;
  const password = `e2e-${randomUUID()}`;
  // Fixed for the run: this week's Monday has always started and is always markable.
  const today = todayInWarsaw(new Date());

  await test.step("MO delivers this week late and next week, and the user signs in", async () => {
    // This week is never saved. Next week stays unsaved too, so the dashboard opens on it and the reloads below
    // must come back to This week.
    await deliverWeek(request, { email, weekStart: thisMonday(today) });
    await deliverWeek(request, { email, weekStart: nextMonday(today) });
    await ensureUserWithPassword(email, password);
    await signIn(page, email, password);
    await expect(page.getByRole("tab", { name: "Next week" })).toHaveAttribute("aria-selected", "true");
  });

  const thisWeek = page.getByRole("tabpanel", { name: "This week" });
  const monday = dayCard(thisWeek, "Monday");
  // The collapsed day's own disclosure, a direct child of the card (each meal's "Other options" is a nested one).
  const mondayDisclosure = monday.locator(":scope > details");
  const mondaySummary = mondayDisclosure.locator(":scope > summary");
  const slotHeadings = monday.getByRole("heading", { level: 4 });
  let firstType = "";
  let firstDish = "";

  /** Opens Monday's closed "Not recorded" line. */
  async function openMonday(): Promise<void> {
    await expect(mondaySummary.getByText("Not recorded", { exact: true })).toBeVisible();
    await expect(mondayDisclosure).not.toHaveAttribute("open");
    await mondaySummary.click();
    await expect(mondayDisclosure).toHaveAttribute("open");
  }

  await test.step("This week is not saved, and Monday is one closed Not recorded line", async () => {
    await openTab(page, "This week");
    await expect(page).toHaveURL(/[?&]tab=current\b/);
    await expect(thisWeek.getByText("Not saved: suggested picks")).toBeVisible();
    await expect(thisWeek.getByText("All rated")).toHaveCount(0);
    await expect(monday.getByRole("heading", { name: /^Monday\b/ })).toBeVisible();
    await expect(mondaySummary.getByText("Not recorded", { exact: true })).toBeVisible();
    await expect(mondayDisclosure).not.toHaveAttribute("open");
  });

  await test.step("opened, each of Monday's meals is its suggested pick, dimmed, with no faces", async () => {
    await mondaySummary.click();
    await expect(mondayDisclosure).toHaveAttribute("open");
    await expect(slotHeadings).toHaveCount(2);
    [firstType] = (await slotHeadings.allTextContents()).map((text) => text.trim());
    await expect(monday.getByText(SUGGESTED, { exact: true })).toHaveCount(2);
    const dish = mealSlot(monday, firstType).locator("[data-option-id] p").first();
    firstDish = ((await dish.textContent()) ?? "").trim();
    expect(firstDish).not.toBe("");
    // Dimmed: the meal name takes the muted text colour.
    await expect(dish).toHaveClass(/\btext-muted-foreground\b/);
    await expect(ratingGroups(thisWeek)).toHaveCount(0);
  });

  await test.step("marking Monday's first meal asks nothing, and the day stays Not recorded", async () => {
    // Nothing is rated, so no confirmation: the pick saves and reloads at once.
    await andReload(page, () => pick(page, monday, `${firstType} not ordered`));
    await openMonday();
    const slot = mealSlot(monday, firstType);
    await expect(slot.getByText("Not ordered", { exact: true })).toBeVisible();
    await expect(slot.getByRole("button", { name: /^Undo/ })).toBeVisible();
    await expect(slot.getByText(firstDish, { exact: true })).toHaveCount(0);
    // The other meal is still the suggested pick.
    await expect(monday.getByText(SUGGESTED, { exact: true })).toHaveCount(1);
    await expect(ratingGroups(monday)).toHaveCount(0);
  });

  await test.step("undo brings the suggested pick back, still without faces", async () => {
    const undo = mealSlot(monday, firstType).getByRole("button", { name: /^Undo/ });
    await waitForHydration(page, undo);
    await andReload(page, () => undo.click());
    await openMonday();
    const slot = mealSlot(monday, firstType);
    await expect(slot.locator("[data-option-id]").getByText(firstDish, { exact: true })).toBeVisible();
    await expect(slot.getByText(SUGGESTED, { exact: true })).toBeVisible();
    await expect(monday.getByText(SUGGESTED, { exact: true })).toHaveCount(2);
    await expect(ratingGroups(thisWeek)).toHaveCount(0);
  });
});
