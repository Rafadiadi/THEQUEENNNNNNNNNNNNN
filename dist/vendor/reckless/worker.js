import { serve } from '../engine-loader.js';
import { createReckless } from './uci.js';

serve(new URL('reckless-8d7d1dd.wasm', import.meta.url).href, 64373464, createReckless);
