// Small drawings, 20 by 20, in the line of the scarecrow.

const PATHS = {
  home: "M3 9.5 10 3l7 6.5M5 8.5V17h10V8.5",
  send: "M10 16V4M5 9l5-5 5 5",
  receive: "M10 4v12M5 11l5 5 5-5",
  activity: "M4 5h12M4 10h12M4 15h8",
  mining: "M4 17 12.5 7.5M6 5c4-2.5 8-1 10 4",
  node: "M10 3l6 3.5v7L10 17l-6-3.5v-7zM10 10l6-3.5M10 10v7M10 10 4 6.5",
  field:
    "M3 17h14M6 17V8M10 17V4M14 17V8M6 8 4.5 5.5M6 8l1.5-2.5M10 4 8.5 2M10 4l1.5-2M14 8l-1.5-2.5M14 8l1.5-2.5",
  eye: "M2 10c4-7 12-7 16 0-4 7-12 7-16 0M10 8.2a1.8 1.8 0 1 0 .01 0",
  help: "M7 7.5C7 4 13 4 13 7.5c0 2.2-3 2.3-3 4.5M10 15.6v.1",
  settings: "M3 6h8M15 6h2M3 14h2M9 14h8M13 4v4M7 12v4",
  about: "M10 9v6M10 5.4v.1",
  close: "M5 5l10 10M15 5 5 15",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 20 20" className="icon" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
