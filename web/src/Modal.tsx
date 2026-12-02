import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import styles from "./Board.module.css";

type Props = {
  title: string;
  wide?: boolean;
  onDismiss: () => void;
  returnFocus: HTMLElement | null;
  fallbackFocus: () => void;
  children: ReactNode;
};

export function Modal({
  title,
  wide,
  onDismiss,
  returnFocus,
  fallbackFocus,
  children,
}: Props) {
  const element = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = element.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => {
      dialog.close();
      queueMicrotask(() => {
        if (document.querySelector("dialog[open]")) return;
        if (returnFocus?.isConnected) returnFocus.focus();
        else fallbackFocus();
      });
    };
  }, [fallbackFocus, returnFocus]);

  return (
    <dialog
      ref={element}
      className={wide ? `${styles.modal} ${styles.wideModal}` : styles.modal}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onDismiss();
      }}
    >
      <header className={styles.modalHeader}>
        <h2 id={titleId}>{title}</h2>
        <button
          type="button"
          className={styles.iconButton}
          onClick={onDismiss}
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
