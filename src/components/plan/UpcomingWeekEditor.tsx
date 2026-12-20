import { CircleAlert, History, Star } from "lucide-react";
import { slotKey, usePlanChoices } from "@/components/hooks/usePlanChoices";
import NotOrderedMenu from "@/components/plan/NotOrderedMenu";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatRecency, mealTypeLabel } from "@/lib/plans";
import { ratingFace } from "@/lib/ratings";
import { cn } from "@/lib/utils";
import type { PlanMealOption, PlanSlot } from "@/types";

/** The fields of an option the editor shows; `meal_type` and `variant_index` are kept for grouping. */
export type EditorOption = Pick<
  PlanMealOption,
  "id" | "meal_date" | "meal_type" | "variant_index" | "name" | "score" | "justifications" | "is_chosen"
>;

/** A grouped slot reduced to what the editor reads, so each option is serialized into the page once. */
export type EditorSlot = Pick<PlanSlot<EditorOption>, "mealType" | "options" | "starredIds" | "notOrdered"> & {
  chosenId: string;
};

/** A grouped day plus its label, formatted on the server so the browser's ICU can't change it on hydration. */
export interface EditorDay {
  date: string;
  label: string;
  slots: EditorSlot[];
}

interface UpcomingWeekEditorProps {
  planId: string;
  /** `formatWeekRange` of the plan. */
  weekLabel: string;
  /** `formatEditableUntil` of the plan's `week_start`. */
  editableUntil: string;
  /** `formatSavedAt` of the plan's `saved_at`; `null` when never saved. */
  savedAtLabel: string | null;
  /**
   * `groupPlanOptions` of the plan's options (with its ratings and not-ordered marks), reduced to `EditorSlot`s,
   * each day with its `formatDayLabel`.
   */
  days: EditorDay[];
  /** Option id → last earlier planned date (`getPlanRecency`). */
  recency: Record<string, string>;
  /** Option id → the latest earlier rating of its meal, 1-5 (`getPlanRatings`). Static: swaps don't change it. */
  ratings: Record<string, number>;
}

interface SlotFieldsetProps {
  slot: EditorSlot;
  name: string;
  /** The day's `formatDayLabel`, read by screen readers with the slot's "Undo". */
  dayLabel: string;
  chosenId: string | undefined;
  /** Whether the slot is marked not ordered: it shows "Not ordered" and "Undo" in place of its options. */
  notOrdered: boolean;
  recency: Record<string, string>;
  ratings: Record<string, number>;
  disabled: boolean;
  /** While a request is in flight: "Undo" stays focusable (`aria-disabled`) and the hook ignores the tap. */
  pending: boolean;
  locked: boolean;
  onChoose: (optionId: string) => void;
  /** Undoes the slot's not-ordered mark. */
  onUndo: () => void;
}

/**
 * One meal slot: a native radio group with every option, best first; once marked not ordered (from the day's
 * "…" menu), only "Not ordered" and "Undo" (which keeps the chosen dish).
 */
function SlotFieldset({
  slot,
  name,
  dayLabel,
  chosenId,
  notOrdered,
  recency,
  ratings,
  disabled,
  pending,
  locked,
  onChoose,
  onUndo,
}: SlotFieldsetProps) {
  if (notOrdered) {
    return (
      <div className="flex flex-col gap-2 border-t pt-4 first:border-t-0 first:pt-0">
        <h4 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
          {mealTypeLabel(slot.mealType)}
        </h4>
        <div className="flex items-center justify-between gap-3">
          <p className="font-medium">Not ordered</p>
          <Button type="button" variant="outline" size="sm" aria-disabled={pending} disabled={locked} onClick={onUndo}>
            Undo<span className="sr-only">: {`${mealTypeLabel(slot.mealType)}, ${dayLabel}`}</span>
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="border-t pt-4 first:border-t-0 first:pt-0">
      {/* min-w-0: a fieldset's default min-width is its content, which would overflow on a phone. */}
      <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-2">
        <legend className="text-muted-foreground mb-2 text-xs font-medium tracking-wide uppercase">
          {mealTypeLabel(slot.mealType)}
        </legend>
        {slot.options.map((option) => {
          const selected = option.id === chosenId;
          const lastPlannedOn = recency[option.id];
          const lastRating = option.id in ratings ? ratingFace(ratings[option.id]) : undefined;
          return (
            <label
              key={option.id}
              className={cn(
                "has-focus-visible:ring-ring/50 flex items-start gap-3 rounded-lg border p-3 transition-colors has-focus-visible:ring-[3px]",
                selected ? "border-primary bg-accent text-accent-foreground" : "hover:bg-accent/50",
                disabled ? "cursor-not-allowed" : "cursor-pointer",
              )}
            >
              <input
                type="radio"
                name={name}
                value={option.id}
                checked={selected}
                onChange={() => {
                  onChoose(option.id);
                }}
                className="accent-primary mt-0.5 size-4 shrink-0"
              />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex items-start justify-between gap-2">
                  <span className={cn("min-w-0 break-words", selected && "font-medium")}>{option.name}</span>
                  <div className="flex shrink-0 items-center gap-1">
                    {slot.starredIds.includes(option.id) && (
                      <Badge variant="outline">
                        <Star aria-hidden="true" className="text-primary fill-current" />
                        <span className="sr-only">Top pick</span>
                      </Badge>
                    )}
                    <Badge variant={selected ? "default" : "secondary"}>
                      {option.score}/10<span className="sr-only"> score</span>
                    </Badge>
                  </div>
                </div>
                {lastPlannedOn && (
                  <span className="text-primary flex items-center gap-1 text-sm font-medium">
                    <History aria-hidden="true" className="size-3.5 shrink-0" />
                    {formatRecency(option.meal_date, lastPlannedOn)}
                  </span>
                )}
                {lastRating && (
                  <span className="text-muted-foreground text-sm">
                    Last rated <span aria-hidden="true">{lastRating.emoji}</span> {lastRating.label}
                  </span>
                )}
                {option.justifications.length > 0 && (
                  <ul className="text-muted-foreground flex flex-col gap-1 text-sm">
                    {option.justifications.map((justification, index) => (
                      <li key={index} className="flex gap-2">
                        <span aria-hidden="true">{justification.icon}</span>
                        <span>{justification.text}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </label>
          );
        })}
      </fieldset>
    </div>
  );
}

/**
 * The editable "Next week": every option of every slot as a native radio, saved on every change.
 * The root carries `data-plan-id` and each radio its option id as `value`, which the smoke test reads.
 */
export default function UpcomingWeekEditor({
  planId,
  weekLabel,
  editableUntil,
  savedAtLabel: initialSavedAtLabel,
  days,
  recency: initialRecency,
  ratings,
}: UpcomingWeekEditorProps) {
  // Per plan, as in WeekPlan.astro; useId would restart per island and could clash with PlanTabs.
  const headingId = `week-heading-${planId}`;
  const initialChosen = Object.fromEntries(
    days.flatMap((day) => day.slots.map((slot) => [slotKey(day.date, slot.mealType), slot.chosenId])),
  );
  const initialNotOrdered = days.flatMap((day) =>
    day.slots.filter((slot) => slot.notOrdered).map((slot) => slotKey(day.date, slot.mealType)),
  );
  const { chosen, notOrdered, savedAtLabel, recency, pending, saving, locked, error, choose, confirm, markNotOrdered } =
    usePlanChoices({
      planId,
      initialChosen,
      initialSavedAtLabel,
      initialRecency,
      initialNotOrdered,
    });
  const disabled = pending || locked;

  // A mark isn't a save: while one is in flight the status line keeps its "Saved" / "Not saved yet" text.
  let status: string;
  if (saving) {
    status = "Saving…";
  } else if (savedAtLabel) {
    status = `Saved ${savedAtLabel} · Editable until ${editableUntil}`;
  } else {
    status = `Not saved yet · Editable until ${editableUntil}`;
  }

  return (
    <section aria-labelledby={headingId} data-plan-id={planId} className="flex flex-col gap-4">
      <div>
        <p className="text-muted-foreground text-sm">Next week</p>
        <h2 id={headingId} className="text-xl font-semibold">
          {weekLabel}
        </h2>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p aria-live="polite" className="text-muted-foreground text-sm">
          {status}
        </p>
        {savedAtLabel === null && !locked && (
          <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={confirm}>
            Keep these picks
          </Button>
        )}
      </div>
      {error && (
        <Alert variant={locked ? "default" : "destructive"}>
          <CircleAlert />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {days.length === 0 && <p className="text-muted-foreground text-sm">This plan has no meals to show.</p>}
      {days.map((day) => {
        const keys = day.slots.map((slot) => slotKey(day.date, slot.mealType));

        // As on "This week": a day with every meal marked is one compact line with "Undo".
        if (keys.length > 0 && keys.every((key) => notOrdered.has(key))) {
          return (
            <Card key={day.date} className="gap-0 py-0">
              <div className="flex flex-wrap items-center gap-2 px-6 py-4">
                <h3 className="leading-none font-semibold">{day.label}</h3>
                <span className="text-muted-foreground ml-auto text-sm">Not ordered</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  // While saving, stay focusable (a disabled button loses focus); the hook ignores the tap.
                  aria-disabled={pending}
                  disabled={locked}
                  onClick={() => {
                    void markNotOrdered(day.date, null, keys, false);
                  }}
                >
                  Undo<span className="sr-only">: {day.label}</span>
                </Button>
              </div>
            </Card>
          );
        }
        return (
          <Card key={day.date} className="gap-4">
            <CardHeader>
              <CardTitle>
                <h3>{day.label}</h3>
              </CardTitle>
              <CardAction>
                <NotOrderedMenu
                  mealTypes={day.slots
                    .filter((slot) => !notOrdered.has(slotKey(day.date, slot.mealType)))
                    .map((slot) => slot.mealType)}
                  srContext={day.label}
                  pending={pending}
                  disabled={locked}
                  onSelect={(mealType) => {
                    void markNotOrdered(day.date, mealType, mealType ? [slotKey(day.date, mealType)] : keys, true);
                  }}
                />
              </CardAction>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {day.slots.map((slot) => {
                const key = slotKey(day.date, slot.mealType);
                return (
                  <SlotFieldset
                    key={key}
                    slot={slot}
                    name={key}
                    dayLabel={day.label}
                    chosenId={chosen[key]}
                    notOrdered={notOrdered.has(key)}
                    recency={recency}
                    ratings={ratings}
                    disabled={disabled}
                    pending={pending}
                    locked={locked}
                    onChoose={(optionId) => {
                      choose(key, optionId);
                    }}
                    onUndo={() => {
                      void markNotOrdered(day.date, slot.mealType, [key], false);
                    }}
                  />
                );
              })}
            </CardContent>
          </Card>
        );
      })}
    </section>
  );
}
