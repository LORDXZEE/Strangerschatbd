"use client";

import { useCallback, useRef, useState } from "react";

/**
 * Theme toggle with a wipe transition. The wipe expands as a circle from
 * the toggle itself using the View Transitions API; browsers without it
 * fall back to a plain color swap. Monochrome only: near-black and paper.
 */
export function ThemeToggle() {
  const [theme, setTheme] = useState<"dark" | "light">(() =>
    typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "light"
      ? "light"
      : "dark",
  );
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  const toggle = useCallback(() => {
    const next = theme === "dark" ? "light" : "dark";
    const apply = () => {
      if (next === "light") document.documentElement.setAttribute("data-theme", "light");
      else document.documentElement.removeAttribute("data-theme");
      window.localStorage.setItem("sc_theme", next);
      setTheme(next);
    };

    const transition = (document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } })
      .startViewTransition;
    /* The wipe is a large full-viewport motion: under reduced motion the
       theme still changes, just without the expanding circle. */
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (typeof transition === "function" && !reduceMotion) {
      const rect = buttonRef.current?.getBoundingClientRect();
      const x = rect ? rect.left + rect.width / 2 : window.innerWidth - 48;
      const y = rect ? rect.top + rect.height / 2 : 40;
      const view = (document as Document & { startViewTransition: (cb: () => void) => { ready: Promise<void> } })
        .startViewTransition(apply);
      void view.ready.then(() => {
        const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
        document.documentElement.animate(
          {
            clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`],
          },
          {
            duration: 420,
            easing: "cubic-bezier(0.4, 0, 0.2, 1)",
            pseudoElement: "::view-transition-new(root)",
          },
        );
      });
    } else {
      apply();
    }
  }, [theme]);

  return (
    <button
      ref={buttonRef}
      type="button"
      className="btn btn-ghost btn-sm"
      onClick={toggle}
      aria-label={theme === "dark" ? "Switch to the light theme" : "Switch to the dark theme"}
      title={theme === "dark" ? "Switch to the light theme" : "Switch to the dark theme"}
    >
      <span className="theme-dot" aria-hidden="true" data-theme={theme} />
      <span className="mono">{theme === "dark" ? "Dark" : "Light"}</span>
    </button>
  );
}
