// Team-wide status: one GitHub Issue per feature, written through `gh` so every
// write carries the developer's own identity. The Issue is the source of truth
// for where a feature stands; feature.md and stories.json say what it is.
//
// Conflicts are decided by a revision counter in the Issue's state block, never by
// clocks: a session writes only when the Issue still holds the revision it last
// saw, and otherwise takes the Issue's state.

import type { EngineInterface } from 'claude-code'

import type { CheckException, FeatureState, Gate, GateReason, PanelState, Stage, StoryStatus, TeamFeature } from '../../types'
import { isRecord } from './feature'
import { STAGES, WHOLE_FEATURE } from './machine'

export const FEATURE_LABEL = 'gemba:feature'
const GATES: readonly Gate[] = ['definition', 'plan', 'story', 'panel']
const STATUSES: readonly StoryStatus[] = ['todo', 'in-progress', 'in-review', 'done', 'blocked']
const BLOCK = /```gemba-state\s*\n([^\n]*)\n```/g
const SAFE_REF = /^[\w./-]+$/

export type RemoteState = {
  slug: string
  rev: number
  stage: Stage
  gate: Gate | null
  /** Why the gate is open: without it, a story that failed its checks would read as one that passed. */
  gateReason: GateReason | null
  /** Where the final review stands, so another session goes on from the same round. */
  panel: PanelState | null
  branch: string | null
  assignee: string | null
  sessionHost: string | null
  currentStory: string | null
  updatedAt: string
  stories: Record<string, StoryStatus>
  holders: Record<string, string>
  /** Checks the flow did not see pass, so whoever opens the pull request can say so. */
  exceptions: CheckException[]
}

type Gh = { ok: boolean; out: string; err: string }

async function gh($: EngineInterface, root: string, argv: string[], stdin?: string): Promise<Gh> {
  try {
    const run = await $.process.run(['gh', ...argv], {
      cwd: root,
      timeoutMs: 30_000,
      ...(stdin === undefined ? {} : { stdin }),
    })

    return { ok: run.exitCode === 0, out: run.stdout.trim(), err: run.stderr.trim() }
  } catch (error) {
    return { ok: false, out: '', err: String(error) }
  }
}

export async function isAuthenticated($: EngineInterface, root: string): Promise<boolean> {
  return (await gh($, root, ['auth', 'status'])).ok
}

export async function login($: EngineInterface, root: string): Promise<string | null> {
  const res = await gh($, root, ['api', 'user', '--jq', '.login'])

  return res.ok && /^[\w-]{1,39}$/.test(res.out) ? res.out : null
}

export function stageLabel(stage: Stage): string {
  return `gemba:stage/${stage}`
}

export function gateLabel(gate: Gate): string {
  return `gemba:gate/${gate}`
}

const labelsDone = new Set<string>()

/** Creates the gemba labels once per repo per module load; `--force` makes it idempotent. */
export async function ensureLabels($: EngineInterface, root: string): Promise<void> {
  if (labelsDone.has(root)) return
  const all = [FEATURE_LABEL, ...STAGES.map(stageLabel), ...GATES.map(gateLabel)]
  for (const name of all) {
    const color = name.startsWith('gemba:gate/') ? 'D93F0B' : '0E8A16'
    await gh($, root, ['label', 'create', name, '--color', color, '--force'])
  }
  labelsDone.add(root)
}

export function issueTitle(feature: FeatureState): string {
  return `[${feature.slug}] ${cell(feature.title)}`
}

export function toRemote(feature: FeatureState, assignee: string | null, host: string | null): RemoteState {
  return {
    slug: feature.slug,
    rev: feature.rev,
    stage: feature.stage,
    gate: feature.gate,
    gateReason: feature.gateReason,
    panel: feature.panel,
    branch: feature.branch,
    assignee,
    sessionHost: host,
    currentStory: feature.currentStory,
    updatedAt: feature.updatedAt,
    stories: Object.fromEntries(feature.stories.map(s => [s.id, s.status])),
    holders: Object.fromEntries(
      feature.stories.filter(s => s.holder !== null).map(s => [s.id, s.holder as string]),
    ),
    exceptions: feature.exceptions,
  }
}

/** Text from stories.json shown in the Issue: one line, no table or fence syntax. */
function cell(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').replace(/[`|<>]/g, '').slice(0, 200)
}

export function formatBody(feature: FeatureState, remote: RemoteState): string {
  const rows = feature.stories.map(s => `| ${s.id} | ${cell(s.title)} | ${s.status} | ${cell(s.holder ?? '')} |`)
  const gate = feature.gate ? ` — waiting at gate **${feature.gate}**` : ''

  return [
    `Feature \`${feature.slug}\`: stage **${feature.stage}**${gate}.`,
    '',
    `Definition: \`${relative(feature)}/feature.md\` · plan: \`${relative(feature)}/plan.md\` · branch: \`${cell(feature.branch ?? '-')}\``,
    '',
    '| Story | Title | Status | Holder |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
    '<!-- Maintained by the gemba-orchestrator mod. Edit the feature files, not this block. -->',
    '```gemba-state',
    JSON.stringify(remote),
    '```',
    '',
  ].join('\n')
}

function relative(feature: FeatureState): string {
  const root = feature.root.replace(/[\\/]+$/, '')

  return feature.dir.startsWith(root) ? feature.dir.slice(root.length + 1) : feature.dir
}

/** Reads the last state block of an Issue body, validating every field; null when there is none. */
export function parseStateBlock(body: string): RemoteState | null {
  const json = [...body.matchAll(BLOCK)].at(-1)?.[1]
  if (json === undefined) return null
  try {
    const raw: unknown = JSON.parse(json)
    if (!isRecord(raw) || typeof raw.slug !== 'string' || typeof raw.updatedAt !== 'string') return null
    if (!STAGES.includes(raw.stage as Stage) || !Number.isInteger(raw.rev)) return null

    return {
      slug: raw.slug,
      rev: raw.rev as number,
      stage: raw.stage as Stage,
      gate: GATES.includes(raw.gate as Gate) ? (raw.gate as Gate) : null,
      gateReason: raw.gateReason === 'failed' || raw.gateReason === 'passed' ? raw.gateReason : null,
      panel: panelOfRemote(raw.panel),
      branch: optionalString(raw.branch),
      assignee: optionalString(raw.assignee),
      sessionHost: optionalString(raw.sessionHost),
      currentStory: optionalString(raw.currentStory),
      updatedAt: raw.updatedAt,
      stories: recordOf(raw.stories, v => STATUSES.includes(v as StoryStatus)) as Record<string, StoryStatus>,
      holders: recordOf(raw.holders, v => typeof v === 'string' && v.length <= 64) as Record<string, string>,
      exceptions: Array.isArray(raw.exceptions) ? raw.exceptions.flatMap(exceptionOf) : [],
    }
  } catch {
    return null
  }
}

function panelOfRemote(raw: unknown): PanelState | null {
  if (!isRecord(raw) || !Number.isInteger(raw.round) || (raw.round as number) < 1) return null
  if (raw.phase !== 'review' && raw.phase !== 'fix') return null
  // A fingerprint is a hex digest; anything else is read as none, which takes the tree as changed.
  const tree = typeof raw.tree === 'string' && /^[0-9a-f]{1,128}$/i.test(raw.tree) ? raw.tree : null

  return { round: raw.round as number, phase: raw.phase, tree, summary: typeof raw.summary === 'string' ? cell(raw.summary) : null }
}

function exceptionOf(raw: unknown): CheckException[] {
  if (!isRecord(raw) || typeof raw.storyId !== 'string' || typeof raw.at !== 'string') return []
  if (!STAGES.includes(raw.stage as Stage) || (raw.kind !== 'override' && raw.kind !== 'manual')) return []
  const by = typeof raw.by === 'string' ? raw.by.slice(0, 64) : null

  return [{ storyId: raw.storyId, stage: raw.stage as Stage, kind: raw.kind, note: cell(typeof raw.note === 'string' ? raw.note : ''), by, at: raw.at }]
}

/** An exception is never dropped by a sync: the two lists are joined, for stories this repo knows. */
function mergeExceptions(local: readonly CheckException[], remote: readonly CheckException[], ids: ReadonlySet<string>): CheckException[] {
  const key = (x: CheckException) => `${x.storyId}|${x.stage}|${x.kind}|${x.at}`
  const seen = new Set(local.map(key))

  return [...local, ...remote.filter(x => (ids.has(x.storyId) || x.storyId === WHOLE_FEATURE) && !seen.has(key(x)))]
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function recordOf(value: unknown, keep: (v: unknown) => boolean): Record<string, unknown> {
  return isRecord(value) ? Object.fromEntries(Object.entries(value).filter(([, v]) => keep(v))) : {}
}

/**
 * Takes the Issue's state over the local one. Only story ids the local stories.json knows are
 * read, and a stage past implement is refused unless the Issue shows every story done, so an
 * edited Issue body cannot skip the stories.
 */
export function applyRemote(local: FeatureState, remote: RemoteState): FeatureState {
  const ids = new Set(local.stories.map(s => s.id))
  const stories = local.stories.map(s => ({
    ...s,
    status: remote.stories[s.id] ?? s.status,
    holder: remote.holders[s.id] ?? null,
  }))
  const shipping = remote.stage === 'panel' || remote.stage === 'pr' || remote.stage === 'done'
  const allDone = stories.length > 0 && stories.every(s => s.status === 'done')
  const stage = shipping && !allDone ? local.stage : remote.stage

  return {
    ...local,
    stage,
    gate: stage === remote.stage ? remote.gate : local.gate,
    gateReason: stage === remote.stage ? remote.gateReason : local.gateReason,
    panel: stage === remote.stage ? (remote.panel ?? local.panel) : local.panel,
    currentStory: remote.currentStory !== null && ids.has(remote.currentStory) ? remote.currentStory : null,
    branch: local.branch ?? remote.branch,
    stories,
    exceptions: mergeExceptions(local.exceptions, remote.exceptions, ids),
    status: 'idle',
    running: null,
    failure: null,
    layerIdx: 0,
    attempts: 0,
    updatedAt: remote.updatedAt,
    updatedBy: remote.assignee,
    rev: remote.rev,
    syncedRev: remote.rev,
  }
}

/** Whether the Issue holds a state this session has not seen. */
export function isRemoteAhead(feature: FeatureState, remote: RemoteState | null): boolean {
  return remote !== null && remote.rev !== feature.syncedRev
}

export async function findIssue($: EngineInterface, feature: FeatureState): Promise<number | null> {
  const res = await gh($, feature.root, [
    'issue', 'list', '--label', FEATURE_LABEL, '--state', 'open',
    '--search', `"[${feature.slug}]" in:title`, '--json', 'number,title', '--limit', '20',
  ])
  if (!res.ok) return null
  const list: unknown = safeJson(res.out)
  if (!Array.isArray(list)) return null
  const hit = list.find(i => isRecord(i) && String(i.title).startsWith(`[${feature.slug}]`))

  return isRecord(hit) && typeof hit.number === 'number' ? hit.number : null
}

export async function createIssue($: EngineInterface, feature: FeatureState, body: string): Promise<number | null> {
  await ensureLabels($, feature.root)
  const argv = ['issue', 'create', '--title', issueTitle(feature), '--label', FEATURE_LABEL, '--label', stageLabel(feature.stage), '--body-file', '-']
  const res = await gh($, feature.root, argv, body)
  const num = res.out.match(/\/issues\/(\d+)/)?.[1]

  return res.ok && num ? Number(num) : null
}

export type Remote = { body: string; labels: string[]; state: RemoteState | null }

export async function readIssue($: EngineInterface, root: string, issue: number): Promise<Remote | null> {
  const res = await gh($, root, ['issue', 'view', String(issue), '--json', 'body,labels'])
  const raw: unknown = res.ok ? safeJson(res.out) : null
  if (!isRecord(raw)) return null
  const body = typeof raw.body === 'string' ? raw.body : ''
  const labels = Array.isArray(raw.labels)
    ? raw.labels.map(l => (isRecord(l) ? String(l.name) : '')).filter(Boolean)
    : []

  return { body, labels, state: parseStateBlock(body) }
}

export type PushOutcome =
  | { kind: 'pushed' }
  | { kind: 'remote-newer'; remote: RemoteState }
  | { kind: 'failed'; reason: string }

/**
 * Writes labels and the state block when the Issue still holds the revision this session last
 * saw; never writes over a state it has not seen, unless `force` is given.
 */
export async function pushState(
  $: EngineInterface,
  feature: FeatureState,
  remote: RemoteState,
  force = false,
): Promise<PushOutcome> {
  if (feature.issue === null) return { kind: 'failed', reason: 'no issue' }
  const current = await readIssue($, feature.root, feature.issue)
  if (current === null) return { kind: 'failed', reason: `could not read issue #${feature.issue}` }
  if (!force && current.state !== null && isRemoteAhead(feature, current.state)) {
    return { kind: 'remote-newer', remote: current.state }
  }
  await ensureLabels($, feature.root)
  const wanted = [stageLabel(feature.stage), ...(feature.gate ? [gateLabel(feature.gate)] : [])]
  const stale = current.labels.filter(
    l => (l.startsWith('gemba:stage/') || l.startsWith('gemba:gate/')) && !wanted.includes(l),
  )
  const argv = ['issue', 'edit', String(feature.issue), '--body-file', '-']
  for (const l of wanted) argv.push('--add-label', l)
  for (const l of stale) argv.push('--remove-label', l)
  const res = await gh($, feature.root, argv, formatBody(feature, remote))

  return res.ok ? { kind: 'pushed' } : { kind: 'failed', reason: res.err || 'gh issue edit failed' }
}

export async function comment($: EngineInterface, root: string, issue: number, text: string): Promise<boolean> {
  return (await gh($, root, ['issue', 'comment', String(issue), '--body-file', '-'], text)).ok
}

export async function listTeam($: EngineInterface, root: string): Promise<TeamFeature[] | null> {
  const res = await gh($, root, [
    'issue', 'list', '--label', FEATURE_LABEL, '--state', 'open',
    '--json', 'number,title,body,assignees,updatedAt', '--limit', '100',
  ])
  const list: unknown = res.ok ? safeJson(res.out) : null
  if (!Array.isArray(list)) return null

  return list.filter(isRecord).map(teamEntry)
}

function teamEntry(issue: Record<string, unknown>): TeamFeature {
  const state = parseStateBlock(typeof issue.body === 'string' ? issue.body : '')
  const assignees = Array.isArray(issue.assignees) ? issue.assignees.filter(isRecord) : []
  const title = String(issue.title ?? '')

  return {
    issue: Number(issue.number),
    slug: state?.slug ?? title.match(/^\[([^\]]+)\]/)?.[1] ?? '',
    title,
    stage: state?.stage ?? null,
    gate: state?.gate ?? null,
    assignee: state?.assignee ?? (assignees[0] ? String(assignees[0].login) : null),
    updatedAt: state?.updatedAt ?? String(issue.updatedAt ?? ''),
  }
}

/** A git ref safe to name in argv and in a prompt; anything else falls back to `main`. */
export function safeRef(ref: string | null): string {
  return ref !== null && SAFE_REF.test(ref) && !ref.startsWith('-') ? ref : 'main'
}

/** Pushes the feature branch (only when it is checked out) and opens the pull request. */
export async function openPullRequest($: EngineInterface, feature: FeatureState, body: string): Promise<Gh> {
  const head = await git($, feature.root, ['rev-parse', '--abbrev-ref', 'HEAD'])
  if (feature.branch === null || head.out !== feature.branch) {
    return { ok: false, out: '', err: `HEAD is ${head.out || 'unknown'}, not the feature branch ${feature.branch ?? '(none)'}` }
  }
  const branch = safeRef(feature.branch)
  const push = await git($, feature.root, ['push', '-u', 'origin', branch])
  if (!push.ok) return push
  const base = safeRef(feature.baseRef).replace(/^origin\//, '')

  return gh($, feature.root, ['pr', 'create', '--base', base, '--head', branch, '--title', feature.title, '--body-file', '-'], body)
}

export async function git($: EngineInterface, root: string, argv: string[]): Promise<Gh> {
  try {
    const run = await $.process.run(['git', ...argv], { cwd: root, timeoutMs: 60_000 })

    return { ok: run.exitCode === 0, out: run.stdout.trim(), err: run.stderr.trim() }
  } catch (error) {
    return { ok: false, out: '', err: String(error) }
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
