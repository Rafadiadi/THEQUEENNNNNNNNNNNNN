import { serve } from '../engine-loader.js';
import { createPlentyChess } from './uci.js';

serve(new URL('plentychess-8.0.0.wasm', import.meta.url).href, 44620863, createPlentyChess);
