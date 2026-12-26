import { serve } from '../engine-loader.js';
import { createObsidian } from './uci.js';

serve(new URL('obsidian-720614a.wasm', import.meta.url).href, 28646418, createObsidian);
