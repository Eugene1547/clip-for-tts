// manifest 生成模块：与 Python 版 manifest.py 输出结构完全一致，manifest_version 固定 "1.0"。

import fsp from 'node:fs/promises'
import path from 'node:path'
import { hashToHex } from './phash'
import type { Frame } from './types'

export const MANIFEST_VERSION = '1.0'

export interface Manifest {
  manifest_version: string
  source_video: string
  generated_at: string
  params: Record<string, number>
  stats: Record<string, number>
  keyframes: Array<{ filename: string; timestamp: number; phash: string }>
  [k: string]: unknown
}

export function buildManifest(
  videoPath: string, frames: Frame[], hashes: bigint[],
  params: Record<string, number>, stats: Record<string, number>,
): Manifest {
  // 与 Python datetime.isoformat(timespec="seconds") 对齐：秒精度 + "+00:00" 后缀
  const generatedAt = new Date().toISOString().replace(/\.\d{3}Z$/, '+00:00')
  return {
    manifest_version: MANIFEST_VERSION,
    source_video: path.basename(videoPath),
    generated_at: generatedAt,
    params,
    stats,
    keyframes: frames.map((f, i) => ({
      filename: path.basename(f.path),
      timestamp: Math.round(f.timestamp * 1000) / 1000,
      phash: hashToHex(hashes[i]),
    })),
  }
}

/** 原子写入：先写临时文件再替换。 */
export async function writeManifest(manifest: Manifest, filePath: string): Promise<void> {
  const tmp = filePath + '.tmp'
  await fsp.writeFile(tmp, JSON.stringify(manifest, null, 2), 'utf-8')
  await fsp.rename(tmp, filePath)
}
