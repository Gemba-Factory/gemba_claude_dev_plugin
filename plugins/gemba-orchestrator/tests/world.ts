// The world beneath the mod in tests: an in-memory repo, git and gh answers,
// agents that start on request, and records of what the mod asked for.
// Each hook here stands for the engine.

import { mock } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

export const ROOT = '/repo'
export const DIR = '/repo/docs/features/demo'
export const NOW = Date.parse('2026-11-06T09:00:00.000Z')

export type Run = { exitCode?: number; stdout?: string; stderr?: string }

export type World = {
  files: Map<string, string>
  runs: string[][]
  spawns: { subagentType: string; prompt: string }[]
  prompts: string[]
  sent: { to: string; text: string }[]
  logs: string[]
  /** Where an agent's loop stands, by agent id; one not named here has `completed`. */
  agentStatus: Map<string, string>
  /** What `git status --porcelain -z` lists outside the feature folder: each implementer started adds a file to it. */
  tree: string
  /** Implementers that start while this is set change no file, as one that finds nothing of its own to fix. */
  isIdle: boolean
  clock: ReturnType<typeof mock.clock>
}

export type WorldOptions = {
  /** Answers each `gh` call; the default fails, as an unauthenticated gh would. */
  gh?: (argv: readonly string[], stdin: string | undefined) => Run
  branch?: string
  sessionId?: string
  store?: Record<string, unknown>
  /** Agent types the engine refuses to start, as when their plugin is not installed. */
  denyAgents?: string[]
}

export function world(on: On, options: WorldOptions = {}): World {
  const w: World = { files: new Map(), runs: [], spawns: [], prompts: [], sent: [], logs: [], agentStatus: new Map(), tree: '', isIdle: false, clock: mock.clock(on, { now: NOW }) }
  mock.store(on, options.store)
  engine(on)
  session(on, options.sessionId ?? 'session-1')
  filesystem(on, w)
  processes(on, w, options)
  agents(on, w, options)

  return w
}

function engine(on: On): void {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('tool.call', () => ({ result: {} }))
  on('session.receive', (_, e) => ({ text: e.text }))
  on('command.register', () => ({ value: { command: 'gemba' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
}

function session(on: On, sessionId: string): void {
  on('session.id', () => ({ value: sessionId }))
  on('session.cwd', () => ({ value: ROOT }))
  on('session.repo', () => ({ value: { root: ROOT, remote: 'git@github.com:gemba/demo.git', internal: false, name: 'demo' } }))
}

function filesystem(on: On, w: World): void {
  on('ui.log', (_, e) => {
    w.logs.push(e.text)

    return { value: undefined }
  })
  on('fs.exists', (_, e) => ({ value: w.files.has(norm(e.path)) }))
  on('fs.read', (_, e) => {
    const text = w.files.get(norm(e.path))
    if (text === undefined) throw new Error(`ENOENT ${e.path}`)

    return { value: text }
  })
  on('fs.write', (_, e) => {
    w.files.set(norm(e.path), e.text)

    return { value: undefined }
  })
}

/** The engine hands fs hooks resolved paths (`C:\repo\...` on Windows): key files the POSIX way. */
export function norm(path: string): string {
  return path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')
}

function processes(on: On, w: World, options: WorldOptions): void {
  on('process.run', (_, e) => {
    const argv = [...e.argv]
    w.runs.push(argv)
    const run = argv[0] === 'gh' ? (options.gh?.(argv.slice(1), e.init?.stdin) ?? { exitCode: 1, stderr: 'not logged in' }) : git(argv.slice(1), options, w, e.init?.stdin)

    return { value: { exitCode: run.exitCode ?? 0, stdout: run.stdout ?? '', stderr: run.stderr ?? '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
}

function git(argv: readonly string[], options: WorldOptions, w: World, stdin: string | undefined): Run {
  // The fingerprint of the tree: what status lists, then a hash of each file and of the listing.
  if (argv[0] === 'status' && argv.includes('-z')) return { stdout: w.tree }
  if (argv[0] === 'hash-object') return { stdout: argv.includes('--stdin') ? `sha-${stdin ?? ''}` : (stdin ?? '') }
  if (argv[0] === 'rev-parse') return { stdout: options.branch ?? 'feature/demo-loyalty\n' }
  if (argv[0] === 'symbolic-ref') return { stdout: 'origin/main\n' }
  if (argv[0] === 'status') return { stdout: '' }
  if (argv[0] === 'push') return { stdout: '' }

  return { exitCode: 1, stderr: `unexpected git ${argv.join(' ')}` }
}

function agents(on: On, w: World, options: WorldOptions): void {
  // In the kit a plugin's spawn arrives shaped as the Agent tool's call (subagent_type).
  on('agent.spawn', (_, e) => {
    const raw = e as unknown as { subagentType?: string; subagent_type?: string; prompt: string }
    const subagentType = raw.subagentType ?? raw.subagent_type ?? ''
    if (options.denyAgents?.includes(subagentType)) return { deny: `unknown agent type ${subagentType}` }
    w.spawns.push({ subagentType, prompt: raw.prompt })
    // The implementers, and the agent that fixes what the final review found.
    const isImplementer = subagentType.endsWith('-dev') || subagentType === 'general-purpose'
    if (isImplementer && !w.isIdle) w.tree += `?? src/change-${w.spawns.length}.txt\0`

    return { model: 'sonnet', agentId: `agent-${w.spawns.length}` }
  })
  // The kit hands a plugin's spawn no agent id, so the list is how the mod can tell its own agents.
  on('agent.list', () => {
    const agents = w.spawns.map((s, at) => ({ id: `agent-${at + 1}`, type: s.subagentType, spawnedBy: 'gemba-orchestrator', description: '', status: w.agentStatus.get(`agent-${at + 1}`) ?? 'completed' }))

    return { value: agents as never }
  })
  on('command.run', (_, e) => {
    w.prompts.push(`/${e.command} ${e.args}`)

    return { text: '' }
  })
  on('prompt.submit', (_, e) => {
    w.prompts.push(e.text)

    return { text: e.text }
  })
  on('session.send', (_, e) => {
    w.sent.push({ to: e.to, text: e.text })

    return { isDelivered: true }
  })
}

export const STORIES = {
  slug: 'demo',
  title: 'Loyalty coupons',
  prefix: 'DEMO',
  issue: null,
  stories: [
    { id: 'DEMO-01', title: 'Apply a coupon', priority: 'Must', dependsOn: [], layers: ['backend', 'mobile'], acceptance: ['AC1 ...'], status: 'todo' },
    { id: 'DEMO-02', title: 'See coupon history', priority: 'Should', dependsOn: ['DEMO-01'], layers: ['web'], acceptance: ['AC1 ...'], status: 'todo' },
  ],
}

/** The run token the mod put in a spawned agent's prompt. */
export function tokenOf(w: World, spawn: number): string {
  return w.spawns[spawn]?.prompt.match(/"run":"([^"]+)"/)?.[1] ?? 'missing'
}

export function verdict(stage: string, ok: boolean, run: string, extra = ''): string {
  return `Work done.\n\nGEMBA_RESULT: {"run":"${run}","stage":"${stage}","ok":${ok},"summary":"${stage} ${ok ? 'passed' : 'failed'}"${extra}}`
}

/** A subagent's turn ending with this answer. */
export async function answer($: Engine, agentId: string, text: string): Promise<void> {
  await $.turn.complete({ answer: text, agentId, durationMs: 1, isAborted: false, turnId: `t-${agentId}`, reason: 'answer' })
}

/** The agent started last answers with its verdict: an implementer or the architect passes, a check does as told. */
export async function answerLast($: Engine, w: World, checksPass = true): Promise<void> {
  const at = w.spawns.length - 1
  const type = w.spawns[at]?.subagentType ?? ''
  const stage = type.endsWith('architect') ? 'architect' : type.endsWith('code-reviewer') ? 'review' : type.endsWith('test-runner') ? 'test' : 'implement'
  await answer($, `agent-${at + 1}`, verdict(stage, stage === 'review' || stage === 'test' ? checksPass : true, tokenOf(w, at)))
}

/** From a running architect to the one gate left: DEMO-01 fails its review on every attempt. */
export async function failFirstStory($: Engine, w: World): Promise<void> {
  // The plan, then three attempts of two layers and a review each.
  for (let answered = 0; answered < 10; answered++) await answerLast($, w, false)
}

/** A /gemba command as the person types it. */
export function gembaCommand(args: string) {
  return { command: 'gemba', args, origin: { kind: 'composer' as const }, presentation: { isFullscreen: false, columns: 120 } }
}
