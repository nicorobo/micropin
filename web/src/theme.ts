export const themeNames = {
  dark: "Dark",
  light: "Light",
  warm: "Warm",
  nord: "Nord",
  latte: "Catppuccin Latte",
  mocha: "Catppuccin Mocha",
  dracula: "Dracula",
  "gruvbox-dark": "Gruvbox Dark",
  "solarized-dark": "Solarized Dark",
  "rose-pine": "Rosé Pine",
} as const;
export type Theme = keyof typeof themeNames;
export const themes = Object.keys(themeNames) as Theme[];

const storageKey = "micropin-theme";

function isTheme(value: string | null | undefined): value is Theme {
  return themes.some((theme) => theme === value);
}

export function initializeTheme() {
  let theme: Theme = "dark";
  try {
    const saved = localStorage.getItem(storageKey);
    if (isTheme(saved)) theme = saved;
  } catch {
    // Storage may be disabled for this browser or origin.
  }
  document.documentElement.dataset.theme = theme;
}

export function getTheme(): Theme {
  const theme = document.documentElement.dataset.theme;
  return isTheme(theme) ? theme : "dark";
}

export function setTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(storageKey, theme);
  } catch {
    // The theme still applies for the current page.
  }
}
