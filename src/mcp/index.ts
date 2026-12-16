#!/usr/bin/env node
/**
 * Servidor MCP de Pizarra: permite a un asistente (Claude Code, Claude Desktop…)
 * unirse a una sala como un participante más y dibujar formas o diagramas en directo.
 *
 * Variables de entorno:
 *   PIZARRA_URL     URL de la pizarra (por defecto http://localhost:5180)
 *   PIZARRA_NOMBRE  nombre con el que aparece en la sala (por defecto "Asistente")
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { bump, type SceneElement } from '../shared/element.ts';
import { unionBounds } from '../shared/geometry.ts';
import { BoardClient } from './board.ts';
import { normalizeRoomCode } from '../shared/protocol.ts';
import { base, centeredText, freeSpot, layoutDiagram, line, text, type StyleInput } from './shapes.ts';

const DEFAULT_URL = process.env.PIZARRA_URL ?? 'http://localhost:5180';
const NAME = (process.env.PIZARRA_NOMBRE ?? 'Asistente').slice(0, 32);
const COLOR = '#d9480f';

const board = new BoardClient();
const server = new McpServer({ name: 'pizarra', version: '0.1.0' });

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color en formato #rrggbb');
const style = {
  color: hex.optional().describe('Color del trazo (#rrggbb)'),
  fondo: hex.optional().describe('Color de fondo de las figuras (#rrggbb). Sin él, sin relleno.'),
  relleno: z.enum(['hachure', 'cross-hatch', 'solid']).optional().describe('Tipo de relleno: rayado, cruzado o sólido'),
  trazo: z.enum(['limpio', 'natural', 'garabato']).optional().describe('Cuánto parece dibujado a mano'),
};
const coord = z.number().finite().min(-100_000).max(100_000);

const ok = (textOut: string) => ({ content: [{ type: 'text' as const, text: textOut }] });
const fail = (textOut: string) => ({ content: [{ type: 'text' as const, text: textOut }], isError: true });

function requireBoard() {
  if (!board.connected) throw new Error('No hay ninguna sala abierta. Llama primero a pizarra_abrir_sala.');
}

/** Publica y mueve el cursor del asistente al centro de lo dibujado (se ve "dibujar"). */
function publish(elements: SceneElement[]) {
  board.publish(elements);
  const b = unionBounds(elements.filter((e) => !e.isDeleted));
  if (b) board.pointer((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2);
}

async function run(fn: () => Promise<ReturnType<typeof ok>> | ReturnType<typeof ok>) {
  try {
    const result = await fn();
    // Da tiempo a que el servidor avise si rechazó algo (límites, validación).
    await new Promise((r) => setTimeout(r, 150));
    const serverError = board.takeError();
    if (serverError) result.content.push({ type: 'text', text: `Aviso de la pizarra: ${serverError}` });
    return result;
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}

server.registerTool(
  'pizarra_abrir_sala',
  {
    title: 'Abrir sala de la pizarra',
    description:
      'Se une a una sala de Pizarra como participante, con el código que da la app (p. ej. K7P2QX). Sin "sala" crea una nueva. Devuelve el código y el enlace para que el usuario entre desde el navegador y vea los dibujos en directo.',
    inputSchema: {
      sala: z.string().regex(/^[A-Za-z0-9_\s-]{6,48}$/).optional().describe('Código de la sala (se ve arriba a la derecha en la app, o tras #sala= en el enlace)'),
      url: z.string().url().optional().describe(`URL de la pizarra. Por defecto ${DEFAULT_URL}`),
    },
  },
  ({ sala, url }) =>
    run(async () => {
      const room = sala === undefined ? null : /^[A-Za-z0-9\s-]{6,8}$/.test(sala) ? normalizeRoomCode(sala) : sala;
      await board.connect(url ?? DEFAULT_URL, room, NAME, COLOR);
      return ok(`${room === null ? 'Sala creada' : 'Conectado a la sala'} con código ${board.room} (${board.visible().length} elementos). Para entrar: abre ${board.baseUrl}, escribe tu nombre y el código, o usa el enlace ${board.link}`);
    }),
);

server.registerTool(
  'pizarra_leer',
  {
    title: 'Leer la pizarra',
    description: 'Lista lo que hay dibujado en la sala: id, tipo, posición, tamaño y texto de cada elemento.',
    inputSchema: {},
  },
  () =>
    run(() => {
      requireBoard();
      const els = board.visible();
      if (els.length === 0) return ok('La pizarra está vacía.');
      const lines = els.map((e) => {
        const t = e.text ? ` "${e.text.replace(/\n/g, ' ').slice(0, 80)}"` : '';
        return `${e.id} ${e.type} x=${Math.round(e.x)} y=${Math.round(e.y)} ${Math.round(e.width)}×${Math.round(e.height)}${t}`;
      });
      const b = unionBounds(els)!;
      return ok(
        `${els.length} elementos. Ocupan de (${Math.round(b.minX)}, ${Math.round(b.minY)}) a (${Math.round(b.maxX)}, ${Math.round(b.maxY)}).\n${lines.join('\n')}`,
      );
    }),
);

const shapeSchema = z.discriminatedUnion('tipo', [
  z.object({
    tipo: z.enum(['rectangulo', 'elipse', 'rombo']),
    x: coord,
    y: coord,
    ancho: z.number().positive().max(20_000),
    alto: z.number().positive().max(20_000),
    texto: z.string().max(500).optional().describe('Texto centrado dentro de la figura'),
    ...style,
  }),
  z.object({
    tipo: z.enum(['flecha', 'linea']),
    desde: z.tuple([coord, coord]),
    hasta: z.tuple([coord, coord]),
    ...style,
  }),
  z.object({
    tipo: z.literal('texto'),
    x: coord,
    y: coord,
    texto: z.string().min(1).max(2000),
    tamano: z.number().min(8).max(200).optional().describe('Tamaño de letra (por defecto 28)'),
    color: hex.optional(),
  }),
]);

server.registerTool(
  'pizarra_dibujar',
  {
    title: 'Dibujar formas',
    description:
      'Dibuja figuras con coordenadas exactas (x crece a la derecha, y hacia abajo; unidades ≈ píxeles a zoom 100%). Para diagramas de cajas y flechas es más cómodo pizarra_diagrama.',
    inputSchema: { formas: z.array(shapeSchema).min(1).max(200) },
  },
  ({ formas }) =>
    run(() => {
      requireBoard();
      let z = board.maxZ() + 1;
      const out: SceneElement[] = [];
      for (const f of formas) {
        if (f.tipo === 'texto') {
          out.push(text(f.texto, f.x, f.y, z++, f.tamano ?? 28, { color: f.color }));
        } else if (f.tipo === 'flecha' || f.tipo === 'linea') {
          out.push(line(f.tipo === 'flecha' ? 'arrow' : 'line', f.desde, f.hasta, z++, f as StyleInput));
        } else if ('ancho' in f) {
          const type = f.tipo === 'rectangulo' ? 'rectangle' : f.tipo === 'elipse' ? 'ellipse' : 'diamond';
          const box = { x: f.x, y: f.y, width: f.ancho, height: f.alto };
          out.push({ ...base(type, f.x, f.y, z++, f), width: f.ancho, height: f.alto });
          if (f.texto) out.push(centeredText(f.texto, box, z++, 24, { color: f.color }));
        }
      }
      publish(out);
      return ok(`Dibujados ${out.length} elementos: ${out.map((e) => e.id).join(', ')}`);
    }),
);

server.registerTool(
  'pizarra_diagrama',
  {
    title: 'Dibujar un diagrama',
    description:
      'Dibuja un diagrama de nodos y flechas con colocación automática por niveles (flujos, arquitecturas, procesos). Se coloca a la derecha de lo que ya haya en la pizarra salvo que indiques x/y.',
    inputSchema: {
      nodos: z
        .array(
          z.object({
            id: z.string().min(1).max(64),
            texto: z.string().min(1).max(200),
            forma: z.enum(['rectangulo', 'elipse', 'rombo']).optional().describe('rombo para decisiones, elipse para inicio/fin'),
            fondo: hex.optional(),
          }),
        )
        .min(1)
        .max(80),
      conexiones: z
        .array(z.object({ de: z.string(), a: z.string(), texto: z.string().max(80).optional() }))
        .max(200)
        .default([]),
      direccion: z.enum(['derecha', 'abajo']).default('derecha'),
      x: coord.optional(),
      y: coord.optional(),
      ...style,
    },
  },
  ({ nodos, conexiones, direccion, x, y, ...estilo }) =>
    run(() => {
      requireBoard();
      const spot = freeSpot(board.visible());
      const { elements, warnings, edges } = layoutDiagram(nodos, conexiones, {
        direccion,
        origin: { x: x ?? spot.x, y: y ?? spot.y },
        z: board.maxZ() + 1,
        estilo,
      });
      publish(elements);
      const b = unionBounds(elements)!;
      return ok(
        [
          `Diagrama dibujado: ${elements.filter((e) => e.type !== 'text' && e.type !== 'arrow').length} nodos, ${edges} conexiones.`,
          `Ocupa de (${Math.round(b.minX)}, ${Math.round(b.minY)}) a (${Math.round(b.maxX)}, ${Math.round(b.maxY)}). Enlace: ${board.link}`,
          ...warnings,
        ].join('\n'),
      );
    }),
);

server.registerTool(
  'pizarra_borrar',
  {
    title: 'Borrar elementos',
    description: 'Borra elementos por id (ver pizarra_leer) o, con todo=true, vacía la pizarra. Los usuarios pueden deshacerlo con Ctrl+Z solo si lo borraron ellos, así que confirma antes de vaciarla.',
    inputSchema: {
      ids: z.array(z.string()).max(5000).optional(),
      todo: z.boolean().optional(),
    },
    annotations: { destructiveHint: true },
  },
  ({ ids, todo }) =>
    run(() => {
      requireBoard();
      const targets = todo ? board.visible() : board.visible().filter((e) => ids?.includes(e.id));
      if (targets.length === 0) return ok('No había nada que borrar con esos ids.');
      publish(targets.map((e) => bump(e, { isDeleted: true })));
      return ok(`Borrados ${targets.length} elementos.`);
    }),
);

const transport = new StdioServerTransport();
await server.connect(transport);
const shutdown = () => {
  board.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.stdin.on('end', shutdown);
