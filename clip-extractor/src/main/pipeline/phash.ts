// pHash 实现：与 Python imagehash.phash 同算法——
// 32x32 灰度缩放 → 二维 DCT-II → 取左上 8x8 → 与中位数比较得 64 位。
// 十六进制字符串格式也与 imagehash 的 str(hash) 一致（行优先、大端）。

import sharp from 'sharp'

const SIZE = 32      // hash_size(8) * highfreq_factor(4)
const HASH_SIZE = 8

// DCT-II 余弦系数表（scipy.fftpack.dct 默认 type=2 的相位），只需要前 8 行输出
const COS = (() => {
  const t: number[][] = []
  for (let k = 0; k < SIZE; k++) {
    t.push(Array.from({ length: SIZE }, (_, n) => Math.cos((Math.PI * k * (2 * n + 1)) / (2 * SIZE))))
  }
  return t
})()

function dctRows(input: number[][], rows: number, cols: number): number[][] {
  // 对每一列做一维 DCT（沿 axis=0），只保留前 rows 个频率
  const out: number[][] = Array.from({ length: rows }, () => new Array(cols).fill(0))
  for (let k = 0; k < rows; k++) {
    for (let c = 0; c < cols; c++) {
      let s = 0
      for (let n = 0; n < input.length; n++) s += input[n][c] * COS[k][n]
      out[k][c] = 2 * s
    }
  }
  return out
}

function transpose(m: number[][]): number[][] {
  return m[0].map((_, i) => m.map((row) => row[i]))
}

/** 计算单张图片的 pHash，返回 64 位 bigint。 */
export async function computeHash(imagePath: string): Promise<bigint> {
  const { data } = await sharp(imagePath)
    .greyscale()
    .resize(SIZE, SIZE, { fit: 'fill', kernel: 'lanczos3' })
    .raw()
    .toBuffer({ resolveWithObject: true })

  const pixels: number[][] = []
  for (let y = 0; y < SIZE; y++) {
    pixels.push(Array.from(data.subarray(y * SIZE, (y + 1) * SIZE)))
  }

  // scipy: dct(dct(pixels, axis=0), axis=1) → 取 [:8, :8]
  const dct0 = dctRows(pixels, HASH_SIZE, SIZE)             // axis=0，输出 8x32
  const dctLow = transpose(dctRows(transpose(dct0), HASH_SIZE, HASH_SIZE)) // axis=1，输出 8x8

  const flat = dctLow.flat()
  const sorted = [...flat].sort((a, b) => a - b)
  const median = (sorted[31] + sorted[32]) / 2

  let bits = 0n
  for (const v of flat) {
    bits = (bits << 1n) | (v > median ? 1n : 0n)
  }
  return bits
}

/** 汉明距离：等价于 imagehash 的 hash1 - hash2。 */
export function hashDistance(a: bigint, b: bigint): number {
  let x = a ^ b
  let count = 0
  while (x) {
    count += Number(x & 1n)
    x >>= 1n
  }
  return count
}

/** 十六进制表示，与 Python str(imagehash) 相同（64 位 → 16 个 hex 字符）。 */
export function hashToHex(h: bigint): string {
  return h.toString(16).padStart(16, '0')
}
