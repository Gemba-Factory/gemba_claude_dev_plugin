export type Stage =
  | 'define'
  | 'architect'
  | 'implement'
  | 'review'
  | 'test'
  | 'panel'
  | 'pr'
  | 'done'

export type Gate = 'definition' | 'plan' | 'story' | 'panel'

/**
 * The final review of the whole feature, once every story is done: rounds of a review by the
 * panel of reviewers, each followed by a fixing run while blocking findings stand.
 */
export type PanelState = {
  /** The review round, from 1. */
  round: number
  /** What the stage runs next: the panel of reviewers, or the fixes to what it found. */
  phase: 'review' | 'fix'
  /**
   * A fingerprint of the working tree when the last round left blocking findings; null when none
   * was taken. A fixing run that leaves the tree as it was opens the panel gate: the whole panel
   * would read the same code again.
   */
  tree: string | null
  /** The last round's outcome in one sentence, for the status and the pull request. */
  summary: string | null
}

export type StageStatus = 'idle' | 'running' | 'failed'

export type StoryStatus = 'todo' | 'in-progress' | 'in-review' | 'done' | 'blocked'

export type Layer = 'backend' | 'web' | 'mobile'

export type Story = {
  id: string
  title: string
  priority: string
  dependsOn: string[]
  layers: Layer[]
  acceptance: string[]
  status: StoryStatus
  holder: string | null
}

export type Running = {
  agentId: string | null
  /** Echoed back in the agent's GEMBA_RESULT line, so its answer is matched even without an agentId. */
  token: string | null
  stage: Stage
  storyId: string | null
  startedAt: string
  /** Define only: a hash of stories.json when the stage started; the gate opens once it changes. */
  baseline: string | null
  /** Implement only: the main conversation does the work, and its answer carries the verdict. */
  inMain: boolean
  /** When the agent was asked again for a verdict line its answer left out; null until then. */
  askedAt: string | null
}

/** A check the flow did not see pass: a story accepted after failing, or a stage marked done by hand. */
export type CheckException = {
  /** The story, or `*` for the final review, which is of the whole feature. */
  storyId: string
  stage: Stage
  kind: 'override' | 'manual'
  note: string
  by: string | null
  at: string
}

/**
 * Why the story gate is open. Only `failed` opens it now: the checks failed after every retry.
 * `passed` is read from a state written while a passed story still waited for an approval.
 */
export type GateReason = 'passed' | 'failed'

/**
 * The review or test that failed and sent the story back to implement: what the retry is
 * measured against, so that a retry is no larger than what it changed.
 */
export type FailedCheck = {
  stage: 'review' | 'test'
  /** A fingerprint of the working tree when the check ended; null when none could be taken. */
  tree: string | null
  /** True once the retry's implementers are done and left the tree as the check saw it. */
  unchanged: boolean
}

export type Verdict = {
  stage: Stage
  ok: boolean
  summary: string
  storyId: string | null
  at: string
}

export type FeatureState = {
  slug: string
  prefix: string
  title: string
  root: string
  dir: string
  branch: string | null
  baseRef: string | null
  issue: number | null
  stage: Stage
  gate: Gate | null
  gateReason: GateReason | null
  status: StageStatus
  currentStory: string | null
  layerIdx: number
  attempts: number
  /** Null until the final review starts, and in a state written before it existed. */
  panel: PanelState | null
  stories: Story[]
  lastVerdict: Verdict | null
  rejectReason: string | null
  /** The saved report of the review or test that sent the story back to implement. */
  failedReport: string | null
  /** The layers a failed check asked to redo; null redoes every layer of the story. */
  redoLayers: Layer[] | null
  /** The check that sent the story back; null on a first attempt and after a reject. */
  failedCheck: FailedCheck | null
  /** Every check the flow did not see pass; listed in the pull request. */
  exceptions: CheckException[]
  failure: string | null
  running: Running | null
  updatedAt: string
  updatedBy: string | null
  /** Bumped on every transition; the Issue's copy decides which side is newer, not the clock. */
  rev: number
  /** The Issue's rev when this session last read or wrote it; null before the first contact. Local only. */
  syncedRev: number | null
  /** Who this session claims stories as (GitHub login, else a session id prefix). Local only. */
  self: string | null
}

export type SessionEntry = {
  sessionId: string
  cwd: string
  repo: string
  feature: string | null
  stage: Stage | null
  story: string | null
  updatedAt: string
}

export type TeamFeature = {
  issue: number
  slug: string
  title: string
  stage: Stage | null
  gate: Gate | null
  assignee: string | null
  updatedAt: string
}

declare module 'claude-code' {
  interface PluginState {
    'gemba-orchestrator': {
      feature: Shaped<FeatureState | null>
      sessions: Shaped<SessionEntry[]>
      team: Shaped<TeamFeature[]>
      isPaneOpen: boolean
      notice: string | null
    }
  }
}
