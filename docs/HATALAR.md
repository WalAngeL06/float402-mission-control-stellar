# Şef hata defteri — Float402

1. 2026-12-30 · Codex · R8.1 ilk düzeltmede teklif oturumunu güncellerken eski sekmenin bakiyesini korudum. Limit denemesi ödeme yapabildi. Teklifle birlikte aynı oturumun durumunu taşı ve olumsuz denemede ödemeyi sunucuda da engelle. İki sekmeli sıfırlamayı sınamaya ekledim.
2. 2026-12-30 · Codex · Yedek kanıtı eşlerken istek ve önbellek sayaçlarını da sabit saydım. Geçerli ağ kesintisi yanıtı doğrulama hatasına dönüştü. Değişken istek alanlarını tür denetiminden geçir, sabit kanıtla ayrı karşılaştır. İlk ve önbellekten gelen yedek API yanıtını birlikte sına.
3. 2026-12-30 · Codex · İlk ret denemesinde yanlış türde gelen işareti yok saydım. Ödeme yoluna geçebiliyordu. İsteği işleme almadan biçimi doğrula. Beş bozuk girdi için sıfır harcama testi eklendi.
4. 2026-12-31 · Codex · İlk yerel hazine hesabında peşin ücret yalnızca getiriden düşüyordu. Yatırım sınırı fazla çıkabiliyordu. Peşin ücreti yatırımdan önce ayır ve tampon sınırını test et.
5. 2026-12-31 · Codex · Ödeme incelemesinde başka satırda kullanılan işlem kimliksiz faturaya yeniden aday görünüyordu. Aynı grupta kullanılan işlemleri adaylardan çıkardım. Birim ve tarayıcı testleri eklendi.
6. 2026-12-31 · Codex · R14 tutar ayrıştırması gruplu sayıda parça veya ara toplam seçebiliyor, CSV para birimi atlanabiliyordu. Tam ifadeyi, USDC sütununu ve belirsiz tutarları test et.
7. 2026-12-31 · Codex · OCR yüklemesi eksik dil dosyasında bekleyebiliyor, metin başlıklı tarama atlanıyor, hatalı dosyada taslak siliniyordu. Hata ve süre sınırı, karma belge ve taslak koruma testi eklendi.
8. 2026-12-31 · Codex · Canlı inceleme taslağında satır değişiminde geç yanıt riski ve kısmi kayıt uyarısı eksikliği bulundu. Görüntü değişmeden eski sorguyu iptal et, atlanan kayıtları raporda da göster.
