// Code 128-B encoder: returns the sequence of bar/space module widths.
// Values 32..126 map to codes 0..94; start B = 104, checksum, stop = 106.
const PATTERNS: string[] = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312",
  "132212", "221213", "221312", "231212", "112232", "122132", "122231", "113222",
  "123122", "123221", "223211", "221132", "221231", "213212", "223112", "312131",
  "311222", "321122", "321221", "312212", "322112", "322211", "212123", "212321",
  "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121",
  "313121", "211331", "231131", "213113", "213311", "213131", "311123", "311321",
  "331121", "312113", "312311", "332111", "314111", "221411", "431111", "111224",
  "111422", "121124", "121421", "141122", "141221", "112214", "112412", "122114",
  "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112",
  "421211", "212141", "214121", "412121", "111143", "111341", "131141", "114113",
  "114311", "411113", "411311", "113141", "114131", "311141", "411131", "211412",
  "211214", "211232", "2331112",
];

export function code128Widths(text: string): number[] {
  const codes: number[] = [104];
  let checksum = 104;
  const clean = text.replace(/[^\x20-\x7e]/g, "0");
  for (let i = 0; i < clean.length; i++) {
    const code = (clean.charCodeAt(i) - 32) & 0x7f;
    codes.push(code);
    checksum += code * (i + 1);
  }
  codes.push(checksum % 103);
  codes.push(106);
  const widths: number[] = [];
  for (const c of codes) {
    const pat = PATTERNS[c] ?? "212222";
    for (const ch of pat) widths.push(Number(ch));
  }
  return widths;
}

export function totalModules(widths: number[]): number {
  return widths.reduce((s, w) => s + w, 0);
}

// The same Code128-B drawing as an SVG markup string, for embedding in a
// downloaded label file: the printed labels carry the real barcode bars,
// so a barcode reader scans them at sale time exactly like the on-screen
// preview.
export function barcodeSvgString(
  text: string,
  barHeight = 44,
  unit = 2,
): string {
  const widths = code128Widths(text || "0");
  const total = totalModules(widths);
  const width = total * unit + 20;
  const height = barHeight + 8;
  let x = 0;
  const rects: string[] = [];
  widths.forEach((w, i) => {
    if (i % 2 === 0) {
      rects.push(
        `<rect x="${x * unit + 10}" y="4" width="${w * unit}" height="${barHeight}" fill="#000"/>`,
      );
    }
    x += w;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect x="0" y="0" width="${width}" height="${height}" fill="#fff"/>${rects.join("")}</svg>`;
}
