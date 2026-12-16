import Image from 'next/image';
import { cn } from '@/lib/utils';

export function Logo({ className }: { className?: string }) {
  return (
    <Image
      src="/images/control-mark.png"
      alt=""
      width={32}
      height={32}
      unoptimized
      className={cn('size-8', className)}
    />
  );
}
