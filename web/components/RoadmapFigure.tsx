// One drawn figure per roadmap phase: what the phase does, as a small chart. Shapes are drawings of the idea, not
// data, and carry no numbers.

const W = 420;
const H = 180;

/** a fixed seeded walk, so every render draws the same line */
function walk(seed: number, n: number, step: number, drift = 0): number[] {
  let s = seed;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
  const out = [0];
  for (let i = 1; i < n; i++) out.push(out[i - 1]! + r() * step + drift);
  return out;
}
function path(xs: number[], ys: number[]): string {
  return xs.map((x, i) => `${i ? "L" : "M"}${x.toFixed(1)},${ys[i]!.toFixed(1)}`).join(" ");
}
const span = (n: number, a = 16, b = W - 16) => Array.from({ length: n }, (_, i) => a + (i / (n - 1)) * (b - a));

function MarketHours() {
  const days = 7;
  const cw = (W - 32) / days;
  const xs = span(84);
  const ys = walk(11, 84, 7).map((v) => 92 + v * 0.6);
  return (
    <>
      {Array.from({ length: days }, (_, d) => (
        <rect key={d} x={16 + d * cw + cw * 0.38} y={22} width={cw * 0.42} height={128} className={d >= 5 ? "rf-shade rf-shade-2" : "rf-shade"} />
      ))}
      {Array.from({ length: days }, (_, d) => {
        const w = d >= 5 ? 54 : 30;
        return <rect key={`b${d}`} x={16 + d * cw} y={92 - w} width={cw} height={w * 2} className="rf-band" />;
      })}
      <path d={path(xs, ys)} className="rf-ln" />
      {["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].map((t, d) => (
        <text key={t} x={16 + d * cw + cw / 2} y={172} className="rf-t" textAnchor="middle">{t}</text>
      ))}
    </>
  );
}

function Volatility() {
  const xs = span(60);
  const vol = walk(5, 60, 0.5).map((v, i) => 1 + Math.abs(Math.sin(i / 9)) * 1.6 + v * 0.2);
  const price = walk(9, 60, 5).map((v) => 74 + v * 0.7);
  const seg = 6;
  return (
    <>
      {Array.from({ length: 60 / seg }, (_, k) => {
        const v = vol[k * seg]!;
        const c = price[k * seg]!;
        const w = 10 + v * 14;
        return <rect key={k} x={xs[k * seg]!} y={c - w} width={(W - 32) / (60 / seg)} height={w * 2} className="rf-band" />;
      })}
      <path d={path(xs, price)} className="rf-ln" />
      <path d={path(xs, vol.map((v) => 168 - v * 12))} className="rf-ln rf-ln-2" />
      <text x={16} y={128} className="rf-t">VOLATILITY</text>
    </>
  );
}

function Forward() {
  const hist = span(24, 16, 150);
  const hy = walk(3, 24, 6).map((v) => 90 + v);
  const end = hy[hy.length - 1]!;
  const fx = span(30, 150, W - 16);
  const paths = Array.from({ length: 34 }, (_, k) => walk(100 + k * 7, 30, 9).map((v) => end + v));
  const mid = fx.map((_, i) => paths.reduce((a, p) => a + p[i]!, 0) / paths.length);
  return (
    <>
      {paths.map((p, k) => <path key={k} d={path(fx, p)} className="rf-ln rf-faint" />)}
      <path d={path(fx, mid)} className="rf-ln" />
      <path d={path(hist, hy)} className="rf-ln rf-ink" />
      <line x1={150} y1={14} x2={150} y2={166} className="rf-ax rf-dash" />
      <text x={W - 16} y={172} className="rf-t" textAnchor="end">1,000 PATHS</text>
    </>
  );
}

function Lab() {
  const knobs = [0.62, 0.35, 0.8];
  const xs = span(48, 200, W - 16);
  const ys = walk(21, 48, 6).map((v) => 92 + v * 0.8);
  return (
    <>
      {knobs.map((k, i) => (
        <g key={i}>
          <line x1={16} y1={48 + i * 40} x2={170} y2={48 + i * 40} className="rf-ax" />
          <line x1={16} y1={48 + i * 40} x2={16 + k * 154} y2={48 + i * 40} className="rf-ln" />
          <circle cx={16 + k * 154} cy={48 + i * 40} r={5} className="rf-knob" />
        </g>
      ))}
      {[0, 1, 2, 3].map((k) => (
        <rect key={k} x={xs[k * 12]!} y={ys[k * 12]! - 22} width={(W - 216) / 4} height={44} className="rf-band" />
      ))}
      <path d={path(xs, ys)} className="rf-ln" />
      <text x={16} y={172} className="rf-t">YOUR RULE</text>
    </>
  );
}

function Index() {
  const xs = span(40);
  const layers = [0.32, 0.26, 0.22, 0.2];
  const wav = layers.map((_, j) => walk(40 + j * 13, 40, 0.05));
  let acc = xs.map(() => 160);
  return (
    <>
      {layers.map((w, j) => {
        const top = xs.map((_, i) => acc[i]! - Math.max(0.08, w + wav[j]![i]!) * 140);
        const d = path(xs, top) + " " + [...xs].reverse().map((x, i) => `L${x.toFixed(1)},${acc[xs.length - 1 - i]!.toFixed(1)}`).join(" ") + " Z";
        acc = top;
        return <path key={j} d={d} className={`rf-layer rf-layer-${j}`} />;
      })}
      {[10, 22, 33].map((i) => <line key={i} x1={xs[i]!} y1={14} x2={xs[i]!} y2={160} className="rf-ax rf-dash" />)}
    </>
  );
}

function Guard() {
  const xs = span(60);
  const ys = walk(8, 60, 4).map((v, i) => 70 + v + (i > 24 ? (i - 24) * 3.2 : 0) - (i > 40 ? (i - 40) * 3 : 0));
  return (
    <>
      <rect x={16} y={48} width={xs[24]! - 16} height={44} className="rf-band" />
      <rect x={xs[44]!} y={ys[44]! - 22} width={W - 16 - xs[44]!} height={44} className="rf-band" />
      <path d={path(xs, ys)} className="rf-ln" />
      <line x1={xs[24]!} y1={14} x2={xs[24]!} y2={166} className="rf-ax rf-dash" />
      <line x1={xs[44]!} y1={14} x2={xs[44]!} y2={166} className="rf-ax rf-dash" />
      <text x={xs[24]! + 6} y={24} className="rf-t">OUT</text>
      <text x={xs[44]! + 6} y={24} className="rf-t">BACK IN</text>
    </>
  );
}

function Verified() {
  const cols = 7;
  const cw = (W - 32) / cols;
  return (
    <>
      {Array.from({ length: cols }, (_, d) =>
        Array.from({ length: 12 }, (_, h) => (
          <rect key={`${d}-${h}`} x={16 + d * cw + 8} y={16 + h * 9} width={cw - 16} height={4} className="rf-tick" style={{ opacity: 0.25 + ((d * 7 + h * 3) % 10) / 16 }} />
        )),
      )}
      <line x1={16} y1={150} x2={W - 16} y2={150} className="rf-ax" />
      {Array.from({ length: cols }, (_, d) => (
        <g key={d}>
          <line x1={16 + d * cw + cw / 2} y1={126} x2={16 + d * cw + cw / 2} y2={146} className="rf-ax rf-dash" />
          <rect x={16 + d * cw + cw / 2 - 5} y={145} width={10} height={10} className="rf-knob" />
        </g>
      ))}
      <text x={16} y={174} className="rf-t">ONE FINGERPRINT A DAY, ON CHAIN</text>
    </>
  );
}

function OneSignature() {
  const ys = [30, 62, 94, 126, 158];
  return (
    <>
      {ys.map((y) => (
        <path key={y} d={`M24,${y} C150,${y} 170,94 250,94`} className="rf-ln rf-faint-2" />
      ))}
      {ys.map((y) => <circle key={`c${y}`} cx={24} cy={y} r={4} className="rf-knob" />)}
      <line x1={250} y1={94} x2={W - 70} y2={94} className="rf-ln" />
      <circle cx={250} cy={94} r={6} className="rf-knob" />
      <rect x={W - 66} y={64} width={50} height={60} rx={6} className="rf-band rf-box" />
      <text x={W - 41} y={150} className="rf-t" textAnchor="middle">ONE TX</text>
    </>
  );
}

function Ladder() {
  const cx = W / 2;
  const xs = span(80);
  const depth = xs.map((x) => 168 - 64 * Math.exp(-((x - cx) ** 2) / (2 * 62 ** 2)));
  return (
    <>
      {[0, 1, 2, 3, 4].map((k) => {
        const w = 60 + k * 64;
        return <rect key={k} x={cx - w / 2} y={22 + k * 18} width={w} height={14} rx={2} className="rf-band rf-box" />;
      })}
      <path d={path(xs, depth) + ` L${W - 16},168 L16,168 Z`} className="rf-layer rf-layer-1" />
      <path d={path(xs, depth)} className="rf-ln" />
      <line x1={cx} y1={14} x2={cx} y2={168} className="rf-ax rf-dash" />
    </>
  );
}

function Keeper() {
  const lanes = 5;
  const pos = [0.92, 0.55, 0.74, 0.38, 0.63];
  return (
    <>
      {Array.from({ length: lanes }, (_, i) => {
        const y = 26 + i * 30;
        return (
          <g key={i}>
            <line x1={86} y1={y} x2={W - 16} y2={y} className="rf-ax" />
            <line x1={86} y1={y} x2={86 + pos[i]! * (W - 102)} y2={y} className={i === 2 ? "rf-ln rf-ink" : "rf-ln"} />
            <circle cx={86 + pos[i]! * (W - 102)} cy={y} r={4.5} className="rf-knob" />
            <text x={16} y={y + 4} className="rf-t">{i === 2 ? "RIPA" : `KEEPER ${i + 1}`}</text>
          </g>
        );
      })}
    </>
  );
}

const FIGS = [MarketHours, Volatility, Forward, Lab, Index, Guard, Verified, OneSignature, Ladder, Keeper];

export function RoadmapFigure({ phase }: { phase: number }) {
  const F = FIGS[phase] ?? MarketHours;
  return (
    <svg className="rf" viewBox={`0 0 ${W} ${H}`} role="img" aria-hidden="true">
      <F />
    </svg>
  );
}
