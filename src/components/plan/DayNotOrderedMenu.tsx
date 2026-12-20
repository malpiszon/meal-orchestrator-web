import { useRef, useState } from "react";
import { useNotOrdered } from "@/components/hooks/useNotOrdered";
import { useRatedOptions } from "@/components/hooks/useRatedOptions";
import NotOrderedMenu from "@/components/plan/NotOrderedMenu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { mealTypeLabel } from "@/lib/plans";
import { cn } from "@/lib/utils";
import type { MealType } from "@/types";

interface DayNotOrderedMenuProps {
  planId: string;
  /** The day's date, `YYYY-MM-DD`. */
  date: string;
  /** The day's meals not marked yet, in slot order, each with its chosen option. */
  meals: { mealType: MealType; optionId: string }[];
  /** Every chosen option of the day, which "Day not ordered" covers. */
  optionIds: string[];
  /**
   * Those of `optionIds` rated when the page was rendered. Marking a rated meal deletes its rating, so it asks
   * first; ratings saved on the page since are followed through `useRatedOptions`.
   */
  ratedOptionIds: string[];
  /** Names the day for screen readers, e.g. "Monday 5 October". */
  srContext: string;
}

/**
 * A day's "…" menu on a server-rendered week: marks the whole day or one of its meals not ordered through
 * `/api/plans/not-ordered`, then reloads the page (see `useNotOrdered`). Marking a rated meal, or a day with
 * one, asks first, since the rating is deleted.
 */
export default function DayNotOrderedMenu({
  planId,
  date,
  meals,
  optionIds,
  ratedOptionIds,
  srContext,
}: DayNotOrderedMenuProps) {
  const { pending, locked, error, submit } = useNotOrdered();
  const rated = useRatedOptions(optionIds, ratedOptionIds);
  // The dialog's target is kept apart from its open state, so its text doesn't change while it animates closed.
  const [confirming, setConfirming] = useState(false);
  const [target, setTarget] = useState<MealType | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // Set by the menu item that opens the dialog, so the closing menu leaves focus to the dialog.
  const openingDialog = useRef(false);

  function mark(mealType: MealType | null): void {
    void submit({ planId, date, mealType, notOrdered: true });
  }

  /** Whether marking `mealType` (or with `null` the day) deletes a rating. */
  function hasRating(mealType: MealType | null): boolean {
    if (mealType === null) return optionIds.some((id) => rated.has(id));
    const meal = meals.find((candidate) => candidate.mealType === mealType);
    return meal !== undefined && rated.has(meal.optionId);
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <NotOrderedMenu
        mealTypes={meals.map((meal) => meal.mealType)}
        srContext={srContext}
        pending={pending}
        disabled={locked}
        triggerRef={triggerRef}
        onSelect={(mealType) => {
          // A mark is in flight and the page reloads when it lands: don't open the dialog for a pick it would drop.
          if (pending) return;
          if (hasRating(mealType)) {
            openingDialog.current = true;
            setTarget(mealType);
            setConfirming(true);
          } else {
            mark(mealType);
          }
        }}
        onCloseAutoFocus={(event) => {
          if (openingDialog.current) {
            event.preventDefault();
            openingDialog.current = false;
          }
        }}
      />
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent
          // Opened from the menu, the dialog has no trigger of its own: give focus back to the "…" button.
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            triggerRef.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {target ? `Mark ${mealTypeLabel(target).toLowerCase()} as not ordered?` : "Mark the day as not ordered?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {target ? "Its rating will be deleted." : "The ratings of its meals will be deleted."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                mark(target);
              }}
            >
              Mark as not ordered
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {error && (
        <p role="alert" className={cn("text-right text-sm", locked ? "text-muted-foreground" : "text-destructive")}>
          {error}
        </p>
      )}
    </div>
  );
}
