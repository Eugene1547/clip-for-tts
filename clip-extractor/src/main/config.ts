// 本地存储配置：与 Python 版 config.py 的目录约定保持一致。

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const APP_NAME = 'TTS New Market Tool'

function writable(dir: string): boolean {
  try {
    fs.mkdirSync(dir, { recursive: true })
    const probe = path.join(dir, '.write_probe')
    fs.writeFileSync(probe, '')
    fs.unlinkSync(probe)
    return true
  } catch {
    return false
  }
}

function defaultDataDir(): string {
  const candidates: string[] = []
  if (process.platform === 'darwin') {
    candidates.push(path.join(os.homedir(), 'Library/Application Support', APP_NAME))
  } else if (process.platform === 'win32') {
    candidates.push(path.join(process.env.LOCALAPPDATA || os.homedir(), APP_NAME))
  } else {
    candidates.push(path.join(os.homedir(), '.local/share', APP_NAME))
  }
  candidates.push(path.join(os.homedir(), APP_NAME + ' Data')) // 兜底：家目录
  for (const c of candidates) {
    if (writable(c)) return c
  }
  return candidates[candidates.length - 1]
}

function expandHome(p: string): string {
  return p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p
}

export const DATA_DIR = path.resolve(expandHome(process.env.TTS_TOOL_DATA_DIR || defaultDataDir()))

export const EXPORT_DIR = path.resolve(expandHome(
  process.env.TTS_TOOL_EXPORT_DIR || path.join(os.homedir(), 'Downloads', 'TTS New Market Exports'),
))
