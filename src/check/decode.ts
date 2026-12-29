/** Reads a barcode from a picture of it. Loaded only when there is one to read. */
import { BarcodeFormat, BinaryBitmap, DecodeHintType, HybridBinarizer, MultiFormatReader, NotFoundException, ChecksumException, FormatException, RGBLuminanceSource } from "@zxing/library";

export interface Picture { data: ArrayLike<number>; width: number; height: number }
/** The number, and the pixels at which its first and last guard bars are. `upright` is false when the bars lie down. */
export function decode(px: Picture): { value: string; from: number; to: number; upright: boolean; light?: true } | null {
  // Light bars on a dark ground are no use in a shop, but knowing what they say tells why it does not scan.
  return read(px, false) ?? read(px, true);
}
function read(px: Picture, invert: boolean): ReturnType<typeof decode> {
  for (const upright of [true, false]) {
    const [w, h] = upright ? [px.width, px.height] : [px.height, px.width];
    const light = new Uint8ClampedArray(w * h);
    // Shops scan with red light, so only the red part of the picture counts: red bars on white are invisible to it.
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) light[y * w + x] = px.data[4 * (upright ? y * px.width + x : x * px.width + y)]!;
    if (invert) for (let i = 0; i < light.length; i++) light[i] = 255 - light[i]!;
    const hints = new Map<DecodeHintType, unknown>([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A]], [DecodeHintType.TRY_HARDER, true]]);
    try {
      const reader = new MultiFormatReader();
      reader.setHints(hints);
      const r = reader.decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(light, w, h))), hints);
      const xs = r.getResultPoints().map((p) => p.getX());
      return { value: r.getText(), from: Math.min(...xs), to: Math.max(...xs), upright, ...(invert ? { light: true as const } : {}) };
    } catch (e) {
      if (!(e instanceof NotFoundException || e instanceof ChecksumException || e instanceof FormatException)) throw e;
    }
  }
  return null;
}
