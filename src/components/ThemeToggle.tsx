// Dark / light switch (remembered in localStorage as just "dark" or "light").
import { useEffect, useState } from 'react';
import { THEME_EVENT, currentTheme, setTheme, type Theme } from './fx';

export function ThemeToggle({ className = '' }: { className?: string }) {
  const [theme, setT] = useState<Theme>(currentTheme);
  useEffect(() => {
    const on = () => setT(currentTheme());
    window.addEventListener(THEME_EVENT, on);
    return () => window.removeEventListener(THEME_EVENT, on);
  }, []);
  const next: Theme = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      className={'btn small ghost theme-toggle ' + className}
      onClick={() => setTheme(next)}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      data-testid="theme-toggle"
      data-theme-now={theme}
    >
      <span aria-hidden="true">{theme === 'dark' ? '☀' : '☾'}</span>
    </button>
  );
}
