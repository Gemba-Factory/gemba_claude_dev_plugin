// gemba-orchestrator: drives one feature through define → architect →
// implement → review → test → PR with the Gemba agents, story by story.
// This file only wires hooks; the logic lives in ./lib.

import type { EngineInterface, Register } from 'claude-code'

import { pullTeam, runCommand } from './lib/commands'
import { makeCtx, pushToIssue, save } from './lib/driver'
import type { Ctx } from './lib/driver'
import { renderPane } from './lib/pane'
import { mergeHolders, parsePeerMessage, refreshPeers, removeEntry, writeEntry } from './lib/sessions'
import { failStuckStage, onTurnComplete } from './lib/stages'
import { PANE, getFeature, setPaneOpen, settingsFrom } from './lib/state'
import type { Settings } from './lib/state'

// Best effort, not a security boundary: catches `git push`, `git -C dir push`, `gh pr create|merge`.
const GUARDED = /\bgit\b[^\n;&|]*?\bpush\b|\bgh\b[^\n;&|]*?\bpr\s+(?:create|merge)\b/
const HEARTBEAT_MS = 30_000

export const register: Register = (on, options) => {
  const settings = settingsFrom(options)

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'gemba',
      description: 'Drive a feature through define, architect, implement, review, test and PR',
      argumentHint: 'start <slug> | status | next [--retry] | approve --override | reject <reason> | sessions | pane',
      immediate: true,
    })
    const ctx = await ctxOf($, settings)
    const feature = await getFeature($)
    await writeEntry($, ctx.self, feature, null)
    await refreshPeers($, ctx.self)
    $.clock.every(HEARTBEAT_MS, () => void heartbeat($, settings))
    if (settings.githubSync) $.clock.every(settings.syncMinutes * 60_000, () => void backgroundSync($, settings))
    if (feature !== null) void $.ui.open({ id: PANE, title: 'Gemba' }).catch(() => undefined)

    return next(e)
  })

  on('session.end', async ($, e, next) => {
    await removeEntry($, await $.session.id()).catch(() => undefined)

    return next(e)
  })

  on('command.run', { command: 'gemba' }, async ($, e) => {
    const ctx = await ctxOf($, settings)
    const text = await runCommand($, ctx, e.args)
    if (settings.githubSync && !/^\s*(sync|sessions)\b/.test(e.args)) void pullTeam($, ctx).catch(() => undefined)

    return { text }
  })

  // Denies the model's `git push` / `gh pr create` while a failed story waits at its gate, so
  // it cannot be shipped by accident. On an internal error it lets the call
  // through: a broken guard must not block every Bash call.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const feature = await getFeature($)
    const command = String((e as { command?: unknown }).command ?? '')
    if (feature?.gate && GUARDED.test(command)) {
      return { deny: `Gemba gate '${feature.gate}' is pending for ${feature.slug}: /gemba approve first.` }
    }

    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const answered = await next(e)
    try {
      await onTurnComplete($, await ctxOf($, settings), e)
    } catch (error) {
      $.ui.log(`gemba: could not record the stage result: ${String(error)}`)
    }

    return answered
  })

  on('session.receive', async ($, e, next) => {
    const message = parsePeerMessage(e.text, e.origin)
    if (message === null) return next(e)
    const ctx = await ctxOf($, settings)
    await refreshPeers($, ctx.self)
    const feature = await getFeature($)
    const merged = feature === null ? null : mergeHolders(feature, message, ctx.self)
    if (merged !== null) await save($, ctx, merged)

    return { consumed: 'gemba-orchestrator peer update' }
  })

  on('ui.render', { component: 'Pane', requestId: 'gemba' }, async ($, e) => renderPane($, e, settings))

  on('ui.close', async ($, e, next) => {
    if (e.id === PANE) await setPaneOpen($, false)

    return next(e)
  })
}

function ctxOf($: EngineInterface, settings: Settings): Promise<Ctx> {
  return makeCtx($, settings)
}

async function heartbeat($: EngineInterface, settings: Settings): Promise<void> {
  const ctx = await ctxOf($, settings)
  const feature = await getFeature($)
  const story = feature?.stories.find(s => s.holder !== null && s.holder === feature.self)?.id ?? null
  await writeEntry($, ctx.self, feature, story)
  await refreshPeers($, ctx.self)
  await failStuckStage($, ctx)
}

async function backgroundSync($: EngineInterface, settings: Settings): Promise<void> {
  const ctx = await ctxOf($, settings)
  await pullTeam($, ctx)
  const feature = await getFeature($)
  if (feature !== null && feature.issue !== null && feature.status !== 'running') await pushToIssue($, ctx, feature)
}
