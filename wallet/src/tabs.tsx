import type { ReactNode } from "react";

/** The parts of a screen, side by side. */
export function Tabs<T extends string>({
  label,
  tabs,
  now,
  go,
}: {
  label: string;
  tabs: readonly (readonly [T, string])[];
  now: T;
  go: (tab: T) => void;
}) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map(([tab, name]) => (
        <button
          type="button"
          role="tab"
          key={tab}
          aria-selected={tab === now}
          onClick={() => go(tab)}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

export function Check({
  title,
  hint,
  checked,
  onChange,
}: {
  title: ReactNode;
  hint?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        <strong>{title}</strong>
        {hint && <span className="hint">{hint}</span>}
      </span>
    </label>
  );
}
