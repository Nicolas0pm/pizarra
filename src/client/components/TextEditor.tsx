import { useEffect, useLayoutEffect, useRef } from 'react';
import { bump } from '../../shared/element';
import { measureText, newElement } from '../actions';
import { history } from '../history';
import { FONT_FAMILY, LINE_HEIGHT } from '../renderer';
import { scene } from '../scene';
import { appStore, useApp } from '../store';

/** Caja de texto superpuesta al lienzo mientras se escribe. */
export function TextEditor() {
  const editing = useApp((s) => s.editingText);
  const viewport = useApp((s) => s.viewport);
  const style = useApp((s) => s.style);
  const ref = useRef<HTMLTextAreaElement>(null);
  const existing = editing && !editing.isNew ? scene.get(editing.id) : undefined;
  const fontSize = existing?.fontSize ?? style.fontSize;
  const color = existing?.strokeColor ?? style.strokeColor;

  const autosize = () => {
    const ta = ref.current;
    if (!ta) return;
    const { width, height } = measureText(ta.value || ' ', fontSize);
    ta.style.width = `${(width + fontSize) * viewport.zoom}px`;
    ta.style.height = `${height * viewport.zoom}px`;
  };

  useLayoutEffect(() => {
    if (!editing || !ref.current) return;
    ref.current.value = existing?.text ?? '';
    autosize();
    ref.current.focus();
    ref.current.select();
    // Solo al empezar a editar un texto distinto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing?.id]);

  useEffect(autosize);

  if (!editing) return null;

  const commit = () => {
    const ta = ref.current;
    const state = appStore.get().editingText;
    if (!ta || !state) return;
    const text = ta.value.replace(/\s+$/, '');
    appStore.set({ editingText: null });
    const before = history.capture([state.id]);
    const current = scene.get(state.id);
    if (current && !state.isNew) {
      if (text === current.text && !current.isDeleted) return;
      // Si otra persona lo borró mientras escribías, se recupera con tu texto.
      if (current.isDeleted && text) {
        scene.applyLocal([bump(current, { isDeleted: false, text, ...measureText(text, current.fontSize ?? fontSize) })]);
        history.commit(before);
        return;
      }
      if (current.isDeleted) return;
      scene.applyLocal([
        bump(current, text ? { text, ...measureText(text, current.fontSize ?? fontSize) } : { isDeleted: true }),
      ]);
      if (!text) appStore.set({ selectedIds: new Set() });
    } else if (text) {
      const s = appStore.get();
      const el = { ...newElement('text', state.x, state.y, s.style), id: state.id, text, ...measureText(text, s.style.fontSize) };
      scene.applyLocal([el]);
      appStore.set({ selectedIds: new Set([el.id]), tool: s.toolLocked ? s.tool : 'select' });
    }
    history.commit(before);
  };

  return (
    <textarea
      ref={ref}
      className="text-editor"
      aria-label="Escribir texto"
      spellCheck={false}
      style={{
        left: (editing.x + viewport.scrollX) * viewport.zoom,
        top: (editing.y + viewport.scrollY) * viewport.zoom,
        fontSize: fontSize * viewport.zoom,
        lineHeight: LINE_HEIGHT,
        fontFamily: FONT_FAMILY,
        color,
      }}
      onInput={autosize}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          ref.current?.blur();
        }
        e.stopPropagation();
      }}
    />
  );
}
