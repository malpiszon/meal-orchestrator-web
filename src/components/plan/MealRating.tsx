import { Ban, Utensils } from "lucide-react";
import type { ReactNode } from "react";
import { useMealRating } from "@/components/hooks/useMealRating";
import { Button } from "@/components/ui/button";
import { NOT_EATEN, NOT_EATEN_LABEL, RATING_FACES, type StoredRating } from "@/lib/ratings";
import { cn } from "@/lib/utils";

interface MealRatingProps {
  optionId: string;
  /** The meal's name, read by screen readers with "How was it?" so each group names its meal. */
  mealName: string;
  /** The user's stored rating of this meal (1-5) or its `NOT_EATEN` mark; `null` when there is neither. */
  initialRating: StoredRating | null;
}

/**
 * Cutlery inside a "no" sign: lucide's `UtensilsCrossed` alone reads as "restaurant", not "didn't eat".
 * Toned down next to the faces; while pressed it takes the button's own colour, as red on the primary fill is hard
 * to read.
 */
function NoMealIcon({ pressed }: { pressed: boolean }) {
  return (
    <span aria-hidden="true" className="relative flex items-center justify-center">
      <Ban className={cn("size-6", !pressed && "text-destructive/70")} strokeWidth={1.75} />
      <Utensils className={cn("absolute size-3", !pressed && "text-muted-foreground")} strokeWidth={3} />
    </span>
  );
}

/**
 * "How was it?", the five faces and, apart from the scale, "Didn't eat" as toggle buttons, saved on every tap
 * (see `useMealRating`).
 * The root carries `data-rating-option-id`, which the smoke test reads.
 */
export default function MealRating({ optionId, mealName, initialRating }: MealRatingProps) {
  const { rating, pending, locked, error, rate } = useMealRating(optionId, initialRating);

  /** The toggle button of one choice: a face or "Didn't eat". */
  function choice(value: StoredRating, label: string, content: ReactNode) {
    const selected = rating === value;
    return (
      <Button
        key={value}
        type="button"
        size="icon"
        variant={selected ? "default" : "outline"}
        aria-pressed={selected}
        aria-label={label}
        title={label}
        // While saving, stay focusable (a disabled button loses focus); the hook ignores the tap.
        aria-disabled={pending}
        disabled={locked}
        onClick={() => {
          void rate(value);
        }}
        className="size-8 text-base"
      >
        {content}
      </Button>
    );
  }

  return (
    <div data-rating-option-id={optionId} className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {/* The minimum width keeps the buttons in place when the text changes. */}
        <p className="text-muted-foreground min-w-20 text-sm">
          {rating === NOT_EATEN ? NOT_EATEN_LABEL : "How was it?"}
        </p>
        <div role="group" aria-label={`How was it? ${mealName}`} className="flex gap-1.5">
          {RATING_FACES.map((face) => choice(face.value, face.label, <span aria-hidden="true">{face.emoji}</span>))}
          {/* Darker than `bg-border`, which the buttons' own outlines use. */}
          <div aria-hidden="true" className="bg-muted-foreground/50 my-1 w-px shrink-0" />
          {choice(NOT_EATEN, NOT_EATEN_LABEL, <NoMealIcon pressed={rating === NOT_EATEN} />)}
        </div>
      </div>
      {error && (
        <p role="alert" className={cn("text-sm", locked ? "text-muted-foreground" : "text-destructive")}>
          {error}
        </p>
      )}
    </div>
  );
}
