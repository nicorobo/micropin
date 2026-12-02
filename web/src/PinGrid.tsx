import type { Pin } from "../../shared/api";
import styles from "./PinGrid.module.css";

function Thumbnail({ pin, index }: { pin: Pin; index: number }) {
  const thumbnails = [...pin.media.thumbnails].sort((a, b) => a.size - b.size);
  const sources = new Map(thumbnails.map(({ width, url }) => [width, url]));
  const stretch = Math.max(
    1,
    pin.media.original.width / pin.media.original.height,
  );
  // Subtract the sidebar, board padding and dividers, then account for cover cropping.
  const tileSize = (columns: number, sidebar: number) => {
    const scale = stretch / columns;
    return `calc(${94.6 * scale}vw - ${(sidebar + columns - 1) * scale}px)`;
  };
  const sizes = [
    `(min-width: 1764px) ${240.5 * stretch}px`,
    `(min-width: 1390px) ${tileSize(6, 228)}`,
    `(min-width: 1180px) ${tileSize(5, 228)}`,
    `(min-width: 940px) ${tileSize(4, 228)}`,
    `(width > 760px) ${tileSize(3, 228)}`,
    `(min-width: 480px) ${tileSize(3, 56)}`,
    tileSize(2, 56),
  ].join(", ");
  return (
    <img
      src={thumbnails[0].url}
      srcSet={[...sources].map(([width, url]) => `${url} ${width}w`).join(", ")}
      sizes={sizes}
      width={thumbnails[0].width}
      height={thumbnails[0].height}
      alt=""
      loading={index < 2 ? "eager" : "lazy"}
      decoding="async"
    />
  );
}

type Props = {
  pins: Pin[];
  onOpen: (pin: Pin, button: HTMLButtonElement) => void;
  selected?: ReadonlyMap<string, Pin>;
  onSelect: (pin: Pin) => void;
};

export function PinGrid({ pins, onOpen, selected, onSelect }: Props) {
  return (
    <ul className={styles.grid} role="list" aria-label="Saved pins">
      {pins.map((pin, index) => {
        const note = pin.note.trim().split("\n", 1)[0].slice(0, 80);
        const action = selected ? "Select pin" : "Open pin";
        const checked = selected?.has(pin.id);
        return (
          <li key={pin.id} className={styles.tile}>
            <button
              type="button"
              className={styles.tileImage}
              aria-label={
                note ? `${action}: ${note}` : `${action} ${index + 1}`
              }
              aria-pressed={checked}
              data-pin-id={pin.id}
              onClick={(event) => {
                if (selected) onSelect(pin);
                else onOpen(pin, event.currentTarget);
              }}
            >
              <Thumbnail pin={pin} index={index} />
              {selected && (
                <span className={styles.selectionMark} aria-hidden="true" />
              )}
            </button>
            {!selected && pin.sourceUrl && (
              <a
                className={styles.tileLink}
                href={pin.sourceUrl}
                target="_blank"
                rel="noreferrer"
                aria-label="Open pin link in new tab"
                title="Open pin link in new tab"
              >
                <span aria-hidden="true">↗</span>
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}
