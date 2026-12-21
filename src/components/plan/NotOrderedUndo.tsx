import { useNotOrdered } from "@/components/hooks/useNotOrdered";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { MealType } from "@/types";

interface NotOrderedUndoProps {
  planId: string;
  /** The meal's or the day's date, `YYYY-MM-DD`. */
  date: string;
  /** The marked meal's type; `null` for a day with every meal marked. */
  mealType: MealType | null;
  /** Names the meal or day for screen readers, e.g. "Lunch, Monday 5 October" or "Monday 5 October". */
  srContext: string;
}

/**
 * "Undo" of a meal or a whole day marked not ordered, through `/api/plans/not-ordered`, then reloads the page
 * (see `useNotOrdered`).
 */
export default function NotOrderedUndo({ planId, date, mealType, srContext }: NotOrderedUndoProps) {
  const { pending, locked, error, submit } = useNotOrdered();

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        type="button"
        variant="outline"
        size="sm"
        // While saving, stay focusable (a disabled button loses focus); the hook ignores the tap.
        aria-disabled={pending}
        disabled={locked}
        onClick={() => {
          void submit({ planId, date, mealType, notOrdered: false });
        }}
      >
        Undo<span className="sr-only">: {srContext}</span>
      </Button>
      {error && (
        <p role="alert" className={cn("text-right text-sm", locked ? "text-muted-foreground" : "text-destructive")}>
          {error}
        </p>
      )}
    </div>
  );
}
