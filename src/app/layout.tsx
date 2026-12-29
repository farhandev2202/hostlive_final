import type { Metadata, Viewport } from 'next';
import { Hanken_Grotesk, Inter } from 'next/font/google';

const inter = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-inter',
  display: 'swap',
});

const hanken = Hanken_Grotesk({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-hanken',
  display: 'swap',
});

const themeScript = `(function(){try{var t=localStorage.getItem('hl_theme');if(t==='dark'||t==='light')document.documentElement.setAttribute('data-bs-theme',t);}catch(e){}if(window.innerWidth<=1140)document.documentElement.setAttribute('data-menu-size','hidden');})();`;

export const metadata: Metadata = {
  title: { default: 'Hostlive — Studio Live', template: '%s · Hostlive' },
  description: 'Hostlive: mulai live dari studio yang tersedia, catat hasil aktual, dan tinjau atribusi pesanan TikTok.',
  icons: { icon: '/design-assets/assets/logo/favicon.ico' },
  authors: [{ name: 'FarhanDev' }],
  creator: 'FarhanDev',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#f9f7f7',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="id"
      className={`${inter.variable} ${hanken.variable}`}
      data-bs-theme="light"
      data-menu-color="dark"
      data-menu-size="default"
      data-topbar-color="light"
      suppressHydrationWarning
    >
      <head>
        <link rel="stylesheet" href="/design-assets/tokens.css" />
        <link rel="stylesheet" href="/design-assets/larkon.css" />
        <link rel="stylesheet" href="/design-assets/app.css" />
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
