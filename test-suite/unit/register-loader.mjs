import { registerHooks } from 'node:module';
import { resolve } from './ts-loader.mjs';

registerHooks({ resolve });
