import { useEffect, useState, type FormEvent } from 'react';
import { LIMITS } from '../../shared/element';
import { ROOM_CODE_LENGTH, ROOM_ID_RE, normalizeRoomCode } from '../../shared/protocol';
import { collab } from '../collab';
import { roomFromHash } from '../room';
import { appStore, PEER_COLORS, useApp } from '../store';
import { Icons } from './icons';
import { initials, inkOn } from './Ui';

/**
 * Pantalla de entrada, como en los juegos por salas:
 * eliges cómo te llamas y tu color, y creas una sala (te da un código) o te unes con uno.
 */
export function Lobby() {
  const me = useApp((s) => s.me);
  const lobby = useApp((s) => s.lobby);
  const invited = roomFromHash();
  const [name, setName] = useState(me.name);
  const [code, setCode] = useState(invited ?? '');
  const [slow, setSlow] = useState(false);

  // Si el servidor gratuito estaba dormido, conectar tarda: se avisa en vez de parecer colgado.
  useEffect(() => {
    if (!lobby.busy) return setSlow(false);
    const t = setTimeout(() => setSlow(true), 4000);
    return () => clearTimeout(t);
  }, [lobby.busy]);

  const cleanName = name.trim().slice(0, LIMITS.maxNameLength);
  const cleanCode = invited && code === invited ? invited : normalizeRoomCode(code);
  const codeOk = ROOM_ID_RE.test(cleanCode);
  const busy = lobby.busy !== null;

  const saveProfile = (color = me.color) => {
    appStore.set((s) => ({ me: { ...s.me, name: cleanName, color } }));
    localStorage.setItem('pizarra:name', cleanName);
    localStorage.setItem('pizarra:color', color);
  };

  const create = (e?: FormEvent) => {
    e?.preventDefault();
    if (!cleanName || busy) return;
    saveProfile();
    collab.create();
  };

  const join = (e?: FormEvent) => {
    e?.preventDefault();
    if (!cleanName || !codeOk || busy) return;
    saveProfile();
    collab.join(cleanCode);
  };

  const needName = !cleanName;
  return (
    <main className="lobby">
      <div className="lobby-card panel">
        <header className="lobby-head">
          <img src="/favicon.svg" alt="" width="40" height="40" />
          <div>
            <h1>Pizarra</h1>
            <p>Dibuja en tiempo real con quien tú quieras.</p>
          </div>
        </header>

        {invited && (
          <p className="lobby-invite">
            {Icons.link}
            <span>
              Te invitaron a la sala <strong className="code">{invited}</strong>
            </span>
          </p>
        )}

        <section className="lobby-step" aria-labelledby="lobby-name">
          <h2 id="lobby-name">1. ¿Cómo te llamas?</h2>
          <div className="lobby-me">
            <span className="avatar big" style={{ background: me.color, color: inkOn(me.color) }} aria-hidden="true">
              {initials(cleanName) || '?'}
            </span>
            <input
              className="field"
              autoFocus
              value={name}
              maxLength={LIMITS.maxNameLength}
              placeholder="Tu nombre"
              aria-label="Tu nombre"
              autoComplete="nickname"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  if (invited || codeOk) join();
                  else create();
                }
              }}
            />
          </div>
          <div className="swatches lobby-colors" role="radiogroup" aria-label="Tu color">
            {PEER_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={me.color === c}
                aria-label={`Color ${c}`}
                className={`swatch${me.color === c ? ' active' : ''}`}
                style={{ background: c }}
                onClick={() => saveProfile(c)}
              />
            ))}
          </div>
          <p className="lobby-note">Tu cursor y tu nombre se verán con este color. Si alguien de la sala ya lo tiene, se te asigna otro.</p>
        </section>

        <section className="lobby-step" aria-labelledby="lobby-room">
          <h2 id="lobby-room">2. Elige sala</h2>
          <div className={`lobby-actions${invited ? ' invited' : ''}`}>
            <form className="lobby-join" onSubmit={join}>
              <input
                className="field code-input"
                value={code}
                placeholder="CÓDIGO"
                aria-label="Código de la sala"
                maxLength={invited ? 40 : ROOM_CODE_LENGTH + 2}
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setCode(invited && e.target.value === invited ? invited : e.target.value.toUpperCase())}
              />
              <button type="submit" className={`btn ${invited ? 'primary' : ''}`} disabled={needName || !codeOk || busy}>
                {Icons.enter}
                {lobby.busy === 'join' ? 'Entrando…' : 'Unirse'}
              </button>
            </form>
            <div className="lobby-or" aria-hidden="true">
              <span>o</span>
            </div>
            <button type="button" className={`btn ${invited ? '' : 'primary'} lobby-create`} onClick={() => create()} disabled={needName || busy}>
              {Icons.plus}
              {lobby.busy === 'create' ? 'Creando…' : 'Crear sala nueva'}
            </button>
          </div>
          {needName && <p className="lobby-note">Escribe tu nombre para continuar.</p>}
        </section>

        <div aria-live="polite" className="lobby-live">
          {lobby.error && (
            <p className="lobby-error" role="alert">
              {lobby.error}
            </p>
          )}
          {busy && slow && <p className="lobby-note">Despertando el servidor gratuito: puede tardar hasta un minuto…</p>}
        </div>
      </div>
    </main>
  );
}
