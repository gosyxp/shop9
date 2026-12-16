'use client';

import { ChevronDown, History, Moon, Sun } from 'lucide-react';
import type { ThemePreference } from '@/lib/theme-preference';
import './theme-select.css';

export function ThemeSelect({ theme, onChange }: { theme: ThemePreference; onChange: (theme: ThemePreference) => void }) {
  return <label className="tr-theme-select"><span aria-hidden="true">{theme === 'legacy' ? <History size={16}/> : theme === 'dark' ? <Moon size={16}/> : <Sun size={16}/>}</span><select aria-label="Tema da interface" value={theme} onChange={event => onChange(event.target.value as ThemePreference)}><option value="legacy">Antigo</option><option value="light">Claro</option><option value="dark">Escuro</option></select><ChevronDown size={13} aria-hidden="true"/></label>;
}
