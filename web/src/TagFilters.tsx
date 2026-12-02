import { useId } from "react";
import { MAX_TAG_FILTERS, type Pin, type TagWithCount } from "../../shared/api";
import {
  countAssignedTags,
  type SidebarTagFeedback,
} from "./useBoardSelection";
import controls from "./Controls.module.css";
import feedback from "./Feedback.module.css";
import styles from "./TagFilters.module.css";

function PinCount({ count, id }: { count: number; id: string }) {
  return (
    <span className={styles.tagCount} id={id}>
      {count.toLocaleString()}
      <span className="sr-only">{count === 1 ? " pin" : " pins"}</span>
    </span>
  );
}

type SelectionTagActions = {
  pins: Pin[];
  busy: boolean;
  feedback?: SidebarTagFeedback;
  onChoose: (origin: HTMLButtonElement) => void;
  onApply: (label: string) => void;
};

function TagPlus({
  label,
  unavailable,
  opensPicker,
  onClick,
}: {
  label: string;
  unavailable: boolean;
  opensPicker?: boolean;
  onClick: (button: HTMLButtonElement) => void;
}) {
  return (
    <button
      type="button"
      className={styles.tagPlus}
      aria-label={label}
      title={label}
      aria-disabled={unavailable}
      aria-haspopup={opensPicker ? "dialog" : undefined}
      onClick={(event) => {
        if (!unavailable) onClick(event.currentTarget);
      }}
    >
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <path d="M6 2v8M2 6h8" stroke="currentColor" strokeWidth="1.25" />
      </svg>
    </button>
  );
}

export function TagFilters({
  tags,
  totalPins,
  filters,
  onChange,
  selection,
}: {
  tags: TagWithCount[] | null;
  totalPins: number | null;
  filters: string[];
  onChange: (names: string[]) => void;
  selection?: SelectionTagActions;
}) {
  const countId = useId();
  const options = new Map<string, { label: string; pinCount?: number }>(
    tags?.map((tag) => [tag.name, tag]),
  );
  for (const name of filters) {
    if (!options.has(name)) {
      options.set(name, { label: name, pinCount: tags ? 0 : undefined });
    }
  }
  if (options.size === 0 && !totalPins && !selection) return null;
  const counts = selection ? countAssignedTags(selection.pins) : null;
  const unavailable = !selection?.pins.length || selection.busy;
  const feedback = selection?.feedback;
  const retry = feedback?.retryLabel;

  return (
    <nav className={styles.filters} aria-label="Filter by tag">
      <div className={styles.filterRow}>
        <button
          type="button"
          className={controls.rowButton}
          aria-pressed={filters.length === 0}
          aria-label={filters.length ? "Clear filters" : "All pins"}
          aria-describedby={totalPins === null ? undefined : countId}
          onClick={() => onChange([])}
        >
          All pins
          {totalPins !== null && <PinCount count={totalPins} id={countId} />}
        </button>
        {selection && (
          <TagPlus
            label="Add tag to selected pins"
            unavailable={unavailable}
            opensPicker
            onClick={selection.onChoose}
          />
        )}
      </div>
      {[...options].map(([name, { label, pinCount }], index) => {
        const selected = filters.includes(name);
        const descriptionId = `${countId}-${index}`;
        return (
          <div className={styles.filterRow} key={name}>
            <button
              type="button"
              className={controls.rowButton}
              aria-label={label}
              aria-describedby={
                pinCount === undefined ? undefined : descriptionId
              }
              aria-pressed={selected}
              disabled={!selected && filters.length >= MAX_TAG_FILTERS}
              onClick={() =>
                onChange(
                  selected
                    ? filters.filter((tag) => tag !== name)
                    : [...filters, name],
                )
              }
            >
              {label}
              {pinCount !== undefined && (
                <PinCount count={pinCount} id={descriptionId} />
              )}
            </button>
            {selection && (
              <TagPlus
                label={`Add ${label} to selected pins`}
                unavailable={
                  unavailable || counts?.get(name) === selection.pins.length
                }
                onClick={() => selection.onApply(label)}
              />
            )}
          </div>
        );
      })}
      {selection && (
        <div className={feedback ? styles.tagFeedback : "sr-only"}>
          <p role="status">{retry ? "" : feedback?.message}</p>
          {retry && (
            <>
              <p role="alert">{feedback.message}</p>
              <button
                type="button"
                className={controls.textButton}
                disabled={selection.busy}
                onClick={() => selection.onApply(retry)}
              >
                Retry tag
              </button>
            </>
          )}
        </div>
      )}
    </nav>
  );
}
