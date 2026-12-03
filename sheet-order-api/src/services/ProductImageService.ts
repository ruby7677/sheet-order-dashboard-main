export const PRODUCT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const MAX_PRODUCT_IMAGE_BYTES = 2 * 1024 * 1024;
const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
export function isWebp(bytes: Uint8Array): boolean {
  if (bytes.length <= 16 || bytes.length > MAX_PRODUCT_IMAGE_BYTES) return false;
  return ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP' && ['VP8 ', 'VP8L', 'VP8X'].includes(ascii(bytes, 12, 16));
}
export const productImageFileName = (id: string, now: number): string => `${id}-${now}.webp`;
