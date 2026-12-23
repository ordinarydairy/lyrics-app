/** A crescent beside the name. The page icon in gringoire/index.html is the same shape. */
export function Logo() {
  return (
    <h1 className="logo">
      <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
        <path d="M14.6 2.4A9.8 9.8 0 1 0 21.8 14.4 8.2 8.2 0 0 1 14.6 2.4Z" />
      </svg>
      Gringoire
    </h1>
  );
}

// Kept out of the lower left, where the words are.
const STARS = [
  [4, 7, 1], [11, 15, 0.6], [17, 4, 0.7], [24, 11, 0.5], [30, 18, 0.8], [36, 6, 0.6], [42, 14, 1], [47, 3, 0.5],
  [53, 17, 0.6], [58, 8, 0.8], [67, 5, 0.7], [90, 13, 0.7], [95, 27, 0.9], [92, 38, 0.6], [87, 46, 0.5],
  [97, 52, 0.7], [84, 30, 0.5], [88, 3, 0.6],
] as const;

/** Notre-Dame under the moon, one shade off the sky. Shown when no song is open. */
export function NightScene() {
  const lancet = (x: number, base: number, w: number, h: number) =>
    `M${x} ${base}V${base - h + w}Q${x} ${base - h + w * 0.35} ${x + w / 2} ${base - h}Q${x + w} ${base - h + w * 0.35} ${x + w} ${base - h + w}V${base}Z`;
  return (
    <div className="night" aria-hidden="true">
      {STARS.map(([x, y, o], i) => (
        <i key={i} style={{ left: `${x}%`, top: `${y}%`, opacity: o * 0.7 }} />
      ))}
      <b className="night-moon" />
      <svg className="night-city" viewBox="0 0 1200 330" preserveAspectRatio="xMaxYMax meet">
        <path className="roofs" d="M0 330V286L30 270 62 284V262H92V244H102V262H130L160 240 192 262V280H236V256L268 234 300 256V272H322V252H332V272H372L404 250 436 272V290H470V268H520V252H530V268H560L590 246 622 268V330Z" />
        <g className="cathedral">
          {/* west front and towers */}
          <path d="M650 330V92H656V84H662V92H674V84H680V92H692V84H698V92H710V84H716V92H722V168H770V92H776V84H782V92H794V84H800V92H812V84H818V92H830V84H836V92H842V330Z" />
          {/* nave, crossing and spire */}
          <path d="M842 330V206L856 182H936L942 160 948 60 954 160 960 182H1066Q1092 190 1098 226V330Z" />
          {/* flying buttresses */}
          <path d="M1098 236Q1124 240 1134 286V330H1144V262L1149 248 1154 262V330H1098Z" />
        </g>
        <g className="windows">
          <path d={[664, 690].map((x) => lancet(x, 158, 18, 54)).join("")} />
          <path d={[784, 810].map((x) => lancet(x, 158, 18, 54)).join("")} />
          <circle cx="746" cy="214" r="22" />
          <path d={[672, 732, 792].map((x) => lancet(x, 330, 28, 54)).join("")} />
          <path d={[864, 892, 920, 972, 1000, 1028, 1056].map((x) => lancet(x, 262, 12, 34)).join("")} />
        </g>
        <g className="tracery">
          <path d="M746 192V236M724 214H768M730.4 198.4L761.6 229.6M761.6 198.4L730.4 229.6" />
          <circle cx="746" cy="214" r="8" />
        </g>
      </svg>
    </div>
  );
}
