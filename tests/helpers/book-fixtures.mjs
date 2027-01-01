/**
 * Small EPUB and MOBI books made here, so tests need no downloaded books.
 */
import { zipSync, strToU8 } from "fflate";
import { encodePng } from "../../src/books/png.js";

/** A 4×4 black and white picture. */
export function tinyPng() {
  return encodePng(4, 4, 1, new Uint8Array(16).map((_, i) => ((i + (i >> 2)) % 2 ? 255 : 0)));
}

const chapter = (title, body) => `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>${title}</title>
<link rel="stylesheet" type="text/css" href="style.css"/></head><body>${body}</body></html>`;

/**
 * Two chapters with a heading, styled and plain paragraphs, a list, a picture,
 * a link into the second chapter and a navigation document.
 * `drm: true` adds an encryption.xml that encrypts the chapters.
 */
export function createEpub({ drm = false, paragraphs = 30 } = {}) {
  const filler = "Bu paragraf kitabın sayfalara nasıl dizildiğini sınamak için yazıldı. ".repeat(4);
  const files = {
    mimetype: [strToU8("application/epub+zip"), { level: 0 }],
    "META-INF/container.xml": strToU8(`<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`),
    "OEBPS/content.opf": strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="id">urn:uuid:alpdf-test-book</dc:identifier><dc:title>Deneme Kitabı</dc:title>
<dc:creator>Test Yazarı</dc:creator><dc:language>tr</dc:language></metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="c1" href="bolum1.xhtml" media-type="application/xhtml+xml"/>
<item id="c2" href="bolum2.xhtml" media-type="application/xhtml+xml"/>
<item id="css" href="style.css" media-type="text/css"/>
<item id="pic" href="resim.png" media-type="image/png"/>
</manifest>
<spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`),
    "OEBPS/nav.xhtml": strToU8(chapter("İçindekiler", `<nav epub:type="toc"><ol>
<li><a href="bolum1.xhtml">Birinci Bölüm</a></li>
<li><a href="bolum2.xhtml">İkinci Bölüm</a><ol><li><a href="bolum2.xhtml#son">Son Kısım</a></li></ol></li></ol></nav>`)),
    "OEBPS/style.css": strToU8(".ortala { text-align: center } .vurgu { font-style: italic } .gizli { display: none }"),
    "OEBPS/resim.png": tinyPng(),
    "OEBPS/bolum1.xhtml": strToU8(chapter("Birinci", `<h1>Birinci Bölüm</h1>
<p class="ortala vurgu">Ortalanmış eğik satır</p>
<p>Giriş paragrafı, <b>kalın</b> ve <a href="bolum2.xhtml#son">ikinci bölüme bağlantı</a>.</p>
<p class="gizli">GIZLIMETIN görünmemeli</p>
<ul><li>Birinci madde</li><li>İkinci madde</li></ul>
<p><img src="resim.png" alt="Küçük resim" width="120" height="120"/></p>
${Array.from({ length: paragraphs }, (_, i) => `<p>Paragraf ${i + 1}. ${filler}</p>`).join("\n")}`)),
    "OEBPS/bolum2.xhtml": strToU8(chapter("İkinci", `<h1>İkinci Bölüm</h1>
<p>${filler}</p><h2 id="son">Son Kısım</h2><p>ZEYTINAGACI kelimesi yalnızca burada geçer.</p>`)),
  };
  if (drm) {
    files["META-INF/encryption.xml"] = strToU8(`<?xml version="1.0"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
<enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>
<enc:CipherData><enc:CipherReference URI="OEBPS/bolum1.xhtml"/></enc:CipherData></enc:EncryptedData></encryption>`);
  }
  return zipSync(files);
}

/**
 * A MOBI (version 6, no compression) with two sections split by a page break
 * and one picture. `drm: true` sets the encryption field of the header.
 */
export function createMobi({ drm = false } = {}) {
  const encoder = new TextEncoder();
  const html = `<html><head><guide></guide></head><body>
<h1>MOBI Kitabı</h1><p>Birinci kısımdaki <b>kalın</b> metin.</p><p><img recindex="00001"/></p>
<mbp:pagebreak/><h2>İkinci Kısım</h2><p>KARAYEMIS kelimesi ikinci kısımda.</p></body></html>`;
  const text = encoder.encode(html);
  const recordSize = 4096;
  const textRecords = [];
  for (let offset = 0; offset < text.length; offset += recordSize) textRecords.push(text.subarray(offset, offset + recordSize));
  const picture = tinyPng();
  const title = encoder.encode("MOBI Kitabı");

  const header = new Uint8Array(16 + 232 + title.length + 4);
  const view = new DataView(header.buffer);
  view.setUint16(0, 1); // no compression
  view.setUint32(4, text.length);
  view.setUint16(8, textRecords.length);
  view.setUint16(10, recordSize);
  view.setUint16(12, drm ? 2 : 0);
  header.set(encoder.encode("MOBI"), 16);
  view.setUint32(20, 232);
  view.setUint32(24, 2); // book
  view.setUint32(28, 65001); // UTF-8
  view.setUint32(32, 1234);
  view.setUint32(36, 6);
  view.setUint32(84, 16 + 232);
  view.setUint32(88, title.length);
  view.setUint32(108, 1 + textRecords.length); // first picture record
  view.setUint32(112, 0);
  view.setUint32(116, 0);
  view.setUint32(128, 0); // no EXTH
  view.setUint32(240, 0); // no trailing entries
  view.setUint32(244, 0xffffffff); // no NCX
  header.set(title, 16 + 232);

  const records = [header, ...textRecords, picture];
  const headerSize = 78 + records.length * 8 + 2;
  let offset = headerSize;
  const pdb = new Uint8Array(headerSize);
  const pdbView = new DataView(pdb.buffer);
  pdb.set(encoder.encode("MOBI_Kitabi"), 0);
  pdb.set(encoder.encode("BOOKMOBI"), 60);
  pdbView.setUint16(76, records.length);
  records.forEach((record, index) => {
    pdbView.setUint32(78 + index * 8, offset);
    pdbView.setUint32(78 + index * 8 + 4, index * 2);
    offset += record.length;
  });
  const out = new Uint8Array(offset);
  out.set(pdb, 0);
  let position = headerSize;
  for (const record of records) { out.set(record, position); position += record.length; }
  return out;
}
