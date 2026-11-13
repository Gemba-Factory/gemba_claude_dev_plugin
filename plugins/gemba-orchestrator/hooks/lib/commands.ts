import type { EngineInterface } from 'claude-code'
// The /gemba command family. Each subcommand runs mod code at once and answers
// in text, so it works the same in a terminal, the Desktop app and a cloud session.


import type { FeatureState, SessionEntry, TeamFeature } from '../../types'
import { startFeature } from './bind'
import { apply, publish, pushToIssue, save, summary } from './driver'
import type { Ctx } from './driver'
import { listTeam, readIssue } from './github'
import { STAGES, runOrder } from './machine'
import { isStale, listPeers, refreshPeers, writeEntry } from './sessions'
import { retryStage, startStage } from './stages'
import { PANE, getFeature, getNotice, getPaneOpen, setFeature, setPaneOpen, setTeam } from './state'

export const HELP = [
  '/gemba start <slug>         bind this session to a feature (creates docs/features/<slug>/)',
  '/gemba status               stage, gate, stories, branch and other sessions',
  '/gemba next [--retry]       run the flow from the current stage, or rerun a failed one (--force: a running one)',
  '/gemba approve --override   accept a story, or the final review, that still fails after every retry',
  '/gemba reject <reason>      send it back for another attempt, with a reason',
  '/gemba done [summary]       mark the current stage done by hand',
  '/gemba fail <reason>        mark the current stage failed by hand',
  '/gemba story <id> claim     hold a story for this session (release frees it)',
  '/gemba sessions             sessions on this machine and open features of the team',
  '/gemba sync [--push]        pull the Issue state, then push (--push: overwrite the Issue with this state)',
  '/gemba pane                 open or close the pane',
  '/gemba stop                 unbind this session from its feature',
].join('\n')

export async function runCommand($: EngineInterface, ctx: Ctx, args: string): Promise<string> {
  const [sub = '', ...rest] = args.trim().split(/\s+/)
  const tail = args.trim().slice(sub.length).trim()
  switch (sub) {
    case 'start':
      // Anything after the slug would be dropped unread: say so instead of binding as if it was heard.
      if (rest.length > 1) return `Usage: /gemba start <slug>. Only the slug is read; "${rest.slice(1).join(' ')}" was not. Nothing was started.`

      return startFeature($, ctx, rest[0] ?? '')
    case 'status':
      return status($, ctx)
    case 'next':
      return rest.includes('--retry') ? retryStage($, ctx, rest.includes('--force')) : startStage($, ctx)
    case 'approve':
      return approve($, ctx, tail)
    case 'reject':
      return (await apply($, ctx, { type: 'reject', reason: tail })).text
    case 'done':
      return (await apply($, ctx, { type: 'stageDone', manual: true, result: { ok: true, summary: tail || 'marked done by hand' } })).text
    case 'fail':
      return (await apply($, ctx, { type: 'stageFailed', reason: tail || 'marked failed by hand' })).text
    case 'story':
      return story($, ctx, rest[0] ?? '', rest[1] ?? '')
    case 'sessions':
      return sessions($, ctx)
    case 'sync':
      return sync($, ctx, rest.includes('--push'))
    case 'pane':
      return togglePane($, ctx)
    case 'stop':
      return stop($, ctx)
    default:
      return HELP
  }
}

async function approve($: EngineInterface, ctx: Ctx, tail: string): Promise<string> {
  const override = /^--override\b/.test(tail)
  const note = override ? tail.replace(/^--override\s*/, '') : tail
  const text = override ? `Accepted despite failing checks${note ? `: ${note}` : ''}` : note ? `Approval note: ${note}` : null

  return (await apply($, ctx, { type: 'approve', override, note }, text)).text
}

async function status($: EngineInterface, ctx: Ctx): Promise<string> {
  const feature = await getFeature($)
  const peers = await refreshPeers($, ctx.self)
  const notice = await getNotice($)
  const now = await $.clock.now()
  if (feature === null) return ['No feature is bound. Run `/gemba start <slug>`.', ...peerLines(peers, now)].join('\n')

  return [
    summary(feature),
    `Stages: ${stageStrip(feature)}`,
    `Branch: ${feature.branch ?? '-'}${feature.issue === null ? '' : ` · Issue #${feature.issue}`}`,
    ...runOrder(feature.stories).map((s, at) => `  ${String(at + 1).padStart(2)}. ${s.id} ${s.status.padEnd(11)} ${s.title}${s.holder ? ` (${s.holder})` : ''}`),
    ...(feature.lastVerdict ? [`Last: ${feature.lastVerdict.stage} ${feature.lastVerdict.ok ? 'ok' : 'failed'}: ${feature.lastVerdict.summary}`] : []),
    ...feature.exceptions.map(x => `Not verified: ${x.storyId} ${x.kind === 'override' ? `accepted with a failed ${x.stage}` : `${x.stage} marked done by hand`}`),
    ...(notice ? [`Note: ${notice}`] : []),
    ...peerLines(peers, now),
  ].join('\n')
}

export function stageStrip(feature: FeatureState): string {
  return STAGES.map(s => (s === feature.stage ? `[${s}${feature.gate ? ` ⏸ ${feature.gate}` : ''}]` : s)).join(' › ')
}

function peerLines(peers: SessionEntry[], now: number): string[] {
  if (peers.length === 0) return []

  return [
    'Other sessions on this repo:',
    ...peers.map(p => `  ${p.sessionId.slice(0, 8)} ${p.feature ?? '(no feature)'} ${p.stage ?? ''}${p.story ? ` ${p.story}` : ''} · ${age(p.updatedAt, now)}${isStale(p, now) ? ' (stale)' : ''}`),
  ]
}

export function age(iso: string, now: number): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`

  return `${Math.round(minutes / 60)} h ago`
}

async function story($: EngineInterface, ctx: Ctx, id: string, action: string): Promise<string> {
  const feature = await getFeature($)
  if (feature === null) return 'No feature is bound. Run `/gemba start <slug>`.'
  const target = feature.stories.find(s => s.id === id)
  if (target === undefined || !['claim', 'release'].includes(action)) return 'Usage: /gemba story <id> claim|release'
  const self = feature.self ?? ctx.self.sessionId.slice(0, 8)
  if (action === 'claim') {
    const refusal = await claimRefusal($, ctx, feature, id, self)
    if (refusal !== null) return refusal
  } else if (target.holder !== self) {
    return `${id} is not held by this session.`
  }
  const holder = action === 'claim' ? self : null
  const next = { ...feature, self, stories: feature.stories.map(s => (s.id === id ? { ...s, holder } : s)) }
  await save($, ctx, next)
  await publish($, ctx, feature, next, action === 'claim' ? `${id} claimed by ${self}.` : `${id} released by ${self}.`)

  return action === 'claim' ? `${id} is held by ${self}.` : `${id} is free.`
}

async function claimRefusal($: EngineInterface, ctx: Ctx, feature: FeatureState, id: string, self: string): Promise<string | null> {
  const now = await $.clock.now()
  const peer = (await listPeers($, ctx.self)).find(p => !isStale(p, now) && p.feature === feature.slug && p.story === id)
  if (peer !== undefined) return `Refused: ${id} is held by session ${peer.sessionId.slice(0, 8)} on this machine.`
  if (ctx.settings.githubSync && feature.issue !== null) {
    const remote = await readIssue($, feature.root, feature.issue)
    const holder = remote?.state?.holders[id]
    if (holder !== undefined && holder !== self) return `Refused: ${id} is held by ${holder} (Issue #${feature.issue}).`
  }
  const local = feature.stories.find(s => s.id === id)?.holder
  if (local && local !== self) return `Refused: ${id} is held by ${local}.`
  if (feature.stories.find(s => s.id === id)?.status === 'done') return `${id} is already done.`

  return null
}

async function sessions($: EngineInterface, ctx: Ctx): Promise<string> {
  const peers = await refreshPeers($, ctx.self)
  const team = ctx.settings.githubSync ? await pullTeam($, ctx) : null
  const now = await $.clock.now()

  return [
    ...(peers.length ? peerLines(peers, now) : ['No other session on this repo on this machine.']),
    ...(team === null ? ['GitHub: sync off or unavailable.'] : teamLines(team, now)),
  ].join('\n')
}

function teamLines(team: TeamFeature[], now: number): string[] {
  if (team.length === 0) return ['No open gemba features on GitHub.']

  return [
    'Open features (GitHub):',
    ...team.map(t => `  #${t.issue} ${t.slug} ${t.stage ?? '?'}${t.gate ? ` ⏸ ${t.gate}` : ''} · ${t.assignee ?? 'unassigned'} · ${age(t.updatedAt, now)}`),
  ]
}

export async function pullTeam($: EngineInterface, ctx: Ctx): Promise<TeamFeature[] | null> {
  const root = (await $.session.repo())?.root ?? ctx.self.cwd
  const team = await listTeam($, root)
  if (team !== null) await setTeam($, team)

  return team
}

/** Pull of the team list and the bound feature's Issue, then push of local state. */
export async function sync($: EngineInterface, ctx: Ctx, force = false): Promise<string> {
  if (!ctx.settings.githubSync) return 'GitHub sync is off (userConfig githubSync).'
  const team = await pullTeam($, ctx)
  const feature = await getFeature($)
  if (feature !== null && feature.issue !== null) await pushToIssue($, ctx, feature, force)
  const notice = await getNotice($)

  return [team === null ? 'Could not list Issues (is gh authenticated?).' : `Synced ${team.length} open feature(s).`, ...(notice ? [notice] : [])].join('\n')
}

export async function togglePane($: EngineInterface, ctx: Ctx): Promise<string> {
  if (await getPaneOpen($)) {
    await $.ui.close({ id: PANE })
    await setPaneOpen($, false)

    return 'Pane closed.'
  }
  const opened = await $.ui.open({ id: PANE, title: 'Gemba' })
  await setPaneOpen($, true)

  return opened.isPlaced ? 'Pane opened.' : `Pane not drawn here (${opened.reason}); /gemba status shows the same.`
}

async function stop($: EngineInterface, ctx: Ctx): Promise<string> {
  const feature = await getFeature($)
  if (feature === null) return 'No feature is bound.'
  await setFeature($, null)
  await writeEntry($, ctx.self, null, null)

  return `Unbound from ${feature.slug}; its state is kept and /gemba start ${feature.slug} picks it up again.`
}
