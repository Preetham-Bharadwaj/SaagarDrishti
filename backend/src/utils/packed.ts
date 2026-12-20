import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';

/**
 * Stored copies of what a provider answered, made small enough to read back.
 *
 * A hosted database can be slow to send: one was measured at about 10 KB a
 * second, so a 20 KB forecast cost longer to read than to ask for again, and a
 * megabyte of fishing zones took minutes. JSON this repetitive shrinks to a
 * fifth or less. Kept as JSON (`{"br": "..."}`), so the column stays jsonb and
 * rows written before this still read.
 */
const WORTH_PACKING = 1_500;

export function packJson(value: unknown): string {
  const text = JSON.stringify(value);
  if (text.length < WORTH_PACKING) return text;
  const small = brotliCompressSync(text, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } });
  return JSON.stringify({ br: small.toString('base64') });
}

export function unpackJson<T>(stored: unknown): T {
  const packed = (stored as { br?: unknown } | null)?.br;
  return typeof packed === 'string' && Object.keys(stored as object).length === 1
    ? (JSON.parse(brotliDecompressSync(Buffer.from(packed, 'base64')).toString('utf8')) as T)
    : (stored as T);
}
