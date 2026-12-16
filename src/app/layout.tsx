import type { Metadata, Viewport } from 'next';
import './globals.css';
import './pos-experience.css';
import './r21-pos.css';
import './legacy-pos.css';
import './r21-pos-reference.css';
import './r21-pos-polish.css';
import './supreme-express.css';
import { ServiceWorkerRegistration } from '@/components/service-worker';

export const metadata: Metadata = {
  title: { default: 'TR Control | Gestão completa. Controle inteligente.', template: '%s | TR Control' },
  description: 'ERP comercial da TR Design. Gestão completa. Controle inteligente.',
  applicationName: 'TR Control',
  manifest: '/manifest.webmanifest',
  icons: { icon: '/icon-192.png', apple: '/icon-192.png' },
};

export const viewport: Viewport = { themeColor: '#071426', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="pt-BR" data-scroll-behavior="smooth"><body><ServiceWorkerRegistration />{children}</body></html>;
}
