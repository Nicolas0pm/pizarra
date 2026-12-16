import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import { elementSchema, type SceneElement } from '../shared/element.ts';
import { ROOM_ID_RE } from '../shared/protocol.ts';

/** Dónde se guardan las salas. Intercambiable (archivo, memoria, Postgres…). */
export interface RoomStore {
  load(roomId: string): Promise<SceneElement[] | null>;
  save(roomId: string, elements: SceneElement[]): Promise<void>;
}

export class MemoryStore implements RoomStore {
  readonly data = new Map<string, SceneElement[]>();
  async load(roomId: string) {
    return this.data.get(roomId) ?? null;
  }
  async save(roomId: string, elements: SceneElement[]) {
    this.data.set(roomId, structuredClone(elements));
  }
}

const fileSchema = z.object({ v: z.literal(1), elements: z.array(elementSchema) });

/** Un JSON por sala, escrito de forma atómica (archivo temporal + rename). */
export class FileStore implements RoomStore {
  constructor(private readonly dir: string) {}

  private file(roomId: string): string {
    // El id ya viene validado, pero se vuelve a comprobar: nunca construir rutas con texto libre.
    if (!ROOM_ID_RE.test(roomId)) throw new Error('id de sala inválido');
    return path.join(this.dir, `${roomId}.json`);
  }

  async load(roomId: string): Promise<SceneElement[] | null> {
    try {
      const file = this.file(roomId);
      const raw = await readFile(file, 'utf8');
      let data: unknown = null;
      try {
        data = JSON.parse(raw);
      } catch {
        /* se trata abajo como ilegible */
      }
      const parsed = fileSchema.safeParse(data);
      if (parsed.success) return parsed.data.elements;
      // Nunca sobrescribir un archivo que no se pudo leer: se aparta para recuperarlo a mano.
      await rename(file, `${file}.corrupto-${Date.now()}`);
      return null;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async save(roomId: string, elements: SceneElement[]): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const target = this.file(roomId);
    const tmp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify({ v: 1, elements }));
    await rename(tmp, target);
  }
}
