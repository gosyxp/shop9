'use client';
import { Accessibility, RotateCcw } from 'lucide-react';
import { defaultAccessibility, fontOptions, zoomOptions, type AccessibilityPreference } from '@/lib/accessibility-preference';
import type { ThemePreference } from '@/lib/theme-preference';
import './accessibility-panel.css';

export function AccessibilityPanel({value,theme,onChange,onThemeChange}:{value:AccessibilityPreference;theme:ThemePreference;
  onChange:(value:AccessibilityPreference)=>void;onThemeChange:(theme:ThemePreference)=>void}){
  return <details className="tr-accessibility"><summary aria-label="Configurações de acessibilidade" title="Acessibilidade"><Accessibility size={18}/><span>Acessibilidade</span></summary>
    <div className="tr-accessibility-menu"><h2>Ajustes de visualização</h2>
      <label>Zoom da interface<select value={value.zoom} onChange={event=>onChange({...value,zoom:Number(event.target.value)})}>{zoomOptions.map(item=><option key={item} value={item}>{item}%</option>)}</select></label>
      <label>Tamanho das fontes<select value={value.fontSize} onChange={event=>onChange({...value,fontSize:Number(event.target.value)})}>{fontOptions.map(item=><option key={item} value={item}>{item}%</option>)}</select></label>
      <label>Espaçamento<select value={value.density} onChange={event=>onChange({...value,density:event.target.value as AccessibilityPreference['density']})}><option value="comfortable">Confortável</option><option value="compact">Compacto</option></select></label>
      <label>Tema<select value={theme} onChange={event=>onThemeChange(event.target.value as ThemePreference)}><option value="light">Claro</option><option value="dark">Escuro</option><option value="legacy">Antigo</option></select></label>
      <button type="button" onClick={()=>{onChange(defaultAccessibility);onThemeChange('light');}}><RotateCcw size={15}/> Restaurar padrão</button>
      <p>Preferências salvas neste computador para a conta atual.</p>
    </div>
  </details>;
}
