# Frame Brief: Mark a whole day or a single meal as not ordered

> Framing step before /10x-plan. This document captures what is _actually_
> at issue, separated from what was initially assumed.

## Reported Observation

- Some days nothing is ordered (for example travel), but mo-web always shows MO's full menu for every day of the week.
- On some days one meal is dropped from the order (for example dessert after getting cake at an event), and mo-web can't show that.
- For weeks a user never saved in mo-web, the suggested picks are treated as chosen, which often isn't true.

## Initial Framing (preserved)

- **User's stated cause or approach**: mo-web has no way to mark "no order" for a day or for a single meal.
- **User's proposed direction**: add a "not ordered" mark for a whole day and for a single meal. For weeks the user didn't save, mark every day as unchosen instead of using the defaults.
- **Pre-dispatch narrowing**: the three observations overlap: "the first two mean the third". No harm seen in the user's own account yet. Another user in the household (the user's wife) has seen it in her profile: rating prompts for meals she didn't pick, and meals shown as her plan. Unsaved weeks are other users' weeks, not the user's own.

## Dimension Map

1. **Slot model has no "nothing" state** ← initial framing. Every slot always has exactly one chosen option.
2. **Unsaved week = "unknown" or "not ordered"**: the proposed default for unsaved weeks assumes those weeks weren't ordered.
3. **Week-level lock vs. per-day order changes**: mo-web stops all changes on the Sunday before the week starts, but the provider accepts changes up to about 2 days before each meal day.
4. **Plan vs. order vs. eating**: "not ordered" overlaps the parked "Didn't eat" item and the PRD Non-Goal that history tracks plans, not what was eaten.

## Hypothesis Investigation

Investigated by reading the code and docs directly; the relevant code is small, so no sub-agents were spawned.

| Hypothesis                             | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Verdict                                                    |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| 1: No "nothing" state                  | `supabase/migrations/20261003120000_plan_choices.sql:5,9`: every slot starts with `is_chosen = is_recommended`, and re-delivery resets it; the partial unique index (`:18`) allows zero chosen rows, but no function produces that. Ratings require the chosen option (`docs/api.md:108`). MO can't leave days out: `days` and `meals` need at least one entry each (`src/lib/mo-delivery.ts:69,94`).                                                                                                                                                                                         | STRONG                                                     |
| 2: Unsaved means "unknown", not "none" | Already partly treated as unknown: recency notes ignore unsaved plans (FR-008 update 2026-10-06, "better no reminder than a false one", `docs/api.md:102`), and history labels such weeks "Not saved: suggested picks" (`docs/api.md:69`). Still treated as known: "This week" asks for ratings on suggested picks (`docs/api.md:108`), the "All rated" collapse (`:110`) and the nutrition summary (`src/pages/dashboard.astro`). User: the wife's unsaved weeks were **mostly ordered** at the provider, just not recorded in mo-web; only sometimes was nothing ordered or a dish skipped. | STRONG: unsaved ≠ not ordered                              |
| 3: Lock timing                         | Lock at the week's first day (`docs/api.md:81`; PRD Non-Goal, `prd.md:242`: "mo-web only stops changes once a plan's first day arrives"). "This week" is read-only (`docs/api.md:66`). User: no-order decisions happen both before the lock and during the week, because the provider allows cancelling or changing about 2 days before each meal day.                                                                                                                                                                                                                                        | STRONG                                                     |
| 4: Order vs. eating                    | The parked "Didn't eat" item (`roadmap.md:304`) lists "cancelled" next to "given away, spoiled". Non-Goal `prd.md:241`: history tracks planned choices, not consumption. A cancelled order is an order fact; given away or spoiled is about eating.                                                                                                                                                                                                                                                                                                                                           | WEAK: a boundary to draw, not where the problem comes from |

## Narrowing Signals

- An unsaved week mostly means the user ordered at the provider and didn't record it in mo-web. So "unsaved → every day not ordered" would replace one false record (the defaults) with another (no order). Ruled out as a default.
- No-order decisions are made during the week as well, so a mark that only works before the Sunday lock covers the travel case but not the dessert case.
- Changing the chosen dish mid-week, within the provider's window, has the same timing problem. The user named it a separate problem and kept it out of scope.
- The harm seen so far: rating prompts and plan display in the wife's account. Recency notes are already protected.

## Cross-System Convention

The project already settled the same question once: FR-008 (2026-10-06) decided that mo-web can't tell what a never-saved week contained, so it claims nothing about it rather than something false. The reframe extends that existing rule from recency notes to the rest of the pages. It doesn't introduce a new principle.

## Reframed (or Confirmed) Problem Statement

> **The actual problem to plan around is**: mo-web treats every slot as "ordered: the chosen or suggested meal". In reality a slot is in one of three states: a known meal, known nothing (not ordered), or unknown (never recorded). mo-web can store none of the last two, and its week-level lock prevents recording no-order decisions made during the week.

The initial framing is right for days and meals the user marks themselves: a "not ordered" state for a day and for a single meal is needed. It is wrong for unsaved weeks. Evidence from the household says those were mostly ordered, so marking them "not ordered" would be a new false record. They are "unknown", a separate state the system partly honours already (recency notes, the history label) and partly doesn't (rating prompts, "This week" display, "All rated", the nutrition summary). The dessert case also needs the mark to stay editable after the Sunday lock, which conflicts with PRD Non-Goal `prd.md:242` as written.

## Confidence

**HIGH**: the code evidence is direct, and the user's answers decided both forks (unsaved weeks were mostly ordered; decisions are made during the week).

## What Changes for /10x-plan

The plan should cover two concepts, not one: a user-set "not ordered" mark (per day and per meal, editable until a cut-off later than the Sunday lock), and how pages treat an unsaved week as "unknown". The PRD needs updating first:

- `prd.md:242`: the lock wording.
- `prd.md:241`: the consumption Non-Goal versus "not ordered".
- FR-008 and FR-013: what counts in recency notes and what can be rated.

Decisions to bring to the plan:

- Whether an unsaved week keeps its rating prompts (it was mostly ordered).
- Where the mark's cut-off falls, given that provider deadlines aren't mirrored.
- Whether the "cancelled" case moves out of the parked "Didn't eat" item into this change.

Changing a dish during the week stays out of scope.

## References

- Source files: `supabase/migrations/20261003120000_plan_choices.sql:5,9,18`; `src/lib/mo-delivery.ts:69,94`; `docs/api.md:66,69,81,102,108,110`; `src/pages/dashboard.astro` (nutrition summary)
- PRD: `context/foundation/prd.md:170` (FR-008 update), `:241-242` (Non-Goals)
- Roadmap: `context/foundation/roadmap.md:304` (parked "Didn't eat" mark)
- Related research: none
- Investigation tasks: none (investigated inline)
