// Empaqueta el servidor y el servidor MCP en archivos únicos (las dependencias de npm quedan externas).
import { build } from 'esbuild';

const common = { bundle: true, platform: 'node', format: 'esm', target: 'node20', packages: 'external', sourcemap: true, logLevel: 'info' };
await build({ ...common, entryPoints: ['src/server/index.ts'], outfile: 'dist/server.js' });
await build({ ...common, entryPoints: ['src/mcp/index.ts'], outfile: 'dist/mcp.js' });
