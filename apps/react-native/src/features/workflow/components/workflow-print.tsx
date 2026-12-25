import { memo, useId } from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Circle, Defs, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { designTokens as t, printPalettes } from '@/constants/design-tokens';

/** Stable across a rename, sort, or a return to the list. There is no saved thumbnail. */
function printKey(id: string) {
  let hash = 2166136261;
  for (const c of id) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  return (hash ^ (hash >>> 15)) >>> 0;
}

function gradient(id: string, start: string, end: string, tilt: number) {
  return (
    <LinearGradient id={id} x1="0%" y1="0%" x2={tilt + '%'} y2="100%">
      <Stop offset={0} stopColor={start} />
      <Stop offset={1} stopColor={end} />
    </LinearGradient>
  );
}

function rays(d: string, dx: number, dy: number) {
  return Array.from({ length: 18 }, (_, i) => (
    <Path key={i} transform={'translate(' + i * dx + ' ' + i * dy + ')'} d={d} />
  ));
}

export const WorkflowPrint = memo(function WorkflowPrint({ id }: { id: string }) {
  const prefix = useId().replace(/[^a-zA-Z0-9]/g, '');
  const key = printKey(id);
  const [paper, silk, mid, ink, cream] = printPalettes[(key >>> 6) % printPalettes.length];
  const mode = key % 4;
  const orbit = (
    <Circle
      cx={180 + ((key >>> 8) % 280)}
      cy={224 + ((key >>> 16) % 116)}
      r={117 + ((key >>> 12) % 98)}
      fill={'url(#' + prefix + 'sun)'}
    />
  );
  const sun = 'url(#' + prefix + 'sun)';
  const back = 'url(#' + prefix + 'b)';
  const front = 'url(#' + prefix + 'c)';
  const stroke = { fill: 'none', stroke: cream, strokeWidth: 1.05, opacity: t.studio.etching };
  return (
    <Svg
      width="100%"
      height="100%"
      style={StyleSheet.absoluteFill}
      viewBox="0 0 640 800"
      preserveAspectRatio="xMidYMid slice"
      accessible={false}
      pointerEvents="none"
    >
      <Defs>
        {gradient(prefix + 'a', paper, silk, 37)}
        {gradient(prefix + 'b', silk, mid, 70)}
        {gradient(prefix + 'c', mid, ink, 28)}
        {gradient(prefix + 'sun', cream, paper, 25)}
      </Defs>
      <Rect width={640} height={800} fill={'url(#' + prefix + 'a)'} />
      <G transform={key & 64 ? 'translate(640 0) scale(-1 1)' : undefined}>
        {mode === 0 ? (
          <>
            {orbit}
            <Path d="M-4 240Q180 140 670 531V810H-4Z" fill={back} />
            <Path d="M-10 520C180 490 351 221 677 248V810H-10Z" fill={front} />
            <G {...stroke}>{rays('M-80 540C230 516 316 248 700 262', 1, 8)}</G>
          </>
        ) : mode === 1 ? (
          <G transform="rotate(-32 320 395)">
            <Rect x={151} y={-100} width={486} height={1030} rx={240} fill={back} />
            <Circle cx={374} cy={325} r={194} fill={sun} />
            <Rect x={3} y={300} width={492} height={804} rx={246} fill={front} />
            <G {...stroke}>{rays('M32 1020V540a220 220 0 0 1 440 0v220', 9, 5)}</G>
          </G>
        ) : mode === 2 ? (
          <>
            <Circle cx={56} cy={654} r={483} fill={back} />
            {orbit}
            <Path d="M-24 788Q88 324 702 220V824H-24Z" fill={front} />
            <G {...stroke}>{rays('M-36 756Q94 296 702 184', 0, 13)}</G>
          </>
        ) : (
          <G transform="rotate(-18 320 360)">
            <Circle cx={390} cy={330} r={222} fill={sun} />
            <Rect x={-80} y={290} width={815} height={600} fill={back} />
            <Circle cx={267} cy={580} r={286} fill={front} />
            <G {...stroke}>
              {Array.from({ length: 20 }, (_, i) => (
                <Circle key={i} cx={300} cy={624} r={158 + i * 9} />
              ))}
            </G>
          </G>
        )}
      </G>
    </Svg>
  );
});
