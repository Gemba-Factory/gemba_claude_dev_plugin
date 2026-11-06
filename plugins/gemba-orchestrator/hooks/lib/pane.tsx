// The Gemba pane: a second view of the session state, never a prerequisite.
// It only reads atoms; the buttons call the same code as the /gemba commands.

import type { EngineInterface, RenderInput } from 'claude-code'

import type { FeatureState, SessionEntry, Story, TeamFeature } from '../../types'
import { age, runCommand, stageStrip } from './commands'
import { makeCtx } from './driver'
import { isStale } from './sessions'
import { getFeature, getNotice, getSessions, getTeam } from './state'
import type { Settings } from './state'

const STATUS_COLOR: Record<Story['status'], string> = {
  todo: 'inactive',
  'in-progress': 'warning',
  'in-review': 'suggestion',
  done: 'success',
  blocked: 'error',
}

export async function renderPane($: EngineInterface, e: RenderInput<'Pane'>, settings: Settings) {
  const ui = $.ui.resolve(e)
  const { Box, Text } = ui
  const [feature, sessions, team, notice, now] = await Promise.all([
    getFeature($),
    getSessions($),
    getTeam($),
    getNotice($),
    $.clock.now(),
  ])
  const act = (args: string) => () => {
    void runFromPane($, settings, args)
      .then(text => $.ui.toast(text))
      .catch(error => $.ui.log(`gemba: ${String(error)}`))
  }

  return (
    <Box flexDirection="column" gap={1}>
      {feature === null ? (
        <Text dimColor>No feature bound. Run /gemba start &lt;slug&gt;.</Text>
      ) : (
        featureBlock(ui, feature, act)
      )}
      {notice !== null && <Text color="warning">{notice}</Text>}
      {peersBlock(ui, sessions, now)}
      {teamBlock(ui, team, now, feature?.slug ?? null)}
    </Box>
  )
}

async function runFromPane($: EngineInterface, settings: Settings, args: string): Promise<string> {
  return runCommand($, await makeCtx($, settings), args)
}

type Ui = ReturnType<EngineInterface['ui']['resolve']>
type Act = (args: string) => () => void

function featureBlock(ui: Ui, feature: FeatureState, act: Act) {
  const { Box, Text } = ui
  const verdict = feature.lastVerdict

  return (
    <Box flexDirection="column">
      <Text bold>
        {feature.title} ({feature.slug})
      </Text>
      <Text dimColor>
        branch {feature.branch ?? '-'}
        {feature.issue === null ? '' : ` · Issue #${feature.issue}`}
      </Text>
      <Text>{stageStrip(feature)}</Text>
      {feature.status !== 'idle' && (
        <Text color={feature.status === 'failed' ? 'error' : 'suggestion'}>
          {feature.status === 'failed' ? `failed: ${feature.failure ?? ''}` : `running ${feature.stage}`}
        </Text>
      )}
      {feature.stories.map(s => (
        <Text color={STATUS_COLOR[s.status]}>
          {s.id === feature.currentStory ? '▸ ' : '  '}
          {s.id} {s.status} {s.title}
          {s.holder ? ` (${s.holder})` : ''}
        </Text>
      ))}
      {verdict !== null && (
        <Text dimColor>
          last {verdict.stage}: {verdict.ok ? 'ok' : 'failed'} {verdict.summary}
        </Text>
      )}
      {actions(ui, feature, act)}
    </Box>
  )
}

function actions(ui: Ui, feature: FeatureState, act: Act) {
  const { Box, Button, Input } = ui
  if (feature.gate !== null) {
    return (
      <Box flexDirection="column" marginTop={1}>
        {feature.gateReason === 'failed' ? (
          <Button key="approve" label="Accept anyway (checks failed)" variant="secondary" onPress={act('approve --override')} />
        ) : (
          <Button key="approve" label={`Approve ${feature.gate}`} variant="primary" onPress={act('approve')} />
        )}
        <Input key="reject" label="Reject with a reason" placeholder="why" submitLabel="Reject" onSubmit={reason => act(`reject ${reason}`)()} />
      </Box>
    )
  }
  const label = feature.status === 'idle' ? `Next: ${feature.stage}` : `Retry ${feature.stage}`
  const args = feature.status === 'idle' ? 'next' : 'next --retry'

  return feature.stage === 'done' ? null : (
    <Box marginTop={1}>
      <Button key="next" label={label} variant="primary" onPress={act(args)} />
    </Box>
  )
}

function peersBlock(ui: Ui, sessions: SessionEntry[], now: number) {
  const { Box, Text } = ui
  if (sessions.length === 0) return null

  return (
    <Box flexDirection="column">
      <Text bold>This machine</Text>
      {sessions.map(p => (
        <Text dimColor={isStale(p, now)}>
          {p.sessionId.slice(0, 8)} {p.feature ?? '(no feature)'} {p.stage ?? ''}
          {p.story ? ` ${p.story}` : ''} · {age(p.updatedAt, now)}
        </Text>
      ))}
    </Box>
  )
}

function teamBlock(ui: Ui, team: TeamFeature[], now: number, bound: string | null) {
  const { Box, Text } = ui
  const others = team.filter(t => t.slug !== bound)
  if (others.length === 0) return null

  return (
    <Box flexDirection="column">
      <Text bold>Team</Text>
      {others.map(t => (
        <Text>
          #{t.issue} {t.slug} {t.stage ?? '?'}
          {t.gate ? ` ⏸ ${t.gate}` : ''} · {t.assignee ?? 'unassigned'} · {age(t.updatedAt, now)}
        </Text>
      ))}
    </Box>
  )
}
