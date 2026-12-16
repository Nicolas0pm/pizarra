import { nanoid } from 'nanoid';
import { ROOM_ID_RE } from '../shared/protocol';

/** La sala va en el hash (#sala=…): así el enlace se comparte tal cual y nunca llega a logs del servidor. */
export function getOrCreateRoomId(): string {
  const params = new URLSearchParams(location.hash.slice(1));
  const current = params.get('sala');
  if (current && ROOM_ID_RE.test(current)) return current;
  const id = nanoid(12);
  history.replaceState(null, '', `#sala=${id}`);
  return id;
}
