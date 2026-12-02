import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import styles from "./BoardShell.module.css";

type Props = {
  filters: ReactNode;
  settings: ReactNode;
  addButtonRef: Ref<HTMLButtonElement>;
  onAdd: () => void;
  children: ReactNode;
};

export function BoardShell({
  filters,
  settings,
  addButtonRef,
  onAdd,
  children,
}: Props) {
  const [expanded, setExpanded] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const sidebarContent = useId();

  useEffect(() => {
    if (!expanded) return;

    function collapseOnEscape(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        !toggle.current?.getClientRects().length ||
        document.querySelector("dialog[open], [data-settings-open]")
      ) {
        return;
      }

      event.preventDefault();
      setExpanded(false);
      toggle.current.focus();
    }

    window.addEventListener("keydown", collapseOnEscape);
    return () => window.removeEventListener("keydown", collapseOnEscape);
  }, [expanded]);

  return (
    <div className={styles.shell}>
      <aside
        className={styles.sidebar}
        aria-label="Sidebar"
        data-expanded={expanded}
      >
        <div className={styles.sidebarHeader}>
          <button
            type="button"
            ref={toggle}
            className={styles.toggle}
            aria-label="Toggle sidebar"
            aria-expanded={expanded}
            aria-controls={sidebarContent}
            onClick={() => setExpanded((open) => !open)}
          >
            <span className={styles.toggleMark} aria-hidden="true" />
          </button>
          <span className={styles.brand}>
            <span className={styles.brandMark} aria-hidden="true" />
            Micropin
          </span>
        </div>
        <div id={sidebarContent} className={styles.sidebarContent}>
          <div className={styles.settings}>{settings}</div>
          <div className={styles.filters}>{filters}</div>
        </div>
      </aside>
      <button
        ref={addButtonRef}
        type="button"
        className={styles.addButton}
        aria-label="Add pin"
        onClick={onAdd}
      >
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 22 22">
          <path d="M11 3v16M3 11h16" stroke="currentColor" strokeWidth="2" />
        </svg>
      </button>
      <main className={styles.main} aria-label="Image board">
        {children}
      </main>
    </div>
  );
}
