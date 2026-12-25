# pdf.

Tarayıcıda çalışan hızlı, sade ve yerel PDF okuyucu. Belgelerin bilgisayarında kalır, hiçbir sunucuya yüklenmez.

**[Uygulamayı aç →](https://alorak.github.io/pdf/)**

Masaüstünde kullanmak istersen macOS, Linux ve Windows uygulaması: [alorak/alpdf](https://github.com/alorak/alpdf)

## Özellikler

**Okuma**
- Dikey, yatay veya iki sayfa yan yana akış, %20–%600 yakınlaştırma, sayfaya, genişliğe ya da yüksekliğe sığdırma
- Belge içinde arama, içindekiler ve solda ya da altta küçük resimler
- Sunum modu, yazdırma ve tıklanabilir PDF bağlantıları
- Parola korumalı PDF'ler; parola kaydedilmez
- Her PDF'de kaldığın sayfayı hatırlama

**Düzenleme ve arşiv**
- Sayfaları yer imlerine ekleme; seçilen metni sağ tıklayıp **Çalışma alanına kaydet** ile vurgulama
- Her PDF için ayrı **çalışma alanı**, bunları gruplamak için **çalışma çantaları**
- Farklı PDF'lerden sayfa toplama, sıralama ve **PDF dışa aktar** ile yeni bir PDF oluşturma
- **Kitaplık**'ta bütün PDF'ler, yer imleri ve toplam boyut
- Bütün arşivi tek dosyaya yedekleme ve geri yükleme

## Kullanım

**PDF aç** düğmesini kullan veya dosyayı sayfaya sürükle. PDF, etkin çalışma alanına açılır.

> [!WARNING]
> Çalışma alanında başka bir PDF varsa uygulama onay ister. Onaylarsan o PDF, yer imleri ve vurgularıyla birlikte silinir.

| Kısayol (macOS'te <kbd>⌘</kbd>) | İşlem |
| --- | --- |
| <kbd>Ctrl+O</kbd> | PDF aç |
| <kbd>Ctrl+F</kbd> | Belgede ara |
| <kbd>Ctrl+P</kbd> | Yazdır |
| <kbd>+</kbd> / <kbd>-</kbd>, <kbd>Ctrl</kbd> + fare tekerleği | Yakınlaştır / uzaklaştır |
| <kbd>0</kbd> | Sayfanın tamamını sığdır |
| Ok tuşları, <kbd>Page Up</kbd> / <kbd>Page Down</kbd> | Önceki / sonraki sayfa |
| <kbd>Home</kbd> / <kbd>End</kbd> | İlk / son sayfa |

## Veriler ve yedekleme

PDF'ler, yer imleri ve vurgular bu tarayıcının IndexedDB deposunda tutulur. Tarayıcı verilerini silersen onlar da silinir; **Kalıcı yap** düğmesi yalnızca tarayıcının yer açmak için kendiliğinden silmesine karşı korur.

Önemli belgeler için **Kitaplık → Tümünü yedekle** ile yedek al. **Yedeği geri yükle** birleştirme yapmaz, mevcut bütün kayıtların yerine geçer. Yedek dosyası **şifrelenmez**.

## Sınırlar

- OCR yoktur, PDF'nin içeriği düzenlenemez. Vurgular ve yer imleri PDF dosyasına yazılmaz.
- Parola korumalı PDF'lerin sayfaları yeni bir PDF'ye aktarılamaz.
- En fazla 20 çanta; çanta başına 20 çalışma alanı; çalışma alanı başına yer imleri ve vurgular toplam 100, başka PDF'lerden 100 sayfa.
- Depolama alanı tarayıcının verdiği kotayla sınırlıdır.

## Geliştirme

Node.js 22+ gerekir.

```bash
npm install
npm run dev      # geliştirme sunucusu
npm test         # birim testleri
npm run build    # dist/ klasörüne üretim paketi
```

`main` dalına giren her değişiklik GitHub Pages'te yayımlanır. Veri modeli, tarayıcı testleri ve yayın sorunları: [docs/gelistirme.md](docs/gelistirme.md)

PDF işleme: [PDF.js](https://github.com/mozilla/pdf.js) ve [pdf-lib](https://github.com/Hopding/pdf-lib)
