import { NextResponse } from "next/server";
import { getOnMuhasebeContext, isOnMuhasebeAccessError } from "@/lib/onMuhasebe/auth";
import {
  pdfBakiyeOzetiniHesapla,
  type PdfCariHareket,
  type PdfFisBilgisi,
  type PdfKasaHareket,
} from "@/lib/onMuhasebe/fisPdfBakiye";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type FisRow = PdfFisBilgisi & { id: string; cari_id: string };
type CariRow = {
  acilis_bakiyesi: number | null;
  acilis_bakiye_tipi: string | null;
};

export async function GET(request: Request) {
  try {
    const context = await getOnMuhasebeContext(request);
    if (!context.permissions.fatura) {
      return NextResponse.json({ message: "Fiş PDF görüntüleme yetkiniz yok." }, { status: 403 });
    }

    const fisId = new URL(request.url).searchParams.get("fisId")?.trim() || "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(fisId)) {
      return NextResponse.json({ message: "Geçerli bir fiş seçin." }, { status: 400 });
    }

    // Fiş ve cari yalnızca oturumun bağlı olduğu işletmeden okunur.
    const { data: fis, error: fisError } = await supabaseAdmin
      .from("fatura_fisleri")
      .select("id, cari_id, fis_no, fis_turu, fis_tarihi, genel_toplam, durum")
      .eq("company_id", context.company.id)
      .eq("id", fisId)
      .maybeSingle<FisRow>();

    if (fisError) throw fisError;
    if (!fis) {
      return NextResponse.json({ message: "Fiş bulunamadı." }, { status: 404 });
    }

    const { data: cari, error: cariError } = await supabaseAdmin
      .from("cari_hesaplar")
      .select("acilis_bakiyesi, acilis_bakiye_tipi")
      .eq("company_id", context.company.id)
      .eq("id", fis.cari_id)
      .maybeSingle<CariRow>();

    if (cariError) throw cariError;
    if (!cari) {
      return NextResponse.json({ message: "Fişe ait cari hesap bulunamadı." }, { status: 404 });
    }

    const hareketler: PdfCariHareket[] = [];
    const sayfaBoyutu = 1000;

    // Supabase'in varsayılan 1000 kayıt sınırı nedeniyle tamamı sayfalanır.
    // Hatalı eksik toplam göstermemek için güvenlik sınırında açık hata üretilir.
    for (let offset = 0; offset < 100_000; offset += sayfaBoyutu) {
      const { data, error } = await supabaseAdmin
        .from("cari_hareketleri")
        .select("hareket_tarihi, hareket_turu, aciklama, borc_tutar, alacak_tutar")
        .eq("company_id", context.company.id)
        .eq("cari_id", fis.cari_id)
        .eq("durum", "aktif")
        .lte("hareket_tarihi", fis.fis_tarihi)
        .order("hareket_tarihi", { ascending: true })
        .order("id", { ascending: true })
        .range(offset, offset + sayfaBoyutu - 1);

      if (error) throw error;
      const sayfa = (data || []) as PdfCariHareket[];
      hareketler.push(...sayfa);
      if (sayfa.length < sayfaBoyutu) break;
      if (offset + sayfaBoyutu >= 100_000) {
        return NextResponse.json(
          { message: "Cari hareket sayısı çok fazla. Eksik bakiye göstermemek için PDF oluşturulmadı." },
          { status: 422 },
        );
      }
    }

    // Tahsilat/ödeme ayrı kasa modülünden kaydedilir. PDF'de bu satırları
    // cari hareket türüne göre tahmin etmek yerine doğrudan kasa kayıtlarından al.
    const kasaHareketleri: PdfKasaHareket[] = [];
    for (let offset = 0; offset < 100_000; offset += sayfaBoyutu) {
      const { data, error } = await supabaseAdmin
        .from("kasa_hareketleri")
        .select("hareket_turu, tutar")
        .eq("company_id", context.company.id)
        .eq("cari_id", fis.cari_id)
        .eq("durum", "tamamlandi")
        .eq("islem_tarihi", fis.fis_tarihi)
        .in("hareket_turu", ["tahsilat", "odeme"])
        .order("id", { ascending: true })
        .range(offset, offset + sayfaBoyutu - 1);

      if (error) throw error;
      const sayfa = (data || []) as PdfKasaHareket[];
      kasaHareketleri.push(...sayfa);
      if (sayfa.length < sayfaBoyutu) break;
      if (offset + sayfaBoyutu >= 100_000) {
        return NextResponse.json(
          { message: "Kasa hareket sayısı çok fazla. Eksik tahsilat göstermek yerine PDF oluşturulmadı." },
          { status: 422 },
        );
      }
    }

    const ozet = pdfBakiyeOzetiniHesapla(
      fis,
      Number(cari.acilis_bakiyesi ?? 0),
      cari.acilis_bakiye_tipi || "borc_yok",
      hareketler,
      kasaHareketleri,
    );

    return NextResponse.json(
      { ozet },
      { headers: { "Cache-Control": "private, no-store, max-age=0" } },
    );
  } catch (error) {
    if (isOnMuhasebeAccessError(error)) {
      return NextResponse.json({ message: error.message }, { status: error.status });
    }

    if (error instanceof Error && /oturum|giriş/i.test(error.message)) {
      return NextResponse.json({ message: error.message }, { status: 401 });
    }

    if (error instanceof Error && error.message.startsWith("Fiş ile cari hareketleri eşleşmiyor.")) {
      return NextResponse.json({ message: error.message }, { status: 422 });
    }

    console.error("Fiş PDF bakiye özeti hesaplanamadı:", error);
    return NextResponse.json(
      { message: "Fişin gün sonu cari bakiyesi alınamadı. Lütfen tekrar deneyin." },
      { status: 500 },
    );
  }
}
