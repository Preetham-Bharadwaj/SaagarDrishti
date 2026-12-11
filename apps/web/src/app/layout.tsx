import type { Metadata, Viewport } from 'next';

import { AuthProvider } from '@/lib/useAuth';

import './globals.css';

export const metadata: Metadata = {
  title: 'SaagarDrishti — Marine Intelligence for the Indian Coastline',
  description:
    'Conversational marine intelligence for fishermen and coastal stakeholders: fishing zones, weather, hazards and safe routes.',
};

export const viewport: Viewport = {
  themeColor: '#03121f',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
