type RGB = readonly [number, number, number];
export const defaultAccent = '#ebc65d';
export const accentSurfaces = {
  light: ['#f2f4f7', '#ffffff', '#f6f8fa', '#e9eef3'],
  dark: ['#0e141e', '#182230', '#202d3d', '#212e3f'],
} as const;

const black: RGB = [0, 0, 0];
const white: RGB = [255, 255, 255];
const parse = (hex: string): RGB => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16)) as unknown as RGB;
const luminance = (color: RGB) => color.reduce((sum, value, i) => {
  const channel = value / 255;
  return sum + (channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4) * [.2126, .7152, .0722][i];
}, 0);
const mix = (a: RGB, b: RGB, weight: number): RGB => [
  Math.round(a[0] + (b[0] - a[0]) * weight),
  Math.round(a[1] + (b[1] - a[1]) * weight),
  Math.round(a[2] + (b[2] - a[2]) * weight),
];

export function contrastRatio(a: RGB, b: RGB) {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
}

export function accentTone(value: string, theme: keyof typeof accentSurfaces) {
  const raw = parse(/^#[a-f0-9]{6}$/i.test(value) ? value : defaultAccent);
  const neutral = parse(theme === 'dark' ? '#9b9a92' : '#8b8271');
  const identity = mix(raw, neutral, .34);
  const surfaces = accentSurfaces[theme].map(parse);
  const backgrounds = [...surfaces, ...surfaces.map(surface => mix(surface, identity, .13))];
  const target = theme === 'dark' ? white : black;
  let foreground = identity;
  for (let step = 0; step <= 20; step++) {
    foreground = mix(identity, target, step / 20);
    if (backgrounds.every(surface => contrastRatio(foreground, surface) >= 4.5)) break;
  }
  const ink = contrastRatio(identity, black) >= contrastRatio(identity, white) ? black : white;
  return {identity,foreground,ink,backgrounds};
}

export const accentProperties = ['--user-accent','--accent','--accent-ink'] as const;
