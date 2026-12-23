import QRCode from "qrcode";

export function qrMatrix(text) {
  const qr = QRCode.create(String(text || ""), { errorCorrectionLevel: "M" });
  const size = qr.modules.size;
  const grid = [];
  for (let row = 0; row < size; row++) {
    const line = [];
    for (let col = 0; col < size; col++) line.push(qr.modules.get(row, col) ? 1 : 0);
    grid.push(line);
  }
  return grid;
}

export function qrSvg(text) {
  const grid = qrMatrix(text);
  const size = grid.length;
  const cells = [];
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (grid[row][col]) cells.push(`<rect x="${col + 2}" y="${row + 2}" width="1" height="1"/>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size + 4} ${size + 4}" width="132" height="132" role="img" aria-label="Admission QR"><rect width="100%" height="100%" fill="#fff"/>${cells.join("")}</svg>`;
}
