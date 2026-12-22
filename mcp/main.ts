import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Store } from '../app/store.ts';
import { createMcpServer } from './server.ts';

const server = createMcpServer(new Store());
await server.connect(new StdioServerTransport());
const stop = () => process.exit(0);
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.stdin.on('close', stop);
