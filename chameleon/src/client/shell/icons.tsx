/** Line icons drawn after the ones in the screenshots (24×24, currentColor). */
const paths = {
  pencil: "M4 20l1-5L16 4l4 4L9 19zM14 6l4 4",
  plus: "M12 4v16M4 12h16",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  trash: "M4 6h16M9 6V4h6v2M6 6l1 14h10l1-14M10 10v7M14 10v7",
  refresh: "M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5",
  trend: "M3 17l6-6 4 4 8-8M15 7h6v6",
  userCircle:
    "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM6.5 18c1.5-2 3.4-3 5.5-3s4 1 5.5 3",
  idCard:
    "M4 3h16v18H4zM12 7a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM7.5 17c1-2 2.6-3 4.5-3s3.5 1 4.5 3",
  printer: "M7 8V3h10v5M5 17H3v-8h18v8h-2M7 14h10v7H7z",
  walk: "M13 4a1.5 1.5 0 1 0 0 .1M11 8l-3 3v4M11 8l3 2 3 1M11 8l1 6-3 7M12 14l3 3 1 4",
  sparkles:
    "M10 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM18 2l1 2 2 1-2 1-1 2-1-2-2-1 2-1z",
  receipt: "M6 2h12v20l-3-2-3 2-3-2-3 2zM9 7h6M9 11h6M9 15h4",
  checks: "M2 13l4 4L16 7M9 15l2 2L22 6",
  phone:
    "M5 3h4l2 5-3 2a12 12 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A18 18 0 0 1 3 5a2 2 0 0 1 2-2z",
  warning: "M12 3L2 21h20zM12 10v5M12 18v.5",
  monitor: "M2 3h20v15H2zM8 21h8M12 18v3",
  list: "M3 3h18v18H3zM7 8h1M11 8h6M7 12h1M11 12h6M7 16h1M11 16h6",
  split: "M3 3h18v18H3zM12 3v18",
  drop: "M12 2s7 8 7 13a7 7 0 0 1-14 0c0-5 7-13 7-13z",
  help: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM9 9a3 3 0 1 1 4 2.8c-.6.3-1 .8-1 1.5V14M12 17v.5",
  history: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 3",
  close: "M5 5l14 14M19 5L5 19",
  closeCircle: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM8 8l8 8M16 8l-8 8",
  check: "M4 12l5 5L20 6",
  gear: "M19.0 10.4 L21.9 10.7 L21.9 13.3 L19.0 13.6 L18.1 15.9 L19.9 18.1 L18.1 19.9 L15.9 18.1 L13.6 19.0 L13.3 21.9 L10.7 21.9 L10.4 19.0 L8.1 18.1 L5.9 19.9 L4.1 18.1 L5.9 15.9 L5.0 13.6 L2.1 13.3 L2.1 10.7 L5.0 10.4 L5.9 8.1 L4.1 5.9 L5.9 4.1 L8.1 5.9 L10.4 5.0 L10.7 2.1 L13.3 2.1 L13.6 5.0 L15.9 5.9 L18.1 4.1 L19.9 5.9 L18.1 8.1Z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  popout: "M14 3h7v7M21 3l-9 9M19 14v7H3V5h7",
  chat: "M3 4h13v9H8l-3 3v-3H3zM8 16v2h9l3 3v-3h1V9h-3",
  dots: "M5 5h.1M12 5h.1M19 5h.1M5 12h.1M12 12h.1M19 12h.1M5 19h.1M12 19h.1M19 19h.1",
  chevronLeft: "M15 5l-7 7 7 7",
  chevronRight: "M9 5l7 7-7 7",
  window: "M3 5h18v14H3zM3 8h18",
  bill: "M6 3h12v6H6zM4 9h16v12H4zM8 13h2M12 13h2M16 13h1M8 17h8",
  cash: "M4 10h16v10H4zM7 10V4h10v6M8 14h2M14 14h2M8 17h8",
  tools: "M4 20l7-7M14 4l6 6-3 3-6-6zM4 4l5 5",
} as const;

/** A built-in icon (shared by several screens), or a screen's own 24×24 path data ("M…"). */
export type IconName = keyof typeof paths | `M${string}`;

export function Icon({ name, size = 24 }: { name: IconName; size?: number }) {
  // SAFETY: built-in names never start with "M"; path data always does.
  const path = name.startsWith("M") ? name : paths[name as keyof typeof paths];
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === "dots" ? 4 : 2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}
