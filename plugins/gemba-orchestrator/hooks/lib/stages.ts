// Starts the current stage and turns each agent's answer into a transition.
// `$.agent.spawn` resolves once the agent has started; its answer arrives later
// as its own `turn.complete`. That answer is matched by agentId when the spawn
// returned one, else by the run token the agent echoes in its GEMBA_RESULT line.

import type { TurnCompleteInput, EngineInterface } from 'claude-code'

import type { FeatureState } from '../../types'
import { apply, nowIso, publish, save } from './driver'
import type { Ctx, Outcome } from './driver'
import { paths, readStoriesIfDefined, storiesHash } from './feature'
import { git, openPullRequest } from './github'
import { WHOLE_FEATURE, activeLayers, allDone, findStory, panelOf, waitingReason } from './machine'
import * as prompts from './prompts'
import { onPanelTurn, startPanel } from './review'
import { PLUGIN, getFeature, patchFeature, setNotice } from './state'
import { treeFingerprint } from './tree'

type AgentJob = { subagentType: string; prompt: string; description: string }

const MAX_REPORT = 60_000
export const SUBMIT_DELAY_MS = 50
const RETRY_AFTER_MS = 10 * 60_000
/** How long after an answer without a verdict the agent is asked again: by then its status says whether it is still at work. */
export const REASK_DELAY_MS = 5_000
/** How long the second ask may stay unanswered. */
export const REASK_WAIT_MS = 5 * 60_000
/** Heads what an agent wrote when asked again, kept after its first answer. */
const ADDED = '## Added when asked for the verdict'
const NO_VERDICT = 'the agent did not end with a valid GEMBA_RESULT line, also when asked again'
/** An agent in one of these states has not finished: a turn of its ended, its work goes on. */
const AT_WORK: readonly string[] = ['pending', 'running', 'waiting']

/** A plan whose verdict was asked for again waits here: plan.md is written only once the verdict says ok. */
const heldPlans = new Map<string, string>()

export async function startStage($: EngineInterface, ctx: Ctx): Promise<string> {
  const feature = await getFeature($)
  if (feature === null) return 'No feature is bound. Run `/gemba start <slug>`.'
  if (feature.gate !== null) return `Gate '${feature.gate}' is pending: /gemba approve or /gemba reject <reason>.`
  if (feature.status === 'running') return `${feature.stage} is already running. /gemba next --retry restarts it.`
  if (feature.status === 'failed') return `${feature.stage} failed: ${feature.failure ?? 'unknown'}. /gemba next --retry runs it again.`
  switch (feature.stage) {
    case 'define':
      return startDefine($, ctx, feature)
    case 'panel':
      // A round runs the workflow in this conversation; the fixes after it go to a subagent.
      return panelOf(feature).phase === 'fix' ? startAgent($, ctx, feature) : startPanel($, ctx, feature)
    case 'pr':
      return startPr($, ctx, feature)
    case 'done':
      return `${feature.slug} is done.`
    default:
      return startAgent($, ctx, feature)
  }
}

async function startDefine($: EngineInterface, ctx: Ctx, feature: FeatureState): Promise<string> {
  // The gate opens only once stories.json differs from what is on disk now, so a rejected
  // definition is not taken back as it was.
  const baseline = (await storiesHash($, feature.dir).catch(() => null)) ?? 'none'
  const started = await apply($, ctx, { type: 'started', agentId: null, baseline })
  if (!started.ok) return started.text
  // Run from inside /gemba, the skill would wait on the turn the command holds, so
  // it is queued from a timer once the command has returned.
  const args = prompts.defineArgs(feature)
  $.clock.after(SUBMIT_DELAY_MS, () => {
    void $.command.run({ command: prompts.DEFINE_COMMAND, args }).catch(error =>
      $.ui.log(`gemba: could not start define-feature: ${String(error)}`),
    )
  })

  return `Definition started for ${feature.slug}: answer define-feature's questions. The plan starts once stories.json is written.`
}

function jobFor(feature: FeatureState, token: string): AgentJob | string {
  if (feature.stage === 'architect') {
    return { subagentType: prompts.STAGE_AGENTS.architect as string, prompt: prompts.architectPrompt(feature, token), description: `plan ${feature.slug}` }
  }
  if (feature.stage === 'panel') {
    const panel = panelOf(feature)

    return { subagentType: prompts.PANEL_FIX_AGENT, prompt: prompts.panelFixPrompt(feature, panel, token), description: `fix final review ${panel.round} of ${feature.slug}` }
  }
  const story = findStory(feature, feature.currentStory)
  if (story === undefined) return `no current story for stage ${feature.stage}`
  if (feature.stage === 'implement') {
    const layer = activeLayers(feature)[feature.layerIdx]
    if (layer === undefined) return `no layer left for ${story.id}`

    return { subagentType: prompts.LAYER_AGENTS[layer], prompt: prompts.implementPrompt(feature, story, layer, token), description: `${story.id} ${layer}` }
  }
  const agent = prompts.STAGE_AGENTS[feature.stage]
  if (agent === undefined) return `stage ${feature.stage} has no agent`
  const prompt = feature.stage === 'review' ? prompts.reviewPrompt(feature, story, token) : prompts.testPrompt(feature, story, token)

  return { subagentType: agent, prompt, description: `${feature.stage} ${story.id}` }
}

async function startAgent($: EngineInterface, ctx: Ctx, current: FeatureState): Promise<string> {
  let feature = current
  if (feature.stage === 'implement' && feature.currentStory === null) {
    // Waiting for a story that another session held or that was blocked: pick one now.
    const picked = await apply($, ctx, { type: 'pickStory' })
    if (!picked.ok || picked.feature === null) return picked.text
    feature = picked.feature
  }
  const token = `${feature.slug}-${feature.stage}-${(await $.clock.now()).toString(36)}`
  // A story with no layer has no agent to go to: the main conversation implements it.
  const inMain = feature.stage === 'implement' && (ctx.settings.implementMode === 'main' || activeLayers(feature).length === 0)
  if (inMain) return startInMain($, ctx, feature, token)
  const job = jobFor(feature, token)
  if (typeof job === 'string') return (await apply($, ctx, { type: 'stageFailed', reason: job })).text
  const started = await apply($, ctx, { type: 'started', agentId: null, token })
  if (!started.ok) return started.text
  const spawned = await $.agent.spawn(job).catch(error => ({ deny: String(error), agentId: undefined }))
  if (spawned.deny !== undefined && feature.stage === 'implement') {
    // The layer's plugin may not be installed in this project: the main conversation takes the layer.
    await patchFeature($, f => (f?.running?.token === token ? { ...f, running: { ...f.running, inMain: true } } : f))
    submitInMain($, ctx, feature, token)

    return `${job.subagentType} could not start (${spawned.deny}): ${job.description} is implemented in this conversation instead.`
  }
  if (spawned.deny !== undefined) {
    return (await apply($, ctx, { type: 'stageFailed', reason: `${job.subagentType} could not start: ${spawned.deny}` })).text
  }
  const agentId = spawned.agentId
  if (agentId !== undefined) {
    await patchFeature($, f => (f?.running?.token === token ? { ...f, running: { ...f.running, agentId } } : f))
  }

  return `Started ${job.subagentType} for ${job.description}. The pane and /gemba status follow it.`
}

async function startInMain($: EngineInterface, ctx: Ctx, feature: FeatureState, token: string): Promise<string> {
  const story = findStory(feature, feature.currentStory)
  if (story === undefined) return (await apply($, ctx, { type: 'stageFailed', reason: 'no current story for stage implement' })).text
  const started = await apply($, ctx, { type: 'started', agentId: null, token, inMain: true })
  if (!started.ok) return started.text
  submitInMain($, ctx, feature, token)

  return `Implementing ${story.id} in this conversation. Review starts once the answer ends with its GEMBA_RESULT line.`
}

/** Hands the layers still to do to the main conversation. */
function submitInMain($: EngineInterface, ctx: Ctx, feature: FeatureState, token: string): void {
  const story = findStory(feature, feature.currentStory)
  if (story === undefined) return
  const layers = activeLayers(feature).slice(feature.layerIdx)
  submitToMain($, ctx, token, prompts.mainImplementPrompt(feature, story, layers, token))
}

/**
 * Submits a prompt to the main conversation for the run that carries `token`. Queued from a
 * timer: from inside /gemba or a hook, the prompt would wait on the turn that holds it. A prompt
 * that is dropped fails that run.
 */
export function submitToMain($: EngineInterface, ctx: Ctx, token: string | null, text: string): void {
  const failed = (reason: string) => void apply($, ctx, { type: 'stageFailed', token, reason: `the prompt for ${token ?? 'the stage'} was not submitted: ${reason}` })
  $.clock.after(SUBMIT_DELAY_MS, () => {
    void $.prompt.submit({ text }).then(
      result => (result.drop === undefined ? undefined : failed(String(result.drop))),
      error => failed(String(error)),
    )
  })
}

async function startPr($: EngineInterface, ctx: Ctx, feature: FeatureState): Promise<string> {
  if (!allDone(feature)) return `The PR waits for every story: ${waitingReason(feature)}.`
  if (feature.branch === null || ['main', 'master'].includes(feature.branch)) {
    return 'The PR stage needs a feature branch: create one (feature/<module>-<description>), then /gemba next.'
  }
  const status = await git($, feature.root, ['status', '--porcelain'])
  if (status.out !== '') {
    return `Commit the feature's changes first (including ${paths(feature.dir).plan} and the reports), then /gemba next.`
  }
  const started = await apply($, ctx, { type: 'started', agentId: null })
  if (!started.ok) return started.text
  const pr = await openPullRequest($, feature, prBody(feature))
  const result = { ok: pr.ok, summary: pr.ok ? pr.out : pr.err || 'gh pr create failed' }
  const done = await apply($, ctx, { type: 'stageDone', result }, pr.ok ? `Pull request opened: ${pr.out}` : null)

  return pr.ok ? `Pull request opened: ${pr.out}` : `${done.text} ${result.summary}`
}

export function prBody(feature: FeatureState): string {
  const rel = feature.dir.startsWith(feature.root) ? feature.dir.slice(feature.root.replace(/[\\/]+$/, '').length + 1) : feature.dir

  return [
    `## ${feature.title}`,
    '',
    `Definition: \`${rel}/feature.md\` · plan: \`${rel}/plan.md\` · reviews and test reports: \`${rel}/reviews/\`, \`${rel}/tests/\``,
    '',
    '### Stories',
    ...feature.stories.map(s => `- [${s.status === 'done' ? 'x' : ' '}] ${s.id} ${s.title}`),
    '',
    '### Tested',
    ...testedLines(feature),
    ...finalReviewLines(feature, rel),
    ...(feature.issue === null ? [] : ['', `Closes #${feature.issue}`]),
    '',
  ].join('\n')
}

/** What the final review of the whole feature came to, when it ran. */
function finalReviewLines(feature: FeatureState, rel: string): string[] {
  const panel = feature.panel
  if (panel === null || panel.summary === null) return []

  return ['', '### Final review', `Round ${panel.round}: ${panel.summary} Report: \`${rel}/reviews/final/report-${panel.round}.md\`.`]
}

/** What the pull request says was tested: never more than the flow saw pass. */
function testedLines(feature: FeatureState): string[] {
  const all = 'Each story passed the review and test stages of the Gemba orchestrator; the reports are linked above.'
  if (feature.exceptions.length === 0) return [all]
  const flagged = new Set(feature.exceptions.map(x => x.storyId))
  const clean = feature.stories.filter(s => !flagged.has(s.id)).map(s => s.id)

  return [
    clean.length > 0 ? `Passed the review and test stages of the Gemba orchestrator: ${clean.join(', ')}.` : 'No story passed both the review and test stages unaided.',
    '',
    '**Not verified by the flow:**',
    ...feature.exceptions.map(x => {
      const what = x.kind === 'override' ? `accepted although its ${x.stage} failed after every retry` : `${x.stage} marked done by hand`
      const note = x.note ? `: ${x.note.replace(/[\r\n]+/g, ' ')}` : ''
      const whole = x.kind === 'override' ? 'The final review left blocking findings and the feature was accepted with them' : 'The final review was marked done by hand'

      return `- ${x.storyId === WHOLE_FEATURE ? whole : `${x.storyId} ${what}`}${x.by ? ` (${x.by})` : ''}${note}`
    }),
  ]
}

export async function onTurnComplete($: EngineInterface, ctx: Ctx, e: TurnCompleteInput): Promise<void> {
  const feature = await getFeature($)
  if (feature === null) return
  if (e.agentId === undefined) return onMainTurn($, ctx, feature, e)
  const running = feature.running
  if (running === null || running.inMain || !(await isOurs($, feature, running, e))) return
  if (e.reason !== 'answer') {
    await apply($, ctx, { type: 'stageFailed', token: running.token, reason: `the agent ended with '${e.reason}'` })

    return
  }
  await settle($, ctx, feature, e.answer)
}

/**
 * Reads the verdict that ends a stage, saves what the stage produced and applies the transition.
 * Every transition names the run it ends, so one that lost a race with another is refused.
 */
export async function settle($: EngineInterface, ctx: Ctx, feature: FeatureState, answer: string): Promise<void> {
  const running = feature.running
  if (running === null) return
  const token = running.token
  const result = prompts.parseResult(answer)
  if (result === null) return settleWithoutVerdict($, ctx, feature, answer)
  if (result.stage !== undefined && result.stage !== running.stage) {
    announce($, await apply($, ctx, { type: 'stageFailed', token, reason: `the verdict is for ${result.stage}, not ${running.stage}` }))

    return
  }
  if (!(await keepOutput($, feature, answer, result.ok))) {
    announce($, await apply($, ctx, { type: 'stageFailed', token, reason: 'the plan was lost before its verdict arrived' }))

    return
  }
  const tree = await measuredTree($, feature, result.ok)
  announce($, await apply($, ctx, { type: 'stageDone', token, result, tree }, await issueNote($, feature, result.ok)))
}

/**
 * The working tree's fingerprint at the moments that are compared: when a review or a test fails,
 * and when the implementers of the retry that follows are done; when a round of the final review
 * leaves findings (taken in review.ts), and when the fixing run that follows is done. Null at any
 * other moment.
 */
async function measuredTree($: EngineInterface, feature: FeatureState, ok: boolean): Promise<string | null> {
  const isFailedCheck = (feature.stage === 'review' || feature.stage === 'test') && !ok
  const isRetryDone = feature.stage === 'implement' && ok && feature.failedCheck !== null && feature.failedCheck.tree !== null
  const panel = feature.panel
  const isFixDone = feature.stage === 'panel' && ok && panel !== null && panel.phase === 'fix' && panel.tree !== null

  return isFailedCheck || isRetryDone || isFixDone ? treeFingerprint($, feature) : null
}

/** An answer with no readable verdict: the first one starts the second ask, the next one ends the wait. */
async function settleWithoutVerdict($: EngineInterface, ctx: Ctx, feature: FeatureState, answer: string): Promise<void> {
  const token = feature.running?.token ?? null
  if (wasAsked(feature.running)) {
    // What the agent wrote after being asked is still part of its report, line or no line.
    if (feature.stage !== 'architect') await appendReport($, feature, answer)

    return settleUnread($, ctx, feature)
  }
  // Asked from a timer: by then the agent's status says whether this turn was its last.
  $.clock.after(REASK_DELAY_MS, () => void askAgain($, ctx, token, answer).catch(error => $.ui.log(`gemba: could not ask for the verdict again: ${String(error)}`)))
}

/**
 * An answer with no readable verdict: what it reports is kept, and the agent is asked once for
 * the line alone. An agent still at work (waiting on its own background tasks) is left to finish.
 */
async function askAgain($: EngineInterface, ctx: Ctx, token: string | null, answer: string): Promise<void> {
  const feature = await getFeature($)
  const running = feature?.running ?? null
  if (feature === null || running === null || running.token !== token || wasAsked(running)) return
  if (!running.inMain && (await isAtWork($, running.agentId))) return
  if (feature.stage === 'architect') heldPlans.set(token ?? '', answer)
  else await saveReport($, feature, answer)
  const askedAt = await nowIso($)
  await patchFeature($, f => (f?.running?.token === token ? { ...f, running: { ...f.running, askedAt } } : f))
  const text = prompts.reaskPrompt(running.stage, token ?? '')
  if (!(await sendReask($, running, text))) await settleUnread($, ctx, feature)
}

async function isAtWork($: EngineInterface, agentId: string | null): Promise<boolean> {
  if (agentId === null) return false
  const agents = await $.agent.list().catch(() => [])
  const status = agents.find(a => a.id === agentId)?.status

  return status !== undefined && AT_WORK.includes(status)
}

/** Asks the agent, or the main conversation when it implements the story, for the verdict line. */
async function sendReask($: EngineInterface, running: NonNullable<FeatureState['running']>, text: string): Promise<boolean> {
  if (running.inMain) {
    const submitted = await $.prompt.submit({ text }).catch(() => null)

    return submitted !== null && submitted.drop === undefined
  }
  if (running.agentId === null) return false
  const sent = await $.session.send({ to: { agentId: running.agentId }, text }).catch(() => null)

  return sent?.isDelivered === true
}

/**
 * No verdict even after asking. A run that changes code (a story's implementation, the fixes
 * after the final review) goes on to the review that follows it, which checks the work whatever
 * its author says of it; a plan, a review or a test is never read as passed.
 */
async function settleUnread($: EngineInterface, ctx: Ctx, feature: FeatureState): Promise<void> {
  const token = feature.running?.token ?? null
  heldPlans.delete(token ?? '')
  const isReviewedNext = feature.stage === 'implement' || (feature.stage === 'panel' && panelOf(feature).phase === 'fix')
  if (!isReviewedNext) {
    announce($, await apply($, ctx, { type: 'stageFailed', token, reason: NO_VERDICT }))

    return
  }
  const result = { ok: true, summary: 'No verdict line was returned; the report is saved and the review that follows checks the work.' }
  announce($, await apply($, ctx, { type: 'stageDone', token, result, tree: await measuredTree($, feature, true) }))
}

export function wasAsked(running: FeatureState['running']): running is NonNullable<FeatureState['running']> & { askedAt: string } {
  return typeof running?.askedAt === 'string'
}

/** Says where the flow stands when it stops by itself: nobody typed a command to read the answer of. */
export function announce($: EngineInterface, outcome: Outcome): void {
  if (outcome.ok && outcome.feature?.status !== 'running') void $.ui.toast(`gemba: ${outcome.text}`)
}

/**
 * The answer belongs to the running stage: same agent id, or its verdict line carries the run
 * token. When the spawn gave no id and the answer no such line, the agent list says whether this
 * plugin started that agent for this stage; its id is then kept, so it can be asked for the line.
 */
async function isOurs($: EngineInterface, feature: FeatureState, running: NonNullable<FeatureState['running']>, e: TurnCompleteInput): Promise<boolean> {
  if (running.agentId !== null) return running.agentId === e.agentId
  const line = prompts.resultLine(e.answer)
  if (running.token !== null && line !== null && line.includes(`"${running.token}"`)) return true
  const job = jobFor(feature, running.token ?? '')
  if (typeof job === 'string') return false
  // The last agent this plugin started of the stage's type: an earlier story's agent is not it.
  const mine = (await $.agent.list().catch(() => [])).filter(a => a.type === job.subagentType && a.spawnedBy?.startsWith(PLUGIN))
  const agentId = mine.at(-1)?.id
  if (agentId === undefined || agentId !== e.agentId) return false
  await patchFeature($, f => (f?.running?.token === running.token ? { ...f, running: { ...f.running, agentId } } : f))

  return true
}

/**
 * Saves what a verdict's answer produced: the plan once it is ok, or a report. What was kept at
 * the first answer is never replaced by the answer to the second ask, whatever its length: that
 * answer is added after it. False when a plan held for its verdict is gone, as after a reload.
 */
async function keepOutput($: EngineInterface, feature: FeatureState, answer: string, ok: boolean): Promise<boolean> {
  const isAsked = wasAsked(feature.running)
  if (feature.stage !== 'architect') {
    await (isAsked ? appendReport($, feature, answer) : saveReport($, feature, answer))

    return true
  }
  const token = feature.running?.token ?? ''
  const held = heldPlans.get(token)
  heldPlans.delete(token)
  const plan = isAsked ? (held === undefined ? undefined : withAddition(prompts.stripResult(held), answer)) : prompts.stripResult(answer)
  if (ok && plan !== undefined) await $.fs.write(paths(feature.dir).plan, plan)

  return !ok || plan !== undefined
}

/** A first answer followed by what the agent wrote when asked for its verdict, when that is more than the line. */
function withAddition(first: string, second: string): string {
  const more = prompts.stripResult(second).trim()

  return more === '' ? first : `${first.trimEnd()}\n\n${ADDED}\n\n${more}\n`
}

async function appendReport($: EngineInterface, feature: FeatureState, answer: string): Promise<void> {
  const file = reportFile(feature)
  if (file === null) return
  const first = (await $.fs.exists(file)) ? String(await $.fs.read(file)) : ''
  await $.fs.write(file, withAddition(first, answer))
}

/** Where the running stage's report goes; null for a stage that writes none. */
function reportFile(feature: FeatureState): string | null {
  const files = paths(feature.dir)
  const storyId = feature.currentStory ?? 'story'
  if (feature.stage === 'implement') {
    // Kept in the repository for the next layer's agent and the reviewer; not posted to the Issue.
    const who = feature.running?.inMain ? 'main' : (activeLayers(feature)[feature.layerIdx] ?? 'main')

    return files.implementReport(storyId, who, feature.attempts)
  }
  if (feature.stage === 'panel') return files.panelFix(panelOf(feature).round)
  if (feature.stage !== 'review' && feature.stage !== 'test') return null

  return files.report(feature.stage === 'review' ? 'reviews' : 'tests', storyId, feature.attempts)
}

async function saveReport($: EngineInterface, feature: FeatureState, answer: string): Promise<void> {
  const file = reportFile(feature)
  if (file !== null) await $.fs.write(file, prompts.stripResult(answer))
}

/** The Issue comment for a finished stage: the plan's notice, or the saved review or test report. */
async function issueNote($: EngineInterface, feature: FeatureState, ok: boolean): Promise<string | null> {
  if (feature.stage === 'architect') return ok ? 'Architecture plan written to `plan.md`.' : null
  const file = feature.stage === 'review' || feature.stage === 'test' ? reportFile(feature) : null
  if (file === null) return null
  const text = (await $.fs.exists(file)) ? String(await $.fs.read(file)) : ''
  // The Issue may be readable by more people than the repo's files: secrets are masked there.
  const shown = prompts.redact(text)
  const body = shown.length > MAX_REPORT ? shown.slice(0, MAX_REPORT) + '\n\n…(truncated)' : shown

  return [
    `**${feature.stage}** of ${feature.currentStory ?? 'story'}, attempt ${feature.attempts + 1}: ${ok ? 'passed' : 'failed'}.`,
    '',
    '<details><summary>Report</summary>',
    '',
    body,
    '</details>',
  ].join('\n')
}

/**
 * In the define stage, the main conversation runs define-feature. The gate opens once
 * stories.json is valid and differs from the file that was there when the stage started.
 */
async function onMainTurn($: EngineInterface, ctx: Ctx, feature: FeatureState, e: TurnCompleteInput): Promise<void> {
  if (feature.status !== 'running') return
  if (feature.stage === 'panel') return onPanelTurn($, ctx, feature)
  if (feature.stage === 'implement' && feature.running?.inMain) {
    // The conversation may take several turns: only the answer carrying this run's line ends the stage.
    const line = prompts.resultLine(e.answer)
    if (line === null || feature.running.token === null || !line.includes(`"${feature.running.token}"`)) return
    await settle($, ctx, feature, e.answer)

    return
  }
  if (feature.stage !== 'define') return
  try {
    const hash = await storiesHash($, feature.dir)
    if (hash === null || hash === feature.running?.baseline) return
    const parsed = await readStoriesIfDefined($, feature.dir)
    if (parsed === null) return
    const defined = await apply($, ctx, { type: 'defined', prefix: parsed.prefix, title: parsed.title || feature.title, stories: parsed.stories })
    if (defined.ok) void $.ui.toast(`gemba: ${defined.text}`)
  } catch (error) {
    await setNotice($, `stories.json: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * /gemba next --retry: clears a failed or stuck stage and starts it again. A stage that is
 * still running is restarted only with --force or after RETRY_AFTER_MS, since its agent may
 * still be editing the working tree.
 */
export async function retryStage($: EngineInterface, ctx: Ctx, force: boolean): Promise<string> {
  const feature = await getFeature($)
  if (feature === null) return 'No feature is bound. Run `/gemba start <slug>`.'
  if (feature.status === 'idle') return startStage($, ctx)
  if (feature.status === 'running' && !force) {
    const age = (await $.clock.now()) - Date.parse(feature.running?.startedAt ?? '')
    if (age < RETRY_AFTER_MS) {
      return `${feature.stage} started ${Math.round(age / 60_000)} min ago and may still be working. /gemba next --retry --force starts another run anyway.`
    }
  }
  const reset = { ...feature, status: 'idle' as const, failure: null, running: null }
  await save($, ctx, reset)
  await publish($, ctx, feature, reset, null)

  return startStage($, ctx)
}

/**
 * Ends a stage whose agent stays silent, so it never stays running: after the stage timeout, or
 * sooner when the agent was asked for its verdict and has stopped without giving it. An agent the
 * ask set back to work keeps the whole stage timeout: its tree is not reviewed while it edits it.
 */
export async function failStuckStage($: EngineInterface, ctx: Ctx): Promise<void> {
  const feature = await getFeature($)
  const running = feature?.running ?? null
  if (feature?.status !== 'running' || running === null) return
  // Define and a run that changes code in the main conversation go at the person's pace: no
  // timeout. A round of the final review goes at the workflow's: one that never writes its
  // result (workflows switched off, an older gemba-core) must not stay running for ever.
  const isPanelRound = feature.stage === 'panel' && panelOf(feature).phase === 'review'
  if (feature.stage === 'define' || (running.inMain && !isPanelRound)) return
  const now = await $.clock.now()
  const isSilent = wasAsked(running) && now - Date.parse(running.askedAt) >= REASK_WAIT_MS
  if (isSilent && !(await isAtWork($, running.agentId))) return settleUnread($, ctx, feature)
  if (now - Date.parse(running.startedAt) < ctx.settings.stageTimeoutMinutes * 60_000) return
  await apply($, ctx, { type: 'stageFailed', token: running.token, reason: `no answer after ${ctx.settings.stageTimeoutMinutes} min` })
}
