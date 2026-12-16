import Image from 'next/image';
import type { Provider } from '@/lib/control-api';
import { cn } from '@/lib/utils';

export function ProviderLogo({
  provider,
  compact = false,
}: {
  provider: Provider['name'];
  compact?: boolean;
}) {
  const size = compact ? 14 : 24;
  return (
    <span
      aria-hidden
      className={cn(
        'bg-provider-logo grid shrink-0 place-items-center overflow-hidden rounded-lg border',
        compact ? 'size-6 rounded-md' : 'size-10',
      )}
    >
      <Image
        alt=""
        src={`/images/providers/${provider}.svg`}
        width={size}
        height={size}
        unoptimized
        className="aspect-square object-contain"
      />
    </span>
  );
}
