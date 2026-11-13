// The feature state machine. Pure: no `$`, no I/O, so every rule is unit-tested.
// Hooks feed it events and act on the state it returns.

import type { CheckException, FeatureState, Layer, Stage, Story, StoryStatus, Verdict } from '../../types'
import { paths } from './feature'

export const STAGES: readonly Stage[] = [
  'define',
  'architect',
  'implement',
  'review',
  'test',
  'pr',
  'done',
]

/** A failed review or test loops back to implement this many times before stopping at the gate. */
export const MAX_RETRIES = 2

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
  | { type: 'stageDone'; result: StageResult; manual?: boolean; token?: string | null }
  | { type: 'stageFailed'; reason: string; token?: string | null }
  | { type: 'approve'; override?: boolean; note?: string }
  | { type: 'reject'; reason: string }
  | { type: 'pickStory' }

export type MachineOptions = { now: string }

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
    stories: [],
    lastVerdict: null,
    rejectReason: null,
    failedReport: null,
    redoLayers: null,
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
      return onStageDone(state, event.result, event.manual === true, options.now, stamp, refuse)
    case 'stageFailed':
      return onStageFailed(state, event.reason, stamp, refuse)
    case 'approve':
      return onApprove(state, event.override === true, event.note ?? '', options.now, stamp, refuse)
    case 'reject':
      return onReject(state, event.reason, stamp, refuse)
    case 'pickStory':
      return onPickStory(state, stamp, refuse)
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
  if (state.stage === 'pr' && !allDone(state)) return refuse(`not every story is done: ${waitingReason(state)}`)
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

  return stamp({ ...state, stories, status: 'running', failure: null, running })
}

function onStageFailed(state: FeatureState, reason: string, stamp: Stamp, refuse: Refuse): Transition {
  if (state.gate !== null) return refuse(`gate '${state.gate}' is pending: approve or reject it`)
  if (state.stage === 'done') return refuse('the feature is done')

  return stamp({ ...state, status: 'failed', failure: reason, running: null })
}

function onStageDone(state: FeatureState, result: StageResult, manual: boolean, now: string, stamp: Stamp, refuse: Refuse): Transition {
  if (state.gate !== null) return refuse(`gate '${state.gate}' is pending`)
  const verdict: Verdict = {
    stage: state.stage,
    ok: result.ok,
    summary: result.summary,
    storyId: isStoryStage(state.stage) ? state.currentStory : null,
    at: now,
  }
  // A review or test marked done by hand passed no check the flow saw: the pull request says so.
  const unchecked = manual && result.ok && (state.stage === 'review' || state.stage === 'test') && state.currentStory !== null
  const exceptions = unchecked
    ? [...state.exceptions, exception(state, state.currentStory as string, 'manual', result.summary, now)]
    : state.exceptions
  const base: FeatureState = { ...state, status: 'idle', running: null, lastVerdict: verdict, exceptions }
  const failed = (): Transition => stamp({ ...base, status: 'failed', failure: result.summary })

  switch (state.stage) {
    case 'define':
      return refuse('definition finishes when stories.json is written')
    case 'architect':
      return result.ok ? advance({ ...base, attempts: 0 }, stamp) : failed()
    case 'implement':
      return state.currentStory === null ? refuse(waitingReason(state)) : afterImplement(base, result, state.running?.inMain === true, stamp)
    case 'review':
    case 'test':
      return afterCheck(base, result, stamp)
    case 'pr':
      return result.ok ? stamp({ ...base, stage: 'done' }) : failed()
    case 'done':
      return refuse('the feature is done')
  }
}

/** A run in the main conversation covers every layer still to do, so review follows it directly. */
function afterImplement(base: FeatureState, result: StageResult, inMain: boolean, stamp: Stamp): Transition {
  if (!result.ok) return stamp({ ...base, status: 'failed', failure: result.summary })
  const layers = activeLayers(base).length
  if (!inMain && base.layerIdx + 1 < layers) return stamp({ ...base, layerIdx: base.layerIdx + 1 }, true)

  return stamp({ ...base, stage: 'review', layerIdx: 0 }, true)
}

function afterCheck(base: FeatureState, result: StageResult, stamp: Stamp): Transition {
  const storyId = base.currentStory
  if (result.ok && base.stage === 'review') return stamp({ ...base, stage: 'test', ...NO_FEEDBACK }, true)
  if (result.ok) {
    const stories = storyId ? setStatus(base.stories, storyId, 'done') : base.stories

    return advance({ ...base, stories, attempts: 0 }, stamp)
  }
  if (base.attempts < MAX_RETRIES) {
    const kind = base.stage === 'review' ? 'reviews' : 'tests'
    const retry: FeatureState = {
      ...base,
      stage: 'implement',
      layerIdx: 0,
      attempts: base.attempts + 1,
      rejectReason: result.summary,
      failedReport: storyId ? paths(base.dir).report(kind, storyId, base.attempts) : null,
      redoLayers: redoOf(base, result.layers),
    }

    return stamp(retry, true)
  }

  return stamp({ ...base, gate: 'story', gateReason: 'failed' })
}

/**
 * Clears a gate. Only a story that failed its checks after every retry opens one now; the
 * definition, plan and passed-story gates are still cleared for a state an earlier version left.
 */
function onApprove(state: FeatureState, override: boolean, note: string, now: string, stamp: Stamp, refuse: Refuse): Transition {
  const cleared: FeatureState = { ...state, gate: null, gateReason: null, ...NO_FEEDBACK, failure: null }
  switch (state.gate) {
    case null:
      return refuse('no gate is pending')
    case 'definition':
      return stamp({ ...cleared, stage: 'architect' }, true)
    case 'plan':
      return advance({ ...cleared, attempts: 0 }, stamp)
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
        ? [...state.exceptions, exception(state, state.currentStory as string, 'override', note, now)]
        : state.exceptions

      return advance({ ...cleared, stories, exceptions, attempts: 0 }, stamp)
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
  }
}

/** Implement stage with no current story (stories were held or blocked): picks one that is ready now. */
function onPickStory(state: FeatureState, stamp: Stamp, refuse: Refuse): Transition {
  if (state.stage !== 'implement' || state.currentStory !== null) return refuse('a story is already current')
  const next = advanceStory(state)
  if (next.stage === 'implement' && next.currentStory === null) return refuse(waitingReason(state))

  return stamp(next)
}

/**
 * Moves to the next story and starts it. The flow stops by itself in two places: when no story
 * is ready, and before the pull request, which a person opens with /gemba next.
 */
function advance(state: FeatureState, stamp: Stamp): Transition {
  const next = advanceStory(state)

  return stamp(next, next.stage === 'implement' && next.currentStory !== null)
}

/**
 * Moves to the next story that is ready. Goes to the PR stage only when every story is done;
 * when stories are left but none is ready, the feature waits in implement with no current story.
 */
export function advanceStory(state: FeatureState): FeatureState {
  const base: FeatureState = { ...state, layerIdx: 0, ...NO_FEEDBACK }
  const next = nextStory(state)
  if (next !== null) return { ...base, stage: 'implement', currentStory: next.id }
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
 * are all done and that no other session holds. Nothing else reorders the stories.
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

const NO_FEEDBACK = { rejectReason: null, failedReport: null, redoLayers: null } as const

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
