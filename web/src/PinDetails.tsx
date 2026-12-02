import { useEffect, useRef, useState } from "react";
import {
  normalizeTag,
  pinUpdateSchema,
  tagLabelSchema,
  type Pin,
} from "../../shared/api";
import { deletePin, errorMessage, updatePin } from "./api";
import { SourceLink } from "./SourceLink";
import { tagLimit } from "./useBoard";
import styles from "./Board.module.css";

type Props = {
  initialPin: Pin;
  onChange: () => void;
  onDelete: () => void;
};

function appendTag(tags: string[], newTag: string) {
  const tag = tagLabelSchema.safeParse(newTag);
  if (!tag.success) throw new Error("Use a tag between 1 and 48 characters.");
  if (tags.some((label) => normalizeTag(label) === normalizeTag(tag.data)))
    return tags;
  if (tags.length >= tagLimit)
    throw new Error("Each pin can have up to 20 tags.");
  return [...tags, tag.data];
}

export function PinDetails({ initialPin, onChange, onDelete }: Props) {
  const [pin, setPin] = useState(initialPin);
  const [note, setNote] = useState(pin.note);
  const [tags, setTags] = useState(pin.tags.map(({ label }) => label));
  const [pendingTag, setPendingTag] = useState("");
  const [actual, setActual] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [failure, setFailure] = useState("");
  const [status, setStatus] = useState("");
  const cancelDelete = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const { original } = pin.media;

  useEffect(() => {
    if (confirmDelete) cancelDelete.current?.focus();
  }, [confirmDelete]);

  function addTag() {
    setFailure("");
    setStatus("");
    try {
      setTags(appendTag(tags, pendingTag));
      setPendingTag("");
    } catch (error) {
      setFailure(errorMessage(error));
    }
  }

  async function save() {
    if (busy) return;
    setStatus("");
    setFailure("");
    try {
      const nextTags = pendingTag.trim() ? appendTag(tags, pendingTag) : tags;
      const update = pinUpdateSchema.safeParse({ note, tags: nextTags });
      if (!update.success)
        throw new Error("Keep your note under 10,000 characters.");
      setBusy(true);
      const edited = await updatePin(pin.id, update.data);
      setPin(edited);
      setNote(edited.note);
      setTags(edited.tags.map(({ label }) => label));
      setPendingTag("");
      setStatus("Changes saved.");
      onChange();
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (busy) return;
    setBusy(true);
    setStatus("");
    setFailure("");
    try {
      await deletePin(pin.id);
      onDelete();
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      setBusy(false);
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
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <fieldset disabled={busy}>
            <label htmlFor="pin-note">Note</label>
            <textarea
              id="pin-note"
              rows={5}
              value={note}
              placeholder="Add a note"
              onChange={(event) => {
                setNote(event.target.value);
                setStatus("");
              }}
            />
            <div className={styles.tagFields}>
              <p id="pin-tag-label" className={styles.fieldLabel}>
                Tags
              </p>
              {tags.length > 0 && (
                <ul
                  className={styles.editableTags}
                  aria-labelledby="pin-tag-label"
                >
                  {tags.map((tag) => (
                    <li key={normalizeTag(tag)}>
                      <span>{tag}</span>
                      <button
                        type="button"
                        aria-label={`Remove tag ${tag}`}
                        onClick={() => {
                          setTags(tags.filter((item) => item !== tag));
                          setStatus("");
                        }}
                      >
                        <span aria-hidden="true">×</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className={styles.tagInputRow}>
                <input
                  type="text"
                  aria-label="Add a tag"
                  placeholder="New tag"
                  value={pendingTag}
                  onChange={(event) => {
                    setPendingTag(event.target.value);
                    setStatus("");
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.nativeEvent.isComposing)
                      return;
                    event.preventDefault();
                    if (pendingTag.trim()) addTag();
                  }}
                />
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={!pendingTag.trim()}
                  onClick={addTag}
                >
                  Add tag
                </button>
              </div>
            </div>
            <button className={styles.primaryButton} type="submit">
              Save changes
            </button>
          </fieldset>
        </form>
        {failure && (
          <p className={styles.error} role="alert">
            {failure}
          </p>
        )}
        {status && (
          <p className={styles.muted} role="status">
            {status}
          </p>
        )}
        <div className={styles.deleteArea}>
          {confirmDelete && (
            <div className={styles.deletePrompt}>
              <p>Delete this image and its note and tags?</p>
              <div className={styles.actions}>
                <button
                  type="button"
                  ref={cancelDelete}
                  disabled={busy}
                  className={styles.secondaryButton}
                  onClick={() => {
                    setConfirmDelete(false);
                    queueMicrotask(() => deleteButton.current?.focus());
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.dangerButton}
                  disabled={busy}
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
            disabled={busy}
            onClick={() => setConfirmDelete(true)}
          >
            Delete pin
          </button>
        </div>
      </div>
    </div>
  );
}
