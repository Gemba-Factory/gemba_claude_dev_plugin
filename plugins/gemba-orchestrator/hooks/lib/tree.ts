// A fingerprint of the working tree, taken when a check fails and again when the retry's
// implementers are done: the same fingerprint means they changed no file, so there is nothing
// new to review or test. Nothing is committed between stories, so the tree is the only witness.

import type { EngineInterface } from 'claude-code'

import type { FeatureState } from '../../types'

const TIMEOUT_MS = 60_000

/**
 * Hashes what `git status` lists with the content of each listed file. The feature's own folder
 * is left out: the orchestrator writes its reports there between the two fingerprints.
 * Null when git cannot say, which a caller reads as "may have changed".
 */
export async function treeFingerprint($: EngineInterface, feature: FeatureState): Promise<string | null> {
  const outside = featureFolder(feature)
  const scope = outside === null ? [] : ['--', '.', `:(exclude)${outside}`]
  const status = await run($, feature.root, ['status', '--porcelain', '-z', '--untracked-files=all', ...scope])
  if (status === null) return null
  const entries = statusEntries(status)
  const files = entries.filter(e => !e.isDeleted && !e.path.endsWith('/')).map(e => e.path)
  // One process for every file: the paths go through stdin, so their number is not bounded by a command line.
  const hashes = files.length === 0 ? '' : await run($, feature.root, ['hash-object', '--stdin-paths'], files.join('\n') + '\n')
  if (hashes === null) return null
  const listing = entries.map(e => `${e.code} ${e.path}`).join('\n') + '\n' + hashes
  const digest = await run($, feature.root, ['hash-object', '--stdin'], listing)

  return digest === null || digest.trim() === '' ? null : digest.trim()
}

type Entry = { code: string; path: string; isDeleted: boolean }

/** The entries of `git status --porcelain -z`: `XY path`, a rename or copy followed by the path it came from. */
export function statusEntries(status: string): Entry[] {
  const fields = status.split('\0')
  const entries: Entry[] = []
  for (let at = 0; at < fields.length; at++) {
    const field = fields[at] as string
    if (field.length < 4) continue
    const code = field.slice(0, 2)
    entries.push({ code, path: field.slice(3), isDeleted: code.includes('D') })
    // The origin of a rename or copy is a bare path, not an entry.
    if (code.includes('R') || code.includes('C')) at++
  }

  return entries
}

/** The feature folder relative to the repository root, or null when it lies outside it. */
function featureFolder(feature: FeatureState): string | null {
  const root = feature.root.replace(/[\\/]+$/, '')
  if (!feature.dir.startsWith(root)) return null

  return feature.dir.slice(root.length).replace(/\\/g, '/').replace(/^\/+/, '') || null
}

/** Runs git and gives its output as it came, untrimmed; null when it failed or was cut short. */
async function run($: EngineInterface, root: string, argv: string[], stdin?: string): Promise<string | null> {
  try {
    const done = await $.process.run(['git', ...argv], { cwd: root, timeoutMs: TIMEOUT_MS, ...(stdin === undefined ? {} : { stdin }) })

    return done.exitCode === 0 && !done.isStdoutTruncated ? done.stdout : null
  } catch {
    return null
  }
}
