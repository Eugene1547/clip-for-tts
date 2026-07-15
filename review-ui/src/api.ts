import type { Manifest } from './types'

export class ManifestNotFound extends Error {}

// 全部用相对路径请求：页面挂在根路径（review.py）或 /review/{id}/（任务台）下都能工作
export async function fetchManifest(): Promise<Manifest> {
  const res = await fetch('api/manifest')
  if (res.status === 404) throw new ManifestNotFound()
  if (!res.ok) throw new Error(`加载失败（HTTP ${res.status}）`)
  return res.json()
}

export async function saveManifest(manifest: Manifest): Promise<void> {
  const res = await fetch('api/manifest', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(manifest),
  })
  if (!res.ok) throw new Error(`保存失败（HTTP ${res.status}）`)
}

export function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds - m * 60
  return `${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}`
}
