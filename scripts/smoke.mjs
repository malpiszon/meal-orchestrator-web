// Smoke test: proves the built app, the Cloudflare adapter and the Supabase auth and MO delivery flows still work together.
// Zero dependencies on purpose. Run against a live server:
//   BASE_URL=http://localhost:4321 MO_INGEST_TOKEN=<the server's token> node scripts/smoke.mjs
// Required: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (the smoke user is created through the Admin API).
// Optional: SUPABASE_KEY and MAILPIT_URL enable more checks (see docs/testing.md).

import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:4321";
const email = `smoke-${Date.now()}@example.com`;
const password = "Smoke-Test-Passw0rd!";
// The smoke user's password changes during the password-reset steps; they sign in with this one.
let smokePassword = password;
const jar = new Map();
// The second signed-in user's cookies (the isolation steps), so the smoke user stays signed in beside them.
const secondJar = new Map();

function cookieHeader(cookies = jar) {
  return [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

function storeCookies(response, cookies = jar) {
  for (const raw of response.headers.getSetCookie()) {
    const [pair, ...attrs] = raw.split(";");
    const [name, ...rest] = pair.split("=");
    // Supabase deletes cookies with Max-Age=0, Astro with an Expires date in the past. Max-Age wins over Expires.
    const attr = (key) =>
      attrs
        .map((a) => a.trim())
        .find((a) => a.toLowerCase().startsWith(`${key}=`))
        ?.slice(key.length + 1);
    const maxAge = attr("max-age");
    const expires = attr("expires");
    const expired =
      maxAge !== undefined ? Number(maxAge) <= 0 : expires !== undefined && Date.parse(expires) <= Date.now();
    if (expired) cookies.delete(name.trim());
    else cookies.set(name.trim(), rest.join("="));
  }
}

/** Requests `path` from the server under test with the cookies in `cookies` (the smoke user's by default). */
async function request(path, { method = "GET", form, json, raw, headers = {}, cookies = jar } = {}) {
  const response = await fetch(BASE_URL + path, {
    method,
    redirect: "manual",
    headers: {
      Cookie: cookieHeader(cookies),
      Origin: BASE_URL,
      ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      ...(json ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: form ? new URLSearchParams(form).toString() : json ? JSON.stringify(json) : raw,
  });
  storeCookies(response, cookies);
  return { status: response.status, location: response.headers.get("location") ?? "", body: await response.text() };
}

// Astro escapes these characters in rendered text, so match names the way they appear in the HTML.
function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function jsonField(body, key) {
  try {
    return JSON.parse(body)[key];
  } catch {
    return undefined;
  }
}

/** The dashboard's "This week" and "Next week" panels, which render in tab order. */
function panels(body) {
  const [, thisWeek = "", nextWeek = ""] = body.split('data-slot="tabs-content"');
  return { thisWeek, nextWeek };
}

/**
 * The option id (`value`) of the first radio in `html` whose option shows `name`, i.e. the name occurs
 * after that radio and before the next one. React's attribute order is not fixed (it puts `checked` before
 * `value`), so attributes are read from the whole tag. React escapes `'` as `&#x27;` where `escapeHtml`
 * gives `&#39;`; the sample's names have neither.
 */
function radioIdFor(html, name) {
  for (const chunk of html.split("<input ").slice(1)) {
    const tag = chunk.slice(0, chunk.indexOf(">"));
    if (tag.includes('type="radio"') && chunk.includes(escapeHtml(name))) return /value="([^"]+)"/.exec(tag)?.[1];
  }
  return undefined;
}

/** The option label (radio, name, score and note) in `html` that shows `name`, or `""` if none does. */
function optionLabelFor(html, name) {
  const label = html
    .split("<label")
    .slice(1)
    .find((part) => part.includes(escapeHtml(name)));
  return label?.slice(0, label.indexOf("</label>")) ?? "";
}

/** Whether the radio with option id `optionId` is rendered `checked` in `html`. */
function isRadioChecked(html, optionId) {
  const tag = html.split("<input ").find((chunk) => chunk.slice(0, chunk.indexOf(">")).includes(`value="${optionId}"`));
  return tag !== undefined && /\schecked[=\s/>]/.test(` ${tag.slice(0, tag.indexOf(">") + 1)}`);
}

/** The option id (`data-option-id`, "This week" layout) of the first option in `html` that shows `name`. */
function optionIdFor(html, name) {
  const chunk = html
    .split('data-option-id="')
    .slice(1)
    .find((part) => part.includes(escapeHtml(name)));
  return chunk?.slice(0, chunk.indexOf('"'));
}

/** Whether `html` shows `text`; Astro escapes `'` as `&#39;` and React as `&#x27;`, so any of them matches. */
function showsText(html, text) {
  return ["&#39;", "&#x27;", "'"].some((apostrophe) => html.includes(escapeHtml(text).replaceAll("&#39;", apostrophe)));
}

/**
 * Whether the rating faces (`data-rating-option-id`, "This week" layout) of option `optionId` in `html`
 * have a button pressed (`aria-pressed="true"`): a face, or "Didn't eat". `undefined` when that option has no faces.
 */
function hasPressedFace(html, optionId) {
  const marker = `data-rating-option-id="${optionId}"`;
  const start = html.indexOf(marker);
  if (start === -1) return undefined;
  const rest = html.slice(start + marker.length);
  const end = rest.search(/data-rating-option-id="|<\/astro-island>/);
  return (end === -1 ? rest : rest.slice(0, end)).includes('aria-pressed="true"');
}

const MS_PER_DAY = 86_400_000;

function isoDate(epochMs) {
  return new Date(epochMs).toISOString().slice(0, 10);
}

/**
 * The first Monday at least 7 days after today (UTC), as `YYYY-MM-DD`. Today in Europe/Warsaw is at most
 * one day after today in UTC, so that Monday is always "upcoming". Except on Mondays it is two Mondays
 * ahead; the dashboard's "Next week" tab still shows it, because it shows the nearest future plan and the
 * smoke delivers no nearer one. The later week the smoke delivers 7 days after it stays hidden: "Next week"
 * keeps showing this (nearer) week until it starts.
 */
function upcomingMonday() {
  const now = new Date();
  let weekStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + 7 * MS_PER_DAY;
  while (new Date(weekStart).getUTCDay() !== 1) weekStart += MS_PER_DAY;
  return isoDate(weekStart);
}

/** The Monday of the current week in Europe/Warsaw (the dashboard's "This week"), as `YYYY-MM-DD`. */
function currentMonday() {
  // en-CA formats as YYYY-MM-DD.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw" }).format(new Date());
  let weekStart = Date.parse(`${today}T00:00:00Z`);
  while (new Date(weekStart).getUTCDay() !== 1) weekStart -= MS_PER_DAY;
  return isoDate(weekStart);
}

/** Whole days from one `YYYY-MM-DD` date to a later one. */
function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / MS_PER_DAY);
}

/**
 * A fixture delivery (the sample unless `fixture` names another file in scripts/fixtures) for `deliveryEmail`,
 * moved to the week starting on the Monday `weekStart` (`YYYY-MM-DD`). Other keys, unknown ones included, stay.
 */
async function loadDelivery(deliveryEmail, weekStart, fixture = "mo-delivery.sample.json") {
  const sample = JSON.parse(await readFile(new URL(`./fixtures/${fixture}`, import.meta.url), "utf8"));
  const shift = (date) =>
    isoDate(Date.parse(`${weekStart}T00:00:00Z`) + daysBetween(sample.week_start, date) * MS_PER_DAY);
  return {
    ...sample,
    user: { ...sample.user, email: deliveryEmail },
    week_start: weekStart,
    week_end: shift(sample.week_end),
    days: sample.days.map((day) => ({ ...day, date: shift(day.date) })),
  };
}

/** The variant the dashboard recommends for a meal: highest score, ties going to the first listed. */
function recommendedIndex(meal) {
  return meal.variants.reduce((best, variant, index) => (variant.score > meal.variants[best].score ? index : best), 0);
}

// The option columns the delivery round trip compares, and nutrition's keys, from the field table in
// docs/mo-delivery-contract.md.
const OPTION_FIELDS = [
  "meal_date",
  "meal_type",
  "variant_index",
  "provider_meal_id",
  "name",
  "composition",
  "nutrition",
  "score",
  "justifications",
  "is_recommended",
];
const NUTRITION_KEYS = ["protein_g", "fat_g", "saturated_fat_g", "carbs_g", "sugar_g", "fiber_g", "salt_g"];
const JUSTIFICATION_KEYS = ["icon", "text"];

/** `value` cut to its contract `keys`: unknown nested keys are ignored (kept only in raw_payload). */
const knownKeys = (value, keys) =>
  Object.fromEntries(keys.filter((key) => key in value).map((key) => [key, value[key]]));

/** The key the round trip compares an option row under, so a difference names its slot. */
const optionKey = (row) => `${row.meal_date} ${row.meal_type} #${row.variant_index}`;

/**
 * The option rows docs/mo-delivery-contract.md promises for `payload`, keyed by `optionKey`. Written from the
 * contract, not from src/lib/mo-delivery.ts: one row per variant, its `variant_index` the position in the
 * menu's order; `composition` "" stored as null ("no composition"); a missing `nutrition` stored as null;
 * `nutrition` and each justification keep only their known keys (unknown nested keys live only in
 * raw_payload); one recommended option per meal,
 * the highest score with ties going to the first listed.
 */
function expectedOptions(payload) {
  const rows = payload.days.flatMap((day) =>
    day.meals.flatMap((meal) => {
      const topScore = Math.max(...meal.variants.map((variant) => variant.score));
      const recommended = meal.variants.findIndex((variant) => variant.score === topScore);
      return meal.variants.map((variant, index) => ({
        meal_date: day.date,
        meal_type: meal.type,
        variant_index: index,
        provider_meal_id: variant.provider_meal_id,
        name: variant.name,
        composition: variant.composition === "" ? null : variant.composition,
        nutrition: variant.nutrition === undefined ? null : knownKeys(variant.nutrition, NUTRITION_KEYS),
        score: variant.score,
        justifications: variant.justifications.map((justification) => knownKeys(justification, JUSTIFICATION_KEYS)),
        is_recommended: index === recommended,
      }));
    }),
  );
  return Object.fromEntries(rows.map((row) => [optionKey(row), row]));
}

/** The stored option rows of `plan` (as read through PostgREST), cut to OPTION_FIELDS and keyed by `optionKey`. */
function storedOptions(plan) {
  return Object.fromEntries(
    plan.plan_meal_options.map((row) => [
      optionKey(row),
      Object.fromEntries(OPTION_FIELDS.map((field) => [field, row[field]])),
    ]),
  );
}

/**
 * The first difference between `expected` and `actual`, as "path: expected …, got …", or `null` when they are
 * deep-equal. Object key order doesn't matter (jsonb reorders keys); array order does.
 */
function firstDifference(expected, actual, path = "") {
  if (Object.is(expected, actual)) return null;
  const isObject = (value) => typeof value === "object" && value !== null;
  if (isObject(expected) && isObject(actual) && Array.isArray(expected) === Array.isArray(actual)) {
    const keys = Array.isArray(expected)
      ? Array.from({ length: Math.max(expected.length, actual.length) }, (_, i) => i)
      : [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort();
    for (const key of keys) {
      const difference = firstDifference(expected[key], actual[key], path === "" ? String(key) : `${path}.${key}`);
      if (difference) return difference;
    }
    return null;
  }
  return `${path || "(root)"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`;
}

/** A comparison step's result: JSON with the first difference, so a failing run prints it. */
const comparison = (status, difference) => ({ status, location: "", body: JSON.stringify({ difference }) });
const noDifference = ["no difference", (body) => jsonField(body, "difference") === null];

const KEEPALIVE_EXPECT_FAILURE = process.env.KEEPALIVE_EXPECT_FAILURE === "1";
// Same schedule as wrangler.jsonc, so local logs read like production ("keepalive ok (0 3 * * *)").
const KEEPALIVE_TRIGGER = "/cdn-cgi/handler/scheduled?cron=0+3+*+*+*";
const DELIVERIES = "/api/mo/deliveries";
const CHOOSE = "/api/plans/choose";
const CONFIRM = "/api/plans/confirm";
const RATINGS = "/api/ratings";
const NOT_ORDERED = "/api/plans/not-ordered";
// The rating the rating steps give, and its label (RATING_FACES in src/lib/ratings.ts).
const RATING = 5;
const RATING_LABEL = "Chef's kiss";
// The rating the 1/5 step gives (Never again).
const LOWEST_RATING = 1;
// The "Didn't eat" mark, sent and returned in place of a rating (NOT_EATEN in src/lib/ratings.ts).
const NOT_EATEN = "not_eaten";
const MO_INGEST_TOKEN = process.env.MO_INGEST_TOKEN;
// Optional: the Supabase instance the server uses, to check its grants directly (CI sets both).
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY;
// The same instance's service-role key, to create the smoke user and generate invitation and password-reset link tokens.
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
// Optional: the same instance's Mailpit (local Supabase's email catcher), to read a real reset email (CI sets it).
const MAILPIT_URL = process.env.MAILPIT_URL?.replace(/\/$/, "");
const inviteEmail = `smoke-invite-${Date.now()}-${Math.random().toString(36).slice(2, 10)}@example.com`;
const unknownEmail = `smoke-unknown-${Date.now()}-${Math.random().toString(36).slice(2, 10)}@example.com`;
// The landing path's reset request: unknown on purpose, so no email is sent.
const landingEmail = `smoke-landing-${Date.now()}-${Math.random().toString(36).slice(2, 10)}@example.com`;
const FORGOT_PASSWORD = "/api/auth/forgot-password";
const SET_PASSWORD = "/api/auth/set-password";
// Set by src/pages/api/auth/set-password.ts when a save fails after the emailed token was used.
const PASSWORD_RETRY_COOKIE = "mo-password-retry";
// 7 characters: one short of the minimum (MIN_PASSWORD_LENGTH in src/lib/password-rules.ts).
const SHORT_PASSWORD = "Short7!";
const RESET_PASSWORD = "Smoke-Reset-Passw0rd-1!";
const RETRY_PASSWORD = "Smoke-Retry-Passw0rd-2!";
const EMAIL_RESET_PASSWORD = "Smoke-Email-Passw0rd-3!";
const CLAIM_PASSWORD = "Smoke-Claim-Passw0rd!";
// Tokens of the reset links the steps generate or read from Mailpit, kept for the steps that reuse them.
let recoveryTokenHash, inviteTokenHash, emailLink;

let delivery, newUserDelivery, redelivery, laterDelivery, oldName, newName, swapName;
// The same-week recency check: a meal on the upcoming week's second day that repeats the swap option's meal,
// and the note it gets once the swap saves the plan. The later week's meal, which "Next week" must not show.
let repeatName, repeatNote, laterName;
let currentDelivery, currentRedelivery, currentName;
// The rating steps: the current week's Monday meal they rate (the second meal, which is not renamed, so the
// upcoming week has the same name), an option of that meal that is not chosen, and the rated option's id.
let ratedName, unchosenName, ratedOptionId;
// Rating-ordered options: the upcoming option planted with the rated meal (re-picked by the 5/5 rating), the
// upcoming recommendation planted with a meal of its own, and that meal's provider_meal_id, which the current
// week's renamed Monday meal shares, so rating that meal 1/5 re-picks the slot.
let plantedName, neverAgainName, neverAgainMealId;
// The week before the current one: past, so /history lists it. It is never saved, so it gives no recency notes.
// The same week for the account a delivery creates, which the smoke user must not be able to open.
let pastDelivery, otherPastDelivery, pastName;
// The week two weeks before the current one: every day of it is before today - 7, so no slot can be marked.
let olderDelivery, olderPlanId;
// From the delivery responses, for the history steps.
let pastPlanId, otherPastPlanId, currentPlanId, upcomingDeliveryPlanId;
// Read from the dashboard HTML by the swap steps.
let upcomingPlanId, swapOptionId;
// The delivery round trip: the edge-case fixture for an account it creates, and another week for the same
// address in mixed case; the plan ids they answer; that account's and the smoke user's REST access tokens;
// the smoke user's plans and options before the round trip.
const roundTripEmail = `smoke-roundtrip-${Date.now()}-${Math.random().toString(36).slice(2, 10)}@example.com`;
const ROUND_TRIP_PASSWORD = "Smoke-RoundTrip-Passw0rd!";
let roundTripDelivery, roundTripLaterDelivery, roundTripPlanId, roundTripLaterPlanId;
let roundTripToken, smokeToken, smokeSnapshot;
// The isolation steps (risk #3): a second signed-in user with an upcoming week of their own, their id and
// their REST access token. Created on whatever stack SUPABASE_URL names and never deleted; by convention
// the smoke runs only against local and CI stacks (nothing here enforces that).
const secondEmail = `smoke-second-${Date.now()}-${Math.random().toString(36).slice(2, 10)}@example.com`;
const SECOND_PASSWORD = "Smoke-Second-Passw0rd!";
let secondDelivery, secondName, secondUserId, secondToken;
// The smoke user's id, their plans (with options) and ratings read past RLS before the isolation steps, and
// their later week (unsaved) with one of its unchosen options: targets the smoke user could still change.
let smokeUserId, smokeState, smokeNextPlanId, laterPlanId, laterOptionId;
if (!KEEPALIVE_EXPECT_FAILURE) {
  if (!MO_INGEST_TOKEN) {
    console.error("MO_INGEST_TOKEN is not set; use the same token the server under test has.");
    process.exit(1);
  }
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    console.error(
      "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are not set; the smoke user is created through the Admin API (sign-up is disabled).",
    );
    process.exit(1);
  }
  // The steps create accounts, reset passwords and save plans with the service-role key: never against a hosted project.
  const supabaseHost = new URL(SUPABASE_URL).hostname;
  if (!["127.0.0.1", "localhost"].includes(supabaseHost)) {
    console.error(`The smoke test runs only against local Supabase; SUPABASE_URL points at ${supabaseHost}.`);
    process.exit(1);
  }
  if (!SUPABASE_KEY) console.log("SKIP  anon grant check (set SUPABASE_KEY)\n");
  if (!MAILPIT_URL) console.log("SKIP  real reset email (set MAILPIT_URL)\n");
  if (!SUPABASE_KEY) console.log("SKIP  delivery round trip (set SUPABASE_KEY)\n");
  if (!SUPABASE_KEY) console.log("SKIP  second user's database API pass (set SUPABASE_KEY)\n");
  const nextWeek = upcomingMonday();
  delivery = await loadDelivery(email, nextWeek);
  newUserDelivery = await loadDelivery(
    `smoke-mo-${Date.now()}-${Math.random().toString(36).slice(2, 10)}@example.com`,
    nextWeek,
  );

  // Re-delivery: the same week with the first day's first recommended meal renamed.
  const firstMeal = delivery.days[0].meals[0];
  const index = recommendedIndex(firstMeal);
  oldName = firstMeal.variants[index].name;
  // The swap: the first option of the same meal that MO did not recommend.
  swapName = firstMeal.variants.find((_, i) => i !== index)?.name;
  if (!swapName) {
    console.error("Fixture problem: the sample's first meal has only one option, so there is nothing to swap to.");
    process.exit(1);
  }
  // Same-week recency: the second day's first meal offers the swap option's meal again (same
  // provider_meal_id) under a unique name, in place of an option MO did not recommend, so the recommendation
  // stays the same. Once the swap saves the plan, it is chosen on the first day, so this option gets a note.
  const repeatMeal = delivery.days[1]?.meals[0];
  const swapVariant = firstMeal.variants.find((variant) => variant.name === swapName);
  const repeatIndex = repeatMeal?.variants.findIndex((_, i) => i !== recommendedIndex(repeatMeal)) ?? -1;
  if (
    !repeatMeal ||
    repeatIndex === -1 ||
    repeatMeal.variants.some((variant) => variant.provider_meal_id === swapVariant.provider_meal_id)
  ) {
    console.error(
      "Fixture problem: the sample needs a second day whose first meal has at least two options, none of them the swap option's meal.",
    );
    process.exit(1);
  }
  repeatName = `Smoke repeated meal ${Date.now()}`;
  repeatMeal.variants[repeatIndex] = {
    ...repeatMeal.variants[repeatIndex],
    provider_meal_id: swapVariant.provider_meal_id,
    name: repeatName,
  };
  const repeatDays = daysBetween(delivery.days[0].date, delivery.days[1].date);
  repeatNote = `In your plan ${repeatDays} ${repeatDays === 1 ? "day" : "days"} earlier (`;

  // Rating-ordered options: two more upcoming slots, neither the swap and rename slot (first day's first
  // meal), the rated meal's own slot (first day's second meal) nor the repeat slot (second day's first meal).
  // - The 5/5 slot offers the rated meal (the Monday second meal's recommended option, same provider_meal_id)
  //   under a unique name, in place of an option MO did not recommend. The upcoming week is delivered before
  //   the rating and stays unsaved until the swap, so the rating re-picks it: selected, first and starred.
  // - The 1/5 slot's recommended option becomes a meal of its own (a provider_meal_id no other option has),
  //   which the current week's renamed Monday meal also gets below. Rating that meal 1/5 re-picks the slot:
  //   the option is listed last, not selected and not starred. With its own id, the rating leaves the swap
  //   slot alone, which recommends the sample's meal of that renamed option.
  const ratedSampleMeal = delivery.days[0].meals[1];
  const ratedMealId = ratedSampleMeal?.variants[recommendedIndex(ratedSampleMeal)]?.provider_meal_id;
  const isReserved = (dayIndex, mealIndex) => dayIndex === 0 || (dayIndex === 1 && mealIndex === 0);
  const plantSlots = delivery.days
    .flatMap((day, dayIndex) => day.meals.filter((_, mealIndex) => !isReserved(dayIndex, mealIndex)))
    .filter((meal) => meal.variants.length >= 2);
  const offersRatedMeal = (meal) => meal.variants.some((variant) => variant.provider_meal_id === ratedMealId);
  const fiveSlot = plantSlots.find((meal) => !offersRatedMeal(meal));
  const oneSlot = plantSlots.find((meal) => meal !== fiveSlot);
  if (!ratedMealId || !fiveSlot || !oneSlot) {
    console.error(
      "Fixture problem: besides the first day's meals and the second day's first meal, the sample needs two meals with at least two options, one of them without the rated meal.",
    );
    process.exit(1);
  }
  plantedName = `Smoke 5/5 planted meal ${Date.now()}`;
  const plantIndex = fiveSlot.variants.findIndex((_, i) => i !== recommendedIndex(fiveSlot));
  fiveSlot.variants[plantIndex] = {
    ...fiveSlot.variants[plantIndex],
    provider_meal_id: ratedMealId,
    name: plantedName,
  };
  neverAgainMealId = `smoke-never-again-${Date.now()}`;
  neverAgainName = `Smoke 1/5 planted meal ${Date.now()}`;
  const neverAgainIndex = recommendedIndex(oneSlot);
  oneSlot.variants[neverAgainIndex] = {
    ...oneSlot.variants[neverAgainIndex],
    provider_meal_id: neverAgainMealId,
    name: neverAgainName,
  };

  newName = `Smoke re-delivered meal ${Date.now()}`;
  redelivery = structuredClone(delivery);
  redelivery.days[0].meals[0].variants[index].name = newName;
  // The "old name is gone" check is only meaningful if the name occurs nowhere else in the week.
  if (JSON.stringify(redelivery).includes(JSON.stringify(oldName).slice(1, -1))) {
    console.error(`Fixture problem: "${oldName}" occurs more than once in the sample delivery.`);
    process.exit(1);
  }

  // The current week: the same sample, with the meal renamed there, so that its name is specific to
  // "This week" and the upcoming week's old name still occurs only in the upcoming week. Delivered late (it
  // has started), it is never saved by the user, so it is unknown: it gives the upcoming week no recency notes
  // and its meals can't be rated. The fixture then saves it through the service role, as a week saved before
  // it started, for the rating and not-ordered steps.
  const thisWeek = currentMonday();
  currentDelivery = await loadDelivery(email, thisWeek);
  currentName = `Smoke current-week meal ${Date.now()}`;
  currentDelivery.days[0].meals[0].variants[index].name = currentName;
  // The meal the 1/5 step rates: chosen (the recommendation, as the week is delivered with no earlier ratings
  // and saved unchanged), on the Monday, so always rateable once saved, and offered as the recommendation of the
  // upcoming week's 1/5 slot.
  currentDelivery.days[0].meals[0].variants[index].provider_meal_id = neverAgainMealId;
  // Rating: the recommended (so chosen, as the week is saved unchanged) option of the Monday's second meal.
  // The Monday of the current week is always within the rateable window (today - 7 .. today).
  const ratedMeal = currentDelivery.days[0].meals[1];
  if (!ratedMeal || ratedMeal.variants.length < 2) {
    console.error("Fixture problem: the sample's first day needs a second meal with at least two options to rate.");
    process.exit(1);
  }
  const ratedIndex = recommendedIndex(ratedMeal);
  ratedName = ratedMeal.variants[ratedIndex].name;
  unchosenName = ratedMeal.variants.find((_, i) => i !== ratedIndex)?.name;

  // A changed re-send of the current week, which has started, so it must be refused.
  currentRedelivery = structuredClone(currentDelivery);
  currentRedelivery.days[0].meals[0].variants[index].name = `Smoke refused current-week meal ${Date.now()}`;

  // The past week, with the meal renamed there too, so its week page can only pass on its own data.
  const pastWeek = isoDate(Date.parse(`${thisWeek}T00:00:00Z`) - 7 * MS_PER_DAY);
  pastDelivery = await loadDelivery(email, pastWeek);
  pastName = `Smoke past-week meal ${Date.now()}`;
  pastDelivery.days[0].meals[0].variants[index].name = pastName;
  otherPastDelivery = await loadDelivery(newUserDelivery.user.email, pastWeek);
  // Its last day is at most today - 8 (the current week's Monday - 8), whatever the weekday.
  olderDelivery = await loadDelivery(email, isoDate(Date.parse(`${pastWeek}T00:00:00Z`) - 7 * MS_PER_DAY));

  // A second future week, 7 days after the upcoming one, with a meal renamed only there. It is stored, but
  // "Next week" shows the nearest future week, so it stays on the saved upcoming week and never shows this meal.
  const laterWeek = isoDate(Date.parse(`${nextWeek}T00:00:00Z`) + 7 * MS_PER_DAY);
  laterDelivery = await loadDelivery(email, laterWeek);
  laterName = `Smoke later-week meal ${Date.now()}`;
  laterDelivery.days[0].meals[0].variants[index].name = laterName;

  // The round trip: a new account, so any week can be used; the second week follows the first.
  roundTripDelivery = await loadDelivery(roundTripEmail, nextWeek, "mo-delivery.edge-cases.json");
  const mixedCaseEmail = roundTripEmail
    .replace(/^smoke-roundtrip/, "Smoke-RoundTrip")
    .replace(/@example\.com$/, "@Example.COM");
  roundTripLaterDelivery = await loadDelivery(mixedCaseEmail, laterWeek);

  // The second user's upcoming week: the sample with the first meal's recommendation renamed, so their
  // dashboard shows a name of their own. The smoke user's renamed meals occur only in the smoke user's weeks.
  secondDelivery = await loadDelivery(secondEmail, nextWeek);
  secondName = `Smoke second-user meal ${Date.now()}`;
  secondDelivery.days[0].meals[0].variants[index].name = secondName;
}

const deliver = (payload) =>
  request(DELIVERIES, { method: "POST", json: payload, headers: { Authorization: `Bearer ${MO_INGEST_TOKEN}` } });

/** Arguments for ingest_weekly_plan that would store an empty upcoming week for the smoke user. */
const ingestRpcArgs = () => ({
  p_email: email,
  p_provider: "smoke",
  p_week_start: delivery.week_start,
  p_week_end: delivery.week_end,
  p_run_id: null,
  p_raw: {},
  p_options: [],
});

/** Calls ingest_weekly_plan through PostgREST with the anon key, as a browser holding that key could. */
async function anonIngestRpc() {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/ingest_weekly_plan`, {
    method: "POST",
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(ingestRpcArgs()),
  });
  return { status: response.status, location: "", body: await response.text() };
}

/** Tries a public sign-up with the anon key; invitations are the only way to get an account. */
async function anonSignup() {
  const response = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
    method: "POST",
    headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ email: `smoke-signup-${Date.now()}@example.com`, password: RESET_PASSWORD }),
  });
  return { status: response.status, location: "", body: await response.text() };
}

/**
 * Generates an email link through the Admin API, as Supabase does before sending the email, and returns its
 * `hashed_token` (the `token_hash` the email templates put in the link). Without one, `failure` is a result
 * the step can return, so the run reports what the Admin API answered.
 */
async function generateLinkToken(type, linkEmail) {
  const response = await fetch(`${SUPABASE_URL}/auth/v1/admin/generate_link`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ type, email: linkEmail }),
  });
  const body = await response.text();
  // GoTrue versions differ on where the token sits in the response.
  const hash = jsonField(body, "hashed_token") ?? jsonField(body, "properties")?.hashed_token;
  return hash ? { hash } : { failure: { status: response.status, location: "", body } };
}

const serviceRoleHeaders = () => ({
  apikey: SUPABASE_SERVICE_ROLE_KEY,
  Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
  "Content-Type": "application/json",
});

/** Signs in through GoTrue's password grant and returns the REST access token, or a `failure` step result. */
async function passwordGrant(signInEmail, signInPassword) {
  const response = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ email: signInEmail, password: signInPassword }),
  });
  const body = await response.text();
  const token = jsonField(body, "access_token");
  return token ? { token } : { failure: { status: response.status, location: "", body } };
}

/** A PostgREST answer's rows: the parsed list when `ok` and the body is a JSON array, else undefined. */
function listRows(ok, body) {
  try {
    const rows = ok ? JSON.parse(body) : undefined;
    return Array.isArray(rows) ? rows : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The plans, each with all its options, that the user holding `token` reads through PostgREST (RLS: their
 * own), in a fixed order. `plans` is the parsed list, or undefined when the read failed.
 */
async function readOwnPlans(token) {
  const query =
    "select=*,plan_meal_options(*)&order=week_start.asc&plan_meal_options.order=meal_date.asc,meal_type.asc,variant_index.asc";
  const response = await fetch(`${SUPABASE_URL}/rest/v1/weekly_plans?${query}`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}` },
  });
  const body = await response.text();
  return { status: response.status, location: "", body, plans: listRows(response.ok, body) };
}

/**
 * Gives the account owning plan `planId` a password through the Admin API (its id read with the service-role
 * key), then signs it in. Returns the token, or a `failure` step result.
 */
async function claimPlanOwner(planId, newPassword, signInEmail) {
  const owner = await fetch(`${SUPABASE_URL}/rest/v1/weekly_plans?id=eq.${planId}&select=user_id`, {
    headers: serviceRoleHeaders(),
  });
  const ownerBody = await owner.text();
  let userId;
  try {
    userId = JSON.parse(ownerBody)[0]?.user_id;
  } catch {
    userId = undefined;
  }
  if (!userId) return { failure: { status: owner.status, location: "", body: ownerBody } };
  const update = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${userId}`, {
    method: "PUT",
    headers: serviceRoleHeaders(),
    body: JSON.stringify({ password: newPassword, email_confirm: true }),
  });
  if (!update.ok) return { failure: { status: update.status, location: "", body: await update.text() } };
  return passwordGrant(signInEmail, newPassword);
}

/**
 * Creates a user (the smoke user by default) through the Admin API with a password; public sign-up is
 * disabled. The answer's `id` is the user's id.
 */
async function createSmokeUser(userEmail = email, userPassword = password) {
  const response = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email: userEmail, password: userPassword, email_confirm: true }),
  });
  return { status: response.status, location: "", body: await response.text() };
}

/** Reads `query` (a /rest/v1 path) with the service-role key, past RLS. `rows` is the parsed list, or undefined. */
async function serviceRoleRead(query) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${query}`, { headers: serviceRoleHeaders() });
  const body = await response.text();
  return { status: response.status, location: "", body, rows: listRows(response.ok, body) };
}

/**
 * Writes `json` with `method` (e.g. PATCH) to `query` (a /rest/v1 path) with the service-role key, past RLS.
 * `rows` is the parsed list of written rows, or undefined.
 */
async function serviceRoleWrite(query, method, json) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${query}`, {
    method,
    headers: { ...serviceRoleHeaders(), Prefer: "return=representation" },
    body: JSON.stringify(json),
  });
  const body = await response.text();
  return { status: response.status, location: "", body, rows: listRows(response.ok, body) };
}

/**
 * The smoke user's plans (each with all its options) and ratings, read past RLS in a fixed order. `state` is
 * `{ plans, ratings }`, or undefined when a read failed; `result` is the last read, for the step to return.
 */
async function readSmokeUserState() {
  const plans = await serviceRoleRead(
    `weekly_plans?user_id=eq.${smokeUserId}&select=*,plan_meal_options(*)&order=week_start.asc&plan_meal_options.order=meal_date.asc,meal_type.asc,variant_index.asc`,
  );
  if (!plans.rows) return { result: plans };
  const ratings = await serviceRoleRead(`meal_ratings?user_id=eq.${smokeUserId}&select=*&order=option_id.asc`);
  if (!ratings.rows) return { result: ratings };
  return { result: ratings, state: { plans: plans.rows, ratings: ratings.rows } };
}

/** Calls PostgREST's `path` (under /rest/v1) as the second user: the anon key plus their own access token. */
async function restAsSecondUser(path, { method = "GET", json } = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${secondToken}`,
      ...(json === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: json === undefined ? undefined : JSON.stringify(json),
  });
  return { status: response.status, location: "", body: await response.text() };
}

/**
 * Runs `call` (a database API request as the second user) once their session and each of the smoke user's
 * ids named in `needs` are set, so a step never sends `eq.undefined` under a name claiming real ids.
 */
function secondUserCall(needs, call) {
  if (!secondToken) return stepFailure("no second-user session");
  const ids = { smokeUserId, smokeNextPlanId, laterPlanId, laterOptionId, ratedOptionId };
  const missing = needs.filter((name) => !ids[name]);
  return missing.length > 0 ? stepFailure(`missing ${missing.join(", ")}`) : call();
}

/** Requests `path` from the server under test as the second signed-in user. */
const requestAsSecond = (path, options = {}) => request(path, { ...options, cookies: secondJar });

/** Whether `body` is a JSON error with Postgres `code` (and `message`, when given), as PostgREST answers one. */
const pgError = (code, message) => [
  message ? `code ${code}, message ${message}` : `code ${code}`,
  (body) => jsonField(body, "code") === code && (message === undefined || jsonField(body, "message") === message),
];

/** Opens an old-style email link (`/api/auth/confirm`) the way a click in the email does. */
const openEmailLink = (type, tokenHash) =>
  request(`/api/auth/confirm?token_hash=${encodeURIComponent(tokenHash)}&type=${type}`);

/** Opens the set-password page a reset email links to. The page only reads the token; it never uses it. */
const openSetPasswordPage = (tokenHash, type = "recovery") =>
  request(`/auth/set-password?token_hash=${encodeURIComponent(tokenHash)}&type=${type}`);

/**
 * Posts the set-password form with `newPassword`. With `link` (`{ tokenHash, type }`) it is the form of an
 * emailed link; without it, the token-less retry after a rejected save.
 */
const postSetPassword = (newPassword, link) =>
  request(SET_PASSWORD, {
    method: "POST",
    form: { password: newPassword, ...(link ? { token_hash: link.tokenHash, type: link.type ?? "recovery" } : {}) },
  });

/** Posts the reset request form ("Forgot password?"). */
const requestReset = (resetEmail) => request(FORGOT_PASSWORD, { method: "POST", form: { email: resetEmail } });

/** Whether `body` renders the set-password form, with the emailed link's hidden token fields or without them. */
function hasSetPasswordForm(body, withToken) {
  return body.includes(`action="${SET_PASSWORD}"`) && body.includes('name="token_hash"') === withToken;
}

/** Whether `body` shows the invalid-link notice ("Ask for a new link") instead of the set-password form. */
function showsInvalidLinkNotice(body) {
  return body.includes("This link is invalid or has expired") && !body.includes(`action="${SET_PASSWORD}"`);
}

/** The `/history` list item that links to the past plan `planId`, or `""` if none does. */
function historyItemFor(body, planId) {
  const item = body
    .split(/<li\b/)
    .slice(1)
    .find((part) => part.includes(`href="/history/${planId}"`));
  return item?.slice(0, item.indexOf("</li>")) ?? "";
}

/** Rates option `optionId` with `rating` (1-5, `NOT_EATEN`, or `null` to clear) as the signed-in user. */
const rate = (optionId, rating) => request(RATINGS, { method: "POST", json: { optionId, rating } });

/**
 * Marks (`notOrdered` true) or unmarks the rated meal's slot (the current week's Monday second meal) as not
 * ordered, as the signed-in user, or the second user with `cookies: secondJar`.
 */
const markRatedMeal = (notOrdered, cookies = jar) => {
  if (!currentPlanId) return stepFailure("no current plan_id");
  const day = currentDelivery.days[0];
  return request(NOT_ORDERED, {
    method: "POST",
    json: { planId: currentPlanId, date: day.date, mealType: day.meals[1].type, notOrdered },
    cookies,
  });
};

/**
 * Mark the current week's last day (no `mealType`: every meal of it) not ordered, or undo it. The rating steps
 * only rate the Monday, so this day has no ratings to delete, and a day of the started week is always markable.
 */
const markLastDay = (notOrdered) => {
  if (!currentPlanId) return stepFailure("no current plan_id");
  if (currentDelivery.days.length < 2) return stepFailure("the sample needs a day other than the rated Monday");
  return request(NOT_ORDERED, {
    method: "POST",
    json: { planId: currentPlanId, date: currentDelivery.days.at(-1).date, notOrdered },
  });
};

/** Whether `body` is the not-ordered route's answer for the whole last day: one slot per meal it offers. */
const markedLastDay = (notOrdered) => {
  const slots = currentDelivery?.days.at(-1)?.meals.length;
  return [
    `not_ordered: ${notOrdered}, slots: ${slots}`,
    (body) => slots > 1 && jsonField(body, "not_ordered") === notOrdered && jsonField(body, "slots") === slots,
  ];
};

/** Whether `body` is the not-ordered route's answer for one slot, marked (`notOrdered`) or not. */
const markedOneSlot = (notOrdered) => [
  `not_ordered: ${notOrdered}, slots: 1`,
  (body) => jsonField(body, "not_ordered") === notOrdered && jsonField(body, "slots") === 1,
];

/** Whether the dashboard's "This week" shows the rated meal's faces with one pressed (`pressed`) or none. */
const ratedFacePressed = (pressed) => [
  `"This week" shows the faces of "${ratedName}" ${pressed ? "with" : "without"} a pressed face`,
  (body) => ratedOptionId !== undefined && hasPressedFace(panels(body).thisWeek, ratedOptionId) === pressed,
];

/** Whether `body` shows the label of a plan that was never saved. */
function showsNotSavedLabel(body) {
  return body.includes("Not saved: suggested picks");
}

/**
 * The option labels, in listed order, of the "Next week" meal slot (`<fieldset>`) in `html` that shows `name`;
 * empty if none does. The star is the `Top pick` badge inside a label.
 */
function slotLabelsFor(html, name) {
  const slot = html
    .split("<fieldset")
    .slice(1)
    .map((part) => part.slice(0, part.indexOf("</fieldset>")))
    .find((part) => part.includes(escapeHtml(name)));
  const labels = slot?.split("<label").slice(1) ?? [];
  return labels.map((part) => part.slice(0, part.indexOf("</label>")));
}

/** `location` parsed against BASE_URL, so relative and absolute redirects read the same. */
const locationUrl = (location) => new URL(location || "/", BASE_URL);

/** A step result for a step that failed before reaching the server; JSON so the run prints it. */
const stepFailure = (message) => ({ status: 0, location: "", body: JSON.stringify({ error: message }) });

/**
 * Reads the newest email to `to` from Mailpit and returns its set-password link's path and query as
 * `location` (the link's host is Supabase's `site_url`, not BASE_URL). Every run's smoke user has a new
 * address and Mailpit lists messages newest first, so older emails can't be picked. Polls for up to 10 s,
 * as the email is sent asynchronously.
 */
async function newestResetEmailLink(to) {
  try {
    return await pollResetEmailLink(to);
  } catch (error) {
    return stepFailure(`Mailpit read at ${MAILPIT_URL} failed: ${error.message}`);
  }
}

async function pollResetEmailLink(to) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const search = await fetch(`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
    if (!search.ok) return stepFailure(`Mailpit search answered ${search.status}: ${await search.text()}`);
    const [newest] = (await search.json()).messages ?? [];
    if (newest) {
      const read = await fetch(`${MAILPIT_URL}/api/v1/message/${newest.ID}`);
      if (!read.ok) return stepFailure(`Mailpit message read answered ${read.status}: ${await read.text()}`);
      const message = await read.json();
      const href =
        /href="([^"]*\/auth\/set-password[^"]*)"/.exec(message.HTML ?? "")?.[1] ??
        /(https?:\/\/[^\s"<>]*\/auth\/set-password[^\s"<>]*)/.exec(message.Text ?? "")?.[1];
      if (!href) return stepFailure(`no /auth/set-password link in the email "${message.Subject}"`);
      const url = new URL(href.replaceAll("&amp;", "&"));
      return { status: 200, location: url.pathname + url.search, body: "" };
    }
    await sleep(500);
  }
  return stepFailure(
    `no email to ${to} arrived in Mailpit (forgot-password hides GoTrue errors; check auth.email.max_frequency and the email_sent rate limit)`,
  );
}

/**
 * Apostrophe-free parts of the fixed sign-in messages (src/lib/signin-errors.ts), so a match
 * doesn't depend on how the SSR output escapes "'".
 */
const SIGN_IN_MESSAGE_MARKERS = [
  "Wrong email or password.",
  "Too many sign-in attempts.",
  "configured on this server.",
  "sign you in. Try again in a moment.",
  "This link is invalid or has expired.",
];

// Fragments of the fixed `/auth/forgot-password?error=` messages (src/lib/forgot-password-errors.ts).
const FORGOT_PASSWORD_MESSAGE_MARKERS = [
  "Enter a valid email address",
  "configured on this server.",
  "This link is invalid or has expired.",
];

const steps = KEEPALIVE_EXPECT_FAILURE
  ? [["keepalive cron reports failure", () => request(KEEPALIVE_TRIGGER), { status: (status) => status >= 400 }]]
  : [
      // The landing paths (S-09): from `/`, an anonymous visitor reaches sign-in and can start a password reset.
      [
        "landing: home redirects anonymous user to sign-in",
        () => request("/"),
        { status: 302, location: "/auth/signin" },
      ],
      [
        "landing: signin page shows the logo, the form and the reset link",
        () => request("/auth/signin"),
        {
          status: 200,
          body: [
            "contains the logo, the sign-in form and the reset link, and no starter leftovers",
            (body) =>
              body.includes('src="/logo.png"') &&
              body.includes('action="/api/auth/signin"') &&
              body.includes('href="/auth/forgot-password"') &&
              !body.includes("10x Astro Starter") &&
              !body.includes("/auth/signup"),
          ],
        },
      ],
      [
        "landing: forgot-password page shows the email form",
        () => request("/auth/forgot-password"),
        {
          status: 200,
          body: ["contains the reset request form", (body) => body.includes(`action="${FORGOT_PASSWORD}"`)],
        },
      ],
      [
        // An unknown email gets the same answer as a real account and sends no email, which keeps local
        // Supabase's email budget for the Mailpit step.
        "landing: reset request from the forgot-password page looks like a success",
        () => requestReset(landingEmail),
        { status: 302, location: "/auth/forgot-password?sent=1" },
      ],
      ["dashboard redirects anonymous user", () => request("/dashboard"), { status: 302, location: "/auth/signin" }],
      ["history redirects anonymous user", () => request("/history"), { status: 302, location: "/auth/signin" }],
      [
        "history week page redirects anonymous user",
        () => request("/history/not-a-uuid"),
        { status: 302, location: "/auth/signin" },
      ],
      [
        "admin creates the smoke user",
        async () => {
          const result = await createSmokeUser();
          smokeUserId = jsonField(result.body, "id");
          return result;
        },
        { status: 200 },
      ],
      [
        "signin rejects wrong password",
        () => request("/api/auth/signin", { method: "POST", form: { email, password: "wrong" } }),
        { status: 302, location: "/auth/signin?error=invalid_credentials" },
      ],
      [
        "signin rejects a body that isn't a form",
        () =>
          request("/api/auth/signin", { method: "POST", raw: "not a form", headers: { "Content-Type": "text/plain" } }),
        { status: 302, location: "/auth/signin?error=invalid_credentials" },
      ],
      [
        // Still anonymous here: the sign-in page redirects a signed-in visitor to /dashboard.
        "signin page never renders error text from the URL",
        () => request(`/auth/signin?error=${encodeURIComponent("<script>spoof</script>")}`),
        {
          status: 200,
          body: [
            "contains neither 'spoof' nor any fixed sign-in message",
            (body) => !body.includes("spoof") && !SIGN_IN_MESSAGE_MARKERS.some((marker) => body.includes(marker)),
          ],
        },
      ],
      [
        "signin page shows the fixed message for a known code",
        () => request("/auth/signin?error=invalid_credentials"),
        {
          status: 200,
          body: ["contains 'Wrong email or password.'", (body) => body.includes("Wrong email or password.")],
        },
      ],
      [
        "forgot-password page never renders error text from the URL",
        () => request(`/auth/forgot-password?error=${encodeURIComponent("<script>spoof</script>")}`),
        {
          status: 200,
          body: [
            "contains neither 'spoof' nor any fixed reset message",
            (body) =>
              !body.includes("spoof") && !FORGOT_PASSWORD_MESSAGE_MARKERS.some((marker) => body.includes(marker)),
          ],
        },
      ],
      [
        "forgot-password page shows the fixed message for a known code",
        () => request("/auth/forgot-password?error=invalid_link"),
        {
          status: 200,
          body: [
            "contains 'This link is invalid or has expired.'",
            (body) => body.includes("This link is invalid or has expired."),
          ],
        },
      ],
      [
        "malformed email link is sent to sign-in with a code",
        () => request("/api/auth/confirm?type=nonsense"),
        { status: 302, location: "/auth/signin?error=invalid_link" },
      ],
      [
        "landing: signin accepts correct password",
        () => request("/api/auth/signin", { method: "POST", form: { email, password } }),
        { status: 302, location: "/dashboard" },
      ],
      [
        "landing: dashboard shows no upcoming plan yet",
        () => request("/dashboard"),
        { status: 200, body: ["contains 'No upcoming plan yet'", (body) => body.includes("No upcoming plan yet")] },
      ],
      [
        "landing: home redirects signed-in user to dashboard",
        () => request("/"),
        { status: 302, location: "/dashboard" },
      ],
      [
        "landing: signin page redirects signed-in user to dashboard",
        () => request("/auth/signin"),
        { status: 302, location: "/dashboard" },
      ],
      [
        // The smoke user is new on every run, so no earlier run's past weeks can show up here.
        "history shows no past plans yet",
        () => request("/history"),
        { status: 200, body: ["contains 'No past plans yet'", (body) => body.includes("No past plans yet")] },
      ],
      [
        "delivery without a token is rejected",
        () => request(DELIVERIES, { method: "POST", json: delivery }),
        { status: 401 },
      ],
      ...(SUPABASE_URL && SUPABASE_KEY
        ? [
            [
              "anon cannot execute ingest_weekly_plan",
              anonIngestRpc,
              // 42501 = permission denied; a 404 (e.g. a signature mismatch) must not pass as "refused".
              { status: 401, body: ["code 42501", (body) => jsonField(body, "code") === "42501"] },
            ],
            [
              "anon cannot sign up",
              anonSignup,
              {
                status: 422,
                body: ["code signup_disabled", (body) => jsonField(body, "error_code") === "signup_disabled"],
              },
            ],
          ]
        : []),
      [
        "delivery for a new email creates the account",
        () => deliver(newUserDelivery),
        {
          status: 200,
          // Local auth email is not rate limited, so the invitation is sent.
          body: [
            "account_created: true, invitation_sent: true",
            (body) => jsonField(body, "account_created") === true && jsonField(body, "invitation_sent") === true,
          ],
        },
      ],
      [
        "current-week delivery for the signed-in user is stored",
        async () => {
          const result = await deliver(currentDelivery);
          currentPlanId = jsonField(result.body, "plan_id");
          return result;
        },
        { status: 200, body: ["account_created: false", (body) => jsonField(body, "account_created") === false] },
      ],
      [
        "dashboard shows this week's plan",
        () => request("/dashboard"),
        {
          status: 200,
          body: [
            `contains "This week" and "${currentName}"`,
            (body) => body.includes("This week") && body.includes(escapeHtml(currentName ?? "")),
          ],
        },
      ],
      [
        "delivery for the signed-in user is stored",
        async () => {
          const result = await deliver(delivery);
          upcomingDeliveryPlanId = jsonField(result.body, "plan_id");
          return result;
        },
        {
          status: 200,
          body: [
            "account_created: false, no invitation_sent",
            (body) => jsonField(body, "account_created") === false && jsonField(body, "invitation_sent") === undefined,
          ],
        },
      ],
      [
        "dashboard shows the recommended meal",
        () => request("/dashboard"),
        { status: 200, body: [`contains "${oldName}"`, (body) => body.includes(escapeHtml(oldName ?? ""))] },
      ],
      [
        // Neither the current week (saved by the fixture only below) nor the upcoming one is saved yet: neither
        // counts as history.
        "dashboard shows no recency notes while no earlier plan is saved",
        () => request("/dashboard"),
        {
          status: 200,
          body: [
            `neither "This week" nor "Next week" contains "In your plan"`,
            (body) => {
              const { thisWeek, nextWeek } = panels(body);
              return thisWeek.length > 0 && nextWeek.length > 0 && !body.includes("In your plan");
            },
          ],
        },
      ],
      [
        // A started week never saved is unknown: its chosen options are only suggested picks, not rateable.
        "dashboard shows the never-saved current week as suggested picks without faces",
        () => request("/dashboard"),
        {
          status: 200,
          body: [
            `"This week" has "${ratedName}", "Not saved: suggested picks", "Suggested, not recorded" and "Not recorded", and no faces`,
            (body) => {
              const { thisWeek } = panels(body);
              return (
                thisWeek.includes(escapeHtml(ratedName ?? "")) &&
                showsNotSavedLabel(thisWeek) &&
                thisWeek.includes("Suggested, not recorded") &&
                thisWeek.includes("Not recorded") &&
                !thisWeek.includes("data-rating-option-id")
              );
            },
          ],
        },
      ],
      [
        "rating without session is rejected",
        () =>
          request(RATINGS, {
            method: "POST",
            json: { optionId: randomUUID(), rating: RATING },
            headers: { Cookie: "" },
          }),
        { status: 401 },
      ],
      [
        "rating a chosen meal of the never-saved current week is refused",
        async () => {
          const { thisWeek } = panels((await request("/dashboard")).body);
          ratedOptionId = optionIdFor(thisWeek, ratedName ?? "");
          return ratedOptionId ? rate(ratedOptionId, RATING) : stepFailure(`no "${ratedName}" in "This week"`);
        },
        { status: 409, body: ["error: not_rateable", (body) => jsonField(body, "error") === "not_rateable"] },
      ],
      [
        // Fixture: as if the user had kept the picks the evening before the week started. From here on the
        // current week counts as history, so "Next week" options of its chosen meals get recency notes.
        "fixture: the current week is saved through the service role",
        () => {
          if (!currentPlanId) return stepFailure("no current plan_id");
          const savedAt = new Date(Date.parse(`${currentDelivery.week_start}T00:00:00Z`) - 6 * 3_600_000);
          return serviceRoleWrite(`weekly_plans?id=eq.${currentPlanId}`, "PATCH", { saved_at: savedAt.toISOString() });
        },
        {
          status: 200,
          body: [
            "one plan with saved_at set",
            (body) => {
              const rows = listRows(true, body);
              return rows?.length === 1 && typeof rows[0].saved_at === "string";
            },
          ],
        },
      ],
      [
        "dashboard shows the saved current week with faces and no suggested picks",
        () => request("/dashboard"),
        {
          status: 200,
          body: [
            `"This week" shows the faces of "${ratedName}" with none pressed, and no "Suggested, not recorded" or "Not saved"`,
            (body) => {
              const { thisWeek } = panels(body);
              return (
                ratedOptionId !== undefined &&
                hasPressedFace(thisWeek, ratedOptionId) === false &&
                !thisWeek.includes("Suggested, not recorded") &&
                !showsNotSavedLabel(thisWeek)
              );
            },
          ],
        },
      ],
      [
        "rating a chosen meal of this week is saved",
        async () => {
          const { thisWeek } = panels((await request("/dashboard")).body);
          ratedOptionId = optionIdFor(thisWeek, ratedName ?? "");
          return ratedOptionId ? rate(ratedOptionId, RATING) : stepFailure(`no "${ratedName}" in "This week"`);
        },
        { status: 200, body: [`rating: ${RATING}`, (body) => jsonField(body, "rating") === RATING] },
      ],
      [
        "dashboard shows the rating pressed",
        () => request("/dashboard"),
        { status: 200, body: ratedFacePressed(true) },
      ],
      [
        // The rating of a meal had in the (saved) current week shows on later plans that offer it, beside the
        // recency note the saved week now gives it.
        "next week shows the rating on the same meal",
        () => request("/dashboard"),
        {
          status: 200,
          body: [
            `"Next week" has "Last rated", "${RATING_LABEL}" and "In your plan" on "${ratedName}"`,
            (body) => {
              const label = optionLabelFor(panels(body).nextWeek, ratedName ?? "");
              return label.includes("Last rated") && showsText(label, RATING_LABEL) && label.includes("In your plan");
            },
          ],
        },
      ],
      [
        "rating an upcoming meal is refused",
        async () => {
          const { nextWeek } = panels((await request("/dashboard")).body);
          const optionId = radioIdFor(nextWeek, ratedName ?? "");
          return optionId ? rate(optionId, RATING) : stepFailure(`no "${ratedName}" in "Next week"`);
        },
        { status: 409, body: ["error: not_rateable", (body) => jsonField(body, "error") === "not_rateable"] },
      ],
      [
        "rating a meal of this week that is not chosen is refused",
        async () => {
          const { thisWeek } = panels((await request("/dashboard")).body);
          const optionId = optionIdFor(thisWeek, unchosenName ?? "");
          return optionId ? rate(optionId, RATING) : stepFailure(`no "${unchosenName}" in "This week"`);
        },
        { status: 409, body: ["error: not_rateable", (body) => jsonField(body, "error") === "not_rateable"] },
      ],
      [
        "rating off the scale is rejected",
        () => (ratedOptionId ? rate(ratedOptionId, 6) : stepFailure("no rated option id")),
        { status: 400, body: ["error: invalid_request", (body) => jsonField(body, "error") === "invalid_request"] },
      ],
      [
        "rating is cleared",
        () => (ratedOptionId ? rate(ratedOptionId, null) : stepFailure("no rated option id")),
        { status: 200, body: ["rating: null", (body) => jsonField(body, "rating") === null] },
      ],
      [
        "dashboard shows the rating cleared",
        () => request("/dashboard"),
        { status: 200, body: ratedFacePressed(false) },
      ],
      [
        "rating with an unknown string is rejected",
        () => (ratedOptionId ? rate(ratedOptionId, "eaten") : stepFailure("no rated option id")),
        { status: 400, body: ["error: invalid_request", (body) => jsonField(body, "error") === "invalid_request"] },
      ],
      [
        // So the mark below has a rating to replace.
        "the cleared meal is rated before it is marked not eaten",
        () => (ratedOptionId ? rate(ratedOptionId, RATING) : stepFailure("no rated option id")),
        { status: 200, body: [`rating: ${RATING}`, (body) => jsonField(body, "rating") === RATING] },
      ],
      [
        "marking the meal as not eaten is saved",
        () => (ratedOptionId ? rate(ratedOptionId, NOT_EATEN) : stepFailure("no rated option id")),
        { status: 200, body: [`rating: ${NOT_EATEN}`, (body) => jsonField(body, "rating") === NOT_EATEN] },
      ],
      [
        // The current week is the only saved week with the meal, so without it the meal has no history at all.
        "next week shows no rating or recency note on the meal not eaten",
        () => request("/dashboard"),
        {
          status: 200,
          body: [
            `"Next week" has "${ratedName}" without "Last rated" and "In your plan"`,
            (body) => {
              const label = optionLabelFor(panels(body).nextWeek, ratedName ?? "");
              return label !== "" && !label.includes("Last rated") && !label.includes("In your plan");
            },
          ],
        },
      ],
      [
        // Also proves that a rating replaces the "Didn't eat" mark.
        "meal is rated again",
        () => (ratedOptionId ? rate(ratedOptionId, RATING) : stepFailure("no rated option id")),
        { status: 200, body: [`rating: ${RATING}`, (body) => jsonField(body, "rating") === RATING] },
      ],
      [
        // The upcoming week was delivered before the rating and is not saved, so the rating re-picked it.
        "next week re-picks the meal rated 5/5 and lists it first",
        () => request("/dashboard"),
        {
          status: 200,
          body: [
            `"Next week" is "Not saved yet" and lists "${plantedName}" first in its slot, checked and starred`,
            (body) => {
              const { nextWeek } = panels(body);
              const [first = ""] = slotLabelsFor(nextWeek, plantedName ?? "");
              const optionId = radioIdFor(nextWeek, plantedName ?? "");
              return (
                nextWeek.includes("Not saved yet") &&
                first.includes(escapeHtml(plantedName ?? "")) &&
                first.includes("Top pick") &&
                optionId !== undefined &&
                isRadioChecked(nextWeek, optionId)
              );
            },
          ],
        },
      ],
      [
        "rating another chosen meal of this week 1/5 is saved",
        async () => {
          const { thisWeek } = panels((await request("/dashboard")).body);
          const optionId = optionIdFor(thisWeek, currentName ?? "");
          return optionId ? rate(optionId, LOWEST_RATING) : stepFailure(`no "${currentName}" in "This week"`);
        },
        { status: 200, body: [`rating: ${LOWEST_RATING}`, (body) => jsonField(body, "rating") === LOWEST_RATING] },
      ],
      [
        // MO recommends the meal there, and the upcoming week was preselecting it until this rating.
        "next week lists the meal rated 1/5 last, not selected",
        () => request("/dashboard"),
        {
          status: 200,
          body: [
            `"Next week" is "Not saved yet" and lists "${neverAgainName}" last in its slot, not checked or starred`,
            (body) => {
              const { nextWeek } = panels(body);
              const labels = slotLabelsFor(nextWeek, neverAgainName ?? "");
              const last = labels.at(-1) ?? "";
              const optionId = radioIdFor(nextWeek, neverAgainName ?? "");
              return (
                nextWeek.includes("Not saved yet") &&
                labels.length >= 2 &&
                last.includes(escapeHtml(neverAgainName ?? "")) &&
                !last.includes("Top pick") &&
                optionId !== undefined &&
                !isRadioChecked(nextWeek, optionId)
              );
            },
          ],
        },
      ],
      [
        "marking not ordered without session is rejected",
        () =>
          request(NOT_ORDERED, {
            method: "POST",
            json: { planId: randomUUID(), date: isoDate(Date.now()), notOrdered: true },
            headers: { Cookie: "" },
          }),
        { status: 401 },
      ],
      [
        // A null mark would raise 22004 in SQL; the route's schema must refuse it first.
        "marking not ordered without a true or false mark is rejected",
        () =>
          currentPlanId
            ? request(NOT_ORDERED, {
                method: "POST",
                json: { planId: currentPlanId, date: currentDelivery.days[0].date, notOrdered: null },
              })
            : stepFailure("no current plan_id"),
        { status: 400, body: ["error: invalid_request", (body) => jsonField(body, "error") === "invalid_request"] },
      ],
      [
        // The rated meal: marking it deletes its 5/5 rating; the steps below rate it again, so the upcoming
        // week's re-pick ends where it was.
        "marking a chosen meal of this week not ordered is saved",
        () => markRatedMeal(true),
        { status: 200, body: markedOneSlot(true) },
      ],
      [
        "rating a meal marked not ordered is refused",
        () => (ratedOptionId ? rate(ratedOptionId, RATING) : stepFailure("no rated option id")),
        { status: 409, body: ["error: not_rateable", (body) => jsonField(body, "error") === "not_rateable"] },
      ],
      [
        "undoing the not-ordered mark is saved",
        () => markRatedMeal(false),
        { status: 200, body: markedOneSlot(false) },
      ],
      [
        "the unmarked meal is rated again",
        () => (ratedOptionId ? rate(ratedOptionId, RATING) : stepFailure("no rated option id")),
        { status: 200, body: [`rating: ${RATING}`, (body) => jsonField(body, "rating") === RATING] },
      ],
      [
        "marking a whole day of this week not ordered covers every meal of it",
        () => markLastDay(true),
        { status: 200, body: markedLastDay(true) },
      ],
      [
        "undoing the whole-day mark covers every meal of it",
        () => markLastDay(false),
        { status: 200, body: markedLastDay(false) },
      ],
      [
        "older-week delivery for the signed-in user is stored",
        async () => {
          const result = await deliver(olderDelivery);
          olderPlanId = jsonField(result.body, "plan_id");
          return result;
        },
        { status: 200, body: ["account_created: false", (body) => jsonField(body, "account_created") === false] },
      ],
      [
        "marking a day older than today - 7 is locked",
        () =>
          olderPlanId
            ? request(NOT_ORDERED, {
                method: "POST",
                json: { planId: olderPlanId, date: olderDelivery.days[0].date, notOrdered: true },
              })
            : stepFailure("no older plan_id"),
        { status: 409, body: ["error: mark_locked", (body) => jsonField(body, "error") === "mark_locked"] },
      ],
      [
        // A first delivery of a started week is stored; only a changed re-send of one is refused.
        "past-week delivery for the signed-in user is stored",
        async () => {
          const result = await deliver(pastDelivery);
          pastPlanId = jsonField(result.body, "plan_id");
          return result;
        },
        { status: 200, body: ["account_created: false", (body) => jsonField(body, "account_created") === false] },
      ],
      [
        "past-week delivery for another user is stored",
        async () => {
          const result = await deliver(otherPastDelivery);
          otherPastPlanId = jsonField(result.body, "plan_id");
          return result;
        },
        { status: 200, body: ["account_created: false", (body) => jsonField(body, "account_created") === false] },
      ],
      [
        "history lists the past week as not saved",
        () => request("/history"),
        {
          status: 200,
          body: [
            `links to /history/<plan_id> marked "Not saved", and not to the current week or the other user's week`,
            (body) =>
              pastPlanId !== undefined &&
              currentPlanId !== undefined &&
              otherPastPlanId !== undefined &&
              historyItemFor(body, pastPlanId).includes("Not saved") &&
              historyItemFor(body, currentPlanId) === "" &&
              historyItemFor(body, otherPastPlanId) === "",
          ],
        },
      ],
      [
        "history week page shows its meal",
        () => (pastPlanId ? request(`/history/${pastPlanId}`) : stepFailure("no past plan_id")),
        {
          status: 200,
          body: [
            `contains "${pastName}" and "Not saved: suggested picks"`,
            (body) => body.includes(escapeHtml(pastName ?? "")) && showsNotSavedLabel(body),
          ],
        },
      ],
      [
        // The boundary week: "This week" until the Monday after it ends, so never in history before then.
        "history hides the current week",
        () => (currentPlanId ? request(`/history/${currentPlanId}`) : stepFailure("no current plan_id")),
        { status: 404, body: ["contains 'Plan not found'", (body) => body.includes("Plan not found")] },
      ],
      [
        "history hides another user's past week",
        () => (otherPastPlanId ? request(`/history/${otherPastPlanId}`) : stepFailure("no other user's plan_id")),
        { status: 404, body: ["contains 'Plan not found'", (body) => body.includes("Plan not found")] },
      ],
      [
        "history hides the upcoming week",
        () =>
          upcomingDeliveryPlanId ? request(`/history/${upcomingDeliveryPlanId}`) : stepFailure("no upcoming plan_id"),
        { status: 404, body: ["contains 'Plan not found'", (body) => body.includes("Plan not found")] },
      ],
      [
        "history rejects a malformed id",
        () => request("/history/not-a-uuid"),
        { status: 404, body: ["contains 'Plan not found'", (body) => body.includes("Plan not found")] },
      ],
      [
        "choose without session is rejected",
        () =>
          request(CHOOSE, {
            method: "POST",
            json: { planId: randomUUID(), optionId: randomUUID() },
            headers: { Cookie: "" },
          }),
        { status: 401 },
      ],
      [
        "swap in upcoming week is saved",
        async () => {
          const { nextWeek } = panels((await request("/dashboard")).body);
          upcomingPlanId = /data-plan-id="([^"]+)"/.exec(nextWeek)?.[1];
          swapOptionId = radioIdFor(nextWeek, swapName ?? "");
          return request(CHOOSE, { method: "POST", json: { planId: upcomingPlanId, optionId: swapOptionId } });
        },
        { status: 200, body: ["saved_at is set", (body) => typeof jsonField(body, "saved_at") === "string"] },
      ],
      [
        "dashboard shows the swap",
        () => request("/dashboard"),
        {
          status: 200,
          body: [
            `"Next week" has "${swapName}" checked and "Saved "`,
            (body) => {
              const { nextWeek } = panels(body);
              return isRadioChecked(nextWeek, swapOptionId) && nextWeek.includes("Saved ");
            },
          ],
        },
      ],
      [
        "current week is locked",
        async () => {
          const { thisWeek } = panels((await request("/dashboard")).body);
          // The function refuses before planId is used (it only re-reads recency after a save).
          const optionId = optionIdFor(thisWeek, currentName ?? "");
          return request(CHOOSE, { method: "POST", json: { planId: upcomingPlanId, optionId } });
        },
        { status: 409, body: ["error: plan_locked", (body) => jsonField(body, "error") === "plan_locked"] },
      ],
      [
        "unknown option is not found",
        () => request(CHOOSE, { method: "POST", json: { planId: upcomingPlanId, optionId: randomUUID() } }),
        { status: 404, body: ["error: not_found", (body) => jsonField(body, "error") === "not_found"] },
      ],
      [
        "invalid body is rejected",
        () => request(CHOOSE, { method: "POST", raw: "not json", headers: { "Content-Type": "application/json" } }),
        { status: 400, body: ["error: invalid_request", (body) => jsonField(body, "error") === "invalid_request"] },
      ],
      [
        // Same body as the stored one: a no-op that answers with the existing plan.
        "identical re-delivery returns the same plan",
        () => deliver(delivery),
        {
          status: 200,
          body: [
            "the same plan_id",
            (body) => upcomingPlanId !== undefined && jsonField(body, "plan_id") === upcomingPlanId,
          ],
        },
      ],
      [
        "identical re-delivery keeps the swap",
        () => request("/dashboard"),
        {
          status: 200,
          body: [
            `"Next week" has "${swapName}" checked and "Saved "`,
            (body) => {
              const { nextWeek } = panels(body);
              return isRadioChecked(nextWeek, swapOptionId) && nextWeek.includes("Saved ");
            },
          ],
        },
      ],
      [
        "re-delivery of the current week is refused",
        () => deliver(currentRedelivery),
        { status: 409, body: ["error: week_started", (body) => jsonField(body, "error") === "week_started"] },
      ],
      [
        "refused re-delivery leaves this week's plan",
        () => request("/dashboard"),
        {
          status: 200,
          body: [
            `"This week" contains "${currentName}"`,
            (body) => panels(body).thisWeek.includes(escapeHtml(currentName ?? "")),
          ],
        },
      ],
      ["re-delivery of the same week is stored", () => deliver(redelivery), { status: 200 }],
      [
        "dashboard shows the re-delivered week",
        () => request("/dashboard"),
        {
          status: 200,
          body: [
            `contains "${newName}" and not "${oldName}"`,
            (body) => body.includes(escapeHtml(newName ?? "")) && !body.includes(escapeHtml(oldName ?? "")),
          ],
        },
      ],
      [
        // The re-sent week keeps its provider_meal_ids, so the saved swap is carried over to the new option rows.
        "re-delivery keeps the swap",
        () => request("/dashboard"),
        {
          status: 200,
          body: [
            `"Next week" has "${swapName}" checked and "Saved ", not "Not saved yet"`,
            (body) => {
              const { nextWeek } = panels(body);
              const optionId = radioIdFor(nextWeek, swapName ?? "");
              return (
                optionId !== undefined &&
                isRadioChecked(nextWeek, optionId) &&
                nextWeek.includes("Saved ") &&
                !nextWeek.includes("Not saved yet")
              );
            },
          ],
        },
      ],
      [
        "re-delivery leaves this week alone",
        () => request("/dashboard"),
        {
          status: 200,
          body: [
            `"This week" contains "${currentName}"`,
            (body) => panels(body).thisWeek.includes(escapeHtml(currentName ?? "")),
          ],
        },
      ],
      [
        // Two future weeks: the upcoming one (saved with a swap) and this one, 7 days after it.
        "delivery of a later week for the signed-in user is stored",
        () => deliver(laterDelivery),
        { status: 200, body: ["account_created: false", (body) => jsonField(body, "account_created") === false] },
      ],
      [
        // The saved week counts as history from its save, including its own earlier days: the meal chosen
        // by the swap on the first day gives its repeat on the second day a note (later than any note from the
        // saved current week). The swapped-away meal is not chosen in the current week (its Monday option there
        // has the 1/5 meal's own id), so it still has no note.
        "Next week stays on the nearer week, with its same-week note",
        () => request("/dashboard"),
        {
          status: 200,
          body: [
            `no "${laterName}"; "Next week" has "${swapName}" checked, "Saved " and "${repeatNote}" on "${repeatName}", not on "${newName}"; "This week" has no note`,
            (body) => {
              const { thisWeek, nextWeek } = panels(body);
              const swappedAway = optionLabelFor(nextWeek, newName ?? "");
              const swapOption = radioIdFor(nextWeek, swapName ?? "");
              return (
                !body.includes(escapeHtml(laterName ?? "")) &&
                swapOption !== undefined &&
                isRadioChecked(nextWeek, swapOption) &&
                nextWeek.includes("Saved ") &&
                optionLabelFor(nextWeek, repeatName ?? "").includes(repeatNote ?? "") &&
                swappedAway !== "" &&
                !swappedAway.includes("In your plan") &&
                !thisWeek.includes("In your plan")
              );
            },
          ],
        },
      ],
      ...(SUPABASE_KEY
        ? [
            // Delivery round trip (risk #2): the edge-case fixture over HTTP, read back as its owner through
            // PostgREST and compared field by field with what docs/mo-delivery-contract.md promises.
            [
              "round trip: snapshot the smoke user's plans and options",
              async () => {
                const session = await passwordGrant(email, smokePassword);
                if (session.failure) return session.failure;
                smokeToken = session.token;
                const read = await readOwnPlans(smokeToken);
                smokeSnapshot = read.plans;
                return read;
              },
              { status: 200, body: ["a non-empty list of plans", () => (smokeSnapshot?.length ?? 0) > 0] },
            ],
            [
              "round trip: edge-case delivery for a new email creates the account",
              async () => {
                const result = await deliver(roundTripDelivery);
                roundTripPlanId = jsonField(result.body, "plan_id");
                return result;
              },
              { status: 200, body: ["account_created: true", (body) => jsonField(body, "account_created") === true] },
            ],
            [
              "round trip: the new account gets a password and signs in",
              async () => {
                if (!roundTripPlanId) return stepFailure("no round-trip plan_id");
                const session = await claimPlanOwner(roundTripPlanId, ROUND_TRIP_PASSWORD, roundTripEmail);
                if (session.failure) return session.failure;
                roundTripToken = session.token;
                return { status: 200, location: "", body: "" };
              },
              { status: 200 },
            ],
            [
              "round trip: owner reads the plan's provider, week_start, week_end, mo_run_id and raw_payload as sent",
              async () => {
                if (!roundTripToken) return stepFailure("no round-trip session");
                const read = await readOwnPlans(roundTripToken);
                if (!read.plans) return read;
                const plan = read.plans.find((p) => p.id === roundTripPlanId);
                if (!plan) return comparison(read.status, `plan ${roundTripPlanId} is not among the owner's plans`);
                const sent = JSON.parse(JSON.stringify(roundTripDelivery));
                const expected = {
                  provider: sent.provider,
                  week_start: sent.week_start,
                  week_end: sent.week_end,
                  mo_run_id: sent.run_id ?? null,
                  raw_payload: sent,
                };
                const actual = Object.fromEntries(Object.keys(expected).map((field) => [field, plan[field]]));
                return comparison(read.status, firstDifference(expected, actual));
              },
              { status: 200, body: noDifference },
            ],
            [
              `round trip: owner reads every option's ${OPTION_FIELDS.join(", ")} as the contract maps them`,
              async () => {
                if (!roundTripToken) return stepFailure("no round-trip session");
                const read = await readOwnPlans(roundTripToken);
                if (!read.plans) return read;
                const plan = read.plans.find((p) => p.id === roundTripPlanId);
                if (!plan) return comparison(read.status, `plan ${roundTripPlanId} is not among the owner's plans`);
                return comparison(
                  read.status,
                  firstDifference(expectedOptions(roundTripDelivery), storedOptions(plan), "options"),
                );
              },
              { status: 200, body: noDifference },
            ],
            [
              "round trip: another week for the same address in mixed case reaches the same account",
              async () => {
                const result = await deliver(roundTripLaterDelivery);
                roundTripLaterPlanId = jsonField(result.body, "plan_id");
                return result;
              },
              { status: 200, body: ["account_created: false", (body) => jsonField(body, "account_created") === false] },
            ],
            [
              "round trip: the owner reads both weeks",
              async () => {
                if (!roundTripToken) return stepFailure("no round-trip session");
                const read = await readOwnPlans(roundTripToken);
                if (!read.plans) return read;
                const ids = read.plans.map((p) => p.id);
                return comparison(
                  read.status,
                  firstDifference([roundTripPlanId, roundTripLaterPlanId], ids, "plan ids"),
                );
              },
              { status: 200, body: noDifference },
            ],
            [
              "round trip: the smoke user's plans and options are unchanged",
              async () => {
                if (!smokeToken || !smokeSnapshot) return stepFailure("no snapshot of the smoke user's plans");
                const read = await readOwnPlans(smokeToken);
                if (!read.plans) return read;
                return comparison(read.status, firstDifference(smokeSnapshot, read.plans, "plans"));
              },
              { status: 200, body: noDifference },
            ],
          ]
        : []),
      // Isolation (risk #3): a second signed-in user sends the smoke user's real ids to every route that takes
      // one, then (with SUPABASE_KEY) calls PostgREST directly with their own token. Every attempt is refused
      // or returns nothing, and the smoke user's state is unchanged. The pgTAP twin is
      // supabase/tests/second_user_isolation.test.sql.
      [
        "second user: snapshot the smoke user's plans, options and ratings",
        async () => {
          if (!smokeUserId) return stepFailure("no smoke user id");
          const read = await readSmokeUserState();
          smokeState = read.state;
          const plans = smokeState?.plans ?? [];
          smokeNextPlanId = plans.find((plan) => plan.week_start === delivery.week_start)?.id;
          const later = plans.find((plan) => plan.week_start === laterDelivery.week_start);
          laterPlanId = later?.id;
          laterOptionId = later?.plan_meal_options.find((option) => !option.is_chosen)?.id;
          if (!smokeState) return read.result;
          // Targets the smoke user could still change, so a missing ownership check would show as a change.
          if (!smokeNextPlanId) return stepFailure("no smoke user's upcoming week");
          if (!later) return stepFailure("no smoke user's later week");
          if (later.saved_at !== null) return stepFailure("the smoke user's later week is already saved");
          if (!laterOptionId) return stepFailure("no unchosen option in the smoke user's later week");
          if (!smokeState.ratings.some((rating) => rating.option_id === ratedOptionId))
            return stepFailure("no rating on the smoke user's rated meal");
          return read.result;
        },
        { status: 200 },
      ],
      ...(SUPABASE_KEY
        ? [
            [
              // The second user's empty recency and ratings below mean something only if the owner has some.
              "second user: the smoke user's own recency and ratings on their upcoming week are not empty",
              async () => {
                if (!smokeNextPlanId) return stepFailure("no smoke user's upcoming plan");
                const session = await passwordGrant(email, smokePassword);
                if (session.failure) return session.failure;
                for (const fn of ["get_plan_recency", "get_plan_ratings"]) {
                  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
                    method: "POST",
                    headers: {
                      apikey: SUPABASE_KEY,
                      Authorization: `Bearer ${session.token}`,
                      "Content-Type": "application/json",
                    },
                    body: JSON.stringify({ p_plan_id: smokeNextPlanId }),
                  });
                  const body = await response.text();
                  if ((listRows(response.ok, body)?.length ?? 0) === 0)
                    return comparison(response.status, `rpc/${fn}: no rows for the owner (${body.slice(0, 200)})`);
                }
                return comparison(200, null);
              },
              { status: 200, body: noDifference },
            ],
          ]
        : []),
      [
        "second user: admin creates the second user",
        async () => {
          const result = await createSmokeUser(secondEmail, SECOND_PASSWORD);
          secondUserId = jsonField(result.body, "id");
          return result;
        },
        { status: 200 },
      ],
      [
        "second user: delivery for the second user is stored",
        () => deliver(secondDelivery),
        { status: 200, body: ["account_created: false", (body) => jsonField(body, "account_created") === false] },
      ],
      [
        "second user: signin accepts the second user's password",
        () =>
          requestAsSecond("/api/auth/signin", {
            method: "POST",
            form: { email: secondEmail, password: SECOND_PASSWORD },
          }),
        { status: 302, location: "/dashboard" },
      ],
      [
        "second user: dashboard shows their own week and none of the smoke user's meals",
        () => requestAsSecond("/dashboard"),
        {
          status: 200,
          body: [
            `contains "${secondName}" and none of the smoke user's own meal names`,
            (body) =>
              body.includes(escapeHtml(secondName ?? "")) &&
              // The names the smoke user's own dashboard shows (this week and the next).
              [currentName, newName, repeatName, plantedName, neverAgainName].every(
                (name) => name !== undefined && !body.includes(escapeHtml(name)),
              ),
          ],
        },
      ],
      [
        "second user: choosing the smoke user's option is not found",
        () =>
          laterOptionId
            ? requestAsSecond(CHOOSE, { method: "POST", json: { planId: laterPlanId, optionId: laterOptionId } })
            : stepFailure("no smoke user's option"),
        { status: 404, body: ["error: not_found", (body) => jsonField(body, "error") === "not_found"] },
      ],
      [
        // planId only re-reads recency (src/lib/plan-save.ts), unchecked against the option, so the save of
        // the second user's own option succeeds. The smoke user sees a note on that plan ("Next week stays on
        // the nearer week, with its same-week note"); RLS must hide it from the second user.
        "second user: choosing their own option with the smoke user's planId returns none of their recency",
        async () => {
          if (!smokeNextPlanId) return stepFailure("no smoke user's upcoming plan");
          const { nextWeek } = panels((await requestAsSecond("/dashboard")).body);
          const optionId = radioIdFor(nextWeek, swapName ?? "");
          return optionId
            ? requestAsSecond(CHOOSE, { method: "POST", json: { planId: smokeNextPlanId, optionId } })
            : stepFailure(`no "${swapName}" in the second user's "Next week"`);
        },
        {
          status: 200,
          body: [
            "saved_at is set, and recency has none of the smoke user's option ids or dates",
            (body) => {
              const recency = jsonField(body, "recency");
              const options = smokeState?.plans.flatMap((plan) => plan.plan_meal_options) ?? [];
              const ids = new Set(options.map((option) => option.id));
              const dates = new Set(options.map((option) => option.meal_date));
              return (
                options.length > 0 &&
                typeof jsonField(body, "saved_at") === "string" &&
                typeof recency === "object" &&
                recency !== null &&
                Object.entries(recency).every(([id, date]) => !ids.has(id) && !dates.has(date))
              );
            },
          ],
        },
      ],
      [
        "second user: confirming the smoke user's plan is not found",
        () =>
          laterPlanId
            ? requestAsSecond(CONFIRM, { method: "POST", json: { planId: laterPlanId } })
            : stepFailure("no smoke user's later plan"),
        { status: 404, body: ["error: not_found", (body) => jsonField(body, "error") === "not_found"] },
      ],
      [
        "second user: rating the smoke user's meal is not found",
        () =>
          ratedOptionId
            ? requestAsSecond(RATINGS, { method: "POST", json: { optionId: ratedOptionId, rating: 4 } })
            : stepFailure("no rated option id"),
        { status: 404, body: ["error: not_found", (body) => jsonField(body, "error") === "not_found"] },
      ],
      [
        "second user: clearing the smoke user's rating is not found",
        () =>
          ratedOptionId
            ? requestAsSecond(RATINGS, { method: "POST", json: { optionId: ratedOptionId, rating: null } })
            : stepFailure("no rated option id"),
        { status: 404, body: ["error: not_found", (body) => jsonField(body, "error") === "not_found"] },
      ],
      [
        "second user: marking the smoke user's meal as not eaten is not found",
        () =>
          ratedOptionId
            ? requestAsSecond(RATINGS, { method: "POST", json: { optionId: ratedOptionId, rating: NOT_EATEN } })
            : stepFailure("no rated option id"),
        { status: 404, body: ["error: not_found", (body) => jsonField(body, "error") === "not_found"] },
      ],
      [
        "second user: marking the smoke user's meal not ordered is not found",
        () => markRatedMeal(true, secondJar),
        { status: 404, body: ["error: not_found", (body) => jsonField(body, "error") === "not_found"] },
      ],
      [
        "second user: history hides the smoke user's past week",
        () => (pastPlanId ? requestAsSecond(`/history/${pastPlanId}`) : stepFailure("no past plan_id")),
        { status: 404, body: ["contains 'Plan not found'", (body) => body.includes("Plan not found")] },
      ],
      ...(SUPABASE_KEY
        ? [
            // The database API path itself: the anon key, PostgREST and the exposed schemas with the second
            // user's own session, where the app's extra user_id filters don't help. An authenticated JWT
            // gets 403 for 42501 (anon gets 401).
            [
              "second user: database API sign-in",
              async () => {
                const session = await passwordGrant(secondEmail, SECOND_PASSWORD);
                if (session.failure) return session.failure;
                secondToken = session.token;
                return { status: 200, location: "", body: "" };
              },
              { status: 200 },
            ],
            // The second user has a plan and its options but no rating or not-ordered mark.
            ...[
              ["weekly_plans", true],
              ["plan_meal_options", true],
              ["meal_ratings", false],
              ["plan_not_ordered_slots", false],
            ].map(([table, requireOwnRows]) => [
              `second user: database API GET ${table} returns only their own rows`,
              async () => {
                if (!secondToken || !secondUserId) return stepFailure("no second-user session");
                const result = await restAsSecondUser(`${table}?select=*`);
                const rows = listRows(result.status === 200, result.body);
                if (!rows) return result;
                const foreign = rows.find((row) => row.user_id !== secondUserId);
                if (foreign) return comparison(result.status, `${table}: a row of user ${foreign.user_id}`);
                if (requireOwnRows && rows.length === 0)
                  return comparison(result.status, `${table}: none of the second user's own rows`);
                return comparison(result.status, null);
              },
              { status: 200, body: noDifference },
            ]),
            // Writes are revoked from authenticated on every table (the message names the grant, not an RLS
            // check); UPDATE and DELETE aim at the smoke user's rows. Each row lists the smoke user's ids it uses.
            ...[
              [
                "weekly_plans",
                "POST",
                ["smokeUserId"],
                () => "weekly_plans",
                () => ({
                  user_id: smokeUserId,
                  provider: "smoke",
                  week_start: laterDelivery.week_start,
                  week_end: laterDelivery.week_end,
                  raw_payload: {},
                }),
              ],
              [
                "weekly_plans",
                "PATCH",
                ["laterPlanId"],
                () => `weekly_plans?id=eq.${laterPlanId}`,
                () => ({ saved_at: isoDate(Date.now()) }),
              ],
              ["weekly_plans", "DELETE", ["laterPlanId"], () => `weekly_plans?id=eq.${laterPlanId}`],
              [
                "plan_meal_options",
                "POST",
                ["laterPlanId", "smokeUserId"],
                () => "plan_meal_options",
                () => ({
                  plan_id: laterPlanId,
                  user_id: smokeUserId,
                  meal_date: laterDelivery.week_start,
                  meal_type: "lunch",
                  variant_index: 99,
                  provider_meal_id: "smoke-second-user",
                  name: "Smoke second-user insert",
                  score: 1,
                  is_recommended: false,
                }),
              ],
              [
                "plan_meal_options",
                "PATCH",
                ["laterOptionId"],
                () => `plan_meal_options?id=eq.${laterOptionId}`,
                () => ({ is_chosen: true }),
              ],
              ["plan_meal_options", "DELETE", ["laterOptionId"], () => `plan_meal_options?id=eq.${laterOptionId}`],
              [
                "meal_ratings",
                "POST",
                ["ratedOptionId", "smokeUserId"],
                () => "meal_ratings",
                () => ({ option_id: ratedOptionId, user_id: smokeUserId, rating: 1 }),
              ],
              [
                "meal_ratings",
                "PATCH",
                ["ratedOptionId"],
                () => `meal_ratings?option_id=eq.${ratedOptionId}`,
                () => ({ rating: 1 }),
              ],
              ["meal_ratings", "DELETE", ["ratedOptionId"], () => `meal_ratings?option_id=eq.${ratedOptionId}`],
            ].map(([table, method, needs, path, body]) => [
              `second user: database API ${method} on ${table} with the smoke user's ids is refused`,
              () => secondUserCall(needs, () => restAsSecondUser(path(), { method, json: body?.() })),
              { status: 403, body: pgError("42501", `permission denied for table ${table}`) },
            ]),
            // The definer RPCs check auth.uid(): the smoke user's ids answer not_found, as unknown ids do
            // (PostgREST v14.5 maps P0002 to 500; the body is what pins it).
            ...[
              ["choose_plan_option", ["laterOptionId"], () => ({ p_option_id: laterOptionId })],
              ["confirm_plan", ["laterPlanId"], () => ({ p_plan_id: laterPlanId })],
              ["rate_meal", ["ratedOptionId"], () => ({ p_option_id: ratedOptionId, p_rating: 4 })],
              ["rate_meal", ["ratedOptionId"], () => ({ p_option_id: ratedOptionId, p_rating: null }), " (clearing)"],
              ["mark_not_eaten", ["ratedOptionId"], () => ({ p_option_id: ratedOptionId })],
            ].map(([fn, needs, args, suffix = ""]) => [
              `second user: database API rpc/${fn}${suffix} with the smoke user's ids is not found`,
              () => secondUserCall(needs, () => restAsSecondUser(`rpc/${fn}`, { method: "POST", json: args() })),
              { status: 500, body: pgError("P0002", "not_found") },
            ]),
            // The invoker RPCs run under RLS: the smoke user's upcoming plan has a recency note and a rating for
            // its owner, and nothing for the second user.
            ...["get_plan_recency", "get_plan_ratings"].map((fn) => [
              `second user: database API rpc/${fn} for the smoke user's plan is empty`,
              () =>
                secondUserCall(["smokeNextPlanId"], () =>
                  restAsSecondUser(`rpc/${fn}`, { method: "POST", json: { p_plan_id: smokeNextPlanId } }),
                ),
              { status: 200, body: ["an empty list", (body) => listRows(true, body)?.length === 0] },
            ]),
            // The service-role-only RPCs: authenticated has no EXECUTE.
            ...[
              ["ingest_weekly_plan", [], ingestRpcArgs],
              ["pick_default_choices", ["laterPlanId"], () => ({ p_plan_id: laterPlanId })],
              [
                "auth_link_is_valid",
                [],
                () => ({ p_token_hash: "not-a-real-token-hash", p_type: "invite", p_lifetime_seconds: 86400 }),
              ],
            ].map(([fn, needs, args]) => [
              `second user: database API rpc/${fn} is refused`,
              () => secondUserCall(needs, () => restAsSecondUser(`rpc/${fn}`, { method: "POST", json: args() })),
              { status: 403, body: pgError("42501", `permission denied for function ${fn}`) },
            ]),
          ]
        : []),
      [
        "second user: the smoke user's plans, options and ratings are unchanged",
        async () => {
          if (!smokeState) return stepFailure("no snapshot of the smoke user's state");
          const read = await readSmokeUserState();
          if (!read.state) return read.result;
          return comparison(read.result.status, firstDifference(smokeState, read.state, "smoke user"));
        },
        { status: 200, body: noDifference },
      ],
      ["dashboard renders for signed-in user", () => request("/dashboard"), { status: 200 }],
      [
        "signout clears session",
        () => request("/api/auth/signout", { method: "POST" }),
        { status: 302, location: "/" },
      ],
      ["dashboard redirects after signout", () => request("/dashboard"), { status: 302, location: "/auth/signin" }],
      ...(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
        ? [
            [
              "invitation link is forwarded to the set-password page without signing in",
              async () => {
                jar.clear();
                const link = await generateLinkToken("invite", inviteEmail);
                inviteTokenHash = link.hash;
                return link.failure ?? openEmailLink("invite", link.hash);
              },
              {
                status: 302,
                location: [
                  "/auth/set-password?token_hash=…&type=invite",
                  (location) => {
                    const url = locationUrl(location);
                    return (
                      url.pathname === "/auth/set-password" &&
                      Boolean(url.searchParams.get("token_hash")) &&
                      url.searchParams.get("type") === "invite"
                    );
                  },
                ],
              },
            ],
            [
              "dashboard still redirects after opening the invitation link",
              () => request("/dashboard"),
              { status: 302, location: "/auth/signin" },
            ],
            [
              "set-password page shows the form for the invitation link",
              () =>
                inviteTokenHash ? openSetPasswordPage(inviteTokenHash, "invite") : stepFailure("no invitation token"),
              {
                status: 200,
                body: ["contains the form with the link's token", (body) => hasSetPasswordForm(body, true)],
              },
            ],
            [
              // The token survived the GET of the page above.
              "new password from the invitation signs the user in",
              () =>
                inviteTokenHash
                  ? postSetPassword(RESET_PASSWORD, { tokenHash: inviteTokenHash, type: "invite" })
                  : stepFailure("no invitation token"),
              { status: 302, location: "/dashboard" },
            ],
            [
              "used invitation link opened on the page shows the notice",
              () =>
                inviteTokenHash ? openSetPasswordPage(inviteTokenHash, "invite") : stepFailure("no invitation token"),
              { status: 200, body: ["shows the invalid-link message and no form", showsInvalidLinkNotice] },
            ],
            [
              "invited user's dashboard shows no upcoming plan yet",
              () => request("/dashboard"),
              {
                status: 200,
                body: ["contains 'No upcoming plan yet'", (body) => body.includes("No upcoming plan yet")],
              },
            ],
            [
              "reset request for an unknown email looks like a success",
              () => requestReset(unknownEmail),
              { status: 302, location: "/auth/forgot-password?sent=1" },
            ],
            [
              "reset request with an invalid email is rejected",
              () => requestReset("not-an-email"),
              { status: 302, location: "/auth/forgot-password?error=invalid_email" },
            ],
            [
              "old-style password-reset link is forwarded to the set-password page",
              async () => {
                jar.clear();
                const link = await generateLinkToken("recovery", email);
                recoveryTokenHash = link.hash;
                return link.failure ?? openEmailLink("recovery", link.hash);
              },
              { status: 302, location: "/auth/set-password?token_hash=" },
            ],
            [
              "set-password page shows the form for the link",
              () => (recoveryTokenHash ? openSetPasswordPage(recoveryTokenHash) : stepFailure("no reset token")),
              {
                status: 200,
                body: ["contains the form with the link's token", (body) => hasSetPasswordForm(body, true)],
              },
            ],
            [
              "too-short password is rejected and keeps the token",
              () =>
                recoveryTokenHash
                  ? postSetPassword(SHORT_PASSWORD, { tokenHash: recoveryTokenHash })
                  : stepFailure("no reset token"),
              {
                status: 302,
                location: [
                  "/auth/set-password with the same token and an error",
                  (location) => {
                    const url = locationUrl(location);
                    return (
                      url.pathname === "/auth/set-password" &&
                      url.searchParams.get("token_hash") === recoveryTokenHash &&
                      url.searchParams.get("type") === "recovery" &&
                      Boolean(url.searchParams.get("error"))
                    );
                  },
                ],
              },
            ],
            [
              // The token survived the GET of the page and the rejected password above.
              "new password from the link is saved and signs the user in",
              async () => {
                if (!recoveryTokenHash) return stepFailure("no reset token");
                const result = await postSetPassword(RESET_PASSWORD, { tokenHash: recoveryTokenHash });
                if (result.status === 302 && result.location.startsWith("/dashboard")) smokePassword = RESET_PASSWORD;
                return result;
              },
              { status: 302, location: "/dashboard" },
            ],
            [
              // The re-delivered week is the smoke user's, so this proves the session is theirs.
              "dashboard shows the smoke user's plan after the reset",
              () => request("/dashboard"),
              { status: 200, body: [`contains "${newName}"`, (body) => body.includes(escapeHtml(newName ?? ""))] },
            ],
            [
              "set-password page without a token refuses a signed-in session without the retry cookie",
              () => request("/auth/set-password"),
              {
                status: 200,
                body: ["shows the invalid-link message and no form", showsInvalidLinkNotice],
              },
            ],
            [
              "token-less save from a signed-in session without the retry cookie is refused",
              () => postSetPassword(RETRY_PASSWORD),
              { status: 302, location: "/auth/forgot-password?error=invalid_link" },
            ],
            [
              "signout after the reset",
              () => request("/api/auth/signout", { method: "POST" }),
              { status: 302, location: "/" },
            ],
            [
              "token-less save without a session is refused",
              () => postSetPassword(RETRY_PASSWORD),
              { status: 302, location: "/auth/forgot-password?error=invalid_link" },
            ],
            [
              "signin rejects the password from before the reset",
              () => request("/api/auth/signin", { method: "POST", form: { email, password } }),
              { status: 302, location: "/auth/signin?error=invalid_credentials" },
            ],
            [
              "signin accepts the new password",
              () => request("/api/auth/signin", { method: "POST", form: { email, password: smokePassword } }),
              { status: 302, location: "/dashboard" },
            ],
            [
              "used password-reset link is rejected",
              () => {
                jar.clear();
                // Nothing to reuse if no token was generated; fail rather than pass on a stand-in token.
                if (!recoveryTokenHash) return stepFailure("no password-reset token was generated");
                return postSetPassword(RETRY_PASSWORD, { tokenHash: recoveryTokenHash });
              },
              { status: 302, location: "/auth/forgot-password?error=invalid_link" },
            ],
            [
              "used password-reset link opened on the page shows the notice",
              () =>
                recoveryTokenHash
                  ? openSetPasswordPage(recoveryTokenHash)
                  : stepFailure("no password-reset token was generated"),
              { status: 200, body: ["shows the invalid-link message and no form", showsInvalidLinkNotice] },
            ],
            [
              "made-up password-reset token is rejected",
              () => postSetPassword(RETRY_PASSWORD, { tokenHash: "not-a-real-token-hash" }),
              { status: 302, location: "/auth/forgot-password?error=invalid_link" },
            ],
            [
              "made-up token opened on the page shows the notice",
              () => openSetPasswordPage("not-a-real-token-hash"),
              { status: 200, body: ["shows the invalid-link message and no form", showsInvalidLinkNotice] },
            ],
            [
              // A second reset link replaces the first. Uses the invited user, whose links no later step needs.
              "replaced password-reset link shows the notice and the newer one the form",
              async () => {
                const first = await generateLinkToken("recovery", inviteEmail);
                if (first.failure) return first.failure;
                const second = await generateLinkToken("recovery", inviteEmail);
                if (second.failure) return second.failure;
                const replaced = await openSetPasswordPage(first.hash);
                if (!showsInvalidLinkNotice(replaced.body))
                  return stepFailure("the replaced link did not show the invalid-link notice");
                return openSetPasswordPage(second.hash);
              },
              {
                status: 200,
                body: ["the newer link shows the form with its token", (body) => hasSetPasswordForm(body, true)],
              },
            ],
            [
              // Supabase refuses the current password (same_password) after the token was already used.
              "rejected save after the link opens a token-less retry",
              async () => {
                jar.clear();
                const link = await generateLinkToken("recovery", email);
                return link.failure ?? postSetPassword(smokePassword, { tokenHash: link.hash });
              },
              {
                status: 302,
                location: [
                  "/auth/set-password with an error, no token, and the retry cookie set",
                  (location) => {
                    const url = locationUrl(location);
                    return (
                      url.pathname === "/auth/set-password" &&
                      !url.searchParams.has("token_hash") &&
                      Boolean(url.searchParams.get("error")) &&
                      jar.has(PASSWORD_RETRY_COOKIE)
                    );
                  },
                ],
              },
            ],
            [
              "set-password page offers the retry form without a token",
              () => request("/auth/set-password"),
              { status: 200, body: ["contains the form without a token", (body) => hasSetPasswordForm(body, false)] },
            ],
            [
              "token-less retry saves the password",
              async () => {
                const result = await postSetPassword(RETRY_PASSWORD);
                if (result.status === 302 && result.location.startsWith("/dashboard")) smokePassword = RETRY_PASSWORD;
                return result;
              },
              {
                status: 302,
                location: [
                  "/dashboard, and the retry cookie is cleared",
                  (location) => location.startsWith("/dashboard") && !jar.has(PASSWORD_RETRY_COOKIE),
                ],
              },
            ],
            [
              "account created by a delivery claims itself with a reset link",
              async () => {
                jar.clear();
                const link = await generateLinkToken("recovery", newUserDelivery.user.email);
                return link.failure ?? postSetPassword(CLAIM_PASSWORD, { tokenHash: link.hash });
              },
              { status: 302, location: "/dashboard" },
            ],
            [
              "claimed account's dashboard shows its delivered week",
              () => request("/dashboard"),
              { status: 200, body: [`contains "${oldName}"`, (body) => body.includes(escapeHtml(oldName ?? ""))] },
            ],
            ...(MAILPIT_URL
              ? [
                  [
                    "reset request for the smoke user is accepted",
                    async () => {
                      jar.clear();
                      // generate_link above set recovery_sent_at; GoTrue refuses another send within max_frequency (1s).
                      await sleep(1500);
                      return requestReset(email);
                    },
                    { status: 302, location: "/auth/forgot-password?sent=1" },
                  ],
                  [
                    "reset email links to the set-password page",
                    async () => {
                      const result = await newestResetEmailLink(email);
                      if (result.status === 200) {
                        const params = locationUrl(result.location).searchParams;
                        emailLink = { tokenHash: params.get("token_hash"), type: params.get("type") };
                      }
                      return result;
                    },
                    {
                      status: 200,
                      location: [
                        "/auth/set-password?…type=recovery with a token",
                        (location) => {
                          const url = locationUrl(location);
                          return (
                            url.pathname === "/auth/set-password" &&
                            url.searchParams.get("type") === "recovery" &&
                            Boolean(url.searchParams.get("token_hash"))
                          );
                        },
                      ],
                    },
                  ],
                  [
                    "password from the reset email is saved",
                    async () => {
                      if (!emailLink?.tokenHash) return stepFailure("no link was read from the reset email");
                      const result = await postSetPassword(EMAIL_RESET_PASSWORD, emailLink);
                      if (result.status === 302 && result.location.startsWith("/dashboard"))
                        smokePassword = EMAIL_RESET_PASSWORD;
                      return result;
                    },
                    { status: 302, location: "/dashboard" },
                  ],
                ]
              : []),
            [
              "garbage invitation link is forwarded to the set-password page",
              () => {
                jar.clear();
                return openEmailLink("invite", "not-a-real-token-hash");
              },
              { status: 302, location: "/auth/set-password?token_hash=" },
            ],
            [
              "garbage invitation token is rejected on save",
              () => postSetPassword(RESET_PASSWORD, { tokenHash: "not-a-real-token-hash", type: "invite" }),
              { status: 302, location: "/auth/forgot-password?error=invalid_link" },
            ],
          ]
        : []),
      ["keepalive cron succeeds", () => request(KEEPALIVE_TRIGGER), { status: 200 }],
    ];

let failed = 0;
for (const [name, run, expected] of steps) {
  const actual = await run();
  const statusOk =
    typeof expected.status === "function" ? expected.status(actual.status) : actual.status === expected.status;
  const bodyOk = expected.body === undefined || expected.body[1](actual.body);
  // `location` is a prefix, or a `[label, check]` pair like `body`.
  const locationOk =
    expected.location === undefined ||
    (Array.isArray(expected.location)
      ? expected.location[1](actual.location)
      : actual.location.startsWith(expected.location));
  const ok = statusOk && bodyOk && locationOk;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  -> ${actual.status} ${actual.location}`);
  if (!ok) {
    failed++;
    const expectedStatus = typeof expected.status === "function" ? "non-2xx" : expected.status;
    console.log(
      `      expected ${expectedStatus} ${(Array.isArray(expected.location) ? expected.location[0] : expected.location) ?? ""}${expected.body ? `, body ${expected.body[0]}` : ""}`,
    );
    // JSON error bodies (e.g. a delivery's validation issues) are short and worth seeing; HTML pages are not.
    if (actual.body.startsWith("{")) console.log(`      got ${actual.body.slice(0, 500)}`);
  }
}

console.log(failed ? `\n${failed} step(s) failed` : "\nAll smoke steps passed");
process.exit(failed ? 1 : 0);
