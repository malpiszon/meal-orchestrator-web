import type { Ref } from "react";
import { Ellipsis } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { mealTypeLabel } from "@/lib/plans";
import type { MealType } from "@/types";

interface NotOrderedMenuProps {
  /** The day's meals not marked yet, in slot order: one "<Meal type> not ordered" item each. */
  mealTypes: MealType[];
  /** Read by screen readers after "More actions", e.g. "Monday 5 October". */
  srContext: string;
  /** While a request is in flight: the trigger stays focusable and the caller ignores the pick. */
  pending?: boolean;
  disabled?: boolean;
  /** Called with the picked meal type, or `null` for "Day not ordered". */
  onSelect: (mealType: MealType | null) => void;
  /** Called as the menu closes; `event.preventDefault()` keeps focus off the trigger, e.g. for a dialog opening. */
  onCloseAutoFocus?: (event: Event) => void;
  triggerRef?: Ref<HTMLButtonElement>;
}

/**
 * A day's "…" menu: "Day not ordered", then one item per meal not marked yet. The trigger is an icon button whose
 * negative margin trims it to the day title's line, so it centres on that line without making it taller.
 */
export default function NotOrderedMenu({
  mealTypes,
  srContext,
  pending = false,
  disabled = false,
  onSelect,
  onCloseAutoFocus,
  triggerRef,
}: NotOrderedMenuProps) {
  return (
    // Not modal: a modal menu locks the page's pointer events, which can stay locked when the confirmation
    // dialog opens from its item as the menu closes.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant="ghost"
          size="icon"
          className="-my-2 size-8"
          aria-disabled={pending}
          disabled={disabled}
        >
          <Ellipsis aria-hidden="true" className="text-muted-foreground" />
          <span className="sr-only">More actions: {srContext}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onCloseAutoFocus={onCloseAutoFocus}>
        <DropdownMenuItem
          onSelect={() => {
            onSelect(null);
          }}
        >
          Day not ordered
        </DropdownMenuItem>
        {mealTypes.length > 0 && <DropdownMenuSeparator />}
        {mealTypes.map((mealType) => (
          <DropdownMenuItem
            key={mealType}
            onSelect={() => {
              onSelect(mealType);
            }}
          >
            {mealTypeLabel(mealType)} not ordered
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
