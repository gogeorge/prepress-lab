declare module "clipper-lib" {
  export interface IntPoint { X: number; Y: number }
  export type Path = IntPoint[];
  export type Paths = Path[];
  interface Lib {
    ClipperOffset: new (miterLimit?: number, arcTolerance?: number) => { AddPaths(p: Paths, join: number, end: number): void; Execute(out: Paths, delta: number): void };
    Clipper: { new (): { AddPaths(p: Paths, type: number, closed: boolean): void; Execute(op: number, out: Paths, subject: number, clip: number): boolean }; CleanPolygons(p: Paths, d: number): Paths };
    JoinType: { jtSquare: number; jtRound: number; jtMiter: number };
    EndType: { etOpenSquare: number; etOpenRound: number; etOpenButt: number; etClosedLine: number; etClosedPolygon: number };
    PolyType: { ptSubject: number; ptClip: number };
    ClipType: { ctUnion: number; ctDifference: number; ctIntersection: number };
    PolyFillType: { pftEvenOdd: number; pftNonZero: number };
  }
  const lib: Lib;
  export default lib;
}
