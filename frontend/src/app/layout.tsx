import type { Metadata, Viewport } from 'next';

import { AuthProvider } from '@/hooks/useAuth';

import './globals.css';

export const metadata: Metadata = {
  title: 'SaagarDrishti — Marine Intelligence for the Indian Coastline',
  description:
    'Conversational marine intelligence for fishermen and coastal stakeholders: fishing zones, weather, hazards and safe routes.',
  // Installed on a home screen it opens like an app; Apple's phones ask for this apart.
  appleWebApp: { capable: true, title: 'SaagarDrishti' },
  icons: { icon: '/icon.svg', apple: '/icons/apple-touch-icon.png' },
};

export const viewport: Viewport = {
  themeColor: '#087F98',
  width: 'device-width',
  initialScale: 1,
  // The keyboard shrinks the page instead of covering the message box, and
  // the bottom bar clears the phone's home indicator.
  interactiveWidget: 'resizes-content',
  viewportFit: 'cover',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // Browser extensions (e.g. ones adding webcrx attributes) edit <html> before
    // React hydrates. This silences attribute mismatches on this element only.
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen antialiased">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
