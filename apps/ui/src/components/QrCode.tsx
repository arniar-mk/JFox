import { useMemo } from 'react';
import { t } from '../i18n';
import { cx } from '../lib/cx';
import { encodeQr, qrPath } from '../lib/qr';
import styles from './QrCode.module.css';

export interface QrCodeProps {
  /** What the code says: the pairing address. Up to 213 bytes of UTF-8. */
  value: string;
  /** Outer size of the white plate, px. Default 168. */
  size?: number;
  /** Accessible name. Default: 配对二维码. */
  label?: string;
  className?: string;
}

/**
 * A real, scannable QR code (level M), drawn as one SVG path on a white
 * plate with the quiet zone the standard asks for. Encoded here in the
 * browser: nothing is requested from anywhere. The one white surface in the
 * interface, because a camera needs the contrast.
 */
export function QrCode({ value, size = 168, label, className }: QrCodeProps) {
  const matrix = useMemo(() => encodeQr(value), [value]);
  const quiet = 4;
  const side = (matrix?.size ?? 21) + quiet * 2;
  return (
    <div
      className={cx(styles.plate, className)}
      style={{ width: size, height: size }}
      role="img"
      aria-label={label ?? t('qr.label')}
    >
      {matrix && (
        <svg
          viewBox={`${-quiet} ${-quiet} ${side} ${side}`}
          width="100%"
          height="100%"
          shapeRendering="crispEdges"
          aria-hidden="true"
        >
          <path d={qrPath(matrix)} fill="currentColor" />
        </svg>
      )}
    </div>
  );
}
