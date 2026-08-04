import type { DroppedFrame, Manifest } from './types'

export class ManifestNotFound extends Error {}

// 全部用相对路径请求：页面挂在根路径或 /review/{id}/ 下都能工作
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

// 救回被丢弃的候选帧：后端把 frames/ 里的图复制进 keyframes/，成功后前端再把它写进 manifest。
export async function promoteFrame(filename: string): Promise<void> {
  const res = await fetch('api/promote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename }),
  })
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({} as { detail?: string }))).detail
    throw new Error(detail || `保留失败（HTTP ${res.status}）`)
  }
}

// 区间补抽：让后端在 [from, to) 内密集抽帧，返回新增的候选帧（已落盘 frames/ 并算好 pHash）。
// 拆解时是「场景检测 + 每 2 秒兜底」的稀疏采样，快速动画会整段漏掉，这里按需补。
export async function densifyRange(
  from: number, to: number, step?: number,
): Promise<DroppedFrame[]> {
  const res = await fetch('api/densify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to, step }),
  })
  const data = await res.json().catch(() => ({} as { detail?: string }))
  if (!res.ok) throw new Error((data as { detail?: string }).detail || `补抽失败（HTTP ${res.status}）`)
  return (data as { frames: DroppedFrame[] }).frames ?? []
}

// 导出当前单张截图（不管保留/剔除，直接从任务 keyframes/ 复制到导出目录）。
// review 页挂在 /review/{taskId}/ 下，走绝对的任务接口。
export async function exportSingleImage(
  taskId: string, filename: string,
): Promise<{ export_dir: string; file: string }> {
  const res = await fetch(`/tasks/${taskId}/export-one`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename }),
  })
  const data = await res.json().catch(() => ({} as { detail?: string }))
  if (!res.ok) throw new Error((data as { detail?: string }).detail || `导出失败（HTTP ${res.status}）`)
  return data as { export_dir: string; file: string }
}

export function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds - m * 60
  return `${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}`
}
