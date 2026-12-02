import { useEffect, useId, useRef, useState } from "react";
import {
  MAX_PIN_TAGS,
  normalizeTag,
  type Pin,
  type Tag,
} from "../../shared/api";
import { errorMessage } from "./api";
import { SourceLink } from "./SourceLink";
import { TagPicker } from "./TagPicker";
import type { PinEditor } from "./usePinAutosave";
import styles from "./Board.module.css";

type Props = {
  pin: Pin;
  editor: PinEditor;
  availableTags: Tag[] | null;
  tagsError: string;
  onRetryTags: () => void;
  onDelete: () => Promise<void>;
};

export function PinDetails({
  pin,
  editor,
  availableTags,
  tagsError,
  onRetryTags,
  onDelete,
}: Props) {
  const { note, tags, status, error } = editor;
  const tagLabel = useRef<HTMLParagraphElement>(null);
  const labelId = useId();
  const [actual, setActual] = useState(false);
  const [requestingDeletion, setRequestingDeletion] = useState(false);
  const deleting = requestingDeletion || editor.deleting;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const cancelDelete = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const { original } = pin.media;

  useEffect(() => {
    if (confirmDelete) cancelDelete.current?.focus();
  }, [confirmDelete]);

  async function remove() {
    if (deleting) return;
    setRequestingDeletion(true);
    setDeleteError("");
    try {
      await onDelete();
    } catch (error) {
      setDeleteError(errorMessage(error));
    } finally {
      setRequestingDeletion(false);
    }
  }

  return (
    <div className={styles.detailLayout}>
      <section className={styles.detailMedia} aria-label="Image">
        <div
          className={
            actual
              ? `${styles.detailCanvas} ${styles.actualSize}`
              : styles.detailCanvas
          }
          aria-label="Original image"
          role={actual ? "region" : undefined}
          tabIndex={actual ? 0 : undefined}
        >
          <img
            src={original.url}
            width={original.width}
            height={original.height}
            alt={note.trim() ? note.trim().slice(0, 120) : "Saved pin image"}
          />
        </div>
        <div className={styles.imageToolbar}>
          <span>
            {original.width} × {original.height} px
          </span>
          <button
            type="button"
            className={styles.secondaryButton}
            aria-pressed={actual}
            onClick={() => setActual(!actual)}
          >
            Original size
          </button>
        </div>
      </section>
      <div className={styles.detailFields}>
        {pin.sourceUrl && (
          <SourceLink url={pin.sourceUrl} provider={pin.provider} />
        )}
        <fieldset disabled={deleting}>
          <label htmlFor="pin-note">Note</label>
          <textarea
            id="pin-note"
            rows={4}
            maxLength={10_000}
            value={note}
            placeholder="Add a note"
            onChange={(event) => editor.setNote(event.target.value)}
          />
          <div className={styles.tagFields}>
            <p
              id={labelId}
              ref={tagLabel}
              tabIndex={-1}
              className={styles.fieldLabel}
            >
              Tags
            </p>
            {tags.length > 0 && (
              <ul className={styles.editableTags} aria-labelledby={labelId}>
                {tags.map((tag) => (
                  <li key={normalizeTag(tag)}>
                    <span>{tag}</span>
                    <button
                      type="button"
                      aria-label={`Remove tag ${tag}`}
                      onClick={() =>
                        editor.setTags(tags.filter((item) => item !== tag))
                      }
                    >
                      <span aria-hidden="true">×</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <TagPicker
              tags={availableTags}
              error={tagsError}
              onRetry={onRetryTags}
              counts={new Map(tags.map((tag) => [normalizeTag(tag), 1]))}
              pinCount={1}
              disabled={tags.length >= MAX_PIN_TAGS}
              onPick={(tag) => {
                if (tags.length + 1 === MAX_PIN_TAGS) tagLabel.current?.focus();
                editor.setTags([...tags, tag]);
              }}
            />
            {tags.length >= MAX_PIN_TAGS && (
              <p className={styles.muted}>
                Each pin can have up to {MAX_PIN_TAGS} tags.
              </p>
            )}
          </div>
        </fieldset>
        {error && !deleting && (
          <div>
            <p className={styles.error} role="alert">
              {error}
            </p>
            <button
              type="button"
              className={styles.textButton}
              onClick={editor.retry}
            >
              Retry save
            </button>
          </div>
        )}
        <p
          className={styles.muted}
          role="status"
          hidden={!deleting && (status === "idle" || status === "failed")}
        >
          {deleting
            ? "Deleting…"
            : status === "saved"
              ? "Changes saved."
              : "Saving…"}
        </p>
        <div className={styles.deleteArea}>
          {deleteError && (
            <p className={styles.error} role="alert">
              {deleteError}
            </p>
          )}
          {confirmDelete && (
            <div className={styles.deletePrompt}>
              <p>Delete this image and its note and tags?</p>
              <div className={styles.actions}>
                <button
                  type="button"
                  ref={cancelDelete}
                  disabled={deleting}
                  className={styles.secondaryButton}
                  onClick={() => {
                    setConfirmDelete(false);
                    setDeleteError("");
                    queueMicrotask(() => deleteButton.current?.focus());
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.dangerButton}
                  disabled={deleting}
                  onClick={() => void remove()}
                >
                  Delete permanently
                </button>
              </div>
            </div>
          )}
          <button
            type="button"
            ref={deleteButton}
            className={styles.textButton}
            hidden={confirmDelete}
            disabled={deleting}
            onClick={() => setConfirmDelete(true)}
          >
            Delete pin
          </button>
        </div>
      </div>
    </div>
  );
}
