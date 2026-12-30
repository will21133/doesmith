// What is started in the page: the same service as on the desktop.
import { Store } from '../app/store.ts';
import { makeServer } from '../app/server.ts';

export const home = 'doesmith';
export const serve = () => void makeServer(new Store(), 1);
export const before: undefined | ((method: string, path: string, body?: string) => Promise<void> | void) = undefined;
