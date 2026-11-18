// The final review stage. Once every story is done, a panel of reviewers reads the whole
// feature: the main conversation runs the gemba-core:panel-review workflow, which writes one
// result file. This file starts each round and reads that result. The fixing run that follows a
// round with findings is a subagent, started like any other stage's agent (see stages.ts).

import type { EngineInterface } from 'claude-code'

import type { FeatureState, PanelState } from '../../types'
import { apply, nowIso } from './driver'
import type { Ctx } from './driver'
import { fileHash, paths } from './feature'
import { allDone, panelOf, waitingReason } from './machine'
import { PANEL_WORKFLOW, openFindings, panelSummary, parsePanelResult, renderPanelReport, reviewersMissing } from './panel'
import type { PanelResult } from './panel'
import * as prompts from './prompts'
import { announce, submitToMain, wasAsked } from './stages'
import { patchFeature } from './state'
import { treeFingerprint } from './tree'

const MAX_COMMENT = 60_000

export async function startPanel($: EngineInterface, ctx: Ctx, feature: FeatureState): Promise<string> {
  if (!allDone(feature)) return `The final review waits for every story: ${waitingReason(feature)}.`
  const panel = panelOf(feature)
  const token = `${feature.slug}-panel-${(await $.clock.now()).toString(36)}`
  // The round ends only once its result file differs from what is on disk now, so a round that is
  // run again is not ended by the file of its first run.
  const baseline = (await fileHash($, paths(feature.dir).panelResult(panel.round)).catch(() => null)) ?? 'none'
  const started = await apply($, ctx, { type: 'started', agentId: null, token, inMain: true, baseline })
  if (!started.ok) return started.text
  submitToMain($, ctx, token, prompts.panelPrompt(feature, panel, ctx.settings.finalReviewers))

  return `Final review started, round ${panel.round}: this conversation runs the ${PANEL_WORKFLOW} workflow. The flow goes on once its result file is written.`
}

/**
 * A turn of the main conversation while a round runs there: the round ends once the workflow's
 * result is on disk. The fixing run is a subagent, whose answer is not a turn of this conversation.
 */
export async function onPanelTurn($: EngineInterface, ctx: Ctx, feature: FeatureState): Promise<void> {
  const running = feature.running
  const panel = panelOf(feature)
  if (running === null || !running.inMain || panel.phase !== 'review') return
  const file = paths(feature.dir).panelResult(panel.round)
  const hash = await fileHash($, file)
  if (hash === null || hash === running.baseline) return
  try {
    await endRound($, ctx, feature, panel, parsePanelResult(String(await $.fs.read(file))))
  } catch (error) {
    await unreadable($, ctx, feature, file, error instanceof Error ? error.message : String(error))
  }
}

/** A result that cannot be read: the conversation is asked once to write it again, then the round fails. */
async function unreadable($: EngineInterface, ctx: Ctx, feature: FeatureState, file: string, reason: string): Promise<void> {
  const token = feature.running?.token ?? null
  if (wasAsked(feature.running)) {
    announce($, await apply($, ctx, { type: 'stageFailed', token, reason: `the final review's result cannot be read: ${reason}` }))

    return
  }
  const askedAt = await nowIso($)
  await patchFeature($, f => (f?.running?.token === token ? { ...f, running: { ...f.running, askedAt } } : f))
  submitToMain($, ctx, token, prompts.panelRewritePrompt(file, reason))
}

async function endRound($: EngineInterface, ctx: Ctx, feature: FeatureState, panel: PanelState, result: PanelResult): Promise<void> {
  const token = feature.running?.token ?? null
  const missing = reviewersMissing(result)
  const answered = result.reviewers.length - missing.length
  // Every round is the whole panel, a round after fixes too: a fix can break what an earlier round passed.
  const needed = ctx.settings.finalReviewers
  if (answered < needed) {
    const reason = `only ${answered} of the ${needed} reviewers needed answered${missing.length > 0 ? ` (no answer from ${missing.join(', ')})` : ''}`
    announce($, await apply($, ctx, { type: 'stageFailed', token, reason }))

    return
  }
  const report = renderPanelReport(result, panel.round)
  await $.fs.write(paths(feature.dir).panelReport(panel.round), report)
  const summary = panelSummary(result)
  const ok = openFindings(result).length === 0
  // Taken when findings are left, to tell whether the fixing run that follows changed anything.
  const tree = ok ? null : await treeFingerprint($, feature)
  announce($, await apply($, ctx, { type: 'stageDone', token, result: { ok, summary }, tree }, issueComment(panel.round, summary, report)))
}

/** The report as posted to the Issue, which more people may read than the repository: secrets are masked. */
function issueComment(round: number, summary: string, report: string): string {
  const shown = prompts.redact(report)
  const body = shown.length > MAX_COMMENT ? shown.slice(0, MAX_COMMENT) + '\n\n…(truncated)' : shown

  return [`**Final review**, round ${round}: ${summary}`, '', '<details><summary>Report</summary>', '', body, '</details>'].join('\n')
}
