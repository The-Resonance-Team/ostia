'use client';

import { cn } from '@/lib/utils';

type MainProps = React.ComponentProps<'main'> & {
  /** Let the content use the full viewport width instead of the console measure. */
  fluid?: boolean;
};

/** Content region shared by every Ostia console page. */
export function Main({ className, fluid = false, ...props }: MainProps) {
  return (
    <main
      id="content"
      tabIndex={-1}
      className={cn(
        'min-w-0 scroll-mt-16 px-4 py-6 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 sm:px-6 lg:px-8 lg:py-8',
        fluid ? 'w-full' : 'mx-auto w-full max-w-console',
        className,
      )}
      {...props}
    />
  );
}
