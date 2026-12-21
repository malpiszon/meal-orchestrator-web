# Repository Guidelines

Astro 7 SSR app with React 19 islands, Tailwind 4, Supabase auth, and shadcn/ui components, deployed to Cloudflare Workers.

## Hard rules

- API routes export uppercase `GET`/`POST` handlers (Astro ignores lowercase ones) and `const prerender = false` (app runs `output: "server"`, see `@astro.config.mjs`), and validate input with zod.
- Use the `cn()` helper from `@/lib/utils` for Tailwind class merging; never concatenate class strings manually.
- No Next.js directives (`"use client"`, etc.) in React components.
- New Supabase tables must enable RLS with granular per-operation, per-role policies.
- Deploy target is Cloudflare **Workers** (`npx wrangler deploy`), never Pages (`wrangler pages …`); see `@context/foundation/infrastructure.md`.
- Style with design tokens (`bg-background`, `text-muted-foreground`, `bg-primary`, …, defined in `src/styles/global.css`) and shadcn component variants; never hard-code palette colours (`white/*`, `blue-500`, hex) and never pass colour classes to a shadcn component via `className` (tailwind-merge makes them override the variant). Layout classes (`w-full`, spacing) are fine.
- Never use shadcn `asChild` from `.astro` files (Astro wraps slot children, so Radix `Slot` drops the classes); apply `buttonVariants({ variant })` to the element instead.

## Issue tracking (GitHub)

- Every roadmap item (F-NN / S-NN) in `@context/foundation/roadmap.md` has a GitHub issue titled `[<ID>] …` in the milestone named by the roadmap's `gh_milestone` frontmatter; numbers are in the roadmap's Backlog Handoff table. Roadmap = scope source of truth; issues = execution status.
- Starting an item: on `/10x-new`, start its issue and switch to a new branch `<change-id>`; after `/10x-plan`, comment on the issue linking `context/changes/<change-id>/`.
- Phases as sub-issues: once `/10x-plan` has written `plan.md`, create one native sub-issue of the item's issue per plan phase. Title it `[<ID>] Phase <N>: <phase name>`, give it the parent's milestone and `stream:*` label (not `foundation`/`slice`), and put the phase summary and success criteria in the body. Chain the phases with "Blocked by" (phase N+1 blocked by N), and list the sub-issue numbers in the plan's References. The plan's `## Progress` stays the canonical checklist. Work phase by phase: set the phase's sub-issue to In progress when the phase starts, reference it in its commits, and close it (`gh issue close <n>`) when all of that phase's Progress rows are ticked. The parent still closes via `Closes #<n>` in the PR.
- After an item's PR merges, set the item's roadmap status to `done` (via `/10x-roadmap`).
- Any roadmap change (new/split/removed item, changed prerequisites, new milestone) is mirrored to GitHub in the same session: issue create/edit/close, labels (`foundation`/`slice`, `stream:*`, `north-star`, `nice-to-have`) and "Blocked by" links. Closing a roadmap milestone closes the GitHub milestone.
- Parked items get no issues until pulled into a milestone.

## Commands

- Check @README.md (scripts, local setup, env vars); tests and smoke env vars: `docs/testing.md`.

## Architecture & conventions

- Auth: `@src/lib/supabase.ts` (SSR client) and `@src/middleware.ts` (`PROTECTED_ROUTES`). No sign-up: accounts come from MO deliveries plus an invitation.
- A component is React (`.tsx`, mounted with a `client:*` directive) only if it holds state or handles events; everything else is `.astro` (e.g. `MealSlot.astro` renders a meal, the `MealRating.tsx` island inside it handles the taps). Extract hooks to `src/components/hooks/`.
- Light/dark mode follows the OS via an inline script in `Layout.astro` that toggles `.dark` on `<html>`.
- Migrations: `supabase/migrations/YYYYMMDDHHmmss_short_description.sql`.
- Services/helpers go in `src/lib/` (or `src/lib/services/`); shared types in `src/types.ts`.

## Docs

- Behaviour and routes: `docs/api.md`; MO payload and responses: `docs/mo-delivery-contract.md` (keep in sync with `moDeliverySchema`); secrets, deploy order, Supabase dashboard settings: `docs/deployment.md`; local walkthrough: `docs/dev-walkthrough.md`. Read the relevant one before changing that area.
- Rollout history belongs in the change's `context/` folder, not in `docs/`.

## CI

- `docs/testing.md#ci`, `@.github/workflows/ci.yml`
- Local checks, per plan phase and before a push: `npx astro check` and `npm test` side by side, plus `npx supabase test db` for a database phase. ESLint runs on changed files in the end-of-turn hook. The full `npm run lint`, `build`, `smoke`, `e2e`, `test:replay` and a routine `db reset` run in CI only (run them locally only to debug a failure), so plans list them under CI, not as local criteria. Why: on this checkout they cost minutes each, and CI runs them on every PR; an occasional error caught there is the accepted cost.

<!-- BEGIN @malpiszon/ai-toolkit -->

# AI toolkit rules (@malpiszon/ai-toolkit)

This block is managed by `@malpiszon/ai-toolkit`; do not edit it by hand.
Propose changes to the toolkit repo instead.

## Working rules

- Follow the conventions encoded in the toolkit's skills; when a rule there
  conflicts with this repository's own `CLAUDE.md`, the repository wins.
- Never commit secrets, tokens or `.npmrc` entries with `_authToken`.
- Work one change per `context/changes/<id>/` and make one commit per plan
  phase. Before proposing a commit, run the test command named in this
  repository's `CLAUDE.md` or `package.json`.
- When a toolkit rule looks wrong for this repository, say so and propose a
  change to the toolkit instead of silently ignoring it.

<!-- END @malpiszon/ai-toolkit -->
