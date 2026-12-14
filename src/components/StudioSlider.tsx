import type { InputHTMLAttributes } from 'react';

interface StudioSliderProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  min: number;
  max: number;
  value: number;
}

/** Range input with dynamic filled progress track and precision studio thumb. */
export function StudioSlider({ min, max, value, className = '', style, ...rest }: StudioSliderProps) {
  const span = Math.max(1e-6, max - min);
  const pct = Math.max(0, Math.min(100, ((value - min) / span) * 100));

  return (
    <input
      type="range"
      min={min}
      max={max}
      value={value}
      style={{
        background: `linear-gradient(to right, #2563EB 0%, #2563EB ${pct}%, #E2E8F0 ${pct}%, #E2E8F0 100%)`,
        ...style,
      }}
      className={`studio-range w-full ${className}`}
      {...rest}
    />
  );
}
