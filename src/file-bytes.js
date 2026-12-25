/** WebKit refuses to read more than 100 MiB of a file at once (NotReadableError). */
const BLOCK_BYTES = 32 * 1024 * 1024;

/** The whole file as bytes, read block by block into one buffer. */
export async function readFileBytes(file, blockSize = BLOCK_BYTES) {
  if (file.size <= blockSize) return new Uint8Array(await file.arrayBuffer());
  const bytes = new Uint8Array(file.size);
  for (let offset = 0; offset < file.size; offset += blockSize) {
    bytes.set(new Uint8Array(await file.slice(offset, offset + blockSize).arrayBuffer()), offset);
  }
  return bytes;
}
