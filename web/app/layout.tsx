import type { Metadata, Viewport } from "next";
import "./design.css";
import "./globals.css";
import "./depth.css";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { Reveal } from "@/components/Reveal";
import { PageFade } from "@/components/PageFade";
import { WalletProvider } from "@/components/Wallet";
import { SITE } from "@/lib/site";

export const metadata: Metadata = {
  title: { default: SITE.title, template: "%s | Ripa" },
  description: SITE.description,
  metadataBase: new URL(SITE.url),
  // the mark for a dark browser bar and the one for a light bar, picked by the browser's own colour scheme
  icons: {
    icon: [
      { url: "/brand/ripa-light.svg", type: "image/svg+xml", media: "(prefers-color-scheme: light)" },
      { url: "/brand/ripa-dark.svg", type: "image/svg+xml", media: "(prefers-color-scheme: dark)" },
      { url: "/brand/ripa-light-32.png", type: "image/png", sizes: "32x32", media: "(prefers-color-scheme: light)" },
      { url: "/brand/ripa-dark-32.png", type: "image/png", sizes: "32x32", media: "(prefers-color-scheme: dark)" },
    ],
    apple: [{ url: "/brand/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: { title: SITE.title, description: SITE.description, siteName: SITE.name, type: "website", images: [{ url: "/brand/og.png", width: 1200, height: 630, alt: "Ripa" }] },
  twitter: { card: "summary_large_image", title: SITE.title, description: SITE.description, images: ["/brand/og.png"] },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0A1118" };

// set before paint, so the chosen theme never flashes the other one. Sections are only held back for their rise (the
// "js" class) when the page is really being shown and the browser can report what scrolls into view.
const PREPAINT = `(function(){var d=document.documentElement;try{var t=localStorage.getItem('ripa-theme');if(t==='light'||t==='dark')d.setAttribute('data-theme',t);}catch(e){}if('IntersectionObserver' in window&&document.visibilityState==='visible'&&!(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches))d.classList.add('js');})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: PREPAINT }} />
        <link rel="preload" href="/fonts/CormorantGaramond.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/SchibstedGrotesk.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <meta name="theme-color" media="(prefers-color-scheme: light)" content="#EEF3F5" />
      </head>
      <body>
        <WalletProvider>
          <Header />
          <main>
            <PageFade>{children}</PageFade>
          </main>
          <Footer />
          <Reveal />
        </WalletProvider>
      </body>
    </html>
  );
}
