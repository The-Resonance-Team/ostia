import { cva } from 'class-variance-authority';

/** The frame around a table: the shared bordered card, or a bare table. */
export const dataTableFrame = cva('', {
  variants: {
    frame: {
      bordered: 'overflow-hidden rounded-lg border',
      plain: '',
    },
  },
  defaultVariants: { frame: 'bordered' },
});

/** Row density. 'compact' matches the analytics tables' tighter rows. */
export const dataTable = cva('', {
  variants: {
    density: {
      default: '',
      compact: '[&_th]:h-8 [&_td]:py-1',
    },
  },
  defaultVariants: { density: 'default' },
});

/** Static class strings so Tailwind emits every breakpoint used here. */
export const cardBreakpointClass = {
  sm: { table: 'hidden sm:block', cards: 'sm:hidden' },
  md: { table: 'hidden md:block', cards: 'md:hidden' },
  lg: { table: 'hidden lg:block', cards: 'lg:hidden' },
} as const;
