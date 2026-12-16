import { useEffect } from 'react';
import { Canvas } from './Canvas';
import { collab } from './collab';
import { EmptyHint, Footer, PropsPanel, Toast, Toolbar, TopRight } from './components/Ui';
import { TextEditor } from './components/TextEditor';
import { getOrCreateRoomId } from './room';

let started = false;

export function App() {
  useEffect(() => {
    // StrictMode monta dos veces en desarrollo: conectar solo una.
    if (started) return;
    started = true;
    collab.connect(getOrCreateRoomId());
    const onHash = () => location.reload();
    const onOnline = () => collab.reconnectNow();
    window.addEventListener('hashchange', onHash);
    window.addEventListener('online', onOnline);
  }, []);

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
