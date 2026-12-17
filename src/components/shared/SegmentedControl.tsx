"use client";

/**
 * Segmented control for small mutually exclusive choices such as region
 * and language preferences.
 */
export function SegmentedControl({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  return (
    <div role="group" aria-label={label}>
      <span className="seg-label">{label}</span>
      <div className="seg">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            data-on={value === option.value}
            aria-pressed={value === option.value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}
