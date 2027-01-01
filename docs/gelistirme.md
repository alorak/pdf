# Geliştirme notları

## Veri modeli

- Bütün kayıtlar IndexedDB'deki `pdf-viewer-workspace-files-v1` veritabanındadır (sürüm 2). `pdfs` deposu PDF'leri `workspaceId` ile, `workspace-metadata` deposu workspace, çanta, yer imi, vurgu ve okuma konumlarını tutar.
- PDF ekleme, değiştirme, silme ve yedekten dönme iki depoyu **tek transaction** içinde yazar; hata olursa eski kayıtlar kalır.
- Her metadata yazımı revizyon numarasını denetler. Başka bir sekme veriyi değiştirdiyse yazım reddedilir ve sayfanın yenilenmesi gerekir.
- Eski sürümlerin `pdf-viewer-workspaces-v1` localStorage kaydı ilk açılışta IndexedDB'ye aktarılır, eski kopya silinmez. localStorage'a bugün yalnızca son açılanlar listesi ile tema ve dil seçimi yazılır.
- Aynı PDF yeniden seçilirse içerik byte byte karşılaştırılır; dosya aynıysa yer imleri ve vurgular korunur.
- Başka PDF'lerden sayfa içeren workspace (`mode: "pages"`) PDF'yi kopyalamaz, `linkedPages` içinde yalnızca kaynağı ve sayfa numarasını saklar. Kaynak silinir veya değişirse o sayfanın yerinde uyarı görünür, sıra ve yer imleri kaymaz.
- **PDF dışa aktar** sayfaları `pdf-lib` ile kopyalar; metin ve vektör içerik korunur. Kaynağın form, içindekiler ve belge bilgilerinin tamamının taşınması garanti değildir.
- `https://alorak.github.io` altındaki bütün sayfalar aynı depolama kotasını paylaşır.

### Yedek biçimi

`.pdfworkspace` dosyası sırasıyla `PDFWSBK1` başlığı, manifest uzunluğu (32 bit, little-endian), JSON manifest ve sıkıştırılmamış PDF'lerden oluşur. PDF'ler CRC32 ile denetlenir. CRC32 yalnızca bozulmayı yakalar; imza veya şifreleme değildir.

## Büyük belgeler

- 300 ve üzeri sayfada yalnızca görünen bölgenin sayfaları ve küçük resimleri DOM'da tutulur.
- Çizilmiş en fazla 12 sayfa ve 90 küçük resim bellekte kalır. Çok yüksek yakınlaştırmada çizim çözünürlüğü sınırlanır.
- Arama metni en fazla 24 MiB'lik, yalnızca bellekte duran bir önbellekte tutulur.

## Masaüstü uygulaması

[alorak/alpdf](https://github.com/alorak/alpdf) bu repoyu alt modül olarak kullanır ve derlemede `src/platform.js` yerine kendi köprüsünü koyar. Kaydetme, yazdırma, dış bağlantı ve son açılanlar gibi sisteme bağlı işler bu modülden geçmelidir. Bu değişim yalnızca `main.js` içindeki içe aktarmada olur; başka bir modül `platform.js`'i içe aktarmaz, ihtiyaç duyduğu işlevleri `main.js`'ten alır (`tests/platform-import.test.mjs` denetler).

## Kodun düzeni

`main.js` sayfanın tamamını bir araya getirir. Kendi başına duran özellikler ayrı modüllerdedir ve ihtiyaç duydukları parçaları `create…({ ... })` ile alır: yazdırma `print-flow.js`, yorumlar ve notlarla PDF kaydetme `notes-ui.js`. Yeni bir özellik eklerken aynı düzeni kullan; `main.js`'ten parça taşırken davranışı değiştirme ve her adımda testleri çalıştır.

## Tema

Renkler `style.css` içinde `var(--surface, #fff)` biçiminde yazılır: açık tema ikinci değeri kullanır, koyu tema değişkeni `:root[data-theme="dark"]` altında tanımlar. Yeni bir renk eklerken uygun değişkeni kullan. PDF sayfaları iki temada da kendi renkleriyle görünür. Seçim, ilk çizimden önce çalışması gereken `public/theme.js` içindedir.

## Diller

Arayüz Türkçe yazılır; `src/locales/` içindeki her dosya bu metinleri anahtar olarak kullanıp bir dile çevirir. Tarayıcı veya sistem dili desteklenmiyorsa İngilizce açılır. Seçim, `public/language.js` içindedir.

- **Koddaki metin:** `t("{0} sayfa eklendi.", count)` biçiminde yaz. Çeviride sayıya göre değişen kelime `{0|page|pages}` ile seçilir.
- **`index.html` metni:** olduğu gibi yaz, sayfa açılırken çevrilir.
- **Yeni metin:** beş sözlüğe de ekle. Eksik veya artık kullanılmayan metin varsa `npm test` hata verir.
- **Yeni dil:** `src/locales/`, `src/i18n.js`, `public/language.js` ve `index.html` içindeki dil listesine ekle.

## Tarayıcı testleri

```bash
npm install --no-save --package-lock=false @playwright/test@1.56.1
npx playwright install chromium
npx playwright test
```

PR'larda birim testleri, Chromium senaryoları ve hafif performans denemesi çalışır. 1.000 ve 5.000 sayfalık denemeler her gece veya elle başlatılır.

| Konu | Belge |
| --- | --- |
| Performans ve stres testleri | [stress/README.md](../stress/README.md), [kabul raporu](p2-3-acceptance.md) |
| Büyük PDF'ler ve küçük resimler | [p2-4-performance.md](p2-4-performance.md), [p2-4c-thumbnails.md](p2-4c-thumbnails.md) |
| Taranmış PDF'ler ve bellek | [p2-5-raster-memory.md](p2-5-raster-memory.md) |
| Kota ve gerçek PDF'ler | [p2-6-field-reliability.md](p2-6-field-reliability.md), [rapor](p2-6-public-corpus-acceptance.md) |
| JPEG2000, JBIG2, CMYK ve ICC | [p2-7](p2-7-codec-acceptance.md), [p2-8](p2-8-reference-acceptance.md), [p2-9](p2-9-color-mobile-acceptance.md) |
| Fiziksel Android (henüz ölçülmedi) | [p2-10-android-longrun.md](p2-10-android-longrun.md) |

## Yayın

`.github/workflows/pages.yml`, `main` dalına her push'ta test edip GitHub Pages'e dağıtır. **Settings → Pages → Source** ayarı **GitHub Actions** olmalıdır.

Yayında CSS veya JS görünmüyorsa önce bu ayarı kontrol et; dal kaynağı seçiliyse derlenmemiş dosyalar yayımlanır. Ardından **Actions → Build and publish PDF viewer → Run workflow** ile **yeni** bir çalıştırma başlat. `Re-run jobs` eski paketi yeniden kullanabilir.
