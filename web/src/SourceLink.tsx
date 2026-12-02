import type { Provider } from "../../shared/api";
import styles from "./Board.module.css";

type Props = { url: string; provider?: Provider | null; compact?: boolean };

export function SourceLink({ url, provider, compact }: Props) {
  const service =
    provider === "spotify"
      ? "Spotify"
      : provider === "bandcamp"
        ? "Bandcamp"
        : null;
  const label = service ? `Open in ${service}` : "Open source";
  return (
    <a
      className={compact ? styles.attribution : styles.sourceLink}
      href={url}
      target="_blank"
      rel="noreferrer"
      aria-label={label}
      title={url}
    >
      {compact ? service : label} <span aria-hidden="true">↗</span>
    </a>
  );
}
