import { useCallback, useEffect, useRef, useState } from "react";
import { sourceUrlSchema, type Pin, type Tag } from "../../shared/api";
import { AddPin } from "./AddPin";
import { Modal } from "./Modal";
import { PinDetails } from "./PinDetails";
import { SourceLink } from "./SourceLink";
import { tagLimit, useFilters, usePins, useTags } from "./useBoard";
import { useUploads } from "./useUploads";
import styles from "./Board.module.css";

type Dialog = {
  returnFocus: HTMLElement | null;
} & ({ kind: "add"; url?: string } | { kind: "detail"; pin: Pin });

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

function Thumbnail({ pin, index }: { pin: Pin; index: number }) {
  const thumbnails = [...pin.media.thumbnails].sort((a, b) => a.size - b.size);
  const sources = new Map(thumbnails.map(({ width, url }) => [width, url]));
  const stretch = Math.max(
    1,
    pin.media.original.width / pin.media.original.height,
  );
  const tileSize = [
    `(max-width: 479px) ${46 * stretch}vw`,
    `(max-width: 759px) ${30 * stretch}vw`,
    `(max-width: 1059px) ${23 * stretch}vw`,
    `(max-width: 1299px) ${18 * stretch}vw`,
    `(max-width: 1535px) ${15 * stretch}vw`,
    `${228 * stretch}px`,
  ].join(", ");
  return (
    <img
      src={thumbnails[0].url}
      srcSet={[...sources].map(([width, url]) => `${url} ${width}w`).join(", ")}
      sizes={tileSize}
      width={thumbnails[0].width}
      height={thumbnails[0].height}
      alt=""
      loading={index < 2 ? "eager" : "lazy"}
      decoding="async"
    />
  );
}

function PinTile({
  pin,
  index,
  onOpen,
}: {
  pin: Pin;
  index: number;
  onOpen: (button: HTMLButtonElement) => void;
}) {
  const note = pin.note.trim().split("\n", 1)[0].slice(0, 80);
  return (
    <li className={styles.tile}>
      <button
        type="button"
        className={styles.tileImage}
        aria-label={note ? `Open pin: ${note}` : `Open pin ${index + 1}`}
        data-pin-id={pin.id}
        onClick={(event) => onOpen(event.currentTarget)}
      >
        <Thumbnail pin={pin} index={index} />
      </button>
      {pin.provider === "spotify" && pin.sourceUrl && (
        <SourceLink compact url={pin.sourceUrl} provider={pin.provider} />
      )}
    </li>
  );
}

function TagFilters({
  tags,
  filters,
  onChange,
}: {
  tags: Tag[];
  filters: string[];
  onChange: (names: string[]) => void;
}) {
  const options = new Map(tags.map(({ name, label }) => [name, label]));
  for (const name of filters) if (!options.has(name)) options.set(name, name);
  if (options.size === 0) return null;

  return (
    <nav className={styles.filters} aria-label="Filter by tag">
      <button
        type="button"
        className={styles.chip}
        aria-pressed={filters.length === 0}
        aria-label={filters.length ? "Clear filters" : "All pins"}
        onClick={() => onChange([])}
      >
        All pins
      </button>
      {[...options].map(([name, label]) => {
        const selected = filters.includes(name);
        return (
          <button
            type="button"
            key={name}
            className={styles.chip}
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
          </button>
        );
      })}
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
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [revision, revise] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState("");
  const { filters, changeFilters } = useFilters();
  const board = usePins(filters, revision);
  const { tags, error: tagsError } = useTags(revision);
  const refresh = useCallback(() => revise((current) => current + 1), []);
  const uploadSaved = useCallback(
    (file: File) => {
      setNotice(`Saved ${file.name}.`);
      refresh();
    },
    [refresh],
  );
  const uploads = useUploads(uploadSaved);

  const openAdd = useCallback((url?: string) => {
    const returnFocus = document.activeElement;
    setDialog({
      kind: "add",
      url,
      returnFocus: returnFocus instanceof HTMLElement ? returnFocus : null,
    });
  }, []);
  const restoreFocus = useCallback(() => {
    if (dialog?.kind === "detail") {
      const updatedTile = document.querySelector<HTMLElement>(
        `[data-pin-id="${dialog.pin.id}"]`,
      );
      if (updatedTile) {
        updatedTile.focus();
        return;
      }
    }
    addButton.current?.focus();
  }, [dialog]);
  function close() {
    setDialog((current) => (current === dialog ? null : current));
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
      <header className={styles.masthead}>
        <div className={styles.mastheadInner}>
          <span className={styles.brand}>
            <span className={styles.brandMark} aria-hidden="true">
              <span />
            </span>
            Micropin
          </span>
          <button
            ref={addButton}
            type="button"
            className={styles.primaryButton}
            onClick={() => openAdd()}
          >
            <span aria-hidden="true" className={styles.plus}>
              +
            </span>
            Add pin
          </button>
        </div>
      </header>
      <main className={styles.main} aria-label="Image board">
        <div className={styles.boardHeading}>
          <h1>Board</h1>
          <TagFilters tags={tags} filters={filters} onChange={changeFilters} />
        </div>
        {tagsError && (
          <div className={styles.banner} role="alert">
            <span>Couldn’t load tags. {tagsError}</span>
            <button
              type="button"
              className={styles.textButton}
              onClick={refresh}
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
        <section aria-label="Pins" aria-busy={board.busy}>
          {board.pins.length > 0 && (
            <ul className={styles.grid} aria-label="Saved pins">
              {board.pins.map((pin, index) => (
                <PinTile
                  key={pin.id}
                  pin={pin}
                  index={index}
                  onOpen={(returnFocus) =>
                    setDialog({ kind: "detail", pin, returnFocus })
                  }
                />
              ))}
            </ul>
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
      </main>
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
          onDismiss={close}
          returnFocus={dialog.returnFocus}
          fallbackFocus={restoreFocus}
        >
          <PinDetails
            initialPin={dialog.pin}
            onChange={refresh}
            onDelete={() => {
              setNotice("Pin deleted.");
              refresh();
              close();
            }}
          />
        </Modal>
      )}
    </>
  );
}
