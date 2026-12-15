// stats.mjs — the few statistics the scorecard needs. Pure, no dependencies. Tests: stats.test.mjs.
// The interval is the one in content/docs/sales-journey.mdx ("The numbers").

const Z95 = 1.96

/** Wilson score interval for k successes in n tries. null when n is 0: no tries means no rate, not a zero. */
export function wilson(k, n, z = Z95) {
  if (!Number.isInteger(k) || !Number.isInteger(n) || k < 0 || n < 0 || k > n) throw new RangeError(`wilson: need whole numbers with 0 <= k <= n, got ${k} of ${n}`)
  if (n === 0) return null
  const p = k / n
  const z2 = z * z
  const d = 1 + z2 / n
  const mid = p + z2 / (2 * n)
  const half = z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))
  return { p, n, lo: Math.max(0, (mid - half) / d), hi: Math.min(1, (mid + half) / d) }
}

/** The q-th quantile (0..1), linear between neighbours. null for an empty list. */
export function percentile(xs, q) {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b)
  if (!s.length) return null
  const at = (s.length - 1) * q
  const lo = Math.floor(at)
  const hi = Math.ceil(at)
  return s[lo] + (s[hi] - s[lo]) * (at - lo)
}

export const median = (xs) => percentile(xs, 0.5)
