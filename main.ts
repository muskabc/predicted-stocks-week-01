// Sandbox entrypoint: hand the bind receipt to the scorer, nothing more.
// The live trader runs outside this box (node/bot.mjs) on the entrant's host.
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const fromDir = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const toDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
mkdirSync(toDir, { recursive: true });
copyFileSync(join(fromDir, 'PREDICTED.json'), join(toDir, 'PREDICTED.json'));
