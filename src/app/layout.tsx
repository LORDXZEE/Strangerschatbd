import type { Metadata, Viewport } from "next";
import Script from "next/script";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";

export const metadata: Metadata = {
  title: "Strangers.chat",
  description:
    "A zero-signup, one-on-one anonymous chat with a stranger. No account, no history left behind, safety masking built in.",
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0a0b0d" },
    { media: "(prefers-color-scheme: light)", color: "#fafafb" },
  ],
};

/** Server-side theme bootstrap: applies the stored choice before paint. */
const themeBoot = `(function(){try{var t=localStorage.getItem("sc_theme");if(t==="light"){document.documentElement.setAttribute("data-theme","light")}}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <Script id="sc-theme-boot" strategy="beforeInteractive">
          {themeBoot}
        </Script>
        {/* Ambient liquid light: monochrome fields drifting behind every
            frosted surface. Purely decorative, zero scripting. */}
        <div className="liquid" aria-hidden="true">
          <span className="orb orb-1" />
          <span className="orb orb-2" />
          <span className="orb orb-3" />
        </div>
        {children}
      </body>
    </html>
  );
}
