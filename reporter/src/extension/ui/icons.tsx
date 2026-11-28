// Line icons in Chameleon's style (its shell/icons.tsx).
const ICONS = {
  report: "M4 4h16v12H9l-5 4ZM12 7.5v4M12 13.6v.1",
  check: "m5 12 5 5 9-10",
  close: "m6 6 12 12M18 6 6 18",
  send: "M4 12 20 4l-6 16-3-7Z",
  spinner: "M12 3a9 9 0 1 0 9 9",
  retry: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7",
  bang: "M12 6v8M12 18v.1",
  docs: "M4 5a2 2 0 0 1 2-2h13v15H6a2 2 0 0 0-2 2ZM4 20a2 2 0 0 0 2 1h13v-3",
  file: "M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7ZM14 3v4h4M9 13h6M9 17h4",
  chevron: "m9 6 6 6-6 6",
  minimize: "M6 17h12",
  maximize: "M5 5h14v14H5Z",
  restore: "M8 8h11v11H8ZM5 16V5h11",
  search: "M11 4.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 1 0 0-13ZM16 16l4.5 4.5",
  back: "M19 12H5M11 6l-6 6 6 6",
  mic: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5 11a7 7 0 0 0 14 0M12 18v3",
  stop: "M7 7h10v10H7Z",
  image: "M4 5h16v14H4ZM4 16l5-5 5 5 2-2 4 4M15 9v.1",
  bulb: "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3Z",
  external:
    "M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
};
export type IconName = keyof typeof ICONS;

interface IconProps {
  name: IconName;
  size: number;
}

export function Icon({ name, size }: IconProps) {
  return (
    <svg
      class={`icon icon--${name}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width={2}
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={ICONS[name]} />
    </svg>
  );
}
