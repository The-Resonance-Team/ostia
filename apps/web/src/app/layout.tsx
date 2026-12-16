import type { Metadata } from 'next';
import { Inter, Manrope } from 'next/font/google';
import { headers } from 'next/headers';
import { ThemeProvider } from '@/context/theme-provider';
import { FontProvider } from '@/context/font-provider';
import { DirectionProvider } from '@/context/direction-provider';
import { WorkspaceProvider } from '@/context/workspace-provider';
import { Toaster } from '@/components/ui/sonner';
import { workspaceFromHost } from '@/lib/workspace';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--control-inter' });
const manrope = Manrope({ subsets: ['latin'], variable: '--control-manrope', preload: false });

export const metadata: Metadata = {
  title: 'Ostia',
  description: 'Connect cloud providers. Scope access. Track usage.',
  icons: { icon: { url: '/images/favicon.svg', type: 'image/svg+xml' } },
};

/**
 * The root layout resolves the tenant once: the host is the Workspace
 * (ADR 0022), and every screen and cache key under it is scoped to that.
 */
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const requestHeaders = await headers();
  const host = requestHeaders.get('host') ?? '';
  const baseDomain =
    process.env.NEXT_PUBLIC_OSTIA_BASE_DOMAIN ?? process.env.OSTIA_BASE_DOMAIN ?? '';
  const workspace = workspaceFromHost(host, baseDomain);
  return (
    <html lang="en" className={`${inter.variable} ${manrope.variable}`} suppressHydrationWarning>
      <body className="min-h-svh antialiased">
        <ThemeProvider>
          <FontProvider>
            <DirectionProvider>
              <WorkspaceProvider workspace={workspace} host={host}>
                {children}
              </WorkspaceProvider>
              <Toaster duration={5000} />
            </DirectionProvider>
          </FontProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
