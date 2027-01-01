/** Which picture format bytes hold: the two a PDF embeds directly, or other. */
export function pictureType(bytes) {
  if (bytes?.[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes?.[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  return "other";
}

/** pdf-lib's embedder for a book picture block; other formats come converted to PNG. */
export async function embedPicture(doc, block) {
  const bytes = block.bytes;
  const type = pictureType(bytes);
  if (type === "jpeg") return doc.embedJpg(bytes);
  if (type === "png") return doc.embedPng(bytes);
  return null;
}
