import { useId } from 'react';
import { cn } from '../lib/cn';

// Frieze of stars and moons (the old «✦ ☾ ✦»), decorative and 20px tall; colors come from the theme tokens:
// gold on plum ('dark') or faint plum on cream ('light').
export function Ornament({ variant = 'dark', className }: { variant?: 'dark' | 'light'; className?: string }) {
  const id = useId();
  return (
    <svg
      data-testid="ornament"
      aria-hidden="true"
      focusable="false"
      className={cn('pointer-events-none block h-5 w-full max-w-full overflow-hidden', variant === 'dark' ? 'bg-plum text-gold' : 'bg-paper text-title/40', className)}
    >
      <defs>
        <pattern id={id} width="72" height="20" patternUnits="userSpaceOnUse" x="0">
          <path fill="currentColor" d="M12 4l1.6 4.4L18 10l-4.4 1.6L12 16l-1.6-4.4L6 10l4.4-1.6z" />
          <path fill="currentColor" d="M52 4a6.5 6.5 0 1 0 5.2 10.4A5.2 5.2 0 0 1 52 4z" />
          <circle cx="36" cy="10" r="1.3" fill="currentColor" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}
