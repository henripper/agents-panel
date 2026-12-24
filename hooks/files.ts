// The files and pictures agents produce: finding them, thumbnails, and opening one.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Item } from '../types'

const items = atom({ plugin: 'agents-panel', key: 'items' } as const, [] as Item[])
const KEEP_ITEMS = 40
const KEEP_SHOTS = 40
const KEEP_THUMBS = 12
const THUMB_PX = 420

const IMAGE = /\.(png|jpe?g|gif|bmp|webp)$/i
const KNOWN =
  'png|jpe?g|gif|bmp|webp|svg|pdf|html?|mdx?|txt|log|csv|tsv|jsonl?|ya?ml|xml|xlsx|docx|pptx|zip|mp4|webm|mov|wav|mp3|ogg|glb|gltf|fbx|obj|stl|blend|py|ts|tsx|js|jsx|css|cpp|h|cs|go|rs|gd|tscn|lua|sql|sh|ps1'
// Opened with their own app. Anything else is only shown in its folder, so a press never runs a script.
const OPENS = /\.(png|jpe?g|gif|bmp|webp|pdf|html?|md|txt|log|csv|json|docx|xlsx|pptx|mp4|webm|mov|wav|mp3|ogg)$/i

export const isImage = (path: string) => IMAGE.test(path)
export const nameOf = (path: string) => path.split(/[\\/]/).pop() || path

const isAbsolute = (path: string) => /^([A-Za-z]:[\\/]|\/)/.test(path)
/** Git Bash spells C:\x as /c/x. */
const native = (path: string, isWindows: boolean) =>
  isWindows ? path.replace(/^\/([A-Za-z])(?=\/|$)/, (_, d: string) => `${d.toUpperCase()}:`) : path

/** Paths a command or its output names, as full paths to try. */
export function pathsIn(command: string, output: string, cwd: string, isWindows: boolean): string[] {
  const vars = new Map<string, string>()
  for (const m of command.matchAll(/(?:^|[\s;&(])\$?(\w+)\s?=\s?(?:"([^"\n]*)"|'([^'\n]*)'|([^\s;&"']+))/g)) {
    vars.set(m[1]!, m[2] ?? m[3] ?? m[4] ?? '')
  }
  const fill = (text: string) => {
    let out = text
    for (let i = 0; i < 3; i++) out = out.replace(/\$\{?(\w+)\}?/g, (all, name: string) => vars.get(name) ?? all)
    return out
  }
  const script = fill(command)
  const bases = [cwd]
  for (const m of script.matchAll(/\b(?:cd|Set-Location|pushd)\s+(?:"([^"\n]+)"|'([^'\n]+)'|([^\s;&|"']+))/g)) {
    const to = native(m[1] ?? m[2] ?? m[3]!, isWindows)
    bases.unshift(isAbsolute(to) ? to : `${bases[0]}/${to}`)
  }
  const named: string[] = []
  // The output comes first: a script says there what it saved.
  for (const text of [output.slice(-20000), script.slice(0, 20000)]) {
    for (const m of text.matchAll(new RegExp(`["'\`]([^"'\`\\n]{1,300}\\.(?:${KNOWN}))["'\`]`, 'gi'))) named.push(m[1]!)
    // A path with spaces, unquoted, up to the end of its line.
    for (const m of text.matchAll(new RegExp(`(?:^|\\s)((?:[A-Za-z]:[\\\\/]|/)[^"'\`\\n:*?<>|]{1,300}\\.(?:${KNOWN}))\\s*$`, 'gim'))) named.push(m[1]!)
    for (const m of text.matchAll(new RegExp(`[^\\s"'\`<>|;,()=\\[\\]]{1,300}\\.(?:${KNOWN})(?![\\w.])`, 'gi'))) named.push(m[0])
  }
  const out = new Set<string>()
  for (const raw of named) {
    if (/[*?$]|:\/\/|^\/\/|^\\\\/.test(raw)) continue
    const path = native(raw.trim(), isWindows)
    if (isAbsolute(path)) out.add(path)
    else for (const base of bases.slice(0, 3)) out.add(`${base.replace(/[\\/]$/, '')}/${path.replace(/^\.[\\/]/, '')}`)
  }
  return [...out].slice(0, 24)
}

/** One spelling for a path, so a file written and then looked at is one item. */
const same = (path: string) => path.replace(/\\/g, '/').replace(/\/\.\//g, '/')

export async function addItem($: EngineInterface, agentId: string, path: string, how: Item['how']): Promise<void> {
  const at = Date.now()
  await update($, items, all => {
    const old = all.find(i => i.agentId === agentId && same(i.path) === same(path))
    const item: Item = {
      id: `${agentId}-${at}-${nameOf(path)}`,
      agentId,
      path,
      isImage: isImage(path),
      // Looking at a picture does not hide that this agent made it.
      how: how === 'viewed' && old ? old.how : how,
      at,
    }
    return [...all.filter(i => i !== old), item].slice(-KEEP_ITEMS)
  })
}

type Picture = { data: string; type: string }

/** Pictures inside a tool's result, such as an MCP screenshot. */
export function picturesIn(result: unknown): Picture[] {
  const content = Array.isArray(result) ? result : (result as { content?: unknown } | undefined)?.content
  if (!Array.isArray(content)) return []
  return content.flatMap(block => {
    if (block?.type !== 'image') return []
    const data = block.data ?? block.source?.data
    const type = block.mimeType ?? block.source?.media_type ?? 'image/png'
    return typeof data === 'string' && data ? [{ data, type: String(type) }] : []
  })
}

let shotCount = 0

async function dataFolder($: EngineInterface): Promise<string> {
  return (await $.process.hookEnv()).CLAUDE_PLUGIN_DATA ?? ''
}

/** Keeps a picture that has no file of its own, so it can be shown and opened. */
async function saveShot($: EngineInterface, tool: string, picture: Picture): Promise<string> {
  const data = await dataFolder($)
  if (!data) throw new Error('no data folder')
  const folder = `${data}/shots`
  const ext = /jpe?g/.test(picture.type) ? 'jpg' : /(png|gif|webp)/.exec(picture.type)?.[1] ?? 'png'
  const label = tool.replace(/^mcp__.*__/, '').replace(/[^\w-]/g, '').slice(0, 30) || 'shot'
  const path = `${folder}/${Date.now()}-${shotCount++}-${label}.${ext}`
  await $.fs.write(path, { base64: picture.data })
  const kept = (await $.fs.list(folder)).filter(f => f.kind === 'file').sort((a, b) => b.mtimeMs - a.mtimeMs)
  for (const old of kept.slice(KEEP_SHOTS)) await $.fs.remove(`${folder}/${old.name}`).catch(() => {})
  return path
}

/** Notes what one finished tool call left behind. */
export async function collect(
  $: EngineInterface,
  agentId: string,
  input: Record<string, unknown>,
  result: unknown,
  startedAt: number,
): Promise<void> {
  const tool = String(input.tool)
  const path = input.file_path ?? input.notebook_path
  if (tool === 'Write' || tool === 'Edit' || tool === 'NotebookEdit') {
    if (typeof path === 'string') await addItem($, agentId, path, tool === 'Write' ? 'wrote' : 'edited')
    return
  }
  if (tool === 'Read') {
    if (typeof path === 'string' && isImage(path)) await addItem($, agentId, path, 'viewed')
    return
  }
  if ((tool === 'Bash' || tool === 'PowerShell') && typeof input.command === 'string') {
    const { stdout = '', stderr = '' } = (result ?? {}) as { stdout?: string; stderr?: string }
    const info = await $.session.info()
    const tried = pathsIn(input.command, `${stdout}\n${stderr}`, await $.session.cwd(), info.platform === 'windows')
    const made = await Promise.all(
      tried.map(async file => {
        const stat = await $.fs.stat(file).catch(() => undefined)
        // Only files written while the command ran; others were just mentioned.
        return stat?.kind === 'file' && stat.mtimeMs >= startedAt - 1000 ? { file, at: stat.mtimeMs } : undefined
      }),
    )
    const found = made.filter(m => m !== undefined).sort((a, b) => a.at - b.at)
    for (const { file } of found.slice(-6)) await addItem($, agentId, file, 'made')
    return
  }
  for (const picture of picturesIn(result).slice(-3)) {
    await addItem($, agentId, await saveShot($, tool, picture), 'captured')
  }
}

// Thumbnails live in memory: they are quick to make again after a reload.
export type Thumb = { png: string; width: number; height: number }
const thumbs = new Map<string, Thumb | null>()
const wanted = new Map<string, Item>()
let isMaking = false

/** The item's thumbnail; asks for one, made on the next tick, when there is none. */
export function thumbOf(item: Item): Thumb | undefined {
  const thumb = thumbs.get(item.id)
  if (thumb === undefined) wanted.set(item.id, item)
  return thumb ?? undefined
}

/** Width and height from a PNG's header. */
export function pngSize(base64: string): { width: number; height: number } | undefined {
  const head = atob(base64.slice(0, 32))
  if (head.slice(1, 4) !== 'PNG') return undefined
  const at = (i: number) => ((head.charCodeAt(i) << 24) | (head.charCodeAt(i + 1) << 16) | (head.charCodeAt(i + 2) << 8) | head.charCodeAt(i + 3)) >>> 0
  return { width: at(16), height: at(20) }
}

const base64Of = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)))

/** Shrinks a picture to a small PNG with what the system has. */
async function shrink($: EngineInterface, path: string): Promise<string> {
  const { platform } = await $.session.info()
  if (platform === 'windows') {
    // The path goes in as base64, so no character in it can act as script.
    const script = `$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${base64Of(path)}'))
$s=New-Object IO.MemoryStream(,[IO.File]::ReadAllBytes($p))
$i=[Drawing.Image]::FromStream($s)
$k=[Math]::Min(1.0,${THUMB_PX}/[Math]::Max($i.Width,$i.Height))
$w=[int][Math]::Max(1,$i.Width*$k)
$h=[int][Math]::Max(1,$i.Height*$k)
$b=New-Object Drawing.Bitmap -ArgumentList $w,$h
$g=[Drawing.Graphics]::FromImage($b)
$g.InterpolationMode='HighQualityBicubic'
$g.DrawImage($i,0,0,$b.Width,$b.Height)
$o=New-Object IO.MemoryStream
$b.Save($o,[Drawing.Imaging.ImageFormat]::Png)
[Convert]::ToBase64String($o.ToArray())`
    const { exitCode, stdout } = await $.process.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', script])
    if (exitCode !== 0) throw new Error('no thumbnail')
    return stdout.trim()
  }
  if (platform === 'macos') {
    const out = `${await dataFolder($)}/thumb.png`
    // Writing first makes the folder.
    await $.fs.write(out, '')
    const { exitCode } = await $.process.run(['sips', '-Z', String(THUMB_PX), '-s', 'format', 'png', path, '--out', out])
    if (exitCode !== 0) throw new Error('no thumbnail')
    return (await $.fs.read(out, { as: 'bytes' })).base64
  }
  if ((await $.fs.stat(path)).size > 500_000) throw new Error('too large to show whole')
  return (await $.fs.read(path, { as: 'bytes' })).base64
}

/** Makes the thumbnails the last drawing asked for, newest first, one at a time. */
export async function makeThumbs($: EngineInterface): Promise<boolean> {
  if (isMaking || wanted.size === 0) return false
  isMaking = true
  try {
    const next = [...wanted.values()].sort((a, b) => b.at - a.at).slice(0, 3)
    wanted.clear()
    for (const item of next) {
      let thumb: Thumb | null = null
      try {
        const png = await shrink($, item.path)
        const size = pngSize(png)
        if (size) thumb = { png, ...size }
      } catch {}
      thumbs.set(item.id, thumb)
      if (thumbs.size > KEEP_THUMBS) thumbs.delete(thumbs.keys().next().value!)
    }
    return true
  } finally {
    isMaking = false
  }
}

/** Opens a picture or document in its app; shows any other file in its folder. */
export async function openItem($: EngineInterface, path: string): Promise<void> {
  try {
    const { platform } = await $.session.info()
    const opens = OPENS.test(path)
    if (!(await $.fs.exists(path))) {
      $.ui.toast(`${nameOf(path)} is gone`)
      return
    }
    if (platform === 'windows') {
      const file = path.replace(/\//g, '\\')
      await $.process.run(opens ? ['explorer.exe', file] : ['explorer.exe', '/select,', file])
    } else if (platform === 'macos') {
      await $.process.run(opens ? ['open', path] : ['open', '-R', path])
    } else {
      await $.process.run(['xdg-open', opens ? path : path.replace(/\/[^/]*$/, '') || '/'])
    }
  } catch {
    $.ui.toast(`Could not open ${nameOf(path)}`)
  }
}

export async function readItems($: EngineInterface): Promise<Item[]> {
  return read($, items)
}
