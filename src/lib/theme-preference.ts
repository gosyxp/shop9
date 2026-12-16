export const themePreferenceEvent = 'tr-control-theme-change';

export type ThemePreference = 'legacy' | 'light' | 'dark';

function operatorKey(operator?: string): string | null {
  const normalized = operator?.trim().toLocaleLowerCase('pt-BR');
  return normalized ? `tr-control-theme:operator:${encodeURIComponent(normalized)}` : null;
}

export function readThemePreference(operator?: string, fallback: ThemePreference = 'light'): ThemePreference {
  const key = operatorKey(operator);
  const saved = key
    ? localStorage.getItem(key)
    : localStorage.getItem('tr-control-theme') ?? localStorage.getItem('tr-pos-theme');
  return saved === 'legacy' || saved === 'dark' || saved === 'light' ? saved : fallback;
}

export function saveThemePreference(theme: ThemePreference, operator?: string): void {
  localStorage.setItem(operatorKey(operator) ?? 'tr-control-theme', theme);
  window.dispatchEvent(new Event(themePreferenceEvent));
}
