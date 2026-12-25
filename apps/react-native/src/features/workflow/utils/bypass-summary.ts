import type { DroppedLink, PassThrough } from './apply-bypass';

/** A line in parts, so the types can be set in a stronger weight. */
export type Segment = { text: string; strong?: boolean };

export interface BypassSummary {
  /** The bypassed card's line: what passes through, or who loses what. */
  line: Segment[];
  /** The menu's line before bypassing, in words: "The image passes through when queued". */
  menu: string;
  /** The effect as one sentence in words, for a notice: "The image passes through from VAE Decode." */
  effect: string;
  /** Some link breaks. */
  warn: boolean;
  /** The same line, plain, for screen readers. */
  spoken: string;
}

interface Naming {
  title: (id: string) => string;
}

const unique = <T>(items: T[]) => [...new Set(items)];
const joinTypes = (types: string[]) => unique(types).join(', ');
const verb = (types: string[]) => (unique(types).length === 1 ? 'passes' : 'pass');

/** Words for what a bypass does: `MODEL passes through from Detail LoRA`, or the links it breaks. */
export function summarizeBypass(passes: PassThrough[], dropped: DroppedLink[], naming: Naming): BypassSummary {
  const through = passes.filter((pass): pass is PassThrough & { from: [string, number] } => pass.from !== null);
  const line: Segment[] = [];
  if (through.length) {
    const sources = unique(through.map((pass) => pass.from[0]));
    if (sources.length === 1) {
      const types = through.map((pass) => pass.type);
      line.push(
        { text: joinTypes(types), strong: true },
        { text: ` ${verb(types)} through from ${naming.title(sources[0])}` },
      );
    } else {
      sources.forEach((source, index) => {
        if (index) line.push({ text: ' · ' });
        line.push(
          { text: joinTypes(through.filter((pass) => pass.from[0] === source).map((pass) => pass.type)), strong: true },
          { text: ` from ${naming.title(source)}` },
        );
      });
    }
  }
  if (dropped.length) {
    line.push({ text: through.length ? ' · ' : 'Nothing passes through: ' });
    dropped.forEach((link, index) => {
      if (index) line.push({ text: ', ' });
      const consumer = naming.title(link.consumer);
      line.push({ text: `${consumer} loses ` }, { text: link.input, strong: true });
    });
  }
  if (!line.length) line.push({ text: 'Skipped when queued; nothing uses its output' });

  const types = through.map((pass) => pass.type);
  const menu = dropped.length
    ? through.length
      ? `Breaks ${dropped.length} link${dropped.length === 1 ? '' : 's'}`
      : 'Nothing to pass through'
    : through.length
      ? sentence(`${typeWords(types)} ${wordVerb(types)} through when queued`)
      : 'Skipped when queued';
  return {
    line,
    menu,
    effect: effectWords(through, dropped, naming),
    warn: dropped.length > 0,
    spoken: line.map((segment) => segment.text).join(''),
  };
}

/** Socket types as people say them; anything else falls back to its name in lower case. */
const TYPE_WORDS: Record<string, string> = {
  IMAGE: 'the image',
  LATENT: 'the latent',
  MODEL: 'the model',
  CLIP: 'the CLIP model',
  CLIP_VISION: 'the CLIP Vision model',
  CLIP_VISION_OUTPUT: 'the CLIP Vision output',
  VAE: 'the VAE',
  CONDITIONING: 'the conditioning',
  MASK: 'the mask',
  CONTROL_NET: 'the ControlNet',
  UPSCALE_MODEL: 'the upscale model',
  AUDIO: 'the audio',
  VIDEO: 'the video',
  STRING: 'the text',
  INT: 'the number',
  FLOAT: 'the number',
  BOOLEAN: 'the switch',
  NOISE: 'the noise',
  SIGMAS: 'the sigmas',
  SAMPLER: 'the sampler',
  GUIDER: 'the guider',
};

const wordList = (types: string[]) =>
  unique(types.map((type) => TYPE_WORDS[type] ?? `the ${type.toLowerCase().replace(/_/g, ' ')}`));

/** `the image`, `the model and the CLIP model`: the types a bypass passes on, in words. */
export function typeWords(types: string[]): string {
  const words = wordList(types);
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : (words[0] ?? '');
}

/** The verb that agrees with `typeWords`: two numbers are still "the number passes". */
const wordVerb = (types: string[]) => (wordList(types).length === 1 ? 'passes' : 'pass');

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * What a bypass does, as a sentence: "The image passes through from VAE Decode.", or who loses an input when
 * nothing matches. For a notice, so it never shows socket types in caps.
 */
function effectWords(
  through: (PassThrough & { from: [string, number] })[],
  dropped: DroppedLink[],
  naming: Naming,
): string {
  const parts: string[] = [];
  const sources = unique(through.map((pass) => pass.from[0]));
  if (sources.length === 1) {
    const types = through.map((pass) => pass.type);
    parts.push(`${typeWords(types)} ${wordVerb(types)} through from ${naming.title(sources[0])}`);
  } else if (sources.length > 1) {
    const each = sources.map(
      (source) =>
        `${typeWords(through.filter((pass) => pass.from[0] === source).map((pass) => pass.type))} from ${naming.title(source)}`,
    );
    parts.push(`${each.slice(0, -1).join(', ')} and ${each[each.length - 1]} pass through`);
  }
  if (dropped.length === 1) {
    const [link] = dropped;
    parts.push(
      `${through.length ? '' : 'nothing passes through, so '}${naming.title(link.consumer)} loses its ${link.input} input`,
    );
  } else if (dropped.length > 1) {
    parts.push(`${through.length ? '' : 'nothing passes through, so '}${dropped.length} inputs lose their source`);
  }
  if (!parts.length) return 'Nothing uses its output.';
  return `${sentence(parts.join('; '))}.`;
}

/** The bypassed card's tag: `Bypassed`, or how many links it breaks. */
export function bypassTag(dropped: number): string {
  return dropped ? `Breaks ${dropped} link${dropped === 1 ? '' : 's'}` : 'Bypassed';
}
