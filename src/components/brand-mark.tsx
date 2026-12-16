import Image from 'next/image';

export function BrandMark({ size = 40, className = '' }: { size?: number; className?: string }) {
  return <Image src="/icon-192.png" alt="" width={size} height={size} className={`shrink-0 rounded-xl ${className}`} priority />;
}
