// Stable local identity for persisted assistant decisions and live fill targets.
const FNV_OFFSET = 1469598103934665603n;
const FNV_PRIME = 1099511628211n;
const FNV_MASK = (1n << 64n) - 1n;
// The MAIN-world kit shares window.BigInt with legacy carrier scripts.
const toBigInt = /** @type {BigIntConstructor} */ ((0n).constructor);
export function fingerprint(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value) ?? '';
  let hash = FNV_OFFSET;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= toBigInt(text.charCodeAt(i));
    hash = (hash * FNV_PRIME) & FNV_MASK;
  }
  return hash.toString(16);
}
