/** Minimal PDFs for links, printing and passwords. */
function assemble(objects) {
  let source = "%PDF-1.7\n";
  const offsets = objects.map((body, index) => {
    const offset = source.length;
    source += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = source.length;
  source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
  return Buffer.from(`${source}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, "latin1");
}
const text = value => {
  const stream = `BT /F1 18 Tf 60 740 Td (${value}) Tj ET`;
  return `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
};

/** Page 1 links to the web, to y=700 on page 3, to a script and to the next page; page 2 is landscape. */
export function createLinkedPdf() {
  const page = (size, contents, annots = "") => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${size}] /Resources << /Font << /F1 9 0 R >> >> /Contents ${contents} 0 R ${annots} >>`;
  const link = (rect, action) => `<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [${rect}] ${action} >>`;
  return assemble([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>",
    page("595 842", 6, "/Annots [10 0 R 11 0 R 12 0 R 13 0 R]"),
    page("842 595", 7),
    page("595 842", 8),
    text("LINKS PAGE"), text("LANDSCAPE PAGE"), text("TARGET PAGE"),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    link("60 600 200 630", "/QuadPoints [60 630 200 630 60 615 200 615 60 615 120 615 60 600 120 600] /A << /S /URI /URI (https://example.com/makale?id=1) >>"),
    link("60 500 200 530", "/Dest [5 0 R /XYZ 0 700 0]"),
    link("60 400 200 430", "/A << /S /URI /URI (javascript:alert\\(1\\)) >>"),
    link("60 300 200 330", "/A << /S /Named /N /NextPage >>"),
  ]);
}

/** Two pages, AES-256, user password "gizli-parola" (made with qpdf). */
export const lockedPdf = () => Buffer.from("JVBERi0xLjcKJb/3ov4KMSAwIG9iago8PCAvRXh0ZW5zaW9ucyA8PCAvQURCRSA8PCAvQmFzZVZlcnNpb24gLzEuNyAvRXh0ZW5zaW9uTGV2ZWwgOCA+PiA+PiAvUGFnZXMgMyAwIFIgL1R5cGUgL0NhdGFsb2cgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL09ialN0bSAvTGVuZ3RoIDIwOCAvRmlsdGVyIC9GbGF0ZURlY29kZSAvTiA0IC9GaXJzdCAyMSA+PgpzdHJlYW0K4VSGx/fOcdtXaJiJJrtW9he9fqoIF/T9Zczxrvw+mJLbNV/V/Jz2nZjM8beV7kAEWmzRozcnw+yKRdAflNs49tol1w3PP1IcUI/0nx0j049g785vnNLxwGzksLApIhjEX5/8JcU0UmRlUZSbzIsSQn1xCWBq31zY2jSCVDX2wFERY3b3b/JvKkaD1J1Dg8D/6nV9hKuuA09wGcAMrSBVJ8rgTYeX8MHvxeLmfg1LJ8sFJjRvsqyrOl3H+dc6WsAD3sFe/DYQZhZKPs1H/cQ0kGVuZHN0cmVhbQplbmRvYmoKNyAwIG9iago8PCAvTGVuZ3RoIDgwIC9GaWx0ZXIgL0ZsYXRlRGVjb2RlID4+CnN0cmVhbQrzHHV2H9aZjcBxIWpBvQ1QL/ipjkjz+gZsvkzWSiMwNtpxAkL0x9BsYLzqQQzzqiiDXpo9UJG0y7MOShkzFtcSAQicC6N7oaiu6JWNyZk/FWVuZHN0cmVhbQplbmRvYmoKOCAwIG9iago8PCAvTGVuZ3RoIDgwIC9GaWx0ZXIgL0ZsYXRlRGVjb2RlID4+CnN0cmVhbQrLxV7AkFNno3KvAxf056RvZhOp/mdTHPfBhYYJqnz04IZjmqlte1YWCrGZZFVvXZzOcmdbd4vx82ApJB738l5pvsgtPhMhjaN9j8ggq4krn2VuZHN0cmVhbQplbmRvYmoKOSAwIG9iago8PCAvQ0YgPDwgL1N0ZENGIDw8IC9BdXRoRXZlbnQgL0RvY09wZW4gL0NGTSAvQUVTVjMgL0xlbmd0aCAzMiA+PiA+PiAvRmlsdGVyIC9TdGFuZGFyZCAvTGVuZ3RoIDI1NiAvTyA8NjRlYTgxYTcwNjM2MDMzN2I3YTYyNjNhZGU1YTkxOWUxNTc3ZGE5YjU5ZDgwZTU4MjEzODFiMGFkMGIyMTMyYjFhMGFlMDM5NWU2MGI2MmMyYWRlMTQxOTIyZjEzZjI1PiAvT0UgPDBjZTcyZTQ4YzcyYWNlODMxNGI4YTJmMjU3MGYyNThiMTk0NDVlZjM1N2VkOWE3NzlmMzYyZjQzYzU2NWVjYjE+IC9QIC00IC9QZXJtcyA8NDgwZTY1Y2VjYjJmZTFjZDIxMTU3ZTU5Mzg2YjgxYjg+IC9SIDYgL1N0bUYgL1N0ZENGIC9TdHJGIC9TdGRDRiAvVSA8MTljN2YwZTI2ZGJkNDljMDI3YTA4NDRhZGIwMGQ3ZWQ0NTg2OTJhZDU2M2NjODA1YzRjNWJlNjE3NjQ1NmE0OTVhOGU5YWE3MDVkYjIyYjdhZGFkNzI0YTUwNTRiNDU2PiAvVUUgPDAwN2EyMjY2YmIyYmU2MGQyMjY3NTJiMDVhYTg3MDZiZTI1ZjhjODkyNzg5MmZmYzQ1YmNlZWNiN2FjMTBmNzA+IC9WIDUgPj4KZW5kb2JqCjEwIDAgb2JqCjw8IC9UeXBlIC9YUmVmIC9MZW5ndGggNDMgL0ZpbHRlciAvRmxhdGVEZWNvZGUgL0RlY29kZVBhcm1zIDw8IC9Db2x1bW5zIDQgL1ByZWRpY3RvciAxMiA+PiAvVyBbIDEgMiAxIF0gL1Jvb3QgMSAwIFIgL1NpemUgMTEgL0lEIFs8ZWVjMTk0MGMxMDhjZjJmMzliNDRlZjVmNDQ2MTIwYmU+PGVlYzE5NDBjMTA4Y2YyZjM5YjQ0ZWY1ZjQ0NjEyMGJlPl0gL0VuY3J5cHQgOSAwIFIgPj4Kc3RyZWFtCnicY2IAAiZGBn4GJgaGYhCrAcRiYEQi/jNu+cvEwDgNJAEimJUZAGXRBSIKZW5kc3RyZWFtCmVuZG9iagpzdGFydHhyZWYKMTI4NQolJUVPRgo=", "base64");
/** Two pages that open without a password but whose owner forbids printing. */
export const unprintablePdf = () => Buffer.from("JVBERi0xLjcKJb/3ov4KMSAwIG9iago8PCAvRXh0ZW5zaW9ucyA8PCAvQURCRSA8PCAvQmFzZVZlcnNpb24gLzEuNyAvRXh0ZW5zaW9uTGV2ZWwgOCA+PiA+PiAvUGFnZXMgMyAwIFIgL1R5cGUgL0NhdGFsb2cgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL09ialN0bSAvTGVuZ3RoIDIwOCAvRmlsdGVyIC9GbGF0ZURlY29kZSAvTiA0IC9GaXJzdCAyMSA+PgpzdHJlYW0KnJ0erJwcvQW1t0qSywDJpT3QoIIAdM7ajbkq6A9TjkWb5rE97k0IRuBjY04IzMXivJjqKfHbTkAEIgmLtgUuRZJ8qvFP3Yh9WkcViHZb3p/90+/W26wsKFu4LH8f1vFZqpSjPxeG8w1Ai54B8HCmVbhwlfUUqvHID3YJFkC5TgxWs8ired5fmaPGQ6ZVkaaX9nEIt1cvtVVDBsuFMLoznoY4FIAHjcpLl5ZIXbt5cd5cC7PR77pUOerw9cdzuzXKd+anGugnoWIiaMrQawKF5WVuZHN0cmVhbQplbmRvYmoKNyAwIG9iago8PCAvTGVuZ3RoIDgwIC9GaWx0ZXIgL0ZsYXRlRGVjb2RlID4+CnN0cmVhbQrHV9w/y9srTOd7Hja6cOsXHBgcvpudNNUWVs9H1gIln8WZ9M10jM/6yOb6v8kkuZ2OoYOx/lf6yv0HUBNnTRgOtqm5AodQuHZbnKdG5HinUWVuZHN0cmVhbQplbmRvYmoKOCAwIG9iago8PCAvTGVuZ3RoIDgwIC9GaWx0ZXIgL0ZsYXRlRGVjb2RlID4+CnN0cmVhbQqcGfeJuoB+HHK3dDZX9+yGQL0REd5qm19+JrcWaIguYSkwtbMk9zJrehZMOInCoLmcvPe6u8gs5QMp2a4iFDQmxphRsA3BiIevCQ6mTSTYxmVuZHN0cmVhbQplbmRvYmoKOSAwIG9iago8PCAvQ0YgPDwgL1N0ZENGIDw8IC9BdXRoRXZlbnQgL0RvY09wZW4gL0NGTSAvQUVTVjMgL0xlbmd0aCAzMiA+PiA+PiAvRmlsdGVyIC9TdGFuZGFyZCAvTGVuZ3RoIDI1NiAvTyA8ZGI1MDNhMzZmZGY0NjQ0ZDViZGUwNjBiYjQ3YjBjN2IwZjVjYWY1ODY2OTczMTVjYTg3NzhmNjQwYmZkZWYyMzJkMTQ2NjEwNTVmY2M1YjdhOGM1ZjBhNzU1NmU2YjhmPiAvT0UgPGU3ZjhmNGEwN2U4N2U3MWVlYTljNTdhMzI1YTExMTRjYjgzYWFkMmQyYzZmYWY1ZjcwYWNmMDM1MjMzMTQzZDI+IC9QIC0yMDU2IC9QZXJtcyA8NzE3NmU2NTU0NzYxZjkxMDcyNzQyZGRhMTkyMWI2Mzg+IC9SIDYgL1N0bUYgL1N0ZENGIC9TdHJGIC9TdGRDRiAvVSA8OTZjOTQ4MTgxZWNiNTg5YjQ0ODM2Y2MyZWQwMDhiMGQ1ZDI0NGRlYWU0Nzg4NTBjOTM0YjljM2ZkYWViOWQxMzY4MDFlNTMyZDhjYzRlMWI4NDU4ZDliNDRlOTgzN2ZjPiAvVUUgPDZiMzk2Zjk5NmIzNTk5NzQwNGUzOWZlNDJiYmM3ODE5NDk0YzlhMjI3YmUxNDdlZWJiNTUzMTE5NDAzYzI3MzI+IC9WIDUgPj4KZW5kb2JqCjEwIDAgb2JqCjw8IC9UeXBlIC9YUmVmIC9MZW5ndGggNDMgL0ZpbHRlciAvRmxhdGVEZWNvZGUgL0RlY29kZVBhcm1zIDw8IC9Db2x1bW5zIDQgL1ByZWRpY3RvciAxMiA+PiAvVyBbIDEgMiAxIF0gL1Jvb3QgMSAwIFIgL1NpemUgMTEgL0lEIFs8M2JkZTg4NTkzYzE4MWRkMTdiZTNkYjU2YjhlMThjZjA+PDNiZGU4ODU5M2MxODFkZDE3YmUzZGI1NmI4ZTE4Y2YwPl0gL0VuY3J5cHQgOSAwIFIgPj4Kc3RyZWFtCnicY2IAAiZGBn4GJgaGYhCrAcRiYEQi/jNu+cvEwDgNJAEimNUYAGXXBSUKZW5kc3RyZWFtCmVuZG9iagpzdGFydHhyZWYKMTI4OAolJUVPRgo=", "base64");
