import type { Metadata, Viewport } from "next";
import { Be_Vietnam_Pro, Playfair_Display } from "next/font/google";
import { headers } from "next/headers";

import { AppShell } from "@/components/layout/AppShell";
import {
  extractBrandName,
  fetchPublicSeo,
  resolveCanonicalOrigin,
  resolveMetadataBase,
  splitSeoKeywords,
} from "@/lib/seo";
import { fetchServerSiteRuntime } from "@/lib/site-config-server";
import {
  buildCustomSurfaceCssVars,
  buildInitialThemeCssVars,
  CUSTOM_SURFACE_VAR_KEYS,
  resolveThemeBrandColors,
} from "@/lib/studio-types";
import "./globals.css";

const beVietnam = Be_Vietnam_Pro({
  variable: "--font-be-vietnam",
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700", "800"],
  display: "swap",
});

const playfair = Playfair_Display({
  variable: "--font-editorial",
  subsets: ["latin", "vietnamese"],
  weight: ["700", "800"],
  display: "swap",
  preload: false,
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: "#06070b",
};

export async function generateMetadata(): Promise<Metadata> {
  const seo = await fetchPublicSeo();
  const ogImage = seo.defaultOgImage.trim();
  const keywords = splitSeoKeywords(seo.keywords);

  return {
    metadataBase: resolveMetadataBase(seo.canonicalBaseUrl),
    title: {
      default: seo.defaultTitle,
      template: seo.titleTemplate,
    },
    description: seo.defaultDescription,
    ...(keywords.length > 0 ? { keywords } : {}),
    ...(seo.googleSiteVerification
      ? { verification: { google: seo.googleSiteVerification } }
      : {}),
    manifest: "/manifest.webmanifest",
    openGraph: {
      title: seo.defaultTitle,
      description: seo.defaultDescription,
      type: "website",
      ...(ogImage ? { images: [ogImage] } : {}),
    },
  };
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Chi tai cau hinh runtime va SEO dung chung cho toan site, tranh goi du categories/countries tren moi route.
  const [hdrs, initialRuntime, publicSeo] = await Promise.all([
    headers(),
    fetchServerSiteRuntime(),
    fetchPublicSeo(),
  ]);
  const siteOrigin = resolveCanonicalOrigin(publicSeo.canonicalBaseUrl);
  const siteBrandName = extractBrandName(publicSeo);
  const websiteJsonLd = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: siteBrandName,
    url: siteOrigin,
    potentialAction: {
      "@type": "SearchAction",
      target: `${siteOrigin}/tim-kiem?keyword={search_term_string}`,
      "query-input": "required name=search_term_string",
    },
  };

  const isAdminRoute = hdrs.get("x-rp-admin-route") === "1";
  const isBlockedRoute = hdrs.get("x-rp-blocked-route") === "1";
  const guardEnvEnabled =
    process.env.NEXT_PUBLIC_DISABLE_ANTI_DEVTOOLS !== "true";
  const rtRecord = initialRuntime as unknown as Record<string, unknown>;
  const siteRecord = initialRuntime.site as unknown as Record<string, unknown>;
  const runtimeKillSwitchedOff =
    rtRecord.antiDevToolsEnabled === false || siteRecord.antiDevToolsEnabled === false;
  const shouldInjectHeadGuard =
    guardEnvEnabled && !isAdminRoute && !isBlockedRoute && !runtimeKillSwitchedOff;

  const isMidnightSkin = initialRuntime.studio.theme.uiSkinMode === "midnight_slate";
  const isLightDefault = initialRuntime.studio.theme.defaultTheme === "light";
  const initialHasSiteBg =
    !isAdminRoute &&
    Boolean(
      initialRuntime.studio.theme.siteBackgroundEnabled &&
        initialRuntime.studio.theme.siteBackgroundUrl?.trim(),
    );
  const initialThemeStyle = buildInitialThemeCssVars(
    initialRuntime.studio.theme,
    initialHasSiteBg,
    initialRuntime.site.brandColor,
  ) as React.CSSProperties;
  const { darkBrand: initDarkBrand, lightBrand: initLightBrand } = resolveThemeBrandColors(
    initialRuntime.studio.theme,
    initialRuntime.site.brandColor,
  );
  const initCustomVars = buildCustomSurfaceCssVars(
    initialRuntime.studio.theme,
    initialHasSiteBg,
  );
  const initialHtmlClass = [
    beVietnam.variable,
    playfair.variable,
    isMidnightSkin ? "skin-midnight-slate" : "",
    isLightDefault ? "light" : "",
    initialHasSiteBg ? "site-has-bg" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const initThemeBootPayload = JSON.stringify({
    defLight: isLightDefault,
    darkBrand: initDarkBrand,
    lightBrand: initLightBrand,
    customVars: initCustomVars,
    customKeys: CUSTOM_SURFACE_VAR_KEYS,
    allowVip: !isAdminRoute,
  }).replace(/</g, "\\u003c");
  const initThemeBootScript = `try{var d=document.documentElement,c=${initThemeBootPayload},t=localStorage.getItem("rapphim.theme"),p=null;if(t!==null){try{p=JSON.parse(t)}catch(e){p=t}}var l=p==="light"?true:p==="dark"?false:c.defLight;d.classList.toggle("light",l);if(l!==c.defLight){var b=l?c.lightBrand:c.darkBrand;d.style.setProperty("--brand",b);d.style.setProperty("--chip-active",b);if(l){for(var i=0;i<c.customKeys.length;i++)d.style.removeProperty(c.customKeys[i])}else{for(var k in c.customVars)if(Object.prototype.hasOwnProperty.call(c.customVars,k))d.style.setProperty(k,c.customVars[k])}}if(c.allowVip&&location.pathname!=="/login"){var v=localStorage.getItem("rapphim.vipTheme");if(v==="1"||v==="true")d.classList.add("vip-theme")}}catch(e){}`;

  return (
    <html
      lang="vi"
      className={initialHtmlClass}
      data-font={initialRuntime.studio.theme.fontPreset}
      style={initialThemeStyle}
      suppressHydrationWarning
    >
      <head>
        {/* Ap theme sang/toi, bien mau va vien VIP truoc khung hinh dau tien de khong bi FOUC. */}
        <script
          dangerouslySetInnerHTML={{
            __html: initThemeBootScript,
          }}
        />
        {shouldInjectHeadGuard && (
          <>
            <script
              dangerouslySetInnerHTML={{
                __html: `window.__RP_GUARD_CFG__=Object.assign({enabled:true,pingUrl:"/api/telemetry/ping",blockedPath:"/blocked",alertGif:"/assets/alert.gif",muteConsole:true},window.__RP_GUARD_CFG__||{});`,
              }}
            />
            <script src="/assets/rp-guard.js" defer />
          </>
        )}
      </head>
      <body className="font-sans bg-canvas text-fg selection:bg-brand selection:text-brand-fg">
        {shouldInjectHeadGuard && (
          <noscript>
            <div
              role="alert"
              style={{
                position: "fixed",
                inset: 0,
                zIndex: 2147483647,
                display: "grid",
                placeItems: "center",
                padding: "24px",
                background: "#09090b",
                color: "#fafafa",
                textAlign: "center",
                fontFamily: "system-ui, -apple-system, sans-serif",
              }}
            >
              <div style={{ maxWidth: "420px" }}>
                <p style={{ fontSize: "20px", fontWeight: 700, marginBottom: "8px" }}>
                  Vui lòng bật JavaScript để tiếp tục xem phim
                </p>
                <p style={{ fontSize: "14px", opacity: 0.8, lineHeight: 1.6 }}>
                  Trình duyệt của bạn đang tắt JavaScript. Hãy bật lại JavaScript rồi tải lại trang để sử dụng đầy đủ tính năng của VuaPhim.
                </p>
              </div>
            </div>
          </noscript>
        )}
        <AppShell initialRuntime={initialRuntime}>
          {children}
        </AppShell>
        {!isAdminRoute && !isBlockedRoute && (
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{
              __html: JSON.stringify(websiteJsonLd).replace(/</g, "\\u003c"),
            }}
          />
        )}
      </body>
    </html>
  );
}
