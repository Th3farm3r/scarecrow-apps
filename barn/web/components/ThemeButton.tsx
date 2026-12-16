"use client";

/** Runs before the page shows, so that it opens in the chosen theme. */
export const THEME_SCRIPT = `try{if(localStorage.getItem("theme")==="light")document.documentElement.dataset.theme="light"}catch{}document.documentElement.dataset.script="on"`;

/** Dark is the default. The choice stays in this browser and is sent nowhere. */
export function ThemeButton() {
  const change = () => {
    const root = document.documentElement;
    const light = root.dataset.theme !== "light";
    if (light) root.dataset.theme = "light";
    else delete root.dataset.theme;
    try {
      localStorage.setItem("theme", light ? "light" : "dark");
    } catch {
      // The browser keeps nothing. The choice lasts until the page is left.
    }
  };
  return (
    <button type="button" className="theme" onClick={change}>
      <span className="to-light">Light theme</span>
      <span className="to-dark">Dark theme</span>
    </button>
  );
}
