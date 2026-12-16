import { ROOM_ID_RE } from '../shared/protocol';

/** Código de sala del enlace de invitación (#sala=…), si lo hay. El hash nunca llega a los logs del servidor. */
export function roomFromHash(): string | null {
  const code = new URLSearchParams(location.hash.slice(1)).get('sala');
  return code && ROOM_ID_RE.test(code) ? code : null;
}

export function inviteLink(code: string): string {
  return `${location.origin}${location.pathname}#sala=${code}`;
}
