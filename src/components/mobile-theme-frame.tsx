'use client';

import { useEffect, useState } from 'react';
import { ThemeSelect } from '@/components/theme-select';
import { readThemePreference, saveThemePreference, themePreferenceEvent, type ThemePreference } from '@/lib/theme-preference';

export function MobileThemeFrame({ children, operator, demo = false }: { children: React.ReactNode; operator: string; demo?: boolean }) {
  const [theme, setTheme] = useState<ThemePreference>('light');

  useEffect(() => {
    const sync = () => setTheme(readThemePreference(operator, demo ? 'dark' : 'light'));
    queueMicrotask(sync);
    window.addEventListener(themePreferenceEvent, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(themePreferenceEvent, sync);
      window.removeEventListener('storage', sync);
    };
  }, [demo,operator]);

  const change = (next: ThemePreference) => {
    setTheme(next);
    saveThemePreference(next,operator);
  };

  return <div className={`mobile-theme-frame ${theme}`}>
    <div className="mobile-theme-bar"><span>Aparência</span><ThemeSelect theme={theme} onChange={change}/></div>
    {children}
  </div>;
}
