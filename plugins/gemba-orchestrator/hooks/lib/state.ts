// Session state, read by the pane and written by commands, timers and hooks.
// Bump a `shape` tag whenever the value's type changes: a reload then declines
// what the earlier version stored instead of reading it as the new type.
// The atoms stay private: the validator reads state only through atoms declared
// in the file that reads them, so other files use the accessors below.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { FeatureState, SessionEntry, TeamFeature } from '../../types'
import { PANEL_ROUNDS } from './machine'

export const PLUGIN = 'gemba-orchestrator'
export const PANE = 'gemba'

const featureAtom = atom(
  { plugin: 'gemba-orchestrator', key: 'feature' } as const,
  null as FeatureState | null,
  { shape: 'feature-5' },
)

const sessionsAtom = atom(
  { plugin: 'gemba-orchestrator', key: 'sessions' } as const,
  [] as SessionEntry[],
  { shape: 'sessions-1' },
)

const teamAtom = atom({ plugin: 'gemba-orchestrator', key: 'team' } as const, [] as TeamFeature[], {
  shape: 'team-1',
})

const paneOpenAtom = atom({ plugin: 'gemba-orchestrator', key: 'isPaneOpen' } as const, false)

const noticeAtom = atom({ plugin: 'gemba-orchestrator', key: 'notice' } as const, null as string | null)

export type Settings = {
  /** Whether the panel of reviewers reads the whole feature before the pull request. */
  finalReview: boolean
  /** The least number of reviewers on that panel. */
  finalReviewers: number
  /** The rounds of the final review, each after a fixing run, before the flow stops at the panel gate. */
  finalReviewMaxRounds: number
  githubSync: boolean
  syncMinutes: number
  stageTimeoutMinutes: number
  featuresDir: string
  /** Who implements a story: one subagent per layer, or the main conversation with the stack skills. */
  implementMode: 'agents' | 'main'
}

const DEFAULT_FEATURES_DIR = 'docs/features'

export function settingsFrom(options: Readonly<Record<string, unknown>>): Settings {
  return {
    finalReview: options.finalReview !== false,
    finalReviewers: atLeast(options.finalReviewers, 1, 10),
    finalReviewMaxRounds: Math.floor(atLeast(options.finalReviewMaxRounds, 1, PANEL_ROUNDS)),
    githubSync: options.githubSync !== false,
    syncMinutes: atLeast(options.syncMinutes, 1, 2),
    stageTimeoutMinutes: atLeast(options.stageTimeoutMinutes, 5, 120),
    featuresDir: safeFeaturesDir(options.featuresDir),
    implementMode: options.implementMode === 'main' ? 'main' : 'agents',
  }
}

function atLeast(value: unknown, min: number, fallback: number): number {
  const n = Number(value)

  return Number.isFinite(n) && n >= min ? n : fallback
}

/** A relative folder inside the repository: no `..`, no absolute path or drive letter. */
export function safeFeaturesDir(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') return DEFAULT_FEATURES_DIR
  const dir = value.trim().replace(/\\/g, '/')
  const escapes = dir.startsWith('/') || /^[A-Za-z]:/.test(dir) || dir.split('/').includes('..')

  return escapes || !/^[\w./-]+$/.test(dir) ? DEFAULT_FEATURES_DIR : dir
}

export function getFeature($: EngineInterface) {
  return read($, featureAtom)
}

export function setFeature($: EngineInterface, value: FeatureState | null) {
  return update($, featureAtom, () => value)
}

export function patchFeature($: EngineInterface, fn: (f: FeatureState | null) => FeatureState | null) {
  return update($, featureAtom, fn)
}

export function getSessions($: EngineInterface) {
  return read($, sessionsAtom)
}

export function setSessions($: EngineInterface, value: SessionEntry[]) {
  return update($, sessionsAtom, () => value)
}

export function getTeam($: EngineInterface) {
  return read($, teamAtom)
}

export function setTeam($: EngineInterface, value: TeamFeature[]) {
  return update($, teamAtom, () => value)
}

export function getNotice($: EngineInterface) {
  return read($, noticeAtom)
}

export function setNotice($: EngineInterface, value: string | null) {
  return update($, noticeAtom, () => value)
}

export function getPaneOpen($: EngineInterface) {
  return read($, paneOpenAtom)
}

export function setPaneOpen($: EngineInterface, value: boolean) {
  return update($, paneOpenAtom, () => value)
}
