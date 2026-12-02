import { useEffect, useId, useRef, useState } from "react";
import { getTheme, setTheme, themeNames, themes } from "./theme";
import controls from "./Controls.module.css";
import styles from "./Settings.module.css";

export function Settings() {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const initialItem = useRef(0);
  const [theme, selectTheme] = useState(getTheme);
  const [open, setOpen] = useState(false);

  function closeMenu() {
    setOpen(false);
    trigger.current?.focus();
  }

  function openMenu(index: number) {
    initialItem.current = index;
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const options = menu.current?.querySelectorAll("button");
    options?.[initialItem.current]?.focus();

    function dismissFromOutside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target))
        setOpen(false);
    }

    function dismissWithEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      closeMenu();
    }

    document.addEventListener("pointerdown", dismissFromOutside);
    document.addEventListener("keydown", dismissWithEscape, true);
    return () => {
      document.removeEventListener("pointerdown", dismissFromOutside);
      document.removeEventListener("keydown", dismissWithEscape, true);
    };
  }, [open]);

  return (
    <div
      ref={root}
      data-settings-open={open ? "" : undefined}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={trigger}
        className={`${controls.rowButton} ${styles.trigger}`}
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        aria-controls={open ? id : undefined}
        onClick={() => {
          if (open) closeMenu();
          else openMenu(themes.indexOf(theme));
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          openMenu(event.key === "ArrowDown" ? 0 : themes.length - 1);
        }}
      >
        Settings
      </button>
      {open && (
        <div
          ref={menu}
          className={styles.menu}
          id={id}
          role="menu"
          aria-label="Theme"
          onKeyDown={(event) => {
            const options = Array.from(
              event.currentTarget.querySelectorAll("button"),
            );
            const current = options.findIndex(
              (option) => option === event.target,
            );
            let next: number;
            switch (event.key) {
              case "ArrowDown":
                next = (current + 1) % options.length;
                break;
              case "ArrowUp":
                next = (current + options.length - 1) % options.length;
                break;
              case "Home":
                next = 0;
                break;
              case "End":
                next = options.length - 1;
                break;
              case "Tab":
                if (event.shiftKey) {
                  event.preventDefault();
                  closeMenu();
                }
                return;
              default:
                return;
            }
            event.preventDefault();
            options[next]?.focus();
          }}
        >
          {themes.map((option) => (
            <button
              key={option}
              type="button"
              className={controls.rowButton}
              role="menuitemradio"
              aria-checked={theme === option}
              tabIndex={-1}
              onClick={() => {
                setTheme(option);
                selectTheme(option);
                closeMenu();
              }}
            >
              {themeNames[option]}
              <span
                className={styles.palette}
                data-theme-preview={option}
                aria-hidden="true"
              >
                {["background", "selected-background", "accent", "ink"].map(
                  (color) => (
                    <span
                      key={color}
                      style={{ backgroundColor: `var(--${color})` }}
                    />
                  ),
                )}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
