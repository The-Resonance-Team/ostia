import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { ConfigDrawer } from '@/components/config-drawer';
import { Header } from '@/components/layout/header';
import { ThemeSwitch } from '@/components/theme-switch';

const noTrail: { label: string; href?: string }[] = [];

/** The fixed page header: breadcrumb trail, theme and config. */
export function ControlHeader({
  section,
  trail = noTrail,
}: {
  section: string;
  trail?: { label: string; href?: string }[];
}) {
  return (
    <Header fixed>
      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-sm">
        <span className="text-muted-foreground hidden sm:inline">Control Center</span>
        {trail.map(({ label, href }) => (
          <span key={label} className="flex min-w-0 items-center gap-2">
            <ChevronRight className="text-muted-foreground hidden size-3.5 sm:block" aria-hidden />
            {href ? (
              <Link
                href={href}
                className="text-muted-foreground hidden truncate hover:underline sm:inline"
              >
                {label}
              </Link>
            ) : (
              <span className="text-muted-foreground hidden truncate sm:inline">{label}</span>
            )}
          </span>
        ))}
        <ChevronRight className="text-muted-foreground hidden size-3.5 sm:block" aria-hidden />
        <span className="truncate font-medium" aria-current="page">
          {section}
        </span>
      </nav>
      <div className="ms-auto flex shrink-0 items-center gap-1 sm:gap-2">
        <ThemeSwitch />
        <ConfigDrawer />
      </div>
    </Header>
  );
}

export function PageHeading({
  title,
  description,
  actions,
}: {
  title: string;
  description: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0 space-y-1.5">
        <h1 className="text-3xl leading-tight font-semibold tracking-tight">{title}</h1>
        <p className="text-muted-foreground max-w-2xl text-sm leading-relaxed">{description}</p>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
