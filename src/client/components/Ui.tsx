import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { FillStyle } from '../../shared/element';
import {
  applyStyle,
  clearCanvas,
  deleteSelected,
  duplicateSelected,
  exportPng,
  openJson,
  reorderSelected,
  resetZoom,
  saveJson,
  selectedElements,
  setTool,
  zoomBy,
  zoomToFit,
} from '../actions';
import { collab } from '../collab';
import { history } from '../history';
import { scene } from '../scene';
import { appStore, PEER_COLORS, showToast, useApp, type Tool } from '../store';
import { Icons } from './icons';
import { inviteLink } from '../room';

const TOOLS: { tool: Tool; label: string; key: string }[] = [
  { tool: 'hand', label: 'Mano (mover lienzo)', key: 'H' },
  { tool: 'select', label: 'Seleccionar', key: 'V' },
  { tool: 'rectangle', label: 'Rectángulo', key: 'R' },
  { tool: 'diamond', label: 'Rombo', key: 'D' },
  { tool: 'ellipse', label: 'Elipse', key: 'O' },
  { tool: 'arrow', label: 'Flecha', key: 'A' },
  { tool: 'line', label: 'Línea', key: 'L' },
  { tool: 'freedraw', label: 'Lápiz', key: 'P' },
  { tool: 'text', label: 'Texto', key: 'T' },
  { tool: 'eraser', label: 'Borrador', key: 'E' },
];

function IconButton(props: { label: string; active?: boolean; onClick: () => void; children: ReactNode; disabled?: boolean; badge?: string; haspopup?: boolean; expanded?: boolean }) {
  return (
    <button
      type="button"
      className={`icon-btn${props.active ? ' active' : ''}`}
      title={props.label}
      aria-label={props.label}
      aria-pressed={props.haspopup ? undefined : props.active}
      aria-haspopup={props.haspopup ? 'menu' : undefined}
      aria-expanded={props.haspopup ? props.expanded : undefined}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.children}
      {props.badge && <span className="key-badge">{props.badge}</span>}
    </button>
  );
}

export function Toolbar() {
  const tool = useApp((s) => s.tool);
  const locked = useApp((s) => s.toolLocked);
  return (
    <div className="panel toolbar" role="toolbar" aria-label="Herramientas">
      <IconButton
        label={locked ? 'Herramienta fija (Q)' : 'Fijar herramienta (Q)'}
        active={locked}
        onClick={() => appStore.set((s) => ({ toolLocked: !s.toolLocked }))}
      >
        {locked ? Icons.lock : Icons.unlock}
      </IconButton>
      <span className="divider" />
      {TOOLS.map((t) => (
        <IconButton key={t.tool} label={`${t.label} (${t.key})`} active={tool === t.tool} onClick={() => setTool(t.tool)} badge={t.key}>
          {Icons[t.tool]}
        </IconButton>
      ))}
    </div>
  );
}

const STROKES = ['#1e1e1e', '#e03131', '#2f9e44', '#1971c2', '#f08c00', '#9c36b5'];
const FILLS = ['transparent', '#ffc9c9', '#b2f2bb', '#a5d8ff', '#ffec99', '#eebefa'];

function Swatches({ colors, value, onChange, label }: { colors: string[]; value: string; onChange: (c: string) => void; label: string }) {
  return (
    <div className="swatches" role="radiogroup" aria-label={label}>
      {colors.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={c === 'transparent' ? 'Sin relleno' : c}
          title={c === 'transparent' ? 'Sin relleno' : c}
          className={`swatch${value === c ? ' active' : ''}${c === 'transparent' ? ' none' : ''}`}
          style={c === 'transparent' ? undefined : { background: c }}
          onClick={() => onChange(c)}
        />
      ))}
      <label className="swatch custom" title="Otro color">
        <input type="color" value={value === 'transparent' ? '#ffffff' : value} onChange={(e) => onChange(e.target.value)} aria-label={`${label}: otro color`} />
      </label>
    </div>
  );
}

function Segmented<T extends string | number>({ options, value, onChange, label }: { options: { value: T; label: string; icon?: ReactNode }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" role="radio" aria-checked={value === o.value} className={value === o.value ? 'active' : ''} onClick={() => onChange(o.value)} title={o.label}>
          {o.icon ?? o.label}
        </button>
      ))}
    </div>
  );
}

const WidthIcon = ({ w }: { w: number }) => (
  <svg width="22" height="14" viewBox="0 0 22 14" aria-hidden="true"><line x1="2" y1="7" x2="20" y2="7" stroke="currentColor" strokeWidth={w} strokeLinecap="round" /></svg>
);
const RoughIcon = ({ r }: { r: number }) => (
  <svg width="22" height="14" viewBox="0 0 22 14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
    {r === 0 && <path d="M2 10C7 3 15 3 20 10" />}
    {r === 1 && <path d="M2 10C6 4 10 2 13 5S18 8 20 6" />}
    {r === 2 && <path d="M2 10l3-5 2 4 3-6 2 5 3-4 2 5 3-3" />}
  </svg>
);

export function PropsPanel() {
  const tool = useApp((s) => s.tool);
  const style = useApp((s) => s.style);
  const selCount = useApp((s) => s.selectedIds.size);
  useApp((s) => s.sceneVersion);

  const selected = selCount ? selectedElements() : [];
  const drawing = !['select', 'hand', 'eraser'].includes(tool);
  if (!drawing && selected.length === 0) return null;

  // Con selección, el panel muestra el estilo del primer elemento seleccionado.
  const first = selected[0];
  const current = first
    ? { ...style, strokeColor: first.strokeColor, backgroundColor: first.backgroundColor, fillStyle: first.fillStyle, strokeWidth: first.strokeWidth, roughness: first.roughness, opacity: first.opacity, fontSize: first.fontSize ?? style.fontSize }
    : style;
  const types = new Set(first ? selected.map((e) => e.type) : [tool]);
  const hasShape = [...types].some((t) => t === 'rectangle' || t === 'ellipse' || t === 'diamond');
  const hasText = types.has('text');
  const hasStroke = [...types].some((t) => t !== 'text');

  return (
    <aside className="panel props" aria-label="Estilo">
      <section>
        <h3>Trazo</h3>
        <Swatches label="Color del trazo" colors={STROKES} value={current.strokeColor} onChange={(c) => applyStyle({ strokeColor: c })} />
      </section>
      {hasShape && (
        <>
          <section>
            <h3>Fondo</h3>
            <Swatches label="Color de fondo" colors={FILLS} value={current.backgroundColor} onChange={(c) => applyStyle({ backgroundColor: c })} />
          </section>
          {current.backgroundColor !== 'transparent' && (
            <section>
              <h3>Relleno</h3>
              <Segmented<FillStyle>
                label="Tipo de relleno"
                value={current.fillStyle}
                onChange={(v) => applyStyle({ fillStyle: v })}
                options={[
                  { value: 'hachure', label: 'Rayado' },
                  { value: 'cross-hatch', label: 'Cruzado' },
                  { value: 'solid', label: 'Sólido' },
                ]}
              />
            </section>
          )}
        </>
      )}
      {hasStroke && (
        <>
          <section>
            <h3>Grosor</h3>
            <Segmented<number>
              label="Grosor del trazo"
              value={current.strokeWidth}
              onChange={(v) => applyStyle({ strokeWidth: v })}
              options={[1, 2, 4].map((w) => ({ value: w, label: ['Fino', 'Medio', 'Grueso'][[1, 2, 4].indexOf(w)]!, icon: <WidthIcon w={w} /> }))}
            />
          </section>
          <section>
            <h3>Trazo a mano</h3>
            <Segmented<number>
              label="Irregularidad"
              value={current.roughness}
              onChange={(v) => applyStyle({ roughness: v })}
              options={[0, 1, 2].map((r) => ({ value: r, label: ['Limpio', 'Natural', 'Garabato'][r]!, icon: <RoughIcon r={r} /> }))}
            />
          </section>
        </>
      )}
      {hasText && (
        <section>
          <h3>Tamaño de letra</h3>
          <Segmented<number>
            label="Tamaño de letra"
            value={current.fontSize}
            onChange={(v) => applyStyle({ fontSize: v })}
            options={[
              { value: 20, label: 'S' },
              { value: 28, label: 'M' },
              { value: 40, label: 'L' },
              { value: 64, label: 'XL' },
            ]}
          />
        </section>
      )}
      <section>
        <h3>Opacidad</h3>
        <input
          type="range"
          min={10}
          max={100}
          step={10}
          value={Math.round(current.opacity * 100)}
          onChange={(e) => applyStyle({ opacity: Number(e.target.value) / 100 })}
          aria-label="Opacidad"
        />
      </section>
      {selected.length > 0 && (
        <section>
          <h3>Acciones</h3>
          <div className="row">
            <IconButton label="Traer al frente" onClick={() => reorderSelected('front')}>{Icons.front}</IconButton>
            <IconButton label="Enviar al fondo" onClick={() => reorderSelected('back')}>{Icons.back}</IconButton>
            <IconButton label="Duplicar (Ctrl+D)" onClick={() => duplicateSelected()}>{Icons.copy}</IconButton>
            <IconButton label="Borrar (Supr)" onClick={deleteSelected}>{Icons.trash}</IconButton>
          </div>
        </section>
      )}
    </aside>
  );
}

export function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
}

/** Color de texto legible (AA) sobre un color de avatar. */
export function inkOn(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const lin = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const L = 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
  return L > 0.3 ? '#1f2328' : '#ffffff';
}

function useOutsideClose(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, close]);
  return ref;
}

function ProfileEditor({ onDone }: { onDone: () => void }) {
  const me = useApp((s) => s.me);
  const peers = useApp((s) => s.peers);
  const taken = new Set([...peers.values()].map((p) => p.color.toLowerCase()));
  const [name, setName] = useState(me.name);
  const save = (color = me.color) => {
    const clean = name.trim().slice(0, 32) || me.name;
    appStore.set({ me: { ...me, name: clean, color } });
    localStorage.setItem('pizarra:name', clean);
    localStorage.setItem('pizarra:color', color);
    collab.sendProfile();
  };
  return (
    <div className="profile-editor">
      <label>
        Tu nombre
        <input
          autoFocus
          value={name}
          maxLength={32}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              save();
              onDone();
            }
          }}
          onBlur={() => save()}
        />
      </label>
      <div className="swatches" role="radiogroup" aria-label="Tu color">
        {PEER_COLORS.map((c) => {
          const used = taken.has(c) && me.color !== c;
          return (
            <button key={c} type="button" role="radio" aria-checked={me.color === c} aria-label={used ? `${c} (lo usa otra persona)` : c} title={used ? 'Lo usa otra persona' : undefined} disabled={used} className={`swatch${me.color === c ? ' active' : ''}${used ? ' taken' : ''}`} style={{ background: c }} onClick={() => save(c)} />
          );
        })}
      </div>
    </div>
  );
}

export function TopRight() {
  const peers = useApp((s) => s.peers);
  const me = useApp((s) => s.me);
  const status = useApp((s) => s.status);
  const room = useApp((s) => s.room) ?? '';
  const [menu, setMenu] = useState<'none' | 'main' | 'profile' | 'people'>('none');
  const close = () => setMenu('none');
  const ref = useOutsideClose(menu !== 'none', close);
  const fileRef = useRef<HTMLInputElement>(null);

  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(done);
    } catch {
      showToast(text);
    }
  };
  const copyCode = () => copy(room, `Código ${room} copiado: pásaselo a quien quieras invitar`);
  const copyLink = () => copy(inviteLink(room), 'Enlace de invitación copiado');

  const others = [...peers.values()];
  const statusText = status === 'online' ? 'En vivo' : status === 'connecting' ? 'Conectando…' : 'Sin conexión';
  return (
    <div className="top-right" ref={ref}>
      <div className={`status status-${status}`} role="status" title={statusText}>
        <span className="dot" aria-hidden="true" />
        {statusText}
      </div>
      <button type="button" className="avatars" aria-label={`${others.length + 1} ${others.length ? 'personas' : 'persona'} en la sala: ver lista`} aria-expanded={menu === 'people'} onClick={() => setMenu(menu === 'people' ? 'none' : 'people')}>
        <span className="avatar me" style={{ background: me.color, color: inkOn(me.color) }} title={`${me.name} (tú)`}>
          {initials(me.name)}
        </span>
        {others.slice(0, 5).map((p) => (
          <span key={p.id} className="avatar" style={{ background: p.color, color: inkOn(p.color) }} title={p.name}>
            {initials(p.name)}
          </span>
        ))}
        {others.length > 5 && <span className="avatar more">+{others.length - 5}</span>}
      </button>
      <button type="button" className="btn primary room-code" onClick={copyCode} title="Copiar el código para invitar" aria-label={`Sala ${room}: copiar código`}>
        <span className="room-code-label">Sala</span>
        <span className="code">{room}</span>
        {Icons.copy}
      </button>
      <IconButton label="Menú" haspopup expanded={menu === 'main'} active={menu === 'main'} onClick={() => setMenu(menu === 'main' ? 'none' : 'main')}>
        {Icons.menu}
      </IconButton>

      {menu === 'people' && (
        <div className="panel dropdown people" role="dialog" aria-label="Personas en la sala">
          <h3>En la sala · {others.length + 1}</h3>
          <ul>
            <li>
              <span className="avatar" style={{ background: me.color, color: inkOn(me.color) }} aria-hidden="true">{initials(me.name)}</span>
              <span className="people-name" style={{ color: me.color }}>{me.name}</span>
              <span className="people-you">tú</span>
              <button type="button" className="link-btn" onClick={() => setMenu('profile')}>Editar</button>
            </li>
            {others.map((p) => (
              <li key={p.id}>
                <span className="avatar" style={{ background: p.color, color: inkOn(p.color) }} aria-hidden="true">{initials(p.name)}</span>
                <span className="people-name" style={{ color: p.color }}>{p.name}</span>
              </li>
            ))}
          </ul>
          <div className="people-invite">
            <p>Invita con el código <strong className="code">{room}</strong></p>
            <div className="people-invite-actions">
              <button type="button" className="btn" onClick={() => { void copyCode(); close(); }}>{Icons.copy} Copiar código</button>
              <button type="button" className="btn" onClick={() => { void copyLink(); close(); }}>{Icons.link} Copiar enlace</button>
            </div>
          </div>
        </div>
      )}
      {menu === 'profile' && (
        <div className="panel dropdown">
          <ProfileEditor onDone={close} />
        </div>
      )}
      {menu === 'main' && (
        <div className="panel dropdown menu" role="menu" aria-label="Menú principal">
          <button role="menuitem" onClick={() => { void exportPng(); close(); }}>{Icons.image} Exportar PNG</button>
          <button role="menuitem" onClick={() => { saveJson(); close(); }}>{Icons.save} Guardar .json</button>
          <button role="menuitem" onClick={() => fileRef.current?.click()}>{Icons.open} Abrir .json…</button>
          <button role="menuitem" onClick={() => { zoomToFit(); close(); }}>{Icons.fit} Ver todo</button>
          <button role="menuitem" onClick={() => { setMenu('profile'); }}>{Icons.users} Cambiar nombre o color</button>
          <button role="menuitem" onClick={() => { void copyLink(); close(); }}>{Icons.link} Copiar enlace de invitación</button>
          <hr role="separator" />
          <button role="menuitem" className="danger" onClick={() => { clearCanvas(); close(); }}>{Icons.trash} Limpiar lienzo</button>
          <button role="menuitem" onClick={() => collab.leave()}>{Icons.exit} Salir de la sala</button>
          <hr />
          <p className="hint">
            Atajos: <kbd>Espacio</kbd>+arrastrar para moverte, <kbd>Ctrl</kbd>+rueda para zoom, <kbd>Shift</kbd> para proporciones, doble clic para texto.
          </p>
        </div>
      )}
      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void openJson(f);
          e.target.value = '';
          close();
        }}
      />
    </div>
  );
}

function useHistory() {
  return useSyncExternalStore(
    (l) => history.subscribe(l),
    () => (history.canUndo ? 1 : 0) + (history.canRedo ? 2 : 0),
  );
}

export function Footer() {
  const zoom = useApp((s) => s.viewport.zoom);
  const h = useHistory();
  return (
    <div className="footer">
      <div className="panel group">
        <IconButton label="Alejar (Ctrl -)" onClick={() => zoomBy(1 / 1.2)}><span className="txt">−</span></IconButton>
        <button type="button" className="zoom-label" title="Restablecer zoom (Ctrl 0)" onClick={resetZoom}>{Math.round(zoom * 100)}%</button>
        <IconButton label="Acercar (Ctrl +)" onClick={() => zoomBy(1.2)}><span className="txt">+</span></IconButton>
      </div>
      <div className="panel group">
        <IconButton label="Deshacer (Ctrl Z)" disabled={!(h & 1)} onClick={() => history.undo()}>{Icons.undo}</IconButton>
        <IconButton label="Rehacer (Ctrl Shift Z)" disabled={!(h & 2)} onClick={() => history.redo()}>{Icons.redo}</IconButton>
      </div>
    </div>
  );
}

export function Toast() {
  const toast = useApp((s) => s.toast);
  return (
    <div className="toast-area" role="status" aria-live="polite">
      {toast && <div className="toast" key={toast.id}>{toast.text}</div>}
    </div>
  );
}

export function EmptyHint() {
  useApp((s) => s.sceneVersion);
  const editing = useApp((s) => s.editingText);
  if (scene.visible().length > 0 || editing) return null;
  return (
    <div className="empty-hint" aria-hidden="true">
      <p className="big">Dibuja algo aquí</p>
      <p>Elige una herramienta arriba o pulsa <kbd>R</kbd>, <kbd>P</kbd> o <kbd>T</kbd>.</p>
      <p>Pasa el código de la sala (arriba a la derecha) y verás a los demás dibujar en directo.</p>
    </div>
  );
}
