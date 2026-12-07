import type { ReactNode } from 'react';

function Icon({ size = 16, children }: { size?: number; children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const TerminalIcon = ({ size = 20 }: { size?: number }) => (
  <Icon size={size}>
    <rect x="2.5" y="3.5" width="15" height="13" rx="2" />
    <path d="M6 8l2.5 2L6 12M10.5 12.5H14" />
  </Icon>
);
export const ChevronIcon = ({ up }: { up: boolean }) => (
  <Icon>
    <path d={up ? 'M5 12.5l5-5 5 5' : 'M5 7.5l5 5 5-5'} />
  </Icon>
);
export const MaximiseIcon = ({ restore }: { restore: boolean }) => (
  <Icon>
    {restore ? (
      <>
        <rect x="4" y="7" width="9" height="9" rx="1" />
        <path d="M7 7V4h9v9h-3" />
      </>
    ) : (
      <rect x="4" y="4" width="12" height="12" rx="1" />
    )}
  </Icon>
);
export const SmallPlusIcon = () => (
  <Icon>
    <path d="M10 5v10M5 10h10" />
  </Icon>
);
export const SmallCloseIcon = ({ size = 16 }: { size?: number }) => (
  <Icon size={size}>
    <path d="M6 6l8 8M14 6l-8 8" />
  </Icon>
);
