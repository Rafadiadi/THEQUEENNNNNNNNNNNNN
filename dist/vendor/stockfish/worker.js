import { serve } from '../engine-loader.js';
import { createStockfish } from './uci.js';

serve(new URL('stockfish-19.0.2.wasm', import.meta.url).href, 99169054, createStockfish);
