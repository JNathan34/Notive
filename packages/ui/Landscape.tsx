// Seeded vector artwork keeps the welcome screen identical across reloads.
export function Landscape({ wide = false }: { wide?: boolean } = {}) {
  let seed = 38291
  const rand = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  const pines = (x: number, y: number, h: number, key: number) => {
    const w = h * (0.135 + rand() * 0.065)
    let points = x + ',' + (y - h)
    for (let i = 1; i <= 7; i++) {
      const px = x + w * (i / 7) * (0.6 + 0.55 * rand()),
        py = y - h + h * 0.125 * i
      points += ' ' + px + ',' + py + ' ' + (x + (px - x) * 0.36) + ',' + (py - h * 0.045)
    }
    points += ' ' + x + ',' + (y + 1)
    for (let i = 7; i > 0; i--) {
      const px = x - w * (i / 7) * (0.6 + 0.55 * rand()),
        py = y - h + h * 0.125 * i
      points += ' ' + (x + (px - x) * 0.36) + ',' + (py - h * 0.045) + ' ' + px + ',' + py
    }
    return <polygon points={points} key={key} />
  }
  const ridge = (
    base: number,
    depth: number,
    phase: number,
    number: number,
    height: number,
    colour: string,
  ) => {
    const curve = (x: number) => base + Math.sin(x / 133 + phase) * depth + Math.cos(x / 48 + phase) * 6
    const path =
      'M-10 462 ' +
      Array.from(
        { length: 104 },
        (_, i) => 'L' + (i * 7 - 10) + ' ' + (curve(i * 7 - 10) - rand() * 4),
      ).join(' ') +
      ' L710 462Z'
    return (
      <g fill={colour}>
        <path d={path} />
        {Array.from({ length: number }, (_, i) => {
          const x = rand() * 710 - 5
          return pines(x, curve(x) + 3, height * (0.3 + 0.75 * rand()), i)
        })}
      </g>
    )
  }
  return (
    <svg
      aria-hidden="true"
      className="landscape"
      viewBox="0 0 700 460"
      preserveAspectRatio="xMidYMax slice"
    >
      <defs>
        <pattern
          id="lines"
          patternUnits="userSpaceOnUse"
          width="4"
          height="4"
          patternTransform="rotate(22)"
        >
          <path stroke="#382984" strokeWidth=".65" d="M0 0V4" />
        </pattern>
        <filter id="paper">
          <feTurbulence type="fractalNoise" baseFrequency=".75" numOctaves="3" stitchTiles="stitch" />
        </filter>
      </defs>
      <circle cx={wide ? 566 : 478} cy={wide ? 136 : 142} r={wide ? 50 : 72} fill="#ff996e" />
      <path
        d={
          wide
            ? 'M10 145h90l35-5h48M527 125h66l20-5h64'
            : 'M10 153h137l47-5h64l36 4h94M401 110h75l14-3h71l55 2h30'
        }
        fill="none"
        stroke="#faf9ff"
        strokeWidth="3"
      />
      <g
        transform={wide ? 'translate(-43 31) scale(.62)' : undefined}
        fill="none"
        stroke="#392969"
        strokeLinecap="round"
        strokeWidth="2"
      >
        {[
          [-3, 1, 1],
          [34, -18, 0.72],
          [60, -9, 0.48],
          [-76, 29, 0.64],
        ].map(([x, y, s]) => (
          <path
            key={x}
            transform={`translate(${295 + x} ${104 + y}) scale(${s})`}
            d="M-11-3Q-4-3 0 2Q4-4 11-5"
          />
        ))}
      </g>
      <path
        fill="#c9bffa"
        d="M-15 258L100 206L148 186L184 193L232 162L260 176L280 174L330 198L400 160L438 172L462 163L493 189L516 182L563 202L623 162L704 183V450H0Z"
      />
      <path
        fill="#a895eb"
        d="M-10 208L80 180L127 188L162 173L232 202L257 199L330 233L413 195L457 201L504 207L573 178L604 190L681 155L710 148V460H0Z"
      />
      <path
        fill="url(#lines)"
        opacity=".52"
        d="M0 208L80 180L127 188L162 173L232 202L257 199L327 238L118 310H0ZM415 216L575 180L603 191L700 150V230L544 281Z"
      />
      <path
        fill="#7e6dd1"
        d="M-10 241L82 220L124 224L155 216L247 240L293 252L416 235L488 247L615 209L703 198V440H0Z"
      />
      <path fill="#e8e1ff" d="M0 259H700V460H0Z" />
      <path
        fill="#c5b9f4"
        d="M0 259H700V310L522 286L555 280L394 276L448 272L239 268L256 275L360 284L0 331Z"
      />
      <g stroke="#7259d2" opacity=".65">
        {Array.from({ length: 52 }, (_, i) => {
          let x = rand() * 700,
            y = 265 + rand() * 98
          return <path d={`M${x} ${y}h${rand() * 80 + 10}`} key={i} />
        })}
      </g>
      <path fill="#6654bd" d="M0 276Q69 277 187 302T402 321Q349 331 0 336ZM700 249L467 287L700 292Z" />
      {ridge(367, 64, -2.37, 520, 31, '#5343b5')}
      {ridge(401, 42, -0.69, 460, 46, '#3a2890')}
      {ridge(456, 40, 2.5, 235, 80, '#211451')}
      <g fill="#211451">
        {[
          [19, 454, 171],
          [97, 456, 250],
          [50, 446, 138],
          [145, 462, 133],
          [165, 467, 166],
          [212, 461, 114],
          [617, 475, 151],
          [655, 453, 188],
          [692, 438, 132],
        ].map(([x, y, h], i) => pines(x, y, h, i))}
      </g>
      <rect
        width="700"
        height="460"
        filter="url(#paper)"
        opacity=".12"
        style={{ mixBlendMode: 'multiply' }}
      />
    </svg>
  )
}
