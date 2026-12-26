export function drawReason(game) {
  if (game.isCheckmate()) return null;
  if (game.isStalemate()) return { title: 'Remis · pat', explanation: 'Pemain yang mendapat giliran tidak sedang skak, tetapi tidak memiliki langkah legal.' };
  if (game.isInsufficientMaterial()) return { title: 'Remis · materi tidak cukup', explanation: 'Bidak yang tersisa tidak cukup untuk menghasilkan skakmat.' };
  if (game.isThreefoldRepetition()) return { title: 'Remis · pengulangan posisi', explanation: 'Posisi yang sama, termasuk giliran dan hak langkah, terjadi tiga kali. Aplikasi mengakhiri sesi otomatis pada pengulangan ketiga.' };
  if (game.isDrawByFiftyMoves()) return { title: 'Remis · aturan 50 langkah', explanation: 'Kedua pemain telah memainkan 50 langkah tanpa langkah pion atau penangkapan. Aplikasi mengakhiri sesi otomatis pada batas ini.' };
  return null;
}
