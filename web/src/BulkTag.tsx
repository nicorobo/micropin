import { useState } from "react";
import { normalizeTag, type Pin, type Tag } from "../../shared/api";
import { errorMessage } from "./api";
import { Modal } from "./Modal";
import { TagPicker } from "./TagPicker";
import { countAssignedTags } from "./useBoardSelection";
import controls from "./Controls.module.css";
import feedback from "./Feedback.module.css";
import modal from "./Modal.module.css";
import styles from "./BulkTag.module.css";

type Props = {
  pins: Pin[];
  tags: Tag[] | null;
  tagsError: string;
  onRetryTags: () => void;
  busy: boolean;
  onApply: (label: string) => Promise<void>;
  onDismiss: () => void;
  returnFocus: HTMLElement;
  fallbackFocus: () => void;
};

export function BulkTag({
  pins,
  tags,
  tagsError,
  onRetryTags,
  busy,
  onApply,
  onDismiss,
  returnFocus,
  fallbackFocus,
}: Props) {
  const [label, setLabel] = useState("");
  const [error, setError] = useState("");
  const counts = countAssignedTags(pins);
  const selected = normalizeTag(label);
  const canApply =
    label && pins.length > 0 && counts.get(selected) !== pins.length;

  async function apply() {
    setError("");
    try {
      await onApply(label);
    } catch (error) {
      setError(errorMessage(error));
    }
  }

  return (
    <Modal
      title="Add tag to selected pins"
      busy={busy}
      onDismiss={onDismiss}
      returnFocus={returnFocus}
      fallbackFocus={fallbackFocus}
    >
      <div className={modal.body}>
        <TagPicker
          tags={tags}
          error={tagsError}
          onRetry={onRetryTags}
          counts={counts}
          pinCount={pins.length}
          selected={selected}
          onPick={setLabel}
          disabled={busy}
        />
        {error && (
          <p className={feedback.error} role="alert">
            {error}
          </p>
        )}
        <div className={styles.bulkTagActions}>
          {label && <span>{label}</span>}
          <button
            type="button"
            className={controls.primaryButton}
            disabled={busy || !canApply}
            onClick={() => void apply()}
          >
            {busy
              ? "Applying…"
              : `Apply to ${pins.length} ${pins.length === 1 ? "pin" : "pins"}`}
          </button>
        </div>
      </div>
    </Modal>
  );
}
