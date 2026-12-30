"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import "./classic.css";
import {
  buildYearScopedUrl,
  getBrowserWorkYear,
  pickRegisteredWorkYear,
  setBrowserWorkYear,
  sortWorkPeriods,
  type OnMuhasebeWorkPeriod,
} from "@/lib/onMuhasebe/workYear";
import {
  cacheOnMuhasebeClientContext,
  type OnMuhasebeClientContext,
} from "@/lib/onMuhasebe/client";
import { supabaseClient } from "@/lib/supabaseClient";

type GuardState = "checking" | "allowed" | "error";

type PeriodResponse = {
  setupRequired?: boolean;
  periods?: OnMuhasebeWorkPeriod[];
  message?: string | null;
};

type BootstrapResponse = OnMuhasebeClientContext & {
  allowed: boolean;
  message?: string;
  company?:
    | (OnMuhasebeClientContext["company"] & {
        id?: string;
        company_code?: string | null;
      })
    | null;
  subscription?: {
    planLabel?: string;
    trial_ends_at?: string | null;
    statusLabel?: string;
    monthly_price?: number | null;
    total_price?: number | null;
    currency?: string | null;
    billing_period_months?: number | null;
  };
  periods?: PeriodResponse & {
    canCreatePeriod?: boolean;
  };
};

type CachedBootstrap = {
  expiresAt: number;
  data: BootstrapResponse;
};

const BOOTSTRAP_CACHE_TTL_MS = 2 * 60 * 1000;
const BOOTSTRAP_STALE_CACHE_TTL_MS = 10 * 60 * 1000;
const BOOTSTRAP_CACHE_PREFIX = "onMuhasebeBootstrap";

const classicModuleLinks = [
  { href: "/on-muhasebe/panel", label: "Genel Bakış", permission: "dashboard" },
  { href: "/on-muhasebe/panel/cari", label: "Cari Hesaplar", permission: "cari" },
  { href: "/on-muhasebe/panel/stok", label: "Stok", permission: "stok" },
  { href: "/on-muhasebe/panel/kasa", label: "Kasa", permission: "kasa" },
  { href: "/on-muhasebe/panel/fatura-fis", label: "Fişler", permission: "fatura" },
  { href: "/on-muhasebe/panel/rapor", label: "Raporlar", permission: "rapor" },
] as const;

const pathPermissions = [
  ["/on-muhasebe/panel/cari", "cari"],
  ["/on-muhasebe/panel/stok", "stok"],
  ["/on-muhasebe/panel/kasa", "kasa"],
  ["/on-muhasebe/panel/fatura-fis", "fatura"],
  ["/on-muhasebe/panel/rapor", "rapor"],
  ["/on-muhasebe/panel/yedekleme", "yedekleme"],
  ["/on-muhasebe/panel/personel", "personel"],
] as const;

function bootstrapCacheKey(userId: string) {
  return `${BOOTSTRAP_CACHE_PREFIX}:${userId}`;
}

function writeCachedBootstrap(userId: string, data: BootstrapResponse) {
  if (typeof window === "undefined" || !data.allowed) return;

  const subscriptionEnd = new Date(data.subscription?.trial_ends_at || "").getTime();
  const cacheExpiresAt = Number.isFinite(subscriptionEnd)
    ? Math.min(Date.now() + BOOTSTRAP_CACHE_TTL_MS, subscriptionEnd)
    : Date.now() + BOOTSTRAP_CACHE_TTL_MS;

  window.sessionStorage.setItem(
    bootstrapCacheKey(userId),
    JSON.stringify({
      expiresAt: cacheExpiresAt,
      data,
    } satisfies CachedBootstrap),
  );
}

function readCachedBootstrap(userId: string, allowStale = false) {
  if (typeof window === "undefined") return null;

  try {
    const key = bootstrapCacheKey(userId);
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;

    const cached = JSON.parse(raw) as CachedBootstrap;
    if (!cached?.data) {
      window.sessionStorage.removeItem(key);
      return null;
    }

    const now = Date.now();
    const subscriptionEnd = new Date(
      cached.data.subscription?.trial_ends_at || "",
    ).getTime();
    const subscriptionAlreadyEnded =
      Number.isFinite(subscriptionEnd) && subscriptionEnd <= now;

    if (cached.expiresAt < now) {
      const staleUntil = cached.expiresAt + BOOTSTRAP_STALE_CACHE_TTL_MS;
      if (!allowStale || staleUntil < now || subscriptionAlreadyEnded) {
        window.sessionStorage.removeItem(key);
        return null;
      }
    }

    return cached.data;
  } catch {
    window.sessionStorage.removeItem(bootstrapCacheKey(userId));
    return null;
  }
}

function clearOnMuhasebeSessionCache() {
  if (typeof window === "undefined") return;

  for (let index = window.sessionStorage.length - 1; index >= 0; index -= 1) {
    const key = window.sessionStorage.key(index);
    if (
      key?.startsWith(BOOTSTRAP_CACHE_PREFIX) ||
      key?.startsWith("onMuhasebeClientContext") ||
      key?.startsWith("onMuhasebeDashboard")
    ) {
      window.sessionStorage.removeItem(key);
    }
  }
}

function paymentCodeFromCompany(company?: BootstrapResponse["company"] | null) {
  return company?.company_code || (company?.id ? company.id.slice(0, 8).toUpperCase() : "");
}

export default function OnMuhasebePanelLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [state, setState] = useState<GuardState>("checking");
  const [message, setMessage] = useState("");
  const [visibleModules, setVisibleModules] = useState<string[]>([]);
  const [isOwner, setIsOwner] = useState(false);

  useEffect(() => {
    let isMounted = true;

    function allowWithPeriods(result: BootstrapResponse) {
      if (!result.allowed) {
        clearOnMuhasebeSessionCache();
        const searchParams = new URLSearchParams();
        const subscription = result.subscription;

        if (subscription?.planLabel) searchParams.set("paket", subscription.planLabel);
        if (subscription?.trial_ends_at) searchParams.set("bitis", subscription.trial_ends_at);
        if (subscription?.statusLabel) searchParams.set("durum", subscription.statusLabel);
        if (subscription?.monthly_price != null) searchParams.set("aylik", String(subscription.monthly_price));
        if (subscription?.total_price != null) searchParams.set("toplam", String(subscription.total_price));
        if (subscription?.currency) searchParams.set("para", subscription.currency);
        if (subscription?.billing_period_months != null) searchParams.set("ay", String(subscription.billing_period_months));
        if (result.role) searchParams.set("rol", result.role);
        const paymentCode = paymentCodeFromCompany(result.company);
        if (paymentCode) searchParams.set("kod", paymentCode);

        window.location.replace(
          `/on-muhasebe/deneme-bitti?${searchParams.toString()}`,
        );
        return;
      }

      const requiredPermission = pathPermissions.find(([path]) =>
        pathname.startsWith(path),
      )?.[1];

      if (requiredPermission && !result.permissions?.[requiredPermission]) {
        window.location.replace("/on-muhasebe/panel/yetkisiz");
        return;
      }

      const registeredPeriods = result.periods?.setupRequired
        ? []
        : sortWorkPeriods(result.periods?.periods || []);
      const selectedWorkYear =
        registeredPeriods.length > 0
          ? pickRegisteredWorkYear(registeredPeriods, getBrowserWorkYear())
          : new Date().getFullYear();

      if (!selectedWorkYear) {
        throw new Error("Geçerli çalışma dönemi bulunamadı.");
      }

      setBrowserWorkYear(selectedWorkYear);
      cacheOnMuhasebeClientContext({ ...result, workYear: selectedWorkYear });

      if (!isMounted) return;

      setVisibleModules(
        classicModuleLinks
          .filter((item) => result.permissions?.[item.permission])
          .map((item) => item.permission),
      );
      setIsOwner(result.isOwner);
      setState("allowed");
    }

    async function checkAccess() {
      setMessage("");
      let allowedFromCache = false;

      try {
        const {
          data: { session },
          error: sessionError,
        } = await supabaseClient.auth.getSession();

        if (sessionError || !session) {
          window.location.replace("/on-muhasebe/giris");
          return;
        }

        const cachedBootstrap = readCachedBootstrap(session.user.id, true);

        if (cachedBootstrap) {
          allowedFromCache = true;
          allowWithPeriods(cachedBootstrap);
        } else {
          setState("checking");
        }

        const response = await fetch(
          buildYearScopedUrl("/api/on-muhasebe/bootstrap", getBrowserWorkYear()),
          {
            headers: {
              Authorization: `Bearer ${session.access_token}`,
            },
            cache: "no-store",
          },
        );
        const result = (await response.json().catch(() => null)) as BootstrapResponse | null;

        if (!response.ok || !result) {
          throw new Error(result?.message || "Panel bilgileri alınamadı.");
        }

        if (!isMounted) return;

        writeCachedBootstrap(session.user.id, result);
        allowWithPeriods(result);
      } catch (error) {
        if (!isMounted) return;
        if (allowedFromCache) return;

        setMessage(
          error instanceof Error
            ? error.message
            : "Panel erişimi kontrol edilirken hata oluştu.",
        );
        setState("error");
      }
    }

    checkAccess();

    return () => {
      isMounted = false;
    };
  }, [pathname]);

  if (state === "allowed") {
    return (
      <div className="onm-classic">
        <nav aria-label="Ön muhasebe bölümleri" className="onm-module-nav">
          <div className="onm-module-nav-inner">
            {classicModuleLinks
              .filter((item) => visibleModules.includes(item.permission))
              .map((item) => {
                const active =
                  pathname === item.href ||
                  (item.href !== "/on-muhasebe/panel" && pathname.startsWith(item.href + "/"));
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={active ? "onm-module-link onm-module-link-active" : "onm-module-link"}
                  >
                    {item.label}
                  </Link>
                );
              })}
            {isOwner ? (
              <>
                <Link href="/on-muhasebe/panel/personel"
                  aria-current={pathname.startsWith("/on-muhasebe/panel/personel") ? "page" : undefined}
                  className={pathname.startsWith("/on-muhasebe/panel/personel") ? "onm-module-link onm-module-link-active" : "onm-module-link"}
                >Personel</Link>
                <Link href="/on-muhasebe/panel/yedekleme"
                  aria-current={pathname.startsWith("/on-muhasebe/panel/yedekleme") ? "page" : undefined}
                  className={pathname.startsWith("/on-muhasebe/panel/yedekleme") ? "onm-module-link onm-module-link-active" : "onm-module-link"}
                >Yedekleme</Link>
              <Link
                href="/on-muhasebe/panel/ayarlar"
                aria-current={pathname.startsWith("/on-muhasebe/panel/ayarlar") ? "page" : undefined}
                className={pathname.startsWith("/on-muhasebe/panel/ayarlar") ? "onm-module-link onm-module-link-active" : "onm-module-link"}
              >
                Ayarlar
              </Link>
              </>
            ) : null}
          </div>
        </nav>
        {children}
      </div>
    );
  }

  if (state === "error") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f3f6fb] px-5 text-slate-950">
        <div className="max-w-md rounded-[2rem] bg-white p-8 text-center shadow-xl shadow-slate-200">
          <p className="text-lg font-black text-red-600">
            Panel erişimi kontrol edilemedi
          </p>
          <p className="mt-3 text-sm font-bold leading-6 text-slate-500">
            {message}
          </p>
          <button
            type="button"
            onClick={() => window.location.replace("/on-muhasebe/giris")}
            className="mt-6 inline-flex min-h-12 items-center justify-center rounded-full bg-slate-950 px-6 text-sm font-black text-white"
          >
            Giriş Ekranına Dön
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f3f6fb] px-5 text-slate-950">
      <div className="rounded-[2rem] bg-white p-8 text-center shadow-xl shadow-slate-200">
        <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-slate-100 border-t-indigo-600" />
        <p className="mt-5 text-sm font-black text-slate-600">
          Panel hazırlanıyor...
        </p>
      </div>
    </main>
  );
}
