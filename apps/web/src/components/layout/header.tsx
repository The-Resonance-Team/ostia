'use client';

import { cn } from '@/lib/utils';

type HeaderProps = React.ComponentProps<'header'> & {
  /** Keep the header pinned while the page scrolls. */
  fixed?: boolean;
};

/** Sticky page header for the Ostia console. */
export function Header({ className, fixed = true, children, ...props }: HeaderProps) {
  return (
    <header
      data-fixed={fixed ? 'true' : undefined}
      className={cn(
        'bg-background/95 z-30 flex h-14 shrink-0 items-center gap-3 border-b px-3 backdrop-blur-sm sm:px-6',
        fixed && 'sticky top-0',
        className,
      )}
      {...props}
    >
      {children}
    </header>
  );
}
