'use client';

import { cn } from '@/lib/utils';

interface LogoLoaderProps {
  size?: 'sm' | 'md' | 'lg';
  text?: string;
  className?: string;
  fullPage?: boolean;
}

export default function LogoLoader({ size = 'md', text, className, fullPage = false }: LogoLoaderProps) {
  const sizes = {
    sm: { container: 'h-10 w-10', img: 'h-8 w-8' },
    md: { container: 'h-16 w-16', img: 'h-14 w-14' },
    lg: { container: 'h-24 w-24', img: 'h-20 w-20' },
  };

  const s = sizes[size];

  const loader = (
    <div className={cn('flex flex-col items-center justify-center gap-3', className)}>
      <div className={cn('relative', s.container)}>
        {/* Greyed-out logo as background */}
        <img
          src="/images/navicon.png"
          alt="Loading"
          className={cn('absolute inset-0 m-auto object-contain opacity-20 grayscale', s.img)}
        />
        {/* Coloured logo revealed via bottom-to-top fill animation */}
        <div className={cn('absolute inset-0 m-auto overflow-hidden animate-logo-fill', s.img)}>
          <img
            src="/images/navicon.png"
            alt="Loading"
            className={cn('absolute bottom-0 left-0 w-full h-full object-contain', s.img)}
          />
        </div>
      </div>
      {text && <p className="text-sm text-steel-500 font-medium">{text}</p>}
    </div>
  );

  if (fullPage) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-white/80 backdrop-blur-sm">
        {loader}
      </div>
    );
  }

  return loader;
}
