// S-01 (no-order-day): on "This week" a rated meal is marked not ordered from its day's "…" menu after a
// confirmation, the reload stays on "This week" and shows "Not ordered" with no dish or faces, and the meal drops
// out of the menu; undo brings the faces back without the deleted rating. Marking both meals of the day one by one
// then turns the day into one compact "Not ordered" line. One new user per run, as in rated-days.spec.ts, so an
// earlier run's marks and ratings can't change the start. The rules behind it (cut-off, rating deletion, re-picks)
// are pgTAP and smoke territory; which days collapse is unit-tested.
import { randomUUID } from "node:crypto";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { todayInWarsaw } from "@/lib/plans";
import { signIn } from "./support/auth";
import { deliverWeek, nextMonday, thisMonday } from "./support/deliveries";
import { saveWeek } from "./support/plans";
import { openTab } from "./support/tabs";
import { ensureUserWithPassword } from "./support/users";

// A new user: start without the stored session of auth.setup.ts.
test.use({ storageState: { cookies: [], origins: [] } });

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

/** The "How was it?" group of a slot's chosen meal. */
const ratingGroup = (slot: Locator): Locator => slot.getByRole("group", { name: /How was it\?/ });

/** The "…" menu button of a day card. */
const menuButton = (day: Locator): Locator => day.getByRole("button", { name: /^More actions:/ });

/** Waits until the island holding `control` has hydrated (Astro removes the island's `ssr` attribute then). */
async function waitForHydration(page: Page, control: Locator): Promise<void> {
  // The nearest island: `page.locator("astro-island", { has: control })` matches only the outer PlanTabs island,
  // as `control` is chained from its tab panel.
  await expect(control.locator("xpath=ancestor::astro-island[1]")).not.toHaveAttribute("ssr");
}

/** Opens the "…" menu of `day` once its island has hydrated. */
async function openMenu(page: Page, day: Locator): Promise<void> {
  const trigger = menuButton(day);
  await waitForHydration(page, trigger);
  await trigger.click();
}

/** Opens the "…" menu of `day` and picks `item` (e.g. "Lunch not ordered"). */
async function pick(page: Page, day: Locator, item: string): Promise<void> {
  await openMenu(page, day);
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

test("a rated meal is marked not ordered after a confirmation, undone, and a fully marked day collapses (no-order-day)", async ({
  page,
  request,
}) => {
  // Two deliveries, a sign-in and four reloads on a cold preview.
  test.slow();
  const email = `e2e-not-ordered-${randomUUID()}@example.com`;
  const password = `e2e-${randomUUID()}`;
  // Fixed for the run: this week's Monday is always inside the rating window.
  const today = todayInWarsaw(new Date());

  await test.step("MO delivers this week and next week, and the user signs in", async () => {
    // Next week stays unsaved, so the dashboard opens on it: the reloads below must still come back to This week.
    await deliverWeek(request, { email, weekStart: thisMonday(today) });
    await deliverWeek(request, { email, weekStart: nextMonday(today) });
    // This week counts as saved before it started, so its meals can be rated (a never-saved one can't).
    await saveWeek(email, thisMonday(today));
    await ensureUserWithPassword(email, password);
    await signIn(page, email, password);
    await expect(page.getByRole("tab", { name: "Next week" })).toHaveAttribute("aria-selected", "true");
  });

  const thisWeek = page.getByRole("tabpanel", { name: "This week" });
  const monday = dayCard(thisWeek, "Monday");
  // The sample week's Monday has two meals; the first is rated and marked, the second marked later.
  const slotHeadings = monday.getByRole("heading", { level: 4 });
  let firstType = "";
  let secondType = "";
  let firstDish = "";

  await test.step("rate Monday's first meal", async () => {
    await openTab(page, "This week");
    await expect(page).toHaveURL(/[?&]tab=current\b/);
    await expect(slotHeadings).toHaveCount(2);
    [firstType, secondType] = (await slotHeadings.allTextContents()).map((text) => text.trim());
    const slot = mealSlot(monday, firstType);
    firstDish = ((await slot.locator("[data-option-id] p").first().textContent()) ?? "").trim();
    expect(firstDish).not.toBe("");
    const tasty = ratingGroup(slot).getByRole("button", { name: "Tasty" });
    await waitForHydration(page, tasty);
    await tasty.click();
    await expect(tasty).toHaveAttribute("aria-pressed", "true");
    await expect(tasty).toHaveAttribute("aria-disabled", "false");
  });

  // Named after the meal, so it's set once the first step has read the meal types.
  let dialog: Locator;

  await test.step("marking the rated meal asks first; cancelling changes nothing", async () => {
    dialog = page.getByRole("alertdialog", { name: `Mark ${firstType.toLowerCase()} as not ordered?` });
    // The day's menu lists the whole day, then each meal of it.
    await openMenu(page, monday);
    await expect(page.getByRole("menuitem")).toHaveText([
      "Day not ordered",
      `${firstType} not ordered`,
      `${secondType} not ordered`,
    ]);
    await page.getByRole("menuitem", { name: `${firstType} not ordered`, exact: true }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Its rating will be deleted.")).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(ratingGroup(mealSlot(monday, firstType))).toHaveCount(1);
    // Focus is back on the day's menu button, and the page still takes clicks after the menu and the dialog.
    await expect(menuButton(monday)).toBeFocused();
  });

  await test.step("confirming marks it: after the reload, still on This week, it shows Not ordered only", async () => {
    await pick(page, monday, `${firstType} not ordered`);
    await andReload(page, () => dialog.getByRole("button", { name: "Mark as not ordered" }).click());
    const slot = mealSlot(monday, firstType);
    await expect(slot.getByText("Not ordered", { exact: true })).toBeVisible();
    await expect(slot.getByRole("button", { name: /^Undo/ })).toBeVisible();
    await expect(ratingGroup(slot)).toHaveCount(0);
    // A meal not ordered shows no dish.
    await expect(slot.getByText(firstDish, { exact: true })).toHaveCount(0);
    // And drops out of the day's menu.
    await openMenu(page, monday);
    await expect(page.getByRole("menuitem")).toHaveText(["Day not ordered", `${secondType} not ordered`]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
  });

  await test.step("undo brings the dish and the faces back with no rating", async () => {
    const undo = mealSlot(monday, firstType).getByRole("button", { name: /^Undo/ });
    await waitForHydration(page, undo);
    await andReload(page, () => undo.click());
    const slot = mealSlot(monday, firstType);
    await expect(slot.locator("[data-option-id]").getByText(firstDish, { exact: true })).toBeVisible();
    const faces = ratingGroup(slot);
    await expect(faces).toHaveCount(1);
    await expect(faces.getByRole("button", { pressed: true })).toHaveCount(0);
  });

  await test.step("marking both meals of Monday one by one turns it into one compact Not ordered line", async () => {
    // Neither meal is rated now, so no confirmation.
    await andReload(page, () => pick(page, monday, `${firstType} not ordered`));
    await andReload(page, () => pick(page, monday, `${secondType} not ordered`));

    await expect(monday.getByRole("heading", { name: /^Monday\b/ })).toBeVisible();
    await expect(monday.getByText("Not ordered", { exact: true })).toHaveCount(1);
    await expect(monday.getByRole("button", { name: /^Undo/ })).toHaveCount(1);
    await expect(monday.getByRole("button", { name: /^More actions:/ })).toHaveCount(0);
    await expect(monday.getByRole("heading", { level: 4 })).toHaveCount(0);
    await expect(ratingGroup(monday)).toHaveCount(0);
  });
});
