import { useEffect } from 'react';
import { Canvas } from './Canvas';
import { collab } from './collab';
import { EmptyHint, Footer, PropsPanel, Toast, Toolbar, TopRight } from './components/Ui';
import { Lobby } from './components/Lobby';
import { TextEditor } from './components/TextEditor';
import { useApp } from './store';

let started = false;

export function App() {
  const screen = useApp((s) => s.screen);

  useEffect(() => {
    // StrictMode monta dos veces en desarrollo: registrar solo una vez.
    if (started) return;
    started = true;
    // Cambiar el enlace a mano (otro #sala=…) vuelve al vestíbulo con ese código.
    window.addEventListener('hashchange', () => location.reload());
    window.addEventListener('online', () => collab.reconnectNow());
  }, []);

  if (screen === 'lobby') {
    return (
      <>
        <Lobby />
        <Toast />
      </>
    );
  }

  return (
    <main className="app">
      <Canvas />
      <TextEditor />
      <EmptyHint />
      <header className="top">
        <div className="brand" aria-label="Pizarra">
          <img src="/favicon.svg" alt="" width="26" height="26" />
          <span>Pizarra</span>
        </div>
        <Toolbar />
        <TopRight />
      </header>
      <PropsPanel />
      <Footer />
      <Toast />
    </main>
  );
}
