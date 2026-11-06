// Same-machine awareness: a registry of live sessions in `$.store` (one key per
// session, so concurrent sessions never overwrite each other) and direct
// messages to sibling sessions that their mod consumes before the model sees them.

import type { EngineInterface } from 'claude-code'

import type { FeatureState, SessionEntry } from '../../types'
import { isRecord } from './feature'
import { PLUGIN, setSessions } from './state'

const PREFIX = 'session:'
const MESSAGE = 'gemba:'
export const STALE_MS = 5 * 60_000
const DROP_MS = 30 * 60_000

export type PeerMessage = {
  kind: 'feature-update'
  sessionId: string
  repo: string
  feature: string | null
  stage: FeatureState['stage'] | null
  story: string | null
  holders: Record<string, string>
}

export type Identity = { sessionId: string; cwd: string; repo: string }

export function isStale(entry: SessionEntry, now: number): boolean {
  return now - Date.parse(entry.updatedAt) > STALE_MS
}

export async function writeEntry(
  $: EngineInterface,
  self: Identity,
  feature: FeatureState | null,
  story: string | null,
): Promise<void> {
  const entry: SessionEntry = {
    ...self,
    feature: feature?.slug ?? null,
    stage: feature?.stage ?? null,
    story,
    updatedAt: new Date(await $.clock.now()).toISOString(),
  }
  await $.store.set(PREFIX + self.sessionId, entry)
}

export async function removeEntry($: EngineInterface, sessionId: string): Promise<void> {
  await $.store.delete(PREFIX + sessionId)
}

/** Every other session of this repo, dropping entries not refreshed for 30 minutes. */
export async function listPeers($: EngineInterface, self: Identity): Promise<SessionEntry[]> {
  const now = await $.clock.now()
  const keys = (await $.store.keys()).filter(k => k.startsWith(PREFIX))
  const peers: SessionEntry[] = []
  for (const key of keys) {
    const entry = await $.store.get(key)
    if (!isEntry(entry)) continue
    if (now - Date.parse(entry.updatedAt) > DROP_MS) {
      await $.store.delete(key)
      continue
    }
    if (entry.sessionId !== self.sessionId && entry.repo === self.repo) peers.push(entry)
  }

  return peers
}

export async function refreshPeers($: EngineInterface, self: Identity): Promise<SessionEntry[]> {
  const peers = await listPeers($, self)
  await setSessions($, peers)

  return peers
}

/** Tells every live sibling session of this repo about a stage change or a claim. */
export async function notifyPeers(
  $: EngineInterface,
  self: Identity,
  feature: FeatureState | null,
  story: string | null,
): Promise<void> {
  const now = await $.clock.now()
  const message: PeerMessage = {
    kind: 'feature-update',
    sessionId: self.sessionId,
    repo: self.repo,
    feature: feature?.slug ?? null,
    stage: feature?.stage ?? null,
    story,
    holders: Object.fromEntries(
      (feature?.stories ?? []).filter(s => s.holder !== null).map(s => [s.id, s.holder as string]),
    ),
  }
  const peers = (await listPeers($, self)).filter(p => !isStale(p, now))
  await Promise.all(
    peers.map(p =>
      $.session.send({ to: { sessionId: p.sessionId }, text: MESSAGE + JSON.stringify(message) }).catch(() => undefined),
    ),
  )
}

/** Reads a message another gemba session sent; null for anything else. */
export function parsePeerMessage(text: string, origin: { kind: string; plugin?: string }): PeerMessage | null {
  if (origin.kind !== 'peer' || origin.plugin !== PLUGIN) return null
  const at = text.indexOf(MESSAGE + '{')
  if (at === -1) return null
  const json = text.slice(at + MESSAGE.length)
  const end = json.lastIndexOf('}')
  try {
    const raw: unknown = JSON.parse(json.slice(0, end + 1))
    if (!isRecord(raw) || raw.kind !== 'feature-update' || typeof raw.sessionId !== 'string' || typeof raw.repo !== 'string') return null
    const holders = isRecord(raw.holders)
      ? Object.fromEntries(Object.entries(raw.holders).filter((e): e is [string, string] => typeof e[1] === 'string'))
      : {}

    return {
      kind: 'feature-update',
      sessionId: raw.sessionId,
      repo: raw.repo,
      feature: typeof raw.feature === 'string' ? raw.feature : null,
      stage: null,
      story: typeof raw.story === 'string' ? raw.story : null,
      holders,
    }
  } catch {
    return null
  }
}

/**
 * Merges the holders a sibling session reported into the local stories: a story it names gets
 * that holder; nothing is cleared, since a sibling only knows its own claims for sure.
 */
export function mergeHolders(feature: FeatureState, message: PeerMessage, self: Identity): FeatureState | null {
  if (message.repo !== self.repo || message.feature !== feature.slug) return null
  const stories = feature.stories.map(s => {
    const holder = message.holders[s.id]

    return holder !== undefined && holder !== s.holder ? { ...s, holder } : s
  })

  return stories.some((s, i) => s !== feature.stories[i]) ? { ...feature, stories } : null
}

function isEntry(value: unknown): value is SessionEntry {
  return (
    isRecord(value) &&
    typeof value.sessionId === 'string' &&
    typeof value.repo === 'string' &&
    typeof value.updatedAt === 'string'
  )
}
