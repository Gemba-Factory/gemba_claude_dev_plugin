---
name: define-feature
description: Define a new feature or module before it is built - write the feature definition, the user stories and their acceptance criteria, and publish them as a Claude artifact that serves as the tracker. Use when the user says they are adding, planning, specifying or scoping a new feature or module, asks for user stories or acceptance criteria, or asks to update the stories or status of a feature already defined this way.
---

# Define a feature

Turn a feature or module idea into an agreed definition, a set of user stories with acceptance
criteria, and a tracker artifact. No implementation happens in this skill.

If the user is asking to change a feature that already has a tracker, go straight to
the "Updating a tracker" section below.

## 1. Understand

- Read the project's `CLAUDE.md` files and any knowledge base (`.claude/knowledge/`, `docs/`) to
  learn the existing modules, roles and vocabulary. Use the project's terms, not new ones.
- Look in the code for what already exists in this area, so stories describe the change rather
  than re-specify what is built.
- Ask the user only what you cannot find out and what changes the stories: who the users are, the
  problem being solved, what is explicitly out of scope, and any deadline or constraint. Ask in one
  round, not one question at a time.

## 2. Feature definition

Write the definition and get the user's agreement before writing stories.

```markdown
# {Feature name}

**Problem**: what is wrong or missing today, and for whom.
**Goal**: the outcome that makes this a success, measurable where possible.
**Users and roles**: who uses it and what each role may do.
**In scope**: what this feature delivers.
**Out of scope**: what it deliberately does not.
**Affected areas**: modules and apps touched (backend, admin, mobile, ...).
**Dependencies and risks**: what it relies on and what could go wrong.
**Open questions**: decisions still needed, each with an owner.
```

## 3. User stories

Split the scope into stories that are each independently deliverable and testable, and small
enough to finish in a few days. Split by user-visible slice (a role completing a task), not by
layer: "backend for X" and "frontend for X" are not stories.

Each story has:

- **ID**: `{PREFIX}-{nn}`, with a short uppercase prefix for the feature (`LOYALTY-01`). IDs never
  change once published.
- **Title**: a short verb phrase.
- **Story**: `As a {role}, I want {capability}, so that {benefit}.` Use a real role from the project.
- **Priority**: Must, Should or Could.
- **Depends on**: other story IDs, if any.
- **Notes**: business rules, affected areas, links to designs.

## 4. Acceptance criteria

Each story gets numbered criteria (`AC1`, `AC2`, ...) in Given/When/Then form. Every criterion
must be verifiable by a test or a demonstration, with concrete values rather than adjectives.

```
AC2  Given a cart totalling 40 TND and a coupon with a 50 TND minimum
     When the customer applies the coupon
     Then the coupon is rejected with the message "Minimum order 50 TND" and the total is unchanged
```

Cover, for every story where it applies:

- the main success path;
- validation and error cases;
- permissions: who can and who cannot, and what the latter sees;
- empty, boundary and concurrent cases;
- multi-tenant projects: data is not visible across tenants;
- non-functional needs the story really has (offline behaviour, performance, audit, i18n).

Do not write criteria that describe implementation ("uses a Redis cache"). Record anything you
assumed as an open question rather than presenting it as a requirement.

Show the stories and criteria to the user and revise until they agree.

## 5. Write the feature files, then publish the tracker

The repository files are the source of truth; the artifact is a read-only view of them. Always
write the files first, even when the Artifact tool is available.

Write `stories.json` only once the user has agreed to the stories, their criteria and their
order. When the skill was started by `/gemba next`, that file is the last decision of the flow:
the `gemba-orchestrator` plugin plans and builds the stories from it with no further approval.

If the skill was invoked with a feature slug (for example by `/gemba next`), use it. Otherwise
derive one: lowercase letters, digits and hyphens (`loyalty-coupons`).

1. Write the feature definition from step 2 to `docs/features/{slug}/feature.md`.
2. Write the stories to `docs/features/{slug}/stories.json`, in exactly this shape:

   ```json
   {
     "slug": "loyalty",
     "title": "Loyalty coupons",
     "prefix": "LOYALTY",
     "issue": null,
     "stories": [
       {
         "id": "LOYALTY-01",
         "title": "Apply a coupon at checkout",
         "priority": "Must",
         "dependsOn": [],
         "layers": ["backend", "mobile"],
         "acceptance": ["AC1 Given ... When ... Then ...", "AC2 ..."],
         "status": "todo"
       }
     ]
   }
   ```

   List the stories in the order they should be built. The `gemba-orchestrator` plugin builds
   them in the order of this file, a story waiting only for the ones in its `dependsOn`, and
   nothing later reorders them: put every real prerequisite in `dependsOn`.

   `layers` lists the layers the story touches, from `backend`, `web` and `mobile`, in the order
   they should be built. Leave it empty for a story that fits none of them (infrastructure,
   documentation); the orchestrator then implements it in the main conversation. `status` is
   one of `todo`, `in-progress`, `in-review`, `done` or `blocked`. Keep `issue` as it is when the
   file already has one; the `gemba-orchestrator` plugin fills it in.

Then publish one artifact per feature with the Artifact tool, following that tool's own
instructions for design and capabilities. Say at the top of the artifact that it is a view of
`docs/features/{slug}/` and that the repository files are authoritative.

The tracker shows:

- the feature definition from step 2;
- a summary: stories per status and overall progress;
- every story with its ID, title, story sentence, priority, dependencies, acceptance criteria,
  and a status: **To do**, **In progress**, **In review**, **Done** or **Blocked**;
- open questions;
- the date of the last update.

All stories start as **To do**. Build the page from `stories.json`, so a status changes in one
place.

Give the user the link, and offer to add it to the project's `CLAUDE.md` or knowledge base so
later sessions can find the tracker.

If the Artifact tool is not available in the session, the files from this step are the tracker;
tell the user where they are.

## Updating a tracker

- Update `docs/features/{slug}/feature.md` and `stories.json` first, then republish the artifact
  from them. Never change the artifact alone: it may lag the files, never disagree with them.
- Find the existing artifact: use the link from the project's docs or the user, otherwise list
  the user's artifacts. Read it before changing it and update it in place; never publish a second
  tracker for the same feature.
- When the project uses the `gemba-orchestrator` plugin, live status is on the feature's GitHub
  Issue; point stakeholders there rather than at the artifact.
- Status changes: update only the stories named, and the last-updated date.
- New or changed scope: add stories with the next free IDs; never renumber. A story that is
  dropped is marked as removed with the reason, not deleted.
- If acceptance criteria change on a story that is already **In progress** or **Done**, point that
  out to the user, since built work may no longer match.

## Handing over to engineering

When the user moves on to building, the stories are the input: the plan must map to story IDs,
and a story is **Done** only when each of its acceptance criteria has been verified.
