# Float402 · Hazine yol haritası

## Karar ve sınır
USDC tutan, yüklenici faturası ve ajan bütçesi ödeyen ekipler için ilk soru, havuz çekimi tamamen durursa elde kalacak paradır. Ürün talebi henüz doğrulanmadı. Testnet'teki MissionVault'un içinden para çıkarmıyoruz. Planlamaya yalnızca şirketin kendi dış bakiyesi girer. Müşteri emaneti ve kasaya zaten yatırılan tutarlar hariç tutulur.

1. Yerel karar ekranı. /sandbox üzerinden dışa aktarılan yeni görev planını aynı yerel kurallarla tekrar çalıştır. Testnet, proje sözleşmesi ve varlık eşleşsin. Görev tavanını, vadeli ödemeleri ve tamponu ayır. Sıfır getiri, donmuş havuz ve erken ödeme indirimi senaryolarını karşılaştır. Kabul için hatalı planda sonuç kapanmalı, bir alt birim bile kaybolmamalı, mobil ekran taşmamalı.
2. Doğrulama. Önerilen pilot üç işletmenin izinli anonim 30 günlük ödeme takvimleriyle başlar. Mevcut yöntemle ve sadece tampon ayıran sabit kuralla kıyasla. İlk açık günü, kaçırılan ödeme, elle müdahale ve masraf sonrası farkı ölç. Yararlı serbest bakiye yoksa getiriyi bırak. Müşteri keşfi ve iletişime geçmek ayrı onay gerektirir.
3. Testnet deneyi. Ayrı hazine hesabı ve salt okunur havuz bilgisiyle başla. Varlık kimliği ve sürüm birebir doğrulanmadan işlem oluşturma. Çekim gecikmesi, masraf, yetersiz likidite ve kesinti senaryolarında ödeme rezervi aynen korunmalı. Bağımsız inceleme öncesi otomatik işlem yok.
4. Fatura asistanı. Tutar, vade, mükerrerlik ve indirim koşullarını belge satırına bağla. İnsan düzeltmelerini ve zaman tasarrufunu ölç. Model imzalamaz, yetki veya alıcı değiştiremez. Ödeme sonrası fatura ve dekont eşleştirilir.

## Kanıtlar ve karşı tez
[Rise](https://docs.riseworks.io/mcp/overview), [Divigent](https://divigent.ai/) ve [Stablerail](https://stablerail.com/ai-guide) benzer özellikler tanıtıyor. Üretim hacimleri bağımsız doğrulanmadı. [JPMorgan](https://www.jpmorganchase.com/content/dam/jpmorganchase/institute/documents/small-business-snapshot-los-angeles.pdf) nakit tamponu verisi serbest USDC miktarı değildir. [Erken ödeme](https://moderngov.middlesbrough.gov.uk/documents/s8205/Appendix%20A.pdf) indirimi tedarikçinin onayına bağlıdır. [Blend](https://docs.blend.capital/users/lending-borrowing/lending) çekimleri likiditeye bağlıdır.

[Stellar](https://developers.stellar.org/docs/learn/fundamentals/fees-resource-limits-metering) mevcut sözleşme ve kanıtları yeniden kullanır. Soroban kaynak ücreti ekler. [Base](https://docs.base.org/specifications/transactions/network-fees) L1 ve L2 ücretlerini, [Solana](https://solana.com/developers/docs/core/fees) imza ve öncelik ücretlerini uygular. [Avro anlık ödeme](https://www.ecb.europa.eu/paym/retail/instant_payments/html/index.en.html) saniyeler içinde ulaşabilir. Aynı tutar ve koridorda alıcının eline geçen net para, süre ve başarısızlık oranını ölçmeden ağ üstünlüğü iddia etme.

## Hesap
30 gün boyunca gelir ve geri çekim sıfır kabul edilir. Ödemeler ayrı kalemlerdir. Tamamı önceden karşılanır. Beklenmeyen ödeme tamponu tüketebilir. Açık varsa tamponu korumak için önerilen üst sınır düşer. Faiz yıllık basit oran üzerinden alt birime aşağı yuvarlanır. Masraf toplam senaryo maliyetidir. Erken ödeme tasarrufu zaten ayrılmış faturanın indirimidir, serbest bakiyenin getirisiyle toplanmaz. Varsayımsal oranlar teklif değildir. Ana para kaybı, vergi ve kur riski hesap dışında.


## Yerel kabul ve devir
31 Aralık 2026 · feat/treasury-runway. İlk aşama yerel simülasyon olarak uygulandı. web klasöründe npm test 91/91, npm run lint, npm run check:no-mock ve npm run build geçti. Edge 1366 ve 375 pikselde ana sayfa bağlantısı, sıfır getiri, hatalı dosyada kapanma, geçerli görev ve sıfırlama geçti. Harici ödemeler ve oranlar kullanıcı girdisidir. Fatura takvimi sabit günler kullanır.
Örnek senaryoda 5 USDC peşin ücret dahil ilk yerleştirme 9.995 USDC, 30. gün açığı 3.000 USDC. Tamponu koruyan yeni sınır 1.995 USDC, varsayımsal net getiri 1,5589041 USDC.
Kök dizinde node scripts/treasury-probe.mjs ile imzasız kontrol yapılır. [DeFindex keşfi](https://docs.defindex.io/api-reference/vaults/discover.md) 16 adres döndürdü. Testnet get_assets simülasyonlarının 16 tanesinde Storage MissingValue alındı. Uyumluluk belirsiz. [Blend test varlığı](https://raw.githubusercontent.com/blend-capital/blend-utils/main/testnet.contracts.json) için sembol eşleşmesi yeterli sayılmaz. Sonraki adım aktif bir test kasasıyla tam adresi doğrulamak ve izinli anonim ödeme geçmişiyle hesapları kıyaslamak.

## R16 · Nakit Tahmini, R15 Mutabakat Aktarımı ve Doğrulanmış Yerel AI Asistanı
`/treasury` ekranı, R11 yerel simülasyonunun üzerine üç katman ekler (tüm tutarlar 7 ondalıklı stroop `bigint` tam sayılarıyla hesaplanır):

1. **R15 Ödeme İnceleme Raporu Aktarımı (`web/src/lib/sandbox/reconcile-import.ts`):**
   - `/reconcile` ekranından dışa aktarılan JSON raporu (en fazla 256 KB) sözleşme kimliği (`contractId`), USDC SAC kimliği (`assetContractId`), `sample: false` ve gizli anahtar taramasıyla doğrulanır. Hatalı, sahte, yanlış sözleşmeli veya gizli anahtar içeren dosyada ekran fail-closed olarak sonuçları durdurur.
   - Zincir üstü kanıtı tam ve insan onaylı (`status === "Matched"` ve `reviewed === true`) faturalar — örneğin `R15-report.json` içindeki `0.12 USDC` (`INV-42`) — ikinci kez gider yazılmamak için gelecek çıkışlardan **hariç tutulur**.
   - Doğrulanmamış veya inceleme bekleyen faturalar — örneğin `0.08 USDC` (`INV-43`) — **Gün 0 rezervi** (`reconcileImmediateStroops`) olarak ayrılır ve DeFi yerleşimine açılmaz. Eşleşmemiş ödemeler (`unmatchedPayments`), kısmi RPC denetimi (`partial`) veya tarihî anlık görüntü uyarıları ekranda gösterilir.
2. **Sıfır Tahsilat Stresi vs Beklenen Alacaklar (`web/src/lib/sandbox/forecast.ts`):**
   - Kullanıcı 1–30. gün aralığında beklenen USDC alacakları ekleyebilir. Aynı gündeki çıkışlar her zaman aynı gündeki girişlerden önce işlenir; ileri tarihli alacaklar ara gün açıklarını veya Gün 0 likidite tavanını şişiremez.
   - Ekran iki senaryoyu yan yana gösterir, ancak ana **Güvenle Değerlendirilebilir USDC (`safeDeployable`)** rakamı her zaman **Sıfır Tahsilat Stresi (`zeroInflow.adjusted`)** değerine sabitlenir.
3. **Sayısal Doğrulamalı Yerel AI Asistanı (`web/src/lib/sandbox/finance-ai.ts`):**
   - `buildDeterministicBrief`, Ollama kapalıyken bile deterministik denetim özetini TR/EN olarak anında üretir.
   - `askFinanceAssistant`, yalnızca yerel loopback (`127.0.0.1:11434`) üzerindeki `qwen3.5:9b` modelini çağırır (bulut yedeği yok; `G...` adresleri maskelenir, `S...` anahtarları engellenir). Modelin ürettiği her sayı `verifyNumericGrounding` ile deterministik tablodaki rakamlara karşı doğrulanır; uydurma veya yuvarlanmış tek bir sayı varsa yanıt engellenir. Asistan yalnızca salt okunur açıklama üretir; imza, limit değişikliği veya transfer yetkisi yoktur.

### Yeniden Üretim ve Doğrulama Komutları
```powershell
npm --prefix web test
npm --prefix web run lint
npm --prefix web run check:no-mock
npx --prefix web tsc --noEmit
npm --prefix web run build
npm run security:scan
python web/scripts/qa-r16.py
```

## R17 · Kontrollü DeFi Koruma Katmanı ve Canlı Testnet Havuz Denetimi
`/treasury` ekranı, R16 sıfır-tahsilat nakit tavanının (`safeDeployable`) altına salt okunur canlı Stellar Testnet havuz denetimi ve hata anında kapanan (fail-closed) devre kesici koruma katmanı ekler. MissionVault fonları hiçbir zaman DeFi protokollerine gönderilmez; özel anahtar, imzalama veya fon hareketi yoktur.

1. **Doğrulanmış Canlı Testnet Kanıtları (Ledger `6543653`, `https://soroban-testnet.stellar.org`):**
   - **Blend Protocol v2 Testnet (`TestnetV2`):** Havuz sözleşmesi `CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF`, resmi fabrika `poolFactoryV2` (`CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6`) üzerinden `is_pool -> true` ve `status = 0` (aktif) olarak doğrulandı.
   - **Canlı `AssetMismatch` Kanıtı:** Blend TestnetV2 havuzundaki `USDC` rezervi, Blend'in kendi 7 ondalıklı test varlığıdır (`CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU`); Float402'nin beklediği Resmi Circle Testnet USDC SAC sözleşmesiyle (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`) eşleşmez. Sistem yalnızca `"USDC"` sembolüne asla güvenmez ve `ASSET_MISMATCH` ile yerleşimi engeller.
   - **Canlı Kullanım Devre Kesicisi (`UTILIZATION_CIRCUIT_BREAKER`):** Blend v2 `10^12` oran ölçeği ve saf `bigint` stroop hesabıyla havuzda `32,064.4000797 USDC` çekilebilir likidite ve **`94.48%` (`9448` bps)** canlı kullanım oranı gözlemlendi; varsayılan `%85.00` politika sınırı aşıldığı için devre kesici canlı olarak tetiklenir.
   - **DeFindex Testnet Keşfi (`https://api.defindex.io/vault/discover?network=testnet`):** Keşfedilen 16 test kasasının `16/16` tanesi `get_assets()` simülasyonunda `HostError: Error(Storage, MissingValue)` verdi (arşivlenmiş/eksik örnekler, `0/16` Resmi USDC eşleşmesi); sistem bu hedefi de fail-closed engeller.
2. **Saf 7 Ondalıklı `bigint` Koruma Motoru (`web/src/lib/sandbox/pool-guard.ts`):**
   - 13 kuralı eşzamanlı değerlendirir: `EMERGENCY_HALT`, `ZERO_SAFE_DEPLOYABLE`, `PROTOCOL_CAP_ZERO`, `RPC_UNAVAILABLE`, `STALE_SNAPSHOT` (>60 sn), `WRONG_NETWORK`, `POOL_NOT_ACTIVE`, `FACTORY_UNVERIFIED`, `ASSET_MISMATCH`, `DECIMALS_MISMATCH`, `UTILIZATION_CIRCUIT_BREAKER`, `INSUFFICIENT_POOL_LIQUIDITY` ve `LIQUIDITY_COVERAGE_BELOW_MIN`.
   - Geçersiz politika girdileri (`parsePolicyInputs`) veya eksik/eski RPC verisi her zaman `BLOCKED — 0.0000000 USDC APPROVED` sonucuna kapanır.
3. **Salt Okunur RPC İnceleyici ve Dürüstlük Sınırı (`web/src/lib/stellar/pool-live.ts`, `web/src/app/api/treasury/pool-live/route.ts`):**
   - Sabit SSRF-güvenli Testnet hedef listesi (`blend-testnet-v2`, `defindex-testnet`), `Cache-Control: no-store`, eşzamanlılık sınırı ve 15 sn sunucu önbelleği uygular.
   - İsteğe bağlı imzasız `submit` simülasyonu (`simulate=1`) asla imzalanmaz veya zincire gönderilmez; reddedilen çağrılar `txHash: null` ile açıkça **`"Rejected during simulation"`** olarak etiketlenir.

### R17 Yeniden Üretim ve Doğrulama Komutları
```powershell
npm --prefix web test
npm --prefix web run lint
npm --prefix web run check:no-mock
npx --prefix web tsc --noEmit
npm --prefix web run build
npm run security:scan
python web/scripts/qa-r17.py
```

## R18 · Birleşik Mission Control Paneli ve Dürüst Mod Mimarisi
R18 sürümü, uygulamadaki 7 rotayı tek bir üst kabuk (`<MissionShell>`) ve merkezi rota kataloğu (`web/src/lib/navigation.ts`) altında birleştirirken, canlı Stellar Testnet RPC denetimi ile yerel simülasyon sınırlarını her ekranda görünür kılar (Testnet-only, **Mainnet NO-GO**, sıfır özel anahtar, sıfır imzalama):

1. **Tek Merkezi Rota Kataloğu ve Dürüst Mod Rozetleri (`web/src/lib/navigation.ts`, `web/src/components/mission-shell.tsx`):**
   - **Canlı Testnet ve Hibrit Operasyonlar (`operations`):** `/panel` (`Live Testnet Read-Only`), `/reconcile` (`Live RPC + Local AI`) ve `/treasury` (`Local Plan + Live Pool RPC`).
   - **İzole Yerel Simülatörler (`simulation`):** `/sandbox` (`Local Simulation`), `/checkout` (`Local Simulation (402)`) ve `/rescue` (`Local Simulation`).
   - **Ana Merkez (`overview`):** `/` (`Testnet Proof + Hub`).
   - Masaüstünde (`> 960px`) tek satırlık gruplanmış üst çubuk, mobilde (`<= 960px` / `375x812`) taşmasız çekmece menü (`#mission-mobile-drawer`, `Escape` ile kapanır) ve her rotada o rotanın gerçek yürütme sınırını gösteren rozet (`[data-testid="shell-trust-badge"]`) sunulur.
2. **Yönetici Ana Sayfası ve Çalışma Alanı Matrisi (`web/src/components/landing-home.tsx`):**
   - `/` üst çubuğu `<MissionShell active="overview" />` ile değiştirildi; hero düğme satırı 3 temel eyleme (`/panel`, `/reconcile`, `/treasury`) sadeleştirildi; doğrulanmış v2 Testnet kanıt sayıları (`1.00 / 0.30 / 0.70 USDC`) korundu.
   - `data-testid="workspace-matrix"` matrisi tüm 6 çalışma alanını canlı/hibrit operasyonlar ve izole yerel simülatörler olarak iki ayrı grupta gösterir; alt bilgi (`<footer>`) 6 rotaya ve GitHub deposuna erişim sağlar.
3. **Baskı ve Gerileme Koruması:**
   - `<MissionShell>` her rotada `<main>` üzerinde semantik `<header>` olarak yer alır ve `@media print` ile gizlenir; `/panel#cfo-receipt` (`data-print-scope="cfo-receipt"`) baskı izolasyonu ile R14–R17 DOM sözleşmeleri (harici CDN yok, `375x812` sıfır yatay taşma) korunur.

### R18 Yeniden Üretim ve Doğrulama Komutları
```powershell
npm --prefix web test
npm --prefix web run lint
npm --prefix web run check:no-mock
npx --prefix web tsc --noEmit
npm --prefix web run build
npm run security:scan
python web/scripts/qa-r18.py
```

## R19 · Basit / İleri Mod, Öğrenme Rehberi (`/learn`) ve Tam `EN / TR` İki Dilli Deneyim
R19 sürümü, ilk kez gelen kullanıcıların 30 saniyede ürünü kavramasını sağlayan **Basit / İleri Mod** geçişini, sade anlatımlı **`/learn` Öğrenme Rehberini** ve 8 rotanın tamamında tutarlı **`EN / TR` iki dilli arayüzü** ekler (Testnet-only, **Mainnet NO-GO**, sıfır özel anahtar, sıfır gerçek para hareketi):

1. **Basit / İleri Mod ve Kalıcı Tercihler (`web/src/lib/i18n.ts`, `web/src/lib/ui-preferences.tsx`, `web/src/components/mission-shell.tsx`):**
   - İlk ziyarette varsayılan olarak **Basit (`basic`) + `EN`** açılır; SSR ve ilk istemci render değerleri sabit tutulduğu için sıfır hidrasyon uyarısı üretir. `?lang=`, `?mode=` parametreleri ve `localStorage` (`float402.lang`, `float402.mode`) yenileme sonrası tercihleri korur.
   - Basit modda `/` ekranı (`BasicHome`), 3 temel koruma adımını (`1.00 → 0.30 / 0.70 USDC` Stellar Testnet kanıtı, PDF/görsel/CSV fatura doğrulama, DeFi öncesi fatura nakdi koruması) ve 7 ondalıklı saf `bigint` stroop hesabıyla çalışan **30 Saniyelik Güvenli Nakit Kontrolü** (`#basic-cash-check`) aracını sunar. Derin çalışma alanlarında üst çubuğun altında sade yönlendirme şeridi (`basic-route-guide`) görünür.
2. **Öğrenme Rehberi (`/learn` — `web/src/app/learn/academy.tsx`):**
   - Float402'nin spekülatif bir `trading` borsası değil, kurumsal hazine ve AI ödeme güvenliği konsolu olduğunu açıkça belirtir; 4 adımlı para güvenliği şeması, 5 kategori filtreli 8 kavramlık sözlük (`learn-glossary`) ve tek tıkla İleri Modda açılan 6 çalışma alanı yol haritası (`learn-advanced-roadmap`) sunar.
3. **Tam `EN / TR` Yerelleştirme ve Korunan Terimler:**
   - 8 rotanın tamamında (`/` Basit & İleri, `/learn`, `/panel`, `/reconcile`, `/treasury`, `/sandbox`, `/checkout`, `/rescue`) tüm metinler doğal Türkçe'ye çevrilir; `Stellar`, `Soroban`, `USDC`, `DeFi`, `AI`, `Testnet`, `Blend`, `DeFindex`, `Float402`, `trading`, `RPC`, `CSV`, `PDF`, `x402`, `HTTP 402`, `MissionVault`, `CFO`, `OCR`, `Qwen` terimleri korunur. İngilizce metinler geriye dönük uyumluluk için korunur ve `1366x900`, `1280x800`, `375x812` ekranlarında sıfır yatay taşma hedeflenir.

### R19 Yeniden Üretim ve Doğrulama Komutları
```powershell
npm --prefix web test
npm --prefix web run lint
npm --prefix web run check:no-mock
npx --prefix web tsc --noEmit
npm --prefix web run build
npm run security:scan
python web/scripts/qa-r19.py
```
