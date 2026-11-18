// Applies machine transitions and carries out what follows from them: the feature
// files, the local store, sibling sessions, the GitHub Issue, and the next stage.

import type { EngineInterface } from 'claude-code'

import type { FeatureState } from '../../types'
import { syncStoriesFile } from './feature'
import { applyRemote, comment, isRemoteAhead, pushState, readIssue, toRemote } from './github'
import { transition } from './machine'
import type { MachineEvent } from './machine'
import { notifyPeers, writeEntry } from './sessions'
import { startStage } from './stages'
import type { Identity } from './sessions'
import { getFeature, patchFeature, setFeature, setNotice } from './state'
import type { Settings } from './state'

export type Ctx = { settings: Settings; self: Identity }
export type Outcome = { ok: boolean; text: string; feature: FeatureState | null }

export async function nowIso($: EngineInterface): Promise<string> {
  return new Date(await $.clock.now()).toISOString()
}

export async function identity($: EngineInterface): Promise<Identity> {
  const [sessionId, cwd, repo] = await Promise.all([$.session.id(), $.session.cwd(), $.session.repo()])

  return { sessionId, cwd, repo: repo?.remote ?? repo?.root ?? cwd }
}

export async function makeCtx($: EngineInterface, settings: Settings): Promise<Ctx> {
  return { settings, self: await identity($) }
}

export function storeKey(feature: Pick<FeatureState, 'root' | 'slug'>): string {
  return `feature:${feature.root}:${feature.slug}`
}

/** Transitions run one at a time, so two overlapping callers never both start a stage. */
let chain: Promise<unknown> = Promise.resolve()

function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = chain.then(task, task)
  chain = run.catch(() => undefined)

  return run
}

type Step = { ok: false; outcome: Outcome } | { ok: true; before: FeatureState; after: FeatureState; autoContinue: boolean }

/**
 * Runs one event through the machine and, when it is accepted, everything that follows it.
 * With GitHub sync on, the Issue is read first: when another session has moved the feature,
 * its state is loaded and the event is not applied.
 */
export async function apply($: EngineInterface, ctx: Ctx, event: MachineEvent, note?: string | null): Promise<Outcome> {
  const reloaded = await reconcile($, ctx)
  if (reloaded !== null) return { ok: false, text: reloaded, feature: await getFeature($) }
  const step = await serial(() => transitionAndSave($, ctx, event))
  if (!step.ok) return step.outcome
  await publish($, ctx, step.before, step.after, note ?? describe(event, step.after))
  if (step.autoContinue) {
    const started = await startStage($, ctx)

    return { ok: true, text: started, feature: await getFeature($) }
  }

  return { ok: true, text: summary(step.after), feature: step.after }
}

async function transitionAndSave($: EngineInterface, ctx: Ctx, event: MachineEvent): Promise<Step> {
  const feature = await getFeature($)
  if (feature === null) return { ok: false, outcome: { ok: false, text: 'No feature is bound. Run `/gemba start <slug>`.', feature } }
  const result = transition(feature, event, { now: await nowIso($), finalReview: ctx.settings.finalReview, panelRounds: ctx.settings.finalReviewMaxRounds })
  if (result.error !== undefined) return { ok: false, outcome: { ok: false, text: `Refused: ${result.error}.`, feature } }
  const after = { ...result.state, updatedBy: feature.self }
  await save($, ctx, after)

  return { ok: true, before: feature, after, autoContinue: result.autoContinue }
}

/** Loads the Issue's state when another session moved the feature; returns what to tell the person. */
async function reconcile($: EngineInterface, ctx: Ctx): Promise<string | null> {
  const feature = await getFeature($)
  if (feature === null || !ctx.settings.githubSync || feature.issue === null || feature.status === 'running') return null
  const remote = await readIssue($, feature.root, feature.issue)
  if (remote === null || remote.state === null || !isRemoteAhead(feature, remote.state)) return null
  const taken = applyRemote(feature, remote.state)
  await save($, ctx, taken)

  return `Issue #${feature.issue} was updated by ${remote.state.assignee ?? 'another session'}; loaded it: ${summary(taken)} Run the command again if it still applies.`
}

/** Writes the state to the session, the local store and stories.json. */
export async function save($: EngineInterface, ctx: Ctx, feature: FeatureState): Promise<void> {
  await setFeature($, feature)
  await $.store.set(storeKey(feature), feature)
  await syncStoriesFile($, feature).catch(error => $.ui.log(`gemba: stories.json not updated: ${String(error)}`))
}

/** Tells sibling sessions and the Issue about a transition. Never throws. */
export async function publish($: EngineInterface, ctx: Ctx, before: FeatureState, after: FeatureState, note: string | null): Promise<void> {
  const story = after.stories.find(s => s.holder !== null && s.holder === after.self)?.id ?? null
  await writeEntry($, ctx.self, after, story).catch(() => undefined)
  if (before.stage !== after.stage || before.gate !== after.gate || before.stories !== after.stories) {
    await notifyPeers($, ctx.self, after, story).catch(() => undefined)
  }
  if (!ctx.settings.githubSync || after.issue === null) return
  const pushed = await pushToIssue($, ctx, after)
  if (note && pushed) await comment($, after.root, after.issue, note)
}

/**
 * Pushes the state to the Issue. When the Issue moved meanwhile, nothing is written: its state
 * is loaded unless a stage is running here, in which case the person is told to sync after it.
 */
export async function pushToIssue($: EngineInterface, ctx: Ctx, feature: FeatureState, force = false): Promise<boolean> {
  const outcome = await pushState($, feature, toRemote(feature, feature.self, ctx.self.cwd), force)
  if (outcome.kind === 'pushed') {
    await patchFeature($, f => (f !== null && f.slug === feature.slug ? { ...f, syncedRev: feature.rev } : f))
    await setNotice($, null)

    return true
  }
  if (outcome.kind === 'failed') {
    await setNotice($, `GitHub sync failed: ${outcome.reason}`)

    return false
  }
  const current = await getFeature($)
  if (current !== null && current.status !== 'running') {
    await save($, ctx, applyRemote(current, outcome.remote))
    await setNotice($, `Issue #${feature.issue} was changed by ${outcome.remote.assignee ?? 'another session'}; its state was loaded and this change was not written.`)
  } else {
    await setNotice($, `Issue #${feature.issue} changed while a stage runs here; run /gemba sync when it ends.`)
  }

  return false
}

function describe(event: MachineEvent, after: FeatureState): string | null {
  switch (event.type) {
    case 'approve':
      return `Approved by ${after.self ?? 'a developer'}; now at stage **${after.stage}**.`
    case 'reject':
      return `Rejected by ${after.self ?? 'a developer'}: ${event.reason}`
    case 'stageFailed':
      return `Stage **${after.stage}** failed: ${event.reason}`
    default:
      return null
  }
}

export function summary(feature: FeatureState): string {
  const story = feature.currentStory ? ` (${feature.currentStory})` : ''
  const gate = feature.gate ? `, waiting at gate '${feature.gate}': /gemba approve or /gemba reject <reason>` : ''
  const failed = feature.status === 'failed' ? `, failed: ${feature.failure ?? 'unknown'}; /gemba next --retry` : ''
  const running = feature.status === 'running' ? ', running' : ''
  const ready = feature.stage === 'pr' && feature.status === 'idle' ? ', every story is done: commit the changes, then /gemba next opens the pull request' : ''

  return `${feature.slug}: stage ${feature.stage}${story}${running}${gate}${failed}${ready}.`
}
