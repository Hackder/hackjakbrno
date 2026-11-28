// Chameleon's line icons (its shell/icons.tsx), plus "send" for our button.
const ICONS = {
  warning: "M12 3L2 21h20zM12 10v5M12 18v.5",
  check: "M4 12l5 5L20 6",
  close: "M5 5l14 14M19 5L5 19",
  closeCircle: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM8 8l8 8M16 8l-8 8",
  refresh: "M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5",
  chat: "M3 4h13v9H8l-3 3v-3H3zM8 16v2h9l3 3v-3h1V9h-3",
  send: "M3 11.5 21 3l-6.5 18-3-7.5L3 11.5Z",
};
export type IconName = keyof typeof ICONS;

interface IconProps {
  name: IconName;
  size: number;
}

export function Icon({ name, size }: IconProps) {
  return (
    <svg
      class="icon"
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
