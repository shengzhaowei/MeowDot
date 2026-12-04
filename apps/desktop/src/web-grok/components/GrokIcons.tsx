import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function svgProps(size = 16, rest: SVGProps<SVGSVGElement>) {
  return {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.85,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    ...rest,
  };
}

export function SearchIcon({ size = 16, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Search</title>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

export function PlusIcon({ size = 16, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Add</title>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function GridPlusIcon({ size = 18, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Add to grid</title>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.8" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.8" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.8" />
      <path d="M17 14v6M14 17h6" />
    </svg>
  );
}

export function CloseIcon({ size = 16, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Close</title>
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

export function ArrowUpIcon({ size = 16, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Arrow up</title>
      <path d="M12 19V5M5 12l7-7 7 7" />
    </svg>
  );
}

export function WaveIcon({ size = 16, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Waveform</title>
      <path d="M4 12v0M8 8v8M12 5v14M16 9v6M20 12v0" strokeWidth="2.1" />
    </svg>
  );
}

export function StopIcon({ size = 14, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" {...rest}>
      <title>Stop</title>
      <rect x="6" y="6" width="12" height="12" rx="2.5" />
    </svg>
  );
}

export function GlobeIcon({ size = 13, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Globe</title>
      <circle cx="12" cy="12" r="9" />
      <path d="M3.6 9h16.8M3.6 15h16.8M12 3a13 13 0 0 0 0 18M12 3a13 13 0 0 1 0 18" />
    </svg>
  );
}

export function ChevronRightIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Chevron right</title>
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}

export function ChevronLeftIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Chevron left</title>
      <path d="m15 18-6-6 6-6" />
    </svg>
  );
}

export function SettingsIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Settings</title>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </svg>
  );
}

export function ShieldIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Shield</title>
      <path d="M12 3 5 6v6c0 4.5 3 7.8 7 9 4-1.2 7-4.5 7-9V6l-7-3Z" />
    </svg>
  );
}

export function ClockIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Clock</title>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

export function SparkleIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Sparkle</title>
      <path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z" />
    </svg>
  );
}

export function SunMoonIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Sun and moon</title>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </svg>
  );
}

export function RefreshIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Refresh</title>
      <path d="M21 12a9 9 0 1 1-2.64-6.36L21 8" />
      <path d="M21 3v5h-5" />
    </svg>
  );
}

export function MenuIcon({ size = 17, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Menu</title>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

export function FolderIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Folder</title>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
    </svg>
  );
}

export function CheckIcon({ size = 14, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Check</title>
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

export function UsersIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Users</title>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

export function FileListIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>File list</title>
      <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
    </svg>
  );
}

export function ExternalArrowIcon({ size = 13, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Open external link</title>
      <path d="M7 17 17 7M7 7h10v10" />
    </svg>
  );
}

export function MoreHorizontalIcon({ size = 16, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)} fill="currentColor" stroke="none">
      <title>More options</title>
      <circle cx="5.5" cy="12" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="18.5" cy="12" r="1.6" />
    </svg>
  );
}

export function PinIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Pin</title>
      <path d="M12 17v5" />
      <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
    </svg>
  );
}

export function BellIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Notifications</title>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}

export function EditIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Edit</title>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

export function CopyIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Copy</title>
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

export function EyeOffIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Hide</title>
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <line x1="2" y1="2" x2="22" y2="22" />
    </svg>
  );
}

export function TrashIcon({ size = 15, ...rest }: IconProps) {
  return (
    <svg {...svgProps(size, rest)}>
      <title>Delete</title>
      <path d="M3 6h18" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </svg>
  );
}
