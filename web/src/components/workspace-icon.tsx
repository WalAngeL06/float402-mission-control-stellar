import type { RouteId } from "@/lib/navigation";

interface WorkspaceIconProps {
  id: RouteId;
  className?: string;
}

const SVG_PROPS = {
  width: 16,
  height: 16,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true as const,
};

export function WorkspaceIcon({ id, className }: WorkspaceIconProps) {
  switch (id) {
    case "panel":
      return (
        <svg {...SVG_PROPS} className={className}>
          <path d="M12 3l7 3v6c0 4.5-3 7.7-7 9-4-1.3-7-4.5-7-9V6l7-3z" />
          <path d="M8.5 12.5h2l1.2-2.5 1.8 4.5 1.2-2h1.8" />
        </svg>
      );
    case "reconcile":
      return (
        <svg {...SVG_PROPS} className={className}>
          <path d="M6 3h12v18l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4L6 21z" />
          <path d="M9.5 11.5l1.8 1.8 3.5-3.8" />
        </svg>
      );
    case "treasury":
      return (
        <svg {...SVG_PROPS} className={className}>
          <path d="M3 10h18L12 3 3 10z" />
          <path d="M5 10v8M10 10v8M14 10v8M19 10v8M3 20h18" />
        </svg>
      );
    case "sandbox":
      return (
        <svg {...SVG_PROPS} className={className}>
          <path d="M4 7h16M4 12h16M4 17h16" />
          <circle cx="9" cy="7" r="2" fill="currentColor" stroke="none" />
          <circle cx="15" cy="12" r="2" fill="currentColor" stroke="none" />
          <circle cx="10" cy="17" r="2" fill="currentColor" stroke="none" />
        </svg>
      );
    case "checkout":
      return (
        <svg {...SVG_PROPS} className={className}>
          <path d="M13 2L4.5 13h6.5L10 22l9.5-11H13l0-9z" />
        </svg>
      );
    case "rescue":
      return (
        <svg {...SVG_PROPS} className={className}>
          <circle cx="12" cy="12" r="9" />
          <circle cx="12" cy="12" r="3.5" />
          <path d="M12 3v5.5M12 15.5V21M3 12h5.5M15.5 12H21" />
        </svg>
      );
    case "learn":
      return (
        <svg {...SVG_PROPS} className={className}>
          <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H12v17H6.5A2.5 2.5 0 0 0 4 21.5z" />
          <path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H12v17h5.5a2.5 2.5 0 0 1 2.5 1.5z" />
        </svg>
      );
    case "overview":
    default:
      return (
        <svg {...SVG_PROPS} className={className}>
          <rect x="3" y="3" width="7.5" height="7.5" rx="1.5" />
          <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" />
          <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" />
          <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" />
        </svg>
      );
  }
}
