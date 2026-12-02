import { useRef, useState } from "react";
import { normalizeTag, tagLabelSchema, type Tag } from "../../shared/api";
import controls from "./Controls.module.css";
import styles from "./TagPicker.module.css";

type Props = {
  tags: Tag[] | null;
  error: string;
  onRetry: () => void;
  counts: ReadonlyMap<string, number>;
  pinCount: number;
  selected?: string;
  onPick: (label: string) => void;
  disabled?: boolean;
};

export function TagPicker({
  tags,
  error,
  onRetry,
  counts,
  pinCount,
  selected,
  onPick,
  disabled,
}: Props) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const inDetails = selected === undefined;
  const search = normalizeTag(query);
  const label = tagLabelSchema.safeParse(query);
  const options = (tags ?? [])
    .filter(({ name }) => name.includes(search))
    .filter(({ name }) => !inDetails || !counts.has(name));
  const exact = options.find(({ name }) => name === search);
  const create =
    search &&
    label.success &&
    !counts.has(search) &&
    !tags?.some(({ name }) => name === search)
      ? label.data
      : "";

  function pick(label: string, restoreFocus = false) {
    if (inDetails) {
      setQuery("");
      if (restoreFocus) input.current?.focus({ preventScroll: true });
    }
    onPick(label);
  }

  return (
    <div className={styles.picker}>
      <input
        ref={input}
        className={controls.field}
        type="search"
        aria-label="Search tags"
        placeholder="Search tags"
        data-initial-focus={inDetails ? undefined : ""}
        value={query}
        disabled={disabled}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (!search || (inDetails && counts.has(search))) return;
          const match =
            exact ??
            options.find(({ name }) => (counts.get(name) ?? 0) < pinCount);
          if (match && (counts.get(match.name) ?? 0) < pinCount)
            pick(match.label);
          else if (!match && create) pick(create);
        }}
      />
      {!(inDetails && disabled) && (
        <>
          {error && (
            <div className={styles.message}>
              <span role="alert">Couldn’t load tags. {error}</span>
              <button type="button" disabled={disabled} onClick={onRetry}>
                Try again
              </button>
            </div>
          )}
          {!tags && !error && <p role="status">Loading tags…</p>}
          {search && !label.success && (
            <p role="status">Use a tag between 1 and 48 characters.</p>
          )}
          {tags && !options.length && !create && (!search || label.success) && (
            <p role={search ? "status" : undefined}>
              {search
                ? "No available tags match."
                : "No available tags. Type a name to create one."}
            </p>
          )}
          {(options.length > 0 || create) && (
            <ul className={styles.options} aria-label="Tag choices">
              {options.map(({ name, label }) => {
                const count = counts.get(name) ?? 0;
                return (
                  <li key={name}>
                    <button
                      type="button"
                      aria-pressed={
                        selected === undefined ? undefined : selected === name
                      }
                      disabled={disabled || count === pinCount}
                      onClick={(event) => pick(label, event.detail === 0)}
                    >
                      <span>{label}</span>
                      {count > 0 && (
                        <small>
                          {count === pinCount
                            ? "On all selected pins"
                            : `On ${count} of ${pinCount} selected pins`}
                        </small>
                      )}
                    </button>
                  </li>
                );
              })}
              {create && (
                <li>
                  <button
                    type="button"
                    aria-pressed={
                      selected === undefined ? undefined : selected === search
                    }
                    disabled={disabled}
                    onClick={(event) => pick(create, event.detail === 0)}
                  >
                    Create “{create}”
                  </button>
                </li>
              )}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
