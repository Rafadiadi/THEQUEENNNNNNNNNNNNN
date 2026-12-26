import { serve } from '../engine-loader.js';
import { createLc0 } from './uci.js';

serve(new URL('lc0-0.32.1.wasm', import.meta.url).href, 7346269, createLc0);
