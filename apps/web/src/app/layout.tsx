import type { Metadata } from 'next';
import { ThemeProvider } from '@/context/theme-provider';
import { FontProvider } from '@/context/font-provider';
import { DirectionProvider } from '@/context/direction-provider';
import { Toaster } from '@/components/ui/sonner';
import './globals.css';

export const metadata: Metadata = {
  title: 'Ostia',
  description: 'Connect cloud providers. Scope access. Track usage.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-svh antialiased">
        <ThemeProvider>
          <FontProvider>
            <DirectionProvider>
              {children}
              <Toaster duration={5000} />
            </DirectionProvider>
          </FontProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
