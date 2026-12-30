/**
 * Fiş PDF'si için cari bakiyesini işlem tarihinin gün sonu itibarıyla hesaplar.
 * Aynı gün fişten önce kaydedilmiş tahsilatlar, "eski bakiye"den ikinci kez düşülmez.
 * Tutarlar kuruş üzerinden toplanır; sadece aktif cari hareketleri çağıran tarafta seçilir.
 */
export type PdfCariHareket = {
  hareket_tarihi: string;
  hareket_turu: string;
  aciklama: string | null;
  borc_tutar: number | null;
  alacak_tutar: number | null;
};

export type PdfKasaHareket = {
  hareket_turu: "tahsilat" | "odeme";
  tutar: number;
};

export type PdfFisBilgisi = {
  fis_no: string;
  fis_turu: "satis" | "alis";
  fis_tarihi: string;
  genel_toplam: number;
  durum: "aktif" | "iptal";
};

export type PdfBakiyeOzeti = {
  tarih: string;
  oncekiBakiye: number;
  fisEtkisi: number;
  digerIslemler: number;
  tahsilat: number;
  odeme: number;
  kalanBakiye: number;
  durum: "aktif" | "iptal";
};

function kurusaCevir(value: number | null | undefined) {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number)) throw new Error("Muhasebe hareketinde geçersiz tutar bulundu.");
  return Math.round(number * 100);
}

function tl(kurus: number) {
  return kurus / 100;
}

export function pdfBakiyeOzetiniHesapla(
  fis: PdfFisBilgisi,
  acilisBakiyesi: number,
  acilisBakiyeTipi: string,
  hareketler: PdfCariHareket[],
  kasaHareketleri: PdfKasaHareket[] = [],
): PdfBakiyeOzeti {
  const acilis = acilisBakiyeTipi === "borclu"
    ? kurusaCevir(acilisBakiyesi)
    : acilisBakiyeTipi === "alacakli"
      ? -kurusaCevir(acilisBakiyesi)
      : 0;

  let gunBasi = acilis;
  let gunNet = 0;
  let tahsilat = 0;
  let odeme = 0;
  let fisHareketiSayisi = 0;
  let fisHareketiNet = 0;

  for (const hareket of hareketler) {
    if (hareket.hareket_tarihi > fis.fis_tarihi) continue;

    const net = kurusaCevir(hareket.borc_tutar) - kurusaCevir(hareket.alacak_tutar);

    if (hareket.hareket_tarihi < fis.fis_tarihi) {
      gunBasi += net;
      continue;
    }

    gunNet += net;

    if (hareket.hareket_turu === "tahsilat") {
      // Tahsilat cari borcunu azaltır. Normal işaretin dışında bir hareket varsa
      // borcu olduğundan az göstermemek için yanlış sınıflandırmayız.
      if (net < 0) tahsilat += -net;
    } else if (hareket.hareket_turu === "odeme") {
      if (net > 0) odeme += net;
    }

    if (
      hareket.hareket_turu === fis.fis_turu &&
      String(hareket.aciklama || "").trim() === fis.fis_no
    ) {
      fisHareketiSayisi += 1;
      fisHareketiNet += net;
    }
  }

  // Tahsilat kasa modülünden kaydedilir. Cari hareketindeki "hareket_turu"
  // sürüme göre farklı kalabildiğinden, PDF'nin tahsilat satırını doğrudan
  // tamamlanan kasa hareketleriyle doldururuz. Gün sonu bakiye ise yalnızca
  // cari hareketlerinin netinden hesaplanır: tahsilat iki kez düşülmez.
  // Kasa kaydı yoksa eski cari hareket sınıflandırması korunur.
  if (kasaHareketleri.length > 0) {
    tahsilat = 0;
    odeme = 0;
    for (const hareket of kasaHareketleri) {
      const tutar = kurusaCevir(hareket.tutar);
      if (tutar < 0) throw new Error("Kasa hareketinde negatif tutar bulundu.");
      if (hareket.hareket_turu === "tahsilat") tahsilat += tutar;
      if (hareket.hareket_turu === "odeme") odeme += tutar;
    }
  }

  const beklenenFisEtkisi = fis.fis_turu === "satis"
    ? kurusaCevir(fis.genel_toplam)
    : -kurusaCevir(fis.genel_toplam);

  // Eski/iptal fişlerin aynı gün diğer işlemleri etkilemeden çıktısı alınabilir.
  // Aktif fişin cari kaydı eşleşmiyorsa borç göstermek yerine durumu açıklayan hata ver.
  if (fis.durum === "aktif" && (fisHareketiSayisi !== 1 || fisHareketiNet !== beklenenFisEtkisi)) {
    throw new Error(
      "Fiş ile cari hareketleri eşleşmiyor. Yanlış bakiye içeren PDF oluşturulmadı; cari kayıtlarını kontrol edin.",
    );
  }

  const fisEtkisi = fis.durum === "aktif" ? beklenenFisEtkisi : 0;
  const digerIslemler = gunNet - fisEtkisi + tahsilat - odeme;
  const kalanBakiye = gunBasi + fisEtkisi + digerIslemler - tahsilat + odeme;

  return {
    tarih: fis.fis_tarihi,
    oncekiBakiye: tl(gunBasi),
    fisEtkisi: tl(fisEtkisi),
    digerIslemler: tl(digerIslemler),
    tahsilat: tl(tahsilat),
    odeme: tl(odeme),
    kalanBakiye: tl(kalanBakiye),
    durum: fis.durum,
  };
}
