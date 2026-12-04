type RGB = readonly [number, number, number];
export const identityPalette = [
  ['Champagne','#e5c477'], ['Ruby','#e83d62'], ['Emerald','#43b99b'],
  ['Sapphire','#6595de'], ['Amethyst','#a78bdb'], ['Copper','#d49369'], ['Silver','#9ca3af'],
] as const;
export const defaultAccent:string = identityPalette[0][1];
export const accentSurfaces = {
  light: ['#f7f7f5', '#ffffff', '#fafaf9', '#eeedeb'],
  dark: ['#09090b', '#111113', '#19191d', '#202024'],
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
  const identity = parse(/^#[a-f0-9]{6}$/i.test(value) ? value : defaultAccent);
  const surfaces = accentSurfaces[theme].map(parse);
  const backgrounds = [...surfaces, ...surfaces.map(surface => mix(surface, identity, .13))];
  const target = theme === 'dark' ? white : black;
  let foreground = identity;
  for (let step = 0; step <= 20; step++) {
    foreground = mix(identity, target, step / 20);
    if (backgrounds.every(surface => contrastRatio(foreground, surface) >= 4.5)) break;
  }
  const ink = contrastRatio(identity, black) >= contrastRatio(identity, white) ? black : white;
  // Move away from the label color on hover, including custom colors near the contrast threshold.
  const hover=mix(identity,ink===black?white:black,.12);
  return {identity,foreground,ink,hover,backgrounds};
}

export const accentProperties = ['--user-accent','--accent','--accent-ink','--accent-hover'] as const;
