export type Stage =
  | 'define'
  | 'architect'
  | 'implement'
  | 'review'
  | 'test'
  | 'pr'
  | 'done'

export type Gate = 'definition' | 'plan' | 'story'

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
}

/** Why the story gate is open: the checks passed, or they failed after every retry. */
export type GateReason = 'passed' | 'failed'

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
  order: string[]
  stories: Story[]
  lastVerdict: Verdict | null
  rejectReason: string | null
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
