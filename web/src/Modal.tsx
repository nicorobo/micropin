import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import controls from "./Controls.module.css";
import styles from "./Modal.module.css";

type Props = {
  title: string;
  wide?: boolean;
  dismissOnBackdrop?: boolean;
  busy?: boolean;
  onDismiss: () => void;
  returnFocus: HTMLElement | null;
  fallbackFocus: () => void;
  children: ReactNode;
};

function outsideDialog(dialog: HTMLDialogElement, x: number, y: number) {
  const { left, right, top, bottom } = dialog.getBoundingClientRect();
  return x < left || x >= right || y < top || y >= bottom;
}

export function Modal({
  title,
  wide,
  dismissOnBackdrop = false,
  busy = false,
  onDismiss,
  returnFocus,
  fallbackFocus,
  children,
}: Props) {
  const element = useRef<HTMLDialogElement>(null);
  const backdropPointer = useRef<{ id: number; x: number; y: number }>(null);
  const backdropClick = useRef(false);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = element.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => {
      dialog.close();
      queueMicrotask(() => {
        if (document.querySelector("dialog[open]")) return;
        if (
          returnFocus?.isConnected &&
          !returnFocus.matches(":disabled") &&
          returnFocus.getClientRects().length
        )
          returnFocus.focus();
        else fallbackFocus();
      });
    };
  }, [fallbackFocus, returnFocus]);

  return (
    <dialog
      ref={element}
      className={wide ? `${styles.modal} ${styles.wideModal}` : styles.modal}
      aria-labelledby={titleId}
      onPointerDownCapture={(event) => {
        backdropPointer.current = null;
        backdropClick.current = false;
        if (
          dismissOnBackdrop &&
          event.isPrimary &&
          event.button === 0 &&
          outsideDialog(event.currentTarget, event.clientX, event.clientY)
        ) {
          backdropPointer.current = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
          };
        }
      }}
      onPointerMoveCapture={(event) => {
        const start = backdropPointer.current;
        if (
          start?.id === event.pointerId &&
          (!outsideDialog(event.currentTarget, event.clientX, event.clientY) ||
            Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8)
        ) {
          backdropPointer.current = null;
        }
      }}
      onPointerCancelCapture={() => {
        backdropPointer.current = null;
        backdropClick.current = false;
      }}
      onPointerUpCapture={(event) => {
        const start = backdropPointer.current;
        backdropClick.current =
          start?.id === event.pointerId &&
          Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 8 &&
          outsideDialog(event.currentTarget, event.clientX, event.clientY);
        backdropPointer.current = null;
      }}
      onClick={(event) => {
        const dismiss = backdropClick.current;
        backdropClick.current = false;
        if (!busy && dismiss && event.target === event.currentTarget)
          onDismiss();
      }}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onDismiss();
      }}
    >
      <header className={styles.modalHeader}>
        <h2 id={titleId}>{title}</h2>
        <button
          type="button"
          className={controls.iconButton}
          onClick={onDismiss}
          disabled={busy}
          aria-label="Close"
          title="Close"
        >
          <span aria-hidden="true">×</span>
        </button>
      </header>
      {children}
    </dialog>
  );
}
