// useTheme.ts — the theme toggle (vanilla static/index.html L3563-3592).
//
// The pre-paint inline script in index.html already set
// document.documentElement.dataset.theme from localStorage['hookview_theme']
// (default 'dark') before first paint. This hook owns the toggle: it flips
// the attribute, persists to localStorage, and keeps the browser chrome in
// step via the <meta name="theme-color"> content (#0d1117 / #ffffff) and the
// button's aria-label flip ("Switch to <next> theme").
//
// This is the one place in the hook layer allowed to touch DOM globals —
// components must consume theme state through this hook, not document.

import { useCallback, useEffect, useState } from 'react';

const THEME_STORAGE_KEY = 'hookview_theme';
const THEME_COLORS: Record<'dark' | 'light', string> = { dark: '#0d1117', light: '#ffffff' };

/** Read the current theme: 'light' only when the pre-paint script set it; else 'dark'. */
function currentTheme(): 'dark' | 'light' {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

function applyThemeDom(theme: 'dark' | 'light', persist: boolean): void {
  document.documentElement.dataset.theme = theme;
  if (persist) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      /* private mode */
    }
  }
  const meta = document.getElementById('themeColorMeta');
  if (meta) meta.setAttribute('content', THEME_COLORS[theme]);
}

/**
 * Theme state + toggle. The initial state reflects the pre-paint attribute so
 * the first render already matches the document's theme.
 */
export function useTheme(): {
  theme: 'dark' | 'light';
  toggle: () => void;
} {
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    typeof document !== 'undefined' ? currentTheme() : 'dark',
  );

  // Keep the meta in sync on mount (vanilla L3592 applyTheme(currentTheme(), false)).
  useEffect(() => {
    applyThemeDom(theme, false);
  }, []);

  const toggle = useCallback(() => {
    setTheme((t) => {
      const next = t === 'light' ? 'dark' : 'light';
      applyThemeDom(next, true);
      return next;
    });
  }, []);

  return { theme, toggle };
}
