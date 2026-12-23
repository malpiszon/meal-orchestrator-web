// Didn't-eat mark (didnt-eat-mark): on "This week" the "Didn't eat" button replaces a meal's rating, a day whose
// meals are all marked collapses as "Not eaten", a face replaces the mark inside the reopened day ("All rated"),
// and marking a not-eaten meal as not ordered asks nothing, as no rating is deleted. One new user per run, as in
// rated-days.spec.ts, so an earlier run's marks can't leave Monday collapsed. The rules behind the mark (rateable
// window, recency, defaults) are pgTAP and smoke territory; which days read "Not eaten" is unit-tested.
import { randomUUID } from "node:crypto";
import { test, expect, type Locator } from "@playwright/test";
import { todayInWarsaw } from "@/lib/plans";
import { signIn } from "./support/auth";
import { deliverWeek, thisMonday } from "./support/deliveries";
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

/** The "How was it?" group of a slot's chosen meal; its name stays the same while "Didn't eat" is pressed. */
const ratingGroup = (slot: Locator): Locator => slot.getByRole("group", { name: /How was it\?/ });

/** A choice of a slot's rating group: a face's label or "Didn't eat". */
const choice = (slot: Locator, label: string): Locator =>
  ratingGroup(slot).getByRole("button", { name: label, exact: true });

/**
 * Waits until the nearest island holding `control` has hydrated (Astro removes the island's `ssr` attribute then):
 * islands inside a closed day hydrate only once it opens, and a tap before that is lost.
 */
async function waitForHydration(control: Locator): Promise<void> {
  await expect(control.locator("xpath=ancestor::astro-island[1]")).not.toHaveAttribute("ssr");
}

/** Taps a choice once its island has hydrated, waits for the save to answer and expects the choice pressed. */
async function tap(slot: Locator, label: string): Promise<void> {
  const button = choice(slot, label);
  await waitForHydration(button);
  await button.click();
  await expect(button).toHaveAttribute("aria-disabled", "false");
  await expect(button).toHaveAttribute("aria-pressed", "true");
}

test("a meal is marked not eaten, its day collapses as Not eaten, and a face replaces the mark (didnt-eat-mark)", async ({
  page,
  request,
}) => {
  // A delivery, a sign-in and five page loads on a cold preview.
  test.slow();
  const email = `e2e-not-eaten-${randomUUID()}@example.com`;
  const password = `e2e-${randomUUID()}`;
  // Fixed for the run: this week's Monday is always inside the rating window.
  const today = todayInWarsaw(new Date());

  await test.step("MO delivers this week and the user signs in", async () => {
    await deliverWeek(request, { email, weekStart: thisMonday(today) });
    // Saved before it started, so its meals can be rated and marked (a never-saved week is unknown-week.spec.ts).
    await saveWeek(email, thisMonday(today));
    await ensureUserWithPassword(email, password);
    await signIn(page, email, password);
  });

  const monday = dayCard(page.getByRole("tabpanel", { name: "This week" }), "Monday");
  // The collapsed day's own disclosure, a direct child of the card (each meal's "Other options" is a nested one).
  const disclosure = monday.locator(":scope > details");
  const summary = disclosure.locator(":scope > summary");
  const slots = monday.locator("[data-meal-slot]");
  const [first, second] = [slots.nth(0), slots.nth(1)];

  await test.step("Didn't eat replaces the first meal's rating and changes the prompt", async () => {
    await openTab(page, "This week");
    await expect(slots).toHaveCount(2);
    await tap(first, "Tasty");
    await expect(first.getByText("How was it?", { exact: true })).toBeVisible();

    await tap(first, "Didn't eat");
    await expect(ratingGroup(first).getByRole("button", { pressed: true })).toHaveCount(1);
    await expect(first.getByText("Didn't eat", { exact: true })).toBeVisible();
    await expect(first.getByText("How was it?", { exact: true })).toHaveCount(0);
  });

  await test.step("with both meals marked, Monday is one closed Not eaten line after a reload", async () => {
    await tap(second, "Didn't eat");
    await page.reload();
    await openTab(page, "This week");
    await expect(summary.getByText("Not eaten", { exact: true })).toBeVisible();
    await expect(summary.getByText("All rated")).toHaveCount(0);
    await expect(disclosure).not.toHaveAttribute("open");
  });

  await test.step("a face replaces the mark in the reopened day, which then reads All rated", async () => {
    await summary.click();
    await expect(choice(first, "Didn't eat")).toHaveAttribute("aria-pressed", "true");
    await tap(first, "Fine");
    await expect(choice(first, "Didn't eat")).toHaveAttribute("aria-pressed", "false");

    await page.reload();
    await openTab(page, "This week");
    await expect(summary.getByText("All rated")).toBeVisible();
    await expect(summary.getByText("Not eaten", { exact: true })).toHaveCount(0);
  });

  await test.step("marking the not-eaten meal as not ordered asks nothing", async () => {
    await summary.click();
    await expect(choice(second, "Didn't eat")).toHaveAttribute("aria-pressed", "true");
    const mealType = ((await second.getByRole("heading", { level: 4 }).textContent()) ?? "").trim();
    const menuButton = monday.getByRole("button", { name: /^More actions:/ });
    await waitForHydration(menuButton);
    await menuButton.click();
    // The mark saves and reloads the page right away; a confirmation dialog would hold it back.
    const reloaded = page.waitForEvent("load");
    await page.getByRole("menuitem", { name: `${mealType} not ordered`, exact: true }).click();
    await reloaded;

    // The other meal is rated, so Monday is still collapsed.
    await openTab(page, "This week");
    await summary.click();
    await expect(second.getByText("Not ordered", { exact: true })).toBeVisible();
    await expect(ratingGroup(second)).toHaveCount(0);
    await expect(choice(first, "Fine")).toHaveAttribute("aria-pressed", "true");
  });

  await test.step("a rating replaced by Didn't eat on the same page isn't asked about either", async () => {
    // The page was rendered with this meal rated: the menu has to follow the mark without a reload.
    await tap(first, "Didn't eat");
    const mealType = ((await first.getByRole("heading", { level: 4 }).textContent()) ?? "").trim();
    const menuButton = monday.getByRole("button", { name: /^More actions:/ });
    await waitForHydration(menuButton);
    await menuButton.click();
    const reloaded = page.waitForEvent("load");
    await page.getByRole("menuitem", { name: `${mealType} not ordered`, exact: true }).click();
    await reloaded;

    // Both meals are marked now, so Monday is one compact line.
    await openTab(page, "This week");
    await expect(monday.getByText("Not ordered", { exact: true })).toHaveCount(1);
    await expect(slots).toHaveCount(0);
  });
});
