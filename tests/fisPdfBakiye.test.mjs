import test from "node:test";
import assert from "node:assert/strict";
import { pdfBakiyeOzetiniHesapla } from "../lib/onMuhasebe/fisPdfBakiye.ts";

const tarih = "2026-12-30";
const satis = {
  fis_no: "SAT-001",
  fis_turu: "satis",
  fis_tarihi: tarih,
  genel_toplam: 3000,
  durum: "aktif",
};

function hareket(hareket_tarihi, hareket_turu, borc_tutar, alacak_tutar, aciklama = "") {
  return { hareket_tarihi, hareket_turu, borc_tutar, alacak_tutar, aciklama };
}

test("önceki bakiye + satış - aynı gün tahsilat = kalan", () => {
  const rows = [
    hareket("2026-12-29", "satis", 2000, 0, "önceki satış"),
    hareket(tarih, "satis", 3000, 0, "SAT-001"),
    hareket(tarih, "tahsilat", 0, 1000, "kasa"),
  ];
  const ozet = pdfBakiyeOzetiniHesapla(satis, 0, "borc_yok", rows);
  assert.equal(ozet.oncekiBakiye, 2000);
  assert.equal(ozet.fisEtkisi, 3000);
  assert.equal(ozet.tahsilat, 1000);
  assert.equal(ozet.digerIslemler, 0);
  assert.equal(ozet.kalanBakiye, 4000);
});

test("tahsilat fişten önce kaydedilmişse ikinci kez düşülmez", () => {
  const rows = [
    hareket("2026-12-29", "satis", 2000, 0),
    hareket(tarih, "tahsilat", 0, 1000),
    hareket(tarih, "satis", 3000, 0, "SAT-001"),
  ];
  const ozet = pdfBakiyeOzetiniHesapla(satis, 0, "borc_yok", rows);
  assert.equal(ozet.oncekiBakiye, 2000);
  assert.equal(ozet.kalanBakiye, 4000);
});

test("aynı gün birden fazla satış olursa diğer satış ayrı gösterilir", () => {
  const rows = [
    hareket(tarih, "satis", 3000, 0, "SAT-001"),
    hareket(tarih, "satis", 700, 0, "SAT-002"),
    hareket(tarih, "tahsilat", 0, 1000),
  ];
  const ozet = pdfBakiyeOzetiniHesapla(satis, 2000, "borclu", rows);
  assert.equal(ozet.digerIslemler, 700);
  assert.equal(ozet.tahsilat, 1000);
  assert.equal(ozet.kalanBakiye, 4700);
});

test("fiş tarihinden sonraki tahsilat eski fişin gün sonunu değiştirmez", () => {
  const rows = [
    hareket(tarih, "satis", 3000, 0, "SAT-001"),
    hareket("2026-12-31", "tahsilat", 0, 1000),
  ];
  const ozet = pdfBakiyeOzetiniHesapla(satis, 2000, "borclu", rows);
  assert.equal(ozet.tahsilat, 0);
  assert.equal(ozet.kalanBakiye, 5000);
});

test("alacaklı eski bakiye eksi işaretli kalır", () => {
  const rows = [
    hareket(tarih, "satis", 3000, 0, "SAT-001"),
    hareket(tarih, "tahsilat", 0, 1000),
  ];
  const ozet = pdfBakiyeOzetiniHesapla(satis, 500, "alacakli", rows);
  assert.equal(ozet.oncekiBakiye, -500);
  assert.equal(ozet.kalanBakiye, 1500);
});

test("iptal edilmiş fiş cariye tekrar borç yazmaz", () => {
  const ozet = pdfBakiyeOzetiniHesapla(
    { ...satis, durum: "iptal" },
    2000,
    "borclu",
    [hareket(tarih, "tahsilat", 0, 500)],
  );
  assert.equal(ozet.fisEtkisi, 0);
  assert.equal(ozet.kalanBakiye, 1500);
});

test("alış ve aynı gün ödeme, tedarikçinin borcunu doğru hesaplar", () => {
  const fis = { ...satis, fis_turu: "alis", fis_no: "ALI-001", genel_toplam: 500 };
  const rows = [
    hareket(tarih, "alis", 0, 500, "ALI-001"),
    hareket(tarih, "odeme", 200, 0),
  ];
  const ozet = pdfBakiyeOzetiniHesapla(fis, 1000, "alacakli", rows);
  assert.equal(ozet.fisEtkisi, -500);
  assert.equal(ozet.odeme, 200);
  assert.equal(ozet.kalanBakiye, -1300);
});

test("fiş hareketi bulunmazsa yanıltıcı bakiye yazılmaz", () => {
  assert.throws(
    () => pdfBakiyeOzetiniHesapla(satis, 100, "borclu", []),
    /eşleşmiyor/,
  );
});

test("kuruş hesaplarında ondalık hatası oluşmaz", () => {
  const fis = { ...satis, genel_toplam: 0.3 };
  const rows = [
    hareket(tarih, "satis", 0.3, 0, "SAT-001"),
    hareket(tarih, "tahsilat", 0, 0.1),
    hareket(tarih, "tahsilat", 0, 0.2),
  ];
  const ozet = pdfBakiyeOzetiniHesapla(fis, 0, "borc_yok", rows);
  assert.equal(ozet.tahsilat, 0.3);
  assert.equal(ozet.kalanBakiye, 0);
});

test("kasadan alınan para cari hareket türü farklı olsa da PDF tahsilatında görünür", () => {
  const rows = [
    hareket("2026-12-29", "satis", 2000, 0),
    hareket(tarih, "satis", 3000, 0, "SAT-001"),
    hareket(tarih, "kasa_tahsilat", 0, 1000),
  ];
  const kasa = [{ hareket_turu: "tahsilat", tutar: 1000 }];
  const ozet = pdfBakiyeOzetiniHesapla(satis, 0, "borc_yok", rows, kasa);
  assert.equal(ozet.oncekiBakiye, 2000);
  assert.equal(ozet.tahsilat, 1000);
  assert.equal(ozet.digerIslemler, 0);
  assert.equal(ozet.kalanBakiye, 4000);
});

test("kasadan alınan tahsilat cari hareketine de işlendiyse iki kez düşmez", () => {
  const rows = [
    hareket(tarih, "satis", 3000, 0, "SAT-001"),
    hareket(tarih, "tahsilat", 0, 600),
    hareket(tarih, "tahsilat", 0, 400),
  ];
  const kasa = [
    { hareket_turu: "tahsilat", tutar: 600 },
    { hareket_turu: "tahsilat", tutar: 400 },
  ];
  const ozet = pdfBakiyeOzetiniHesapla(satis, 2000, "borclu", rows, kasa);
  assert.equal(ozet.tahsilat, 1000);
  assert.equal(ozet.kalanBakiye, 4000);
  assert.equal(ozet.digerIslemler, 0);
});

test("kasadan yapılan ödeme PDF'de ödeme satırına düşer", () => {
  const fis = { ...satis, fis_turu: "alis", fis_no: "ALI-001", genel_toplam: 500 };
  const rows = [
    hareket(tarih, "alis", 0, 500, "ALI-001"),
    hareket(tarih, "kasa_odeme", 200, 0),
  ];
  const kasa = [{ hareket_turu: "odeme", tutar: 200 }];
  const ozet = pdfBakiyeOzetiniHesapla(fis, 1000, "alacakli", rows, kasa);
  assert.equal(ozet.odeme, 200);
  assert.equal(ozet.digerIslemler, 0);
  assert.equal(ozet.kalanBakiye, -1300);
});
