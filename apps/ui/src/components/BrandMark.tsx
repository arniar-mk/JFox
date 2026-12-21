export interface BrandMarkProps {
  /** Rendered size in px. Default 20. */
  size?: number;
  /** Render the Torii Vermilion play triangle accent. Default true. */
  accent?: boolean;
  className?: string;
}

/** Geometric origami fox brand mark matching AB-2 Torii Vermilion. */
export function BrandMark({ size = 20, accent = true, className }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <polygon fill="currentColor" points="16,12.5 28.5,35.5 16,44" />
      <polygon fill="currentColor" points="19.5,10.5 39,31 31,35" />
      <polygon fill="currentColor" points="80.5,10.5 69,35 61,31" />
      <polygon fill="currentColor" points="84,12.5 84,44 71.5,35.5" />
      <polygon fill="currentColor" points="40.5,31.5 57.8,31.5 57.8,62.5 50.6,88 49.4,88 42.2,64 32.8,37.2" />
      <polygon fill="currentColor" points="16.5,46.5 30.8,37.6 40.2,61.4" />
      <polygon fill="currentColor" points="15,49.5 40.5,64.5 47.5,89 35.5,76.5 8.5,64" />
      <polygon fill="currentColor" points="59.8,33.4 82,46.5 72.5,52.6 59.8,44.5" />
      {accent && <polygon fill="#E5251E" points="59.8,47.3 71.2,54.4 59.8,61.5" />}
      <polygon fill="currentColor" points="85,49.5 91.5,64 64.5,76.5 52.5,89 59.5,64.5" />
    </svg>
  );
}
