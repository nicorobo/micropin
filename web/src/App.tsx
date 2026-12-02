import { useCallback, useEffect, useRef, useState } from "react";
import { sourceUrlSchema, type Pin, type PinUpdate } from "../../shared/api";
import { AddPin } from "./AddPin";
import { BoardShell } from "./BoardShell";
import { BulkTag } from "./BulkTag";
import { Modal } from "./Modal";
import { PinDetails } from "./PinDetails";
import { PinGrid } from "./PinGrid";
import { Settings } from "./Settings";
import { TagFilters } from "./TagFilters";
import { UploadQueue } from "./UploadQueue";
import { pinMatchesFilters, useFilters, usePins, useTags } from "./useBoard";
import { useBoardSelection } from "./useBoardSelection";
import { usePinAutosave } from "./usePinAutosave";
import { useUploads } from "./useUploads";
import controls from "./Controls.module.css";
import feedback from "./Feedback.module.css";
import styles from "./Board.module.css";

type Dialog = {
  returnFocus: HTMLElement | null;
} & (
  | { kind: "add"; url?: string }
  | { kind: "detail"; pin: Pin }
  | { kind: "bulk-tag"; scope: string; returnFocus: HTMLElement }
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
        className={controls.secondaryButton}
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
  const [tagRevision, reviseTags] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState("");
  const { filters, changeFilters } = useFilters();
  const filterScope = JSON.stringify([...filters].sort());
  useEffect(() => {
    setDialog((current) =>
      current?.kind === "bulk-tag" && current.scope !== filterScope
        ? null
        : current,
    );
  }, [filterScope]);

  const board = usePins(filters);
  const { tags, totalPins, error: tagsError } = useTags(tagRevision);
  const refreshTags = useCallback(
    () => reviseTags((current) => current + 1),
    [],
  );
  const pinSaved = useCallback(
    (pin: Pin, update: PinUpdate) => {
      if (update.tagChanges || update.tags) {
        const focused = document.activeElement;
        if (
          focused instanceof HTMLElement &&
          focused.dataset.pinId === pin.id &&
          !pinMatchesFilters(pin, filters)
        ) {
          addButton.current?.focus();
        }
        refreshTags();
      }
      board.applyPin(pin);
      setDialog((current) =>
        current?.kind === "detail" && current.pin.id === pin.id
          ? { ...current, pin }
          : current,
      );
    },
    [board.applyPin, filters, refreshTags],
  );
  const autosave = usePinAutosave(pinSaved);
  const selection = useBoardSelection(
    filterScope,
    board.pins,
    autosave.applyTag,
    (updated, missing) => {
      board.applyPins(updated, missing);
      refreshTags();
    },
  );
  const { selected, dialogNotice } = selection;
  const pinCreated = useCallback(
    (pin: Pin, message: string) => {
      board.applyPin(pin);
      refreshTags();
      setNotice(message);
    },
    [board.applyPin, refreshTags],
  );
  const uploadSaved = useCallback(
    (file: File, pin: Pin) => pinCreated(pin, `Saved ${file.name}.`),
    [pinCreated],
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
  const detailPin =
    dialog?.kind === "detail"
      ? (board.pins.find(({ id }) => id === detailId) ?? dialog.pin)
      : null;
  const bulkDialog =
    dialog?.kind === "bulk-tag" && dialog.scope === filterScope ? dialog : null;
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
    if (detailId) autosave.flush(detailId);
    setDialog((current) =>
      current === dialog ||
      (current?.kind === "detail" && current.pin.id === detailId)
        ? null
        : current,
    );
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

  function openBulkTag(origin: HTMLButtonElement) {
    if (!selection.pins.length) return;
    selection.clearFeedback();
    setDialog({ kind: "bulk-tag", scope: filterScope, returnFocus: origin });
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
                    pins: selection.pins,
                    busy: selection.busy,
                    feedback: selection.sidebarFeedback,
                    onChoose: openBulkTag,
                    onApply: (label) => void selection.apply(label, "sidebar"),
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
          <div className={feedback.banner} role="alert">
            <span>Couldn’t load tags. {tagsError}</span>
            <button
              type="button"
              className={controls.textButton}
              onClick={refreshTags}
            >
              Try again
            </button>
          </div>
        )}
        <UploadQueue
          jobs={uploads.jobs}
          notice={notice}
          onRetry={uploads.retry}
          onDismiss={uploads.dismiss}
        />
        {autosave.failures
          .filter(({ id }) => id !== detailId)
          .map(({ id, error }) => (
            <div key={id} className={feedback.banner}>
              <span className={feedback.error} role="alert">
                Couldn’t save pin changes. {error}
              </span>
              <button
                type="button"
                className={controls.secondaryButton}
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
                className={controls.secondaryButton}
                onClick={selection.toggleMode}
              >
                {selected ? "Done" : "Select pins"}
              </button>
              {selected && (
                <p
                  className={dialogNotice ? styles.bulkTagNotice : "sr-only"}
                  role="status"
                >
                  {dialogNotice}
                </p>
              )}
            </div>
          )}
          {board.pins.length > 0 && (
            <PinGrid
              pins={board.pins}
              selected={selected}
              onSelect={selection.togglePin}
              onOpen={(pin, returnFocus) =>
                setDialog({ kind: "detail", pin, returnFocus })
              }
            />
          )}
          {board.error && (
            <div className={feedback.banner} role="alert">
              <span>{board.error}</span>
              <button
                type="button"
                className={controls.secondaryButton}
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
                    className={controls.secondaryButton}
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
            onSaved={(pin) => {
              pinCreated(pin, "Pin saved.");
              close();
            }}
          />
        </Modal>
      )}
      {dialog?.kind === "detail" && detailPin && (
        <Modal
          title="Pin details"
          wide
          dismissOnBackdrop
          onDismiss={close}
          returnFocus={dialog.returnFocus}
          fallbackFocus={restoreFocus}
        >
          <PinDetails
            pin={detailPin}
            editor={autosave.editor(detailPin)}
            availableTags={tags}
            tagsError={tagsError}
            onRetryTags={refreshTags}
            onDelete={() => deleteDetail(detailPin)}
          />
        </Modal>
      )}
      {bulkDialog && (
        <BulkTag
          pins={selection.pins}
          tags={tags}
          tagsError={tagsError}
          onRetryTags={refreshTags}
          busy={selection.busy}
          onApply={async (label) => {
            if (await selection.apply(label, "dialog")) close();
          }}
          onDismiss={close}
          returnFocus={bulkDialog.returnFocus}
          fallbackFocus={restoreSelectionFocus}
        />
      )}
    </>
  );
}
