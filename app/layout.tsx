import type { Metadata } from "next";
import { headers } from "next/headers";
import { Inter, Geist_Mono, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { ToastHost } from "@/components/ui/toaster";
import { AuthProvider } from "@/components/providers/auth-provider";
import { ThemeSync } from "@/components/shell/theme-mode";
import { cn } from "@/lib/utils";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const spaceGrotesk = Space_Grotesk({
  variable: "--font-wordmark",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "OnPush",
  description: "基于 Cloudflare 的消息推送服务，支持钉钉、企业微信、个人微信、Telegram、Discord 等多种通知渠道",
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="zh-CN" data-theme="kumo" data-mode="light" suppressHydrationWarning>
      <body
        className={cn(
          inter.variable,
          geistMono.variable,
          spaceGrotesk.variable,
          "min-h-screen bg-canvas font-sans text-foreground antialiased",
        )}
      >
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html:
              "(function(){try{if(window.matchMedia('(min-width:1024px)').matches&&localStorage.getItem('onpush-sidebar')==='collapsed'){document.documentElement.setAttribute('data-sidebar','collapsed')}}catch(e){}try{var c=localStorage.getItem('onpush-mode');var m='light';if(c==='dark')m='dark';else if(c==='system')m=window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.setAttribute('data-mode',m);if(c==='light'||c==='dark'||c==='system')document.documentElement.setAttribute('data-mode-choice',c)}catch(e){}})();",
          }}
        />
        <AuthProvider>
          <ThemeSync />
          {children}
          <ToastHost />
        </AuthProvider>
      </body>
    </html>
  );
}
