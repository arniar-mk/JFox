import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type SyntheticEvent } from 'react';
import { Cover } from '../../components/Cover';
import { IconButton } from '../../components/IconButton';
import { SectionHeader } from '../../components/SectionHeader';
import { Shelf } from '../../components/Shelf';
import type { CoverArt } from '../../data/types';
import { t } from '../../i18n';
import { cx } from '../../lib/cx';
import { useLayer } from '../../lib/navigation';
import { useRetryableImage } from '../../lib/useRetryableImage';
import { swipeStep } from './model';
import styles from './Stills.module.css';

export interface StillsProps {
  titleId: string;
  stills: readonly CoverArt[];
}

/** 剧照: a row of stills. Pressing one opens it over the whole window, and the rest are a key or a swipe away. */
export function Stills({ titleId, stills }: StillsProps) {
  const section = useRef<HTMLElement>(null);
  const [shown, setShown] = useState<number | null>(null);

  const close = () => {
    if (shown === null) return;
    setShown(null);
    // Back to the still that was on screen last, which may not be the one that opened the viewer.
    const thumbnail = section.current?.querySelectorAll<HTMLElement>('[data-still]')[shown];
    // The dialog gives the focus back to the one that opened it as it closes: after that.
    requestAnimationFrame(() => thumbnail?.focus());
  };

  return (
    <section ref={section} aria-labelledby="title-stills">
      <SectionHeader id="title-stills" title={t('title.stills')} />
      <Shelf labelledBy="title-stills" coverRatio="16 / 9" singleRow>
        {stills.map((still, index) => (
          <button
            key={index}
            type="button"
            className={styles.thumbnail}
            aria-label={t('title.stills.open', { n: index + 1 })}
            aria-haspopup="dialog"
            data-still=""
            onClick={() => setShown(index)}
          >
            <Cover cover={still} seed={seedOf(titleId, index)} ratio="16 / 9" radius="md" className={styles.cover} />
          </button>
        ))}
      </Shelf>
      <StillViewer titleId={titleId} stills={stills} index={shown} onIndex={setShown} onClose={close} />
    </section>
  );
}

const seedOf = (titleId: string, index: number) => `${titleId}/still-${index}`;

interface StillViewerProps extends StillsProps {
  /** The still on screen; `null`: closed. */
  index: number | null;
  onIndex: (index: number) => void;
  onClose: () => void;
}

/**
 * One still, whole, on black. Arrow keys, Home and End, the buttons and a
 * swipe go through the set; Escape, the button and a press beside the
 * picture close it. A native modal `<dialog>`, like `Dialog`: the page behind
 * is inert.
 */
function StillViewer({ titleId, stills, index, onIndex, onClose }: StillViewerProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const open = index !== null;
  const last = stills.length - 1;
  useLayer(open, onClose);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // As in `Dialog`: no button wears a ring until Tab is pressed.
      dialog.focus({ preventScroll: true });
    } else if (!open && dialog.open) dialog.close();
  }, [open]);

  // The ones on either side are asked for ahead, so that going on shows no empty frame.
  useEffect(() => {
    if (index === null) return;
    for (const near of [stills[index + 1], stills[index - 1]]) if (near?.imageUrl) new Image().src = near.imageUrl;
  }, [stills, index]);

  const go = (to: number) => {
    const next = Math.min(last, Math.max(0, to));
    if (index !== null && next !== index) onIndex(next);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (index === null || event.ctrlKey || event.metaKey || event.altKey) return;
    const to = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: last }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    go(to);
  };
  const onCancel = (event: SyntheticEvent) => {
    event.preventDefault();
    onClose();
  };
  // Beside the picture: the black around it, not a button and not the picture itself.
  const onPress = (event: MouseEvent<HTMLElement>) => {
    if (event.target === event.currentTarget) onClose();
  };

  const still = index === null ? undefined : stills[index];
  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      className={cx(styles.viewer, 'window-no-drag')}
      aria-label={t('title.stills')}
      onCancel={onCancel}
      onClose={() => open && onClose()}
      onKeyDown={onKeyDown}
    >
      {index !== null && still && (
        <>
          <div
            className={styles.stage}
            onClick={onPress}
            onPointerDown={(event) => {
              swipe.current = event.pointerType === 'touch' ? { x: event.clientX, y: event.clientY } : null;
            }}
            onPointerUp={(event) => {
              const from = swipe.current;
              swipe.current = null;
              if (from) go(index + swipeStep(event.clientX - from.x, event.clientY - from.y));
            }}
            onPointerCancel={() => (swipe.current = null)}
          >
            <Picture
              key={index}
              still={still}
              seed={seedOf(titleId, index)}
              label={t('title.stills.nth', { n: index + 1 })}
            />
          </div>
          <span className={cx(styles.count, 'num')} aria-live="polite">
            {t('title.stills.count', { n: index + 1, total: stills.length })}
          </span>
          {/* A tooltip is drawn on the page, which is behind the dialog. */}
          <IconButton
            size="lg"
            icon="close"
            label={t('action.close')}
            tooltip={false}
            className={styles.close}
            onClick={onClose}
          />
          {last > 0 && (
            <>
              <IconButton
                size="lg"
                icon="chevronLeft"
                label={t('title.stills.previous')}
                tooltip={false}
                className={cx(styles.step, styles.previous)}
                disabled={index === 0}
                onClick={() => go(index - 1)}
              />
              <IconButton
                size="lg"
                icon="chevronRight"
                label={t('title.stills.next')}
                tooltip={false}
                className={cx(styles.step, styles.next)}
                disabled={index === last}
                onClick={() => go(index + 1)}
              />
            </>
          )}
        </>
      )}
    </dialog>
  );
}

/**
 * The whole picture in its own proportions. It was opened to be looked at,
 * so the cover-blur preference does not apply, as it does not under the
 * pointer. One that does not load is drawn as a cover without an image is.
 */
function Picture({ still, seed, label }: { still: CoverArt; seed: string; label: string }) {
  const { src, onError } = useRetryableImage(still.imageUrl);
  if (src)
    return (
      <img className={styles.picture} src={src} alt={label} decoding="async" draggable={false} onError={onError} />
    );
  return (
    <div className={styles.drawn} role="img" aria-label={label}>
      <Cover cover={{ palette: still.palette, imageUrl: null }} seed={seed} ratio="16 / 9" radius="md" />
    </div>
  );
}
