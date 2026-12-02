import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  sourceUrlSchema,
  type Pin,
  type PinUpdate,
  type TagWithCount,
} from "../../shared/api";
import { AddPin } from "./AddPin";
import { errorMessage } from "./api";
import { BoardShell } from "./BoardShell";
import { BulkTag } from "./BulkTag";
import { Modal } from "./Modal";
import { PinDetails } from "./PinDetails";
import { PinGrid } from "./PinGrid";
import { Settings } from "./Settings";
import {
  countAssignedTags,
  tagLimit,
  useFilters,
  usePins,
  useTags,
} from "./useBoard";
import { usePinAutosave } from "./usePinAutosave";
import { useUploads } from "./useUploads";
import styles from "./Board.module.css";

type Dialog = {
  returnFocus: HTMLElement | null;
} & (
  | { kind: "add"; url?: string }
  | { kind: "detail"; pin: Pin }
  | { kind: "bulk-tag"; pins: Pin[]; returnFocus: HTMLElement }
);

function editingText(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(
      target.closest(
        "input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='textbox']",
      ),
    )
  );
}

function PinCount({ count, id }: { count: number; id: string }) {
  return (
    <span className={styles.tagCount} id={id}>
      {count.toLocaleString()}
      <span className={styles.srOnly}>{count === 1 ? " pin" : " pins"}</span>
    </span>
  );
}

type SidebarTagFeedback = {
  message: string;
  retry?: { label: string; pins: Pin[] };
};

type SelectionTagActions = {
  pins: Pin[];
  busy: boolean;
  feedback: SidebarTagFeedback | null;
  onChoose: (origin: HTMLButtonElement) => void;
  onApply: (label: string, pins: Pin[]) => void;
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

function TagFilters({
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
  const retry = feedback?.retry;

  return (
    <nav className={styles.filters} aria-label="Filter by tag">
      <div className={styles.filterRow}>
        <button
          type="button"
          className={styles.chip}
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
              className={styles.chip}
              aria-label={label}
              aria-describedby={
                pinCount === undefined ? undefined : descriptionId
              }
              aria-pressed={selected}
              disabled={!selected && filters.length >= tagLimit}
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
                onClick={() => selection.onApply(label, selection.pins)}
              />
            )}
          </div>
        );
      })}
      {selection && (
        <div className={feedback ? styles.tagFeedback : styles.srOnly}>
          <p role="status">{retry ? "" : feedback?.message}</p>
          {retry && (
            <>
              <p role="alert">{feedback.message}</p>
              <button
                type="button"
                className={styles.textButton}
                disabled={selection.busy}
                onClick={() => selection.onApply(retry.label, retry.pins)}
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

function PageEnd({
  busy,
  autoLoad,
  onLoad,
}: {
  busy: boolean;
  autoLoad: boolean;
  onLoad: () => void;
}) {
  const marker = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (
      !autoLoad ||
      busy ||
      !marker.current ||
      !("IntersectionObserver" in window)
    )
      return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        onLoad();
      },
      { rootMargin: "240px 0px" },
    );
    observer.observe(marker.current);
    return () => observer.disconnect();
  }, [autoLoad, busy, onLoad]);

  return (
    <div ref={marker} className={styles.pageEnd}>
      <button
        type="button"
        className={styles.secondaryButton}
        disabled={busy}
        onClick={onLoad}
      >
        {busy ? "Loading more…" : "Load more"}
      </button>
    </div>
  );
}

export function App() {
  const addButton = useRef<HTMLButtonElement>(null);
  const selectButton = useRef<HTMLButtonElement>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [revision, revise] = useState(0);
  const [tagRevision, reviseTags] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<Map<string, Pin> | null>(null);
  const [bulkNotice, setBulkNotice] = useState("");
  const [sidebarFeedback, setSidebarFeedback] =
    useState<SidebarTagFeedback | null>(null);
  const [bulkSaving, setBulkSaving] = useState(false);
  const { filters, changeFilters } = useFilters();
  const filterScope = JSON.stringify([...filters].sort());
  useEffect(() => {
    setSelected(null);
    setBulkNotice("");
    setSidebarFeedback(null);
    setDialog((current) => (current?.kind === "bulk-tag" ? null : current));
  }, [filterScope]);

  const board = usePins(filters, revision);
  const loadedSelection = selected?.size
    ? new Map(board.pins.map((pin) => [pin.id, pin]))
    : null;
  const selectedPins = [...(selected?.values() ?? [])].map(
    (pin) => loadedSelection?.get(pin.id) ?? pin,
  );
  const { tags, totalPins, error: tagsError } = useTags(tagRevision);
  const refreshTags = useCallback(
    () => reviseTags((current) => current + 1),
    [],
  );
  const refresh = useCallback(() => {
    revise((current) => current + 1);
    refreshTags();
  }, [refreshTags]);
  const pinSaved = useCallback(
    (pin: Pin, update: PinUpdate) => {
      if (update.tagChanges) {
        const focused = document.activeElement;
        if (
          focused instanceof HTMLElement &&
          focused.dataset.pinId === pin.id &&
          filters.some((name) => !pin.tags.some((tag) => tag.name === name))
        ) {
          addButton.current?.focus();
        }
        refreshTags();
      }
      board.applyPin(pin);
    },
    [board.applyPin, filters, refreshTags],
  );
  const autosave = usePinAutosave(pinSaved);
  const uploadSaved = useCallback(
    (file: File) => {
      setNotice(`Saved ${file.name}.`);
      refresh();
    },
    [refresh],
  );
  const uploads = useUploads(uploadSaved);

  const openAdd = useCallback(
    (url?: string, origin: Element | null = document.activeElement) => {
      setDialog({
        kind: "add",
        url,
        returnFocus:
          origin instanceof HTMLElement && origin !== document.body
            ? origin
            : null,
      });
    },
    [],
  );
  const detailId = dialog?.kind === "detail" ? dialog.pin.id : undefined;
  const restoreFocus = useCallback(() => {
    const tile = detailId
      ? document.querySelector<HTMLElement>(`[data-pin-id="${detailId}"]`)
      : null;
    (tile ?? addButton.current)?.focus();
  }, [detailId]);
  const restoreSelectionFocus = useCallback(() => {
    (selectButton.current ?? addButton.current)?.focus();
  }, []);

  function close() {
    if (dialog?.kind === "detail") autosave.flush(dialog.pin.id);
    setDialog((current) => (current === dialog ? null : current));
  }

  async function deleteDetail(pin: Pin) {
    await autosave.remove(pin);
    board.removePin(pin.id);
    refreshTags();
    setNotice("Pin deleted.");
    if (
      document.activeElement instanceof HTMLElement &&
      document.activeElement.dataset.pinId === pin.id
    ) {
      addButton.current?.focus();
    }
    setDialog((current) =>
      current?.kind === "detail" && current.pin.id === pin.id ? null : current,
    );
  }

  function toggleSelected(pin: Pin) {
    setBulkNotice("");
    setSidebarFeedback(null);
    setSelected((current) => {
      if (!current) return null;
      const next = new Map(current);
      if (next.has(pin.id)) next.delete(pin.id);
      else next.set(pin.id, pin);
      return next;
    });
  }

  function openBulkTag(origin: HTMLButtonElement) {
    if (!selectedPins.length) return;
    setSidebarFeedback(null);
    setDialog({ kind: "bulk-tag", pins: selectedPins, returnFocus: origin });
  }

  async function applyBulkTag(pins: Pin[], label: string) {
    setBulkNotice("");
    setBulkSaving(true);
    try {
      const { results } = await autosave.applyTag(
        pins.map(({ id }) => id),
        label,
      );
      const counts = { added: 0, already_tagged: 0, at_limit: 0, missing: 0 };
      const updated: Pin[] = [];
      const missing: string[] = [];
      for (const result of results) {
        counts[result.status]++;
        if (result.status === "missing") missing.push(result.id);
        else updated.push(result.pin);
      }
      board.applyPins(updated, missing);
      refreshTags();
      setSelected((current) => {
        if (!current) return null;
        const next = new Map(current);
        for (const pin of updated) {
          if (next.has(pin.id)) next.set(pin.id, pin);
        }
        for (const id of missing) next.delete(id);
        return next;
      });
      const summary = [
        `Added to ${counts.added} ${counts.added === 1 ? "pin" : "pins"}.`,
      ];
      if (counts.already_tagged)
        summary.push(`${counts.already_tagged} already had this tag.`);
      if (counts.at_limit) summary.push(`${counts.at_limit} at the tag limit.`);
      if (counts.missing)
        summary.push(`${counts.missing} no longer available.`);
      return summary.join(" ");
    } finally {
      setBulkSaving(false);
    }
  }

  async function applySidebarTag(label: string, pins: Pin[]) {
    setSidebarFeedback({ message: `Adding “${label}”…` });
    try {
      setSidebarFeedback({ message: await applyBulkTag(pins, label) });
    } catch (error) {
      setSidebarFeedback({
        message: errorMessage(error),
        retry: { label, pins },
      });
    }
  }

  useEffect(() => {
    function paste(event: ClipboardEvent) {
      if (dialog || event.defaultPrevented || editingText(event.target)) return;
      const input = event.clipboardData?.getData("text/plain").trim();
      if (!input || !sourceUrlSchema.safeParse(input).success) return;
      event.preventDefault();
      openAdd(input);
    }
    function dragOver(event: DragEvent) {
      if (
        event.defaultPrevented ||
        editingText(event.target) ||
        !event.dataTransfer?.types.includes("Files")
      )
        return;
      event.preventDefault();
      event.dataTransfer.dropEffect = dialog ? "none" : "copy";
      if (!dialog) setDragging(true);
    }
    function dragLeave(event: DragEvent) {
      if (!event.relatedTarget) setDragging(false);
    }
    function drop(event: DragEvent) {
      setDragging(false);
      if (event.defaultPrevented || editingText(event.target)) return;
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (!files.length) return;
      event.preventDefault();
      if (!dialog) uploads.add(files);
    }
    function clearDrag() {
      setDragging(false);
    }
    document.addEventListener("paste", paste);
    document.addEventListener("dragover", dragOver);
    document.addEventListener("dragleave", dragLeave);
    document.addEventListener("drop", drop);
    window.addEventListener("blur", clearDrag);
    return () => {
      document.removeEventListener("paste", paste);
      document.removeEventListener("dragover", dragOver);
      document.removeEventListener("dragleave", dragLeave);
      document.removeEventListener("drop", drop);
      window.removeEventListener("blur", clearDrag);
    };
  }, [dialog, openAdd, uploads.add]);

  const pending = uploads.jobs.filter((job) => !job.error).length;
  return (
    <>
      <BoardShell
        filters={
          <TagFilters
            tags={tags}
            totalPins={totalPins}
            filters={filters}
            onChange={changeFilters}
            selection={
              selected
                ? {
                    pins: selectedPins,
                    busy: bulkSaving,
                    feedback: sidebarFeedback,
                    onChoose: openBulkTag,
                    onApply: (label, pins) => void applySidebarTag(label, pins),
                  }
                : undefined
            }
          />
        }
        settings={<Settings />}
        addButtonRef={addButton}
        onAdd={() => openAdd(undefined, addButton.current)}
      >
        {tagsError && (
          <div className={styles.banner} role="alert">
            <span>Couldn’t load tags. {tagsError}</span>
            <button
              type="button"
              className={styles.textButton}
              onClick={refreshTags}
            >
              Try again
            </button>
          </div>
        )}
        <p className={styles.srOnly} role="status">
          {pending
            ? `Uploading ${pending} ${pending === 1 ? "image" : "images"}`
            : notice}
        </p>
        {uploads.jobs.length > 0 && (
          <ul className={styles.uploadQueue} aria-label="Uploads">
            {uploads.jobs.map((job) => (
              <li key={job.key} className={styles.banner}>
                <span>
                  <strong>{job.file.name}</strong>
                  <br />
                  <span
                    className={job.error ? styles.error : styles.muted}
                    role={job.error ? "alert" : undefined}
                  >
                    {job.error || "Uploading…"}
                  </span>
                </span>
                {job.error && (
                  <div className={styles.queueActions}>
                    {job.retryable && (
                      <button
                        type="button"
                        className={styles.secondaryButton}
                        onClick={() => uploads.retry(job)}
                      >
                        Retry
                      </button>
                    )}
                    <button
                      type="button"
                      className={styles.textButton}
                      onClick={() => uploads.dismiss(job.key)}
                    >
                      Dismiss
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {autosave.failures
          .filter(({ id }) => id !== detailId)
          .map(({ id, error }) => (
            <div key={id} className={styles.banner}>
              <span className={styles.error} role="alert">
                Couldn’t save pin changes. {error}
              </span>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => autosave.retry(id)}
              >
                Retry save
              </button>
            </div>
          ))}
        <section aria-label="Pins" aria-busy={board.busy}>
          {(selected || board.pins.length > 0) && (
            <div
              className={styles.selectionBar}
              data-selecting={Boolean(selected)}
            >
              {selected && (
                <span className={styles.selectionCount} role="status">
                  {selected.size} selected
                </span>
              )}
              <button
                ref={selectButton}
                type="button"
                className={styles.secondaryButton}
                onClick={() => {
                  setBulkNotice("");
                  setSidebarFeedback(null);
                  setSelected((current) => (current ? null : new Map()));
                }}
              >
                {selected ? "Done" : "Select pins"}
              </button>
              {selected && (
                <p
                  className={bulkNotice ? styles.bulkTagNotice : styles.srOnly}
                  role="status"
                >
                  {bulkNotice}
                </p>
              )}
            </div>
          )}
          {board.pins.length > 0 && (
            <PinGrid
              pins={board.pins}
              selected={selected ?? undefined}
              onSelect={toggleSelected}
              onOpen={(pin, returnFocus) =>
                setDialog({ kind: "detail", pin, returnFocus })
              }
            />
          )}
          {board.error && (
            <div className={styles.banner} role="alert">
              <span>{board.error}</span>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={board.retry}
              >
                Try again
              </button>
            </div>
          )}
          {!board.pins.length &&
            !board.error &&
            (board.busy ? (
              <p className={styles.loading} role="status">
                Loading pins…
              </p>
            ) : (
              <div className={styles.empty}>
                <span className={styles.emptyMark} aria-hidden="true">
                  <span />
                </span>
                <h2>
                  {filters.length
                    ? "No pins match these tags"
                    : "Your board is empty"}
                </h2>
                {filters.length ? (
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => changeFilters([])}
                  >
                    Clear tag filters
                  </button>
                ) : (
                  <p>
                    Drop an image anywhere, or use Add pin to choose a file or
                    add a link.
                  </p>
                )}
              </div>
            ))}
          {!board.error && board.nextCursor && (
            <PageEnd
              busy={board.busy}
              autoLoad={board.pins.length > 0}
              onLoad={board.loadMore}
            />
          )}
        </section>
      </BoardShell>
      {dragging && (
        <div className={styles.dragOverlay} aria-hidden="true">
          <span>Drop to add images</span>
        </div>
      )}
      {dialog?.kind === "add" && (
        <Modal
          title="Add pin"
          onDismiss={close}
          returnFocus={dialog.returnFocus}
          fallbackFocus={restoreFocus}
        >
          <AddPin
            initialUrl={dialog.url}
            onUpload={(files, source) => {
              uploads.add(files, source);
              close();
            }}
            onSaved={() => {
              setNotice("Pin saved.");
              refresh();
              close();
            }}
          />
        </Modal>
      )}
      {dialog?.kind === "detail" && (
        <Modal
          title="Pin details"
          wide
          dismissOnBackdrop
          onDismiss={close}
          returnFocus={dialog.returnFocus}
          fallbackFocus={restoreFocus}
        >
          <PinDetails
            pin={dialog.pin}
            editor={autosave.editor(dialog.pin)}
            availableTags={tags}
            tagsError={tagsError}
            onRetryTags={refreshTags}
            onDelete={() => deleteDetail(dialog.pin)}
          />
        </Modal>
      )}
      {dialog?.kind === "bulk-tag" && (
        <BulkTag
          pins={dialog.pins}
          tags={tags}
          tagsError={tagsError}
          onRetryTags={refreshTags}
          busy={bulkSaving}
          onApply={async (label) => {
            setBulkNotice(await applyBulkTag(dialog.pins, label));
            close();
          }}
          onDismiss={close}
          returnFocus={dialog.returnFocus}
          fallbackFocus={restoreSelectionFocus}
        />
      )}
    </>
  );
}
