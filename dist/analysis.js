export function whiteScore(result, turn) { return result.cp * (turn === 'w' ? 1 : -1); }
export function winPercent(cp) { return 100 / (1 + Math.exp(-0.00368208 * Math.max(-10000, Math.min(10000, cp)))); }
export function moveAccuracy(before, after, color) {
  const sign = color === 'w' ? 1 : -1;
  const loss = Math.max(0, winPercent(before * sign) - winPercent(after * sign));
  return {loss, accuracy: Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1668))};
}
export function quality(loss, brilliant = false) {
  if (brilliant) return {label:'Brilliant !!',className:'brilliant'};
  if (loss < 1) return {label:'Sangat baik',className:'good'};
  if (loss < 5) return {label:'Baik',className:'good'};
  if (loss < 10) return {label:'Kurang akurat',className:''};
  if (loss < 20) return {label:'Kesalahan',className:'bad'};
  return {label:'Blunder',className:'bad'};
}
export function displayScore(cp) { return Math.abs(cp) >= 99000 ? (cp > 0 ? '+M' : '−M') : `${cp >= 0 ? '+' : '−'}${(Math.abs(cp) / 100).toFixed(1)}`; }
