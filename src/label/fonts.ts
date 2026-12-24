import { registerFont } from "@crasi/prepress";
import { useEffect, useState } from "react";

export const LABEL_FONT = "Manrope";
/** x-height of Manrope, in ems (OS/2 sxHeight). */
export const X_HEIGHT = 0.54;
const FACES = [
  { weight: 400, src: "/fonts/Manrope-Regular.ttf" },
  { weight: 600, src: "/fonts/Manrope-SemiBold.ttf" },
  { weight: 700, src: "/fonts/Manrope-Bold.ttf" },
];

let ready: Promise<unknown> | undefined;
/** The same files are used to lay out the label, to measure it and in the PDF. */
export const loadFonts = () =>
  (ready ??= Promise.all(
    FACES.flatMap(({ weight, src }) => [registerFont({ family: LABEL_FONT, weight, src }), document.fonts.load(`${weight} 16px ${LABEL_FONT}`, "aăβж")]),
  ).catch((e: unknown) => {
    ready = undefined;
    throw e;
  }));

export function useFonts(): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    let live = true;
    void loadFonts().then(() => live && setOk(true), () => undefined);
    return () => { live = false; };
  }, []);
  return ok;
}
