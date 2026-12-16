/**
 * A minimal filesystem seam the engine walks and writes through. This lets the
 * same extraction / AGENTS.md code run against `ctx.fs` inside DeepSeek
 * Harness and against `node:fs` in a plain Node process for the demo and tests.
 * @module @semantica/dsh-ontology-modeler/engine/fsext
 */

import { randomUUID } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import path from 'node:path'

/** A single direct child of a directory. */
export interface DirEntry {
  name: string
  type: 'file' | 'directory' | 'other'
  size?: number
}

/** Metadata for one path, or `undefined` when absent. */
export interface StatInfo {
  type: 'file' | 'directory' | 'other'
  size?: number
}

/**
 * A project-rooted filesystem. All `rel` paths use `/` separators and are
 * relative to {@link FsAdapter.root}; `''` denotes the root itself.
 */
export interface FsAdapter {
  readonly root: string
  listDir(rel: string): Promise<DirEntry[]>
  readText(rel: string): Promise<string>
  stat(rel: string): Promise<StatInfo | undefined>
  writeText(rel: string, content: string, options?: { expected: string | null }): Promise<void>
  /** Join a relative parent path with a child name, normalized to `/`. */
  join(rel: string, name: string): string
}

function normalizeRel(rel: string): string {
  return rel.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}

/** A filesystem adapter over Node's own `fs`, rooted at an absolute path. */
export class NodeFsAdapter implements FsAdapter {
  readonly root: string
  constructor(root: string) {
    this.root = path.resolve(root)
  }

  private abs(rel: string): string {
    const norm = normalizeRel(rel)
    return norm === '' ? this.root : path.join(this.root, norm)
  }

  async listDir(rel: string): Promise<DirEntry[]> {
    const entries = await fsp.readdir(this.abs(rel), { withFileTypes: true })
    return entries.map(e => ({
      name: e.name,
      type: e.isDirectory() ? 'directory' : e.isFile() ? 'file' : 'other',
    }))
  }

  async readText(rel: string): Promise<string> {
    return fsp.readFile(this.abs(rel), 'utf8')
  }

  async stat(rel: string): Promise<StatInfo | undefined> {
    try {
      const s = await fsp.stat(this.abs(rel))
      return { type: s.isDirectory() ? 'directory' : s.isFile() ? 'file' : 'other', size: s.size }
    } catch {
      return undefined
    }
  }

  async writeText(rel: string, content: string, options?: { expected: string | null }): Promise<void> {
    const target = this.abs(rel)
    const parent = path.dirname(target)
    if (!options) {
      await fsp.mkdir(parent, { recursive: true })
      await fsp.writeFile(target, content, 'utf8')
      return
    }

    // Guidance is replaced atomically; do not follow symlinks for this write.
    let dir = this.root
    for (const segment of normalizeRel(rel).split('/').slice(0, -1)) {
      dir = path.join(dir, segment)
      await fsp.mkdir(dir).catch(error => { if (error.code !== 'EEXIST') throw error })
      if (!(await fsp.lstat(dir)).isDirectory()) throw new Error(`Cannot write ${rel}: unsafe destination directory.`)
    }
    const temp = path.join(parent, `.ontology-write-${randomUUID()}.tmp`)
    try {
      await fsp.writeFile(temp, content, { encoding: 'utf8', flag: 'wx' })
      if (options.expected === null) {
        // No-clobber publication: another writer may have created the file.
        try {
          await fsp.link(temp, target)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
          if (!(await fsp.lstat(target)).isFile() || await fsp.readFile(target, 'utf8') !== content) {
            throw new Error(`${rel} was created during generation; retry after review.`)
          }
        }
        return
      }
      const current = await fsp.lstat(target)
      if (!current.isFile()) throw new Error(`Cannot write ${rel}: destination is not a regular file.`)
      await fsp.chmod(temp, current.mode & 0o777)
      const existing = await fsp.readFile(target, 'utf8')
      if (existing === content) return
      if (existing !== options.expected) throw new Error(`${rel} changed during generation; retry after review.`)
      await fsp.rename(temp, target)
    } finally {
      await fsp.rm(temp, { force: true })
    }
  }

  join(rel: string, name: string): string {
    const norm = normalizeRel(rel)
    return norm === '' ? normalizeRel(name) : `${norm}/${normalizeRel(name)}`
  }
}

/**
 * A filesystem adapter over DeepSeek Harness' `ctx.fs`. It is intentionally
 * import-free here; the plugin entry constructs it with the real service.
 * The concrete service interface it requires is expressed by this structural
 * type so the engine never imports DSH types.
 */
export interface DshFsLike {
  resolve(absPath: string): Promise<unknown>
  listDir(target: unknown): Promise<Array<{ name: string; type: 'file' | 'directory' | 'other'; size?: number }>>
  readText(target: unknown): Promise<string>
  stat(target: unknown): Promise<{ type: 'file' | 'directory' | 'other'; size?: number } | undefined>
  writeText(target: unknown, content: string): Promise<unknown>
}

/**
 * Adapter over a DSH filesystem. `resolve` takes absolute paths, so each
 * operation re-resolves the joined absolute path; missing parents are created
 * automatically by the DSH atomic writer.
 */
export class DshFsAdapter implements FsAdapter {
  readonly root: string
  private readonly fs: DshFsLike
  constructor(fs: DshFsLike, root: string) {
    this.fs = fs
    this.root = root
  }

  private abs(rel: string): string {
    const norm = normalizeRel(rel)
    return norm === '' ? this.root : path.join(this.root, norm)
  }

  async listDir(rel: string): Promise<DirEntry[]> {
    const target = await this.fs.resolve(this.abs(rel))
    const entries = await this.fs.listDir(target)
    return entries.map(e => ({ name: e.name, type: e.type, size: e.size }))
  }

  async readText(rel: string): Promise<string> {
    const target = await this.fs.resolve(this.abs(rel))
    return this.fs.readText(target)
  }

  async stat(rel: string): Promise<StatInfo | undefined> {
    const target = await this.fs.resolve(this.abs(rel))
    return this.fs.stat(target)
  }

  async writeText(rel: string, content: string, options?: { expected: string | null }): Promise<void> {
    const target = await this.fs.resolve(this.abs(rel))
    if (options) {
      const info = await this.fs.stat(target)
      if (info && info.type !== 'file') throw new Error(`Cannot write ${rel}: destination is not a regular file.`)
      const existing = info ? await this.fs.readText(target) : null
      if (existing === content) return
      if (existing !== options.expected) throw new Error(`${rel} changed during generation; retry after review.`)
    }
    await this.fs.writeText(target, content)
  }

  join(rel: string, name: string): string {
    const norm = normalizeRel(rel)
    return norm === '' ? normalizeRel(name) : `${norm}/${normalizeRel(name)}`
  }
}

/**
 * A glob-ish matcher for the ignore list. `*` matches within one path segment
 * and `**` matches across segments; a trailing `/` anchors the pattern to
 * directories. A bare segment (no slash) matches any segment of the same name.
 */
export function matchesPattern(relPath: string, pattern: string): boolean {
  const normPath = normalizeRel(relPath)
  const p = pattern.replace(/\\/g, '/')
  const anchored = p.includes('/')
  if (!anchored) {
    // Bare name: match any path segment (and thus any descendant) with that name.
    const segments = normPath.split('/')
    if (p.endsWith('*')) {
      return segments.some(s => globMatchSegment(s, p))
    }
    return segments.includes(p)
  }
  const regex = globToRegExp(p)
  return regex.test(normPath) || regex.test(`${normPath}/`)
}

function globMatchSegment(segment: string, pattern: string): boolean {
  // Support a single trailing `*` in a bare-name pattern, e.g. "*.min.js".
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
  return new RegExp(`^${escaped}$`).test(segment)
}

function globToRegExp(glob: string): RegExp {
  let out = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === '*') {
      if (glob[i + 1] === '*') {
        out += '.*'
        i++
        // swallow a following slash so `**/` also matches the empty prefix
        if (glob[i + 1] === '/') i++
      } else {
        out += '[^/]*'
      }
    } else if (c === '?') {
      out += '[^/]'
    } else {
      out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }
  }
  return new RegExp(`^${out}`)
}

/** Which ignore patterns should a whole directory subtree be pruned for. */
export function isPrunedDir(name: string, patterns: string[]): boolean {
  return patterns.some(p => {
    const norm = p.replace(/\\/g, '/').replace(/\/+$/, '')
    return norm === name
  })
}