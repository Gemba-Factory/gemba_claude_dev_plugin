// Starts the current stage and turns each agent's answer into a transition.
// `$.agent.spawn` resolves once the agent has started; its answer arrives later
// as its own `turn.complete`. That answer is matched by agentId when the spawn
// returned one, else by the run token the agent echoes in its GEMBA_RESULT line.

import type { TurnCompleteInput, EngineInterface } from 'claude-code'

import type { FeatureState } from '../../types'
import { apply, publish, save, summary } from './driver'
import type { Ctx } from './driver'
import { paths, readStoriesIfDefined, storiesHash } from './feature'
import { git, openPullRequest } from './github'
import { allDone, findStory, waitingReason } from './machine'
import * as prompts from './prompts'
import { getFeature, patchFeature, setNotice } from './state'

type AgentJob = { subagentType: string; prompt: string; description: string }

const MAX_REPORT = 60_000
export const SUBMIT_DELAY_MS = 50
const RETRY_AFTER_MS = 10 * 60_000

export async function startStage($: EngineInterface, ctx: Ctx): Promise<string> {
  const feature = await getFeature($)
  if (feature === null) return 'No feature is bound. Run `/gemba start <slug>`.'
  if (feature.gate !== null) return `Gate '${feature.gate}' is pending: /gemba approve or /gemba reject <reason>.`
  if (feature.status === 'running') return `${feature.stage} is already running. /gemba next --retry restarts it.`
  if (feature.status === 'failed') return `${feature.stage} failed: ${feature.failure ?? 'unknown'}. /gemba next --retry runs it again.`
  switch (feature.stage) {
    case 'define':
      return startDefine($, ctx, feature)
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

  return `Definition started for ${feature.slug}: answer define-feature's questions. Gate 'definition' opens once stories.json is written.`
}

function jobFor(feature: FeatureState, token: string): AgentJob | string {
  if (feature.stage === 'architect') {
    return { subagentType: prompts.STAGE_AGENTS.architect as string, prompt: prompts.architectPrompt(feature, token), description: `plan ${feature.slug}` }
  }
  const story = findStory(feature, feature.currentStory)
  if (story === undefined) return `no current story for stage ${feature.stage}`
  if (feature.stage === 'implement') {
    const layer = story.layers[feature.layerIdx] ?? 'backend'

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
  const job = jobFor(feature, token)
  if (typeof job === 'string') return (await apply($, ctx, { type: 'stageFailed', reason: job })).text
  const started = await apply($, ctx, { type: 'started', agentId: null, token })
  if (!started.ok) return started.text
  const spawned = await $.agent.spawn(job).catch(error => ({ deny: String(error), agentId: undefined }))
  if (spawned.deny !== undefined) {
    return (await apply($, ctx, { type: 'stageFailed', reason: `${job.subagentType} could not start: ${spawned.deny}` })).text
  }
  const agentId = spawned.agentId
  if (agentId !== undefined) {
    await patchFeature($, f => (f?.running?.token === token ? { ...f, running: { ...f.running, agentId } } : f))
  }

  return `Started ${job.subagentType} for ${job.description}. The pane and /gemba status follow it.`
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
    'Each story passed the review and test stages of the Gemba orchestrator; the reports are linked above.',
    ...(feature.issue === null ? [] : ['', `Closes #${feature.issue}`]),
    '',
  ].join('\n')
}

export async function onTurnComplete($: EngineInterface, ctx: Ctx, e: TurnCompleteInput): Promise<void> {
  const feature = await getFeature($)
  if (feature === null) return
  if (e.agentId === undefined) return onMainTurn($, ctx, feature)
  const running = feature.running
  if (running === null || !isOurs(running, e)) return
  if (e.reason !== 'answer') {
    await apply($, ctx, { type: 'stageFailed', reason: `the agent ended with '${e.reason}'` })

    return
  }
  const result = prompts.parseResult(e.answer)
  if (result === null || (result.stage !== undefined && result.stage !== running.stage)) {
    const reason = result === null ? 'the agent did not end with a valid GEMBA_RESULT line' : `the verdict is for ${result.stage}, not ${running.stage}`
    await apply($, ctx, { type: 'stageFailed', reason })

    return
  }
  const note = await writeOutput($, ctx, feature, e.answer, result.ok)
  await apply($, ctx, { type: 'stageDone', result }, note)
}

/** The answer belongs to the running stage: same agent id, or its verdict line carries the run token. */
function isOurs(running: NonNullable<FeatureState['running']>, e: TurnCompleteInput): boolean {
  if (running.agentId !== null) return running.agentId === e.agentId
  const line = prompts.resultLine(e.answer)

  return running.token !== null && line !== null && line.includes(`"${running.token}"`)
}

/** Saves the plan or a report, and returns the Issue comment for it. */
async function writeOutput($: EngineInterface, ctx: Ctx, feature: FeatureState, answer: string, ok: boolean): Promise<string | null> {
  const text = prompts.stripResult(answer)
  const files = paths(feature.dir)
  if (feature.stage === 'architect') {
    if (ok) await $.fs.write(files.plan, text)

    return ok ? `Architecture plan written to \`plan.md\`; waiting at gate **plan**.` : null
  }
  if (feature.stage !== 'review' && feature.stage !== 'test') return null
  const storyId = feature.currentStory ?? 'story'
  await $.fs.write(files.report(feature.stage === 'review' ? 'reviews' : 'tests', storyId, feature.attempts), text)
  // The Issue may be readable by more people than the repo's files: secrets are masked there.
  const shown = prompts.redact(text)
  const body = shown.length > MAX_REPORT ? shown.slice(0, MAX_REPORT) + '\n\n…(truncated)' : shown

  return [
    `**${feature.stage}** of ${storyId}, attempt ${feature.attempts + 1}: ${ok ? 'passed' : 'failed'}.`,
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
async function onMainTurn($: EngineInterface, ctx: Ctx, feature: FeatureState): Promise<void> {
  if (feature.stage !== 'define' || feature.status !== 'running') return
  try {
    const hash = await storiesHash($, feature.dir)
    if (hash === null || hash === feature.running?.baseline) return
    const parsed = await readStoriesIfDefined($, feature.dir)
    if (parsed === null) return
    const defined = await apply($, ctx, { type: 'defined', prefix: parsed.prefix, title: parsed.title || feature.title, stories: parsed.stories })
    if (defined.ok) $.ui.toast(`gemba: ${summary(defined.feature as FeatureState)}`)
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

/** Fails a stage whose agent has not answered within the configured time, so it never stays running. */
export async function failStuckStage($: EngineInterface, ctx: Ctx): Promise<void> {
  const feature = await getFeature($)
  if (feature?.status !== 'running' || feature.running === null) return
  const age = (await $.clock.now()) - Date.parse(feature.running.startedAt)
  if (feature.stage === 'define' || age < ctx.settings.stageTimeoutMinutes * 60_000) return
  await apply($, ctx, { type: 'stageFailed', reason: `no answer after ${ctx.settings.stageTimeoutMinutes} min` })
}
