export const PRODUCT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const PROCESS_SLOT_PATTERN = /^[1-4]$/;
export const PROCESS_IMAGE_SLOTS = [
  { slot: 1, title: '優質食材', description: '精選新鮮白蘿蔔與在地優質食材' },
  { slot: 2, title: '傳統工藝', description: '承襲古法，堅持手工製作工序' },
  { slot: 3, title: '精心蒸製', description: '控制火候，蒸製出完美口感' },
  { slot: 4, title: '現做現送', description: '新鮮製作，確保最佳品質' },
] as const;
export const processImageKey = (slot: string): string => `process/${slot}.webp`;
export const MAX_PRODUCT_IMAGE_BYTES = 2 * 1024 * 1024;
const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
export function isWebp(bytes: Uint8Array): boolean {
  if (bytes.length <= 16 || bytes.length > MAX_PRODUCT_IMAGE_BYTES) return false;
  return ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP' && ['VP8 ', 'VP8L', 'VP8X'].includes(ascii(bytes, 12, 16));
}
export const productImageFileName = (id: string, now: number): string => `${id}-${now}.webp`;
export const PRODUCT_IMAGE_KEY_PATTERN = /^products\/[A-Za-z0-9_-]{1,64}-\d{13}\.webp$/;
export const ORPHAN_IMAGE_GRACE_MS = 60 * 60 * 1000;

export function productImageKeyFromUrl(url: unknown, base: string): string | null {
  if (typeof url !== 'string' || !url || !base.startsWith('https://')) return null;
  const prefix = `${base.replace(/\/+$/, '')}/media/`;
  const rel = url.startsWith(prefix) ? url.slice(prefix.length) : url.startsWith('/media/') ? url.slice('/media/'.length) : null;
  return rel && PRODUCT_IMAGE_KEY_PATTERN.test(rel) ? rel : null;
}

export async function pruneOrphanProductImages(
  bucket: Pick<R2Bucket, 'list' | 'delete'>,
  products: ReadonlyArray<Record<string, unknown>>,
  base: string,
  now = Date.now(),
  graceMs = ORPHAN_IMAGE_GRACE_MS,
): Promise<string[]> {
  if (!base.startsWith('https://')) return [];
  const keep = new Set<string>();
  for (const p of products) {
    const key = productImageKeyFromUrl(p.image, base);
    if (key) keep.add(key);
  }
  const stale: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list(cursor ? { prefix: 'products/', cursor } : { prefix: 'products/' });
    for (const obj of page.objects) {
      if (!PRODUCT_IMAGE_KEY_PATTERN.test(obj.key) || keep.has(obj.key)) continue;
      if (obj.uploaded instanceof Date && now - obj.uploaded.getTime() >= graceMs) stale.push(obj.key);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  for (let i = 0; i < stale.length; i += 1000) await bucket.delete(stale.slice(i, i + 1000));
  return stale;
}
