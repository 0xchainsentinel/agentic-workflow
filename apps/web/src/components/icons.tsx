import type { ReactNode, SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Stroke({ size = 20, children, ...rest }: IconProps & { children: ReactNode }) {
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
      {...rest}
    >
      {children}
    </svg>
  );
}

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" aria-hidden="true">
      <rect x="1" y="1" width="26" height="26" rx="7" fill="#8B7CFF" />
      <circle cx="9" cy="14" r="3" fill="#1F1F1F" />
      <circle cx="19" cy="9" r="3" fill="#1F1F1F" />
      <circle cx="19" cy="19" r="3" fill="#1F1F1F" />
      <path d="M12 14 L16 9.5 M12 14 L16 18.5" stroke="#1F1F1F" strokeWidth="1.6" />
    </svg>
  );
}

export const FolderIcon = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M3 6h5l1.5 2H17v8H3z" />
  </Stroke>
);
export const PlusIcon = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M10 4v12M4 10h12" />
  </Stroke>
);
export const BellIcon = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M5 8a5 5 0 0 1 10 0v4l1.5 2h-13L5 12z" />
    <path d="M8 16a2 2 0 0 0 4 0" />
  </Stroke>
);
export const GearIcon = (p: IconProps) => (
  <Stroke {...p}>
    <circle cx="10" cy="10" r="2.5" />
    <path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4" />
  </Stroke>
);
export const CloseIcon = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M5 5l10 10M15 5L5 15" />
  </Stroke>
);
export const CheckIcon = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M4 10l4 4 8-8" />
  </Stroke>
);
export const FitIcon = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" />
  </Stroke>
);
export const ZoomInIcon = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M10 4v12M4 10h12" />
  </Stroke>
);
export const ZoomOutIcon = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M4 10h12" />
  </Stroke>
);
export const AttachIcon = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M12.5 5l-6 6a2.3 2.3 0 0 0 3.3 3.3l6.5-6.5a4 4 0 0 0-5.7-5.7L4 8.7" />
  </Stroke>
);
export const BranchIcon = (p: IconProps) => (
  <Stroke {...p}>
    <circle cx="6" cy="5" r="2" />
    <circle cx="6" cy="15" r="2" />
    <circle cx="14" cy="8" r="2" />
    <path d="M6 7v6M14 10c0 3-4 3-8 4" />
  </Stroke>
);
export const ExternalIcon = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M11 4h5v5M16 4l-7 7M14 12v4H4V6h4" />
  </Stroke>
);
export const TrashIcon = (p: IconProps) => (
  <Stroke {...p}>
    <path d="M4 6h12M8 6V4h4v2M6 6l1 10h6l1-10" />
  </Stroke>
);

/* Canvas node glyphs (24px box) */
function Glyph({ size = 28, color, children }: { size?: number; color: string; children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      stroke={color}
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const BriefGlyph = ({ color = '#C8C8C8', size }: { color?: string; size?: number }) => (
  <Glyph color={color} size={size}>
    <path d="M9 4h11l5 5v19H9z" />
    <path d="M13 15h8M13 19h8M13 23h5" />
  </Glyph>
);
export const RobotGlyph = ({ color = '#C8C8C8', size }: { color?: string; size?: number }) => (
  <Glyph color={color} size={size}>
    <rect x="6" y="11" width="20" height="14" rx="4" />
    <path d="M16 5v6M12 18h.01M20 18h.01" />
  </Glyph>
);
export const FlaskGlyph = ({ color = '#C8C8C8', size }: { color?: string; size?: number }) => (
  <Glyph color={color} size={size}>
    <path d="M12 4h8M13 4v8l-6 12a2 2 0 0 0 2 3h14a2 2 0 0 0 2-3l-6-12V4" />
    <path d="M10 20h12" />
  </Glyph>
);
export const ReviewGlyph = ({ color = '#C8C8C8', size }: { color?: string; size?: number }) => (
  <Glyph color={color} size={size}>
    <circle cx="14" cy="14" r="8" />
    <path d="M20 20l7 7M10.5 14l2.5 2.5 4.5-4.5" />
  </Glyph>
);
export const MergeGlyph = ({ color = '#C8C8C8', size }: { color?: string; size?: number }) => (
  <Glyph color={color} size={size}>
    <circle cx="9" cy="7" r="3" />
    <circle cx="9" cy="25" r="3" />
    <circle cx="23" cy="16" r="3" />
    <path d="M9 10v12M9 10c0 6 6 6 11 6" />
  </Glyph>
);
export const FlagGlyph = ({ color = '#C8C8C8', size }: { color?: string; size?: number }) => (
  <Glyph color={color} size={size}>
    <path d="M8 28V5M8 6h15l-3 5 3 5H8" />
  </Glyph>
);
export const PersonGlyph = ({ color = '#C8C8C8', size }: { color?: string; size?: number }) => (
  <Glyph color={color} size={size}>
    <circle cx="16" cy="11" r="5" />
    <path d="M6 27c1.5-5 5.5-8 10-8s8.5 3 10 8" />
  </Glyph>
);
export const SparkGlyph = ({ color = '#C8C8C8', size }: { color?: string; size?: number }) => (
  <Glyph color={color} size={size}>
    <path d="M16 4l2.8 9.2L28 16l-9.2 2.8L16 28l-2.8-9.2L4 16l9.2-2.8z" />
  </Glyph>
);
export const GithubGlyph = ({ color = '#C8C8C8', size }: { color?: string; size?: number }) => (
  <Glyph color={color} size={size}>
    <circle cx="10" cy="8" r="3" />
    <circle cx="10" cy="24" r="3" />
    <circle cx="23" cy="13" r="3" />
    <path d="M10 11v10M23 16c0 4-6 4-12 6" />
  </Glyph>
);
export const BoltGlyph = () => (
  <svg width="14" height="18" viewBox="0 0 14 18" aria-hidden="true">
    <path d="M8 1L2 10h5l-1 7 6-9H7z" fill="#FF8A4C" />
  </svg>
);
export const Spinner = ({ size = 14, color = '#4C9AFF' }: { size?: number; color?: string }) => (
  <svg
    className="spin"
    width={size}
    height={size}
    viewBox="0 0 14 14"
    fill="none"
    stroke={color}
    strokeWidth="2"
    aria-hidden="true"
  >
    <path d="M7 1.5a5.5 5.5 0 1 1-5.5 5.5" />
  </svg>
);
