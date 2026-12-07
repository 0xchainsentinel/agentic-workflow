export function Switch({
  checked,
  onChange,
  label,
  showLabel = true,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  showLabel?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="switch"
      aria-checked={checked}
      aria-label={showLabel ? undefined : label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      {showLabel && <span>{checked ? 'Running' : 'Paused'}</span>}
      <span className="track">
        <span className="knob" />
      </span>
    </button>
  );
}
