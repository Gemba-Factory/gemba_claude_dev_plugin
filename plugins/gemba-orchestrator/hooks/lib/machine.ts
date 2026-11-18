// The feature state machine. Pure: no `$`, no I/O, so every rule is unit-tested.
// Hooks feed it events and act on the state it returns.

import type { CheckException, FailedCheck, FeatureState, Layer, PanelState, Stage, Story, StoryStatus, Verdict } from '../../types'
import { paths } from './feature'

export const STAGES: readonly Stage[] = [
  'define',
  'architect',
  'implement',
  'review',
  'test',
  'panel',
  'pr',
  'done',
]

/**
 * A failed review or test loops back to implement this many times before stopping at the gate.
 * A loop the implementers ended without changing a file does not go round again: see afterImplement.
 */
export const MAX_RETRIES = 2

/** The story id of a check on the whole feature: the final review. */
export const WHOLE_FEATURE = '*'

export type StageResult = {
  ok: boolean
  summary: string
  run?: string
  stage?: string
  /** A failed review or test: the layers to redo. Absent or empty redoes them all. */
  layers?: Layer[]
}

export type MachineEvent =
  | { type: 'defined'; prefix: string; title: string; stories: Story[] }
  | { type: 'started'; agentId: string | null; token?: string; baseline?: string; inMain?: boolean }
  /** `tree`: a fingerprint of the working tree as the stage left it, when one was taken. */
  | { type: 'stageDone'; result: StageResult; manual?: boolean; token?: string | null; tree?: string | null }
  | { type: 'stageFailed'; reason: string; token?: string | null }
  | { type: 'approve'; override?: boolean; note?: string }
  | { type: 'reject'; reason: string }
  | { type: 'pickStory' }

/** The rounds of the final review a feature runs before it stops at the panel gate, unless set otherwise. */
export const PANEL_ROUNDS = 5

/**
 * `finalReview`: whether the panel of reviewers reads the whole feature before the pull request.
 * `panelRounds`: how many rounds of it run, each after a fixing run, before the panel gate opens.
 */
export type MachineOptions = { now: string; finalReview: boolean; panelRounds?: number }

export type Transition = { state: FeatureState; error?: string; autoContinue: boolean }

export function newFeature(slug: string, root: string, dir: string, now: string): FeatureState {
  return {
    slug,
    prefix: slug.toUpperCase().replace(/[^A-Z0-9]/g, ''),
    title: slug,
    root,
    dir,
    branch: null,
    baseRef: null,
    issue: null,
    stage: 'define',
    gate: null,
    gateReason: null,
    status: 'idle',
    currentStory: null,
    layerIdx: 0,
    attempts: 0,
    panel: null,
    stories: [],
    lastVerdict: null,
    rejectReason: null,
    failedReport: null,
    redoLayers: null,
    failedCheck: null,
    exceptions: [],
    failure: null,
    running: null,
    updatedAt: now,
    updatedBy: null,
    rev: 0,
    syncedRev: null,
    self: null,
  }
}

export function transition(state: FeatureState, event: MachineEvent, options: MachineOptions): Transition {
  const stamp = (next: FeatureState, autoContinue = false): Transition => ({
    state: { ...next, updatedAt: options.now, rev: state.rev + 1 },
    autoContinue,
  })
  const refuse = (error: string): Transition => ({ state, error, autoContinue: false })
  // An answer and a timeout can both try to end the same run: the one that comes second names a
  // run that is no longer the current one, and must not end the stage that followed it.
  const isStale = (event.type === 'stageDone' || event.type === 'stageFailed') && event.token !== undefined && !isCurrentRun(state, event.token)
  if (isStale) return refuse('that run is no longer the current one')

  switch (event.type) {
    case 'defined':
      return onDefined(state, event, stamp, refuse)
    case 'started':
      return onStarted(state, event, options.now, stamp, refuse)
    case 'stageDone':
      return onStageDone(state, event, options, stamp, refuse)
    case 'stageFailed':
      return onStageFailed(state, event.reason, stamp, refuse)
    case 'approve':
      return onApprove(state, event.override === true, event.note ?? '', options, stamp, refuse)
    case 'reject':
      return onReject(state, event.reason, stamp, refuse)
    case 'pickStory':
      return onPickStory(state, options, stamp, refuse)
  }
}

function isCurrentRun(state: FeatureState, token: string | null): boolean {
  return state.status === 'running' && state.running !== null && state.running.token === token
}

type Stamp = (next: FeatureState, autoContinue?: boolean) => Transition
type Refuse = (error: string) => Transition

function onDefined(
  state: FeatureState,
  event: Extract<MachineEvent, { type: 'defined' }>,
  stamp: Stamp,
  refuse: Refuse,
): Transition {
  if (state.stage !== 'define') return refuse(`the feature is past definition (${state.stage})`)
  if (event.stories.length === 0) return refuse('stories.json has no stories')

  // The decisions were taken while the stories were written: planning follows without a gate.
  const defined: FeatureState = { ...state, prefix: event.prefix, title: event.title, stories: event.stories, stage: 'architect' }

  return stamp({ ...defined, gate: null, gateReason: null, status: 'idle', running: null, failure: null, ...NO_FEEDBACK }, true)
}

function onStarted(
  state: FeatureState,
  event: Extract<MachineEvent, { type: 'started' }>,
  now: string,
  stamp: Stamp,
  refuse: Refuse,
): Transition {
  if (state.gate !== null) return refuse(`gate '${state.gate}' is pending`)
  if (state.status === 'running') return refuse(`${state.stage} is already running`)
  if (state.stage === 'done') return refuse('the feature is done')
  if (isStoryStage(state.stage) && state.currentStory === null) return refuse(waitingReason(state))
  if ((state.stage === 'pr' || state.stage === 'panel') && !allDone(state)) return refuse(`not every story is done: ${waitingReason(state)}`)
  const storyId = isStoryStage(state.stage) ? state.currentStory : null
  const stories = storyId ? setStatus(state.stories, storyId, statusFor(state.stage)) : state.stories
  const running = {
    agentId: event.agentId,
    token: event.token ?? null,
    stage: state.stage,
    storyId,
    startedAt: now,
    baseline: event.baseline ?? null,
    inMain: event.inMain === true,
    askedAt: null,
  }

  const panel = state.stage === 'panel' ? panelOf(state) : state.panel

  return stamp({ ...state, stories, panel, status: 'running', failure: null, running })
}

function onStageFailed(state: FeatureState, reason: string, stamp: Stamp, refuse: Refuse): Transition {
  if (state.gate !== null) return refuse(`gate '${state.gate}' is pending: approve or reject it`)
  if (state.stage === 'done') return refuse('the feature is done')

  return stamp({ ...state, status: 'failed', failure: reason, running: null })
}

function onStageDone(state: FeatureState, event: Extract<MachineEvent, { type: 'stageDone' }>, options: MachineOptions, stamp: Stamp, refuse: Refuse): Transition {
  if (state.gate !== null) return refuse(`gate '${state.gate}' is pending`)
  const { result } = event
  const manual = event.manual === true
  const tree = event.tree ?? null
  const verdict: Verdict = {
    stage: state.stage,
    ok: result.ok,
    summary: result.summary,
    storyId: isStoryStage(state.stage) ? state.currentStory : null,
    at: options.now,
  }
  // A check marked done by hand passed nothing the flow saw: the pull request says so.
  const unchecked = manual && result.ok ? uncheckedSubject(state) : null
  const exceptions = unchecked === null ? state.exceptions : [...state.exceptions, exception(state, unchecked, 'manual', result.summary, options.now)]
  const base: FeatureState = { ...state, status: 'idle', running: null, lastVerdict: verdict, exceptions }
  const failed = (): Transition => stamp({ ...base, status: 'failed', failure: result.summary })

  switch (state.stage) {
    case 'define':
      return refuse('definition finishes when stories.json is written')
    case 'architect':
      return result.ok ? advance({ ...base, attempts: 0 }, options, stamp) : failed()
    case 'implement':
      return state.currentStory === null ? refuse(waitingReason(state)) : afterImplement(base, result, state.running?.inMain === true, tree, stamp)
    case 'review':
    case 'test':
      return afterCheck(base, result, tree, options, stamp)
    case 'panel':
      return afterPanel(base, result, tree, options, stamp)
    case 'pr':
      return result.ok ? stamp({ ...base, stage: 'done' }) : failed()
    case 'done':
      return refuse('the feature is done')
  }
}

/**
 * A run in the main conversation covers every layer still to do, so review follows it directly.
 * A retry that left the tree as the failed check saw it has nothing new to review or test: the
 * check that failed is asked to look at its findings again, with what the implementers answered.
 */
function afterImplement(base: FeatureState, result: StageResult, inMain: boolean, tree: string | null, stamp: Stamp): Transition {
  if (!result.ok) return stamp({ ...base, status: 'failed', failure: result.summary })
  const layers = activeLayers(base).length
  if (!inMain && base.layerIdx + 1 < layers) return stamp({ ...base, layerIdx: base.layerIdx + 1 }, true)
  const failed = base.failedCheck
  if (failed !== null && failed.tree !== null && failed.tree === tree) return stamp({ ...base, stage: failed.stage, layerIdx: 0, failedCheck: { ...failed, unchanged: true } }, true)

  return stamp({ ...base, stage: 'review', layerIdx: 0 }, true)
}

function afterCheck(base: FeatureState, result: StageResult, tree: string | null, options: MachineOptions, stamp: Stamp): Transition {
  const storyId = base.currentStory
  // A test that failed before runs again for what changed since: it keeps what it is measured against.
  const kept = base.failedCheck?.stage === 'test' ? {} : NO_FEEDBACK
  if (result.ok && base.stage === 'review') return stamp({ ...base, stage: 'test', ...kept }, true)
  if (result.ok) {
    const stories = storyId ? setStatus(base.stories, storyId, 'done') : base.stories

    return advance({ ...base, stories, attempts: 0 }, options, stamp)
  }
  // Findings that stand after the implementers left the tree as it was: another loop changes nothing.
  const isSettled = base.failedCheck?.unchanged === true
  if (!isSettled && base.attempts < MAX_RETRIES) return stamp(retryOf(base, result, tree), true)

  return stamp({ ...base, gate: 'story', gateReason: 'failed' })
}

/** The story sent back to implement by the review or test that just failed. */
function retryOf(base: FeatureState, result: StageResult, tree: string | null): FeatureState {
  const stage = base.stage === 'review' ? 'review' : 'test'
  const storyId = base.currentStory
  const failedCheck: FailedCheck = { stage, tree, unchanged: false }

  return {
    ...base,
    stage: 'implement',
    layerIdx: 0,
    attempts: base.attempts + 1,
    rejectReason: result.summary,
    failedReport: storyId ? paths(base.dir).report(stage === 'review' ? 'reviews' : 'tests', storyId, base.attempts) : null,
    redoLayers: redoOf(base, result.layers),
    failedCheck,
  }
}

/**
 * The final review loops until no blocking finding stands: a round with findings is followed by
 * a fixing run, and the fixes by another round of the whole panel, since a fix can break what an
 * earlier round passed. It stops at the panel gate when the fixing run changed no file (the
 * panel would read the same code again) or after `panelRounds` rounds.
 */
function afterPanel(base: FeatureState, result: StageResult, tree: string | null, options: MachineOptions, stamp: Stamp): Transition {
  const panel = panelOf(base)
  if (panel.phase === 'fix') {
    if (!result.ok) return stamp({ ...base, status: 'failed', failure: result.summary })
    const isUnchanged = panel.tree !== null && panel.tree === tree
    if (isUnchanged) return stamp({ ...base, gate: 'panel', gateReason: 'failed' })

    return stamp({ ...base, panel: { ...panel, phase: 'review', round: panel.round + 1, tree: null }, ...NO_FEEDBACK }, true)
  }
  const reviewed: PanelState = { ...panel, summary: result.summary, tree }
  if (result.ok) return stamp({ ...base, stage: 'pr', panel: reviewed, ...NO_FEEDBACK })
  if (panel.round >= (options.panelRounds ?? PANEL_ROUNDS)) return stamp({ ...base, panel: reviewed, gate: 'panel', gateReason: 'failed' })
  const feedback = { rejectReason: result.summary, failedReport: paths(base.dir).panelReport(panel.round), redoLayers: null }

  return stamp({ ...base, panel: { ...reviewed, phase: 'fix' }, ...feedback }, true)
}

/** The final review as it stands, or its first round when it has not started. */
export function panelOf(state: FeatureState): PanelState {
  return state.panel ?? { round: 1, phase: 'review', tree: null, summary: null }
}

/** What a stage marked done by hand left unchecked: a story's review or test, or the final review. */
function uncheckedSubject(state: FeatureState): string | null {
  if (state.stage === 'panel') return panelOf(state).phase === 'review' ? WHOLE_FEATURE : null

  return state.stage === 'review' || state.stage === 'test' ? state.currentStory : null
}

/**
 * Clears a gate. Two things open one now: a story that failed its checks after every retry, and
 * a final review with findings its fixing runs did not resolve. The definition, plan and passed-story
 * gates are still cleared for a state an earlier version left.
 */
function onApprove(state: FeatureState, override: boolean, note: string, options: MachineOptions, stamp: Stamp, refuse: Refuse): Transition {
  const cleared: FeatureState = { ...state, gate: null, gateReason: null, ...NO_FEEDBACK, failure: null }
  switch (state.gate) {
    case null:
      return refuse('no gate is pending')
    case 'definition':
      return stamp({ ...cleared, stage: 'architect' }, true)
    case 'plan':
      return advance({ ...cleared, attempts: 0 }, options, stamp)
    case 'story': {
      if (state.gateReason === 'failed' && !override) {
        return refuse(
          `${state.currentStory ?? 'the story'} failed its checks after ${MAX_RETRIES} retries: ` +
            '/gemba reject <reason> to try again, or /gemba approve --override <note> to accept it as is',
        )
      }
      const stories = state.currentStory ? setStatus(state.stories, state.currentStory, 'done') : state.stories
      const overridden = state.gateReason === 'failed' && state.currentStory !== null
      const exceptions = overridden
        ? [...state.exceptions, exception(state, state.currentStory as string, 'override', note, options.now)]
        : state.exceptions

      return advance({ ...cleared, stories, exceptions, attempts: 0 }, options, stamp)
    }
    case 'panel': {
      if (!override) {
        return refuse(
          'the final review still has blocking findings: /gemba reject <reason> for another round of fixes, ' +
            'or /gemba approve --override <note> to open the pull request with them listed',
        )
      }
      const exceptions = [...state.exceptions, exception(state, WHOLE_FEATURE, 'override', note, options.now)]

      return stamp({ ...cleared, stage: 'pr', exceptions })
    }
  }
}

function onReject(state: FeatureState, reason: string, stamp: Stamp, refuse: Refuse): Transition {
  if (!reason.trim()) return refuse('a reject needs a reason')
  const back: FeatureState = { ...state, gate: null, gateReason: null, ...NO_FEEDBACK, rejectReason: reason, status: 'idle' }
  switch (state.gate) {
    case null:
      return refuse('no gate is pending')
    case 'definition':
      return stamp({ ...back, stage: 'define' })
    case 'plan':
      return stamp({ ...back, stage: 'architect' })
    case 'story': {
      const storyId = state.currentStory
      const stories = storyId ? setStatus(state.stories, storyId, 'in-progress') : state.stories

      return stamp({ ...back, stories, stage: 'implement', layerIdx: 0, attempts: 0 })
    }
    case 'panel': {
      const panel = panelOf(state)

      return stamp({ ...back, panel: { ...panel, phase: 'fix' }, failedReport: paths(state.dir).panelReport(panel.round) })
    }
  }
}

/** Implement stage with no current story (stories were held or blocked): picks one that is ready now. */
function onPickStory(state: FeatureState, options: MachineOptions, stamp: Stamp, refuse: Refuse): Transition {
  if (state.stage !== 'implement' || state.currentStory !== null) return refuse('a story is already current')
  const next = advanceStory(state, options.finalReview)
  if (next.stage === 'implement' && next.currentStory === null) return refuse(waitingReason(state))

  return stamp(next)
}

/**
 * Moves to the next story, or to the final review after the last one, and starts it. The flow
 * stops by itself when no story is ready, and before the pull request, which a person opens
 * with /gemba next.
 */
function advance(state: FeatureState, options: MachineOptions, stamp: Stamp): Transition {
  const next = advanceStory(state, options.finalReview)
  const isStoryReady = next.stage === 'implement' && next.currentStory !== null

  return stamp(next, isStoryReady || next.stage === 'panel')
}

/**
 * Moves to the next story that is ready. Once every story is done, goes to the final review, or
 * straight to the PR stage when it is switched off. When stories are left but none is ready, the
 * feature waits in implement with no current story.
 */
export function advanceStory(state: FeatureState, finalReview: boolean): FeatureState {
  const base: FeatureState = { ...state, layerIdx: 0, ...NO_FEEDBACK }
  const next = nextStory(state)
  if (next !== null) return { ...base, stage: 'implement', currentStory: next.id }
  if (allDone(state) && finalReview) return { ...base, stage: 'panel', currentStory: null, panel: panelOf({ ...state, panel: null }) }
  if (allDone(state)) return { ...base, stage: 'pr', currentStory: null }

  return { ...base, stage: 'implement', currentStory: null }
}

/**
 * The order the stories are built in when none is held or blocked: the order of stories.json,
 * a story moving back only behind the ones it depends on. Shown to the architect and the person.
 */
export function runOrder(stories: readonly Story[]): Story[] {
  const placed: Story[] = []
  const ids = new Set<string>()
  let left = [...stories]
  while (left.length > 0) {
    // A dependency cycle leaves no story ready: the rest keeps its file order.
    const next = left.find(s => s.dependsOn.every(dep => ids.has(dep))) ?? (left[0] as Story)
    placed.push(next)
    ids.add(next.id)
    left = left.filter(s => s !== next)
  }

  return placed
}

/**
 * The first story, in the order of stories.json, that is not done or blocked, whose dependencies
 * are all done and that no other session holds. With no story held or blocked this picks the
 * stories in the order `runOrder` gives, which a test holds the two to; a held or blocked story
 * is passed over and taken up when it is free.
 */
export function nextStory(state: FeatureState): Story | null {
  const done = new Set(state.stories.filter(s => s.status === 'done').map(s => s.id))
  const ready = state.stories.find(
    s => !done.has(s.id) && s.status !== 'blocked' && isFree(state, s) && s.dependsOn.every(dep => done.has(dep)),
  )

  return ready ?? null
}

export function allDone(state: FeatureState): boolean {
  return state.stories.length > 0 && state.stories.every(s => s.status === 'done')
}

/** Says why no story can start: who holds what, what is blocked, what waits on what. */
export function waitingReason(state: FeatureState): string {
  const done = new Set(state.stories.filter(s => s.status === 'done').map(s => s.id))
  const why = state.stories
    .filter(s => !done.has(s.id))
    .map(s => {
      if (!isFree(state, s)) return `${s.id} is held by ${s.holder}`
      if (s.status === 'blocked') return `${s.id} is blocked`
      const waits = s.dependsOn.filter(dep => !done.has(dep))

      return waits.length ? `${s.id} waits on ${waits.join(', ')}` : `${s.id} is ready`
    })

  return why.length ? `no story is ready (${why.join('; ')})` : 'every story is done'
}

function isFree(state: FeatureState, story: Story): boolean {
  return story.holder === null || story.holder === state.self
}

const NO_FEEDBACK = { rejectReason: null, failedReport: null, redoLayers: null, failedCheck: null } as const

/**
 * The layers the current implement run works through: the ones a failed check named, when it
 * named layers of the story, else every layer of the story.
 */
export function activeLayers(state: FeatureState): Layer[] {
  const layers = findStory(state, state.currentStory)?.layers ?? []
  const redo = layers.filter(l => state.redoLayers?.includes(l))

  return redo.length > 0 ? redo : layers
}

function redoOf(state: FeatureState, named: Layer[] | undefined): Layer[] | null {
  const layers = findStory(state, state.currentStory)?.layers ?? []
  const redo = layers.filter(l => named?.includes(l))

  return redo.length > 0 && redo.length < layers.length ? redo : null
}

function exception(state: FeatureState, storyId: string, kind: CheckException['kind'], note: string, at: string): CheckException {
  // An override is about the check that failed last; a manual mark about the stage it skipped.
  const stage = kind === 'override' ? (state.lastVerdict?.stage ?? state.stage) : state.stage

  return { storyId, stage, kind, note: note.slice(0, 300), by: state.self, at }
}

export function isStoryStage(stage: Stage): boolean {
  return stage === 'implement' || stage === 'review' || stage === 'test'
}

export function findStory(state: FeatureState, id: string | null): Story | undefined {
  return id === null ? undefined : state.stories.find(s => s.id === id)
}

function statusFor(stage: Stage): StoryStatus {
  return stage === 'implement' ? 'in-progress' : 'in-review'
}

function setStatus(stories: Story[], id: string, status: StoryStatus): Story[] {
  return stories.map(s => (s.id === id ? { ...s, status } : s))
}
