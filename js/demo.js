// The built-in demo song. Title, band and words were written for this project.

export const DEMO_LRC = `
[00:05.60] Neon on the water and the night is wide awake
[00:10.40] I can hear the static humming underneath the bay
[00:15.20] Every window flickers like it knows my name
[00:19.80]
[00:28.00] Hold the light, hold the light
[00:31.90] Let it burn a little longer tonight
[00:36.20] We were drawn in violet lines
[00:40.40] Two small signals crossing in the sky
[00:45.00]
[00:53.00] Slow down, the city's breathing
[00:57.20] Colours folding into one
[01:01.60] If the morning comes to find us
[01:05.80] Tell it we are not done
[01:10.60]
`;

export const DEMO_TRACK = {
  id: 'demo:afterglow-circuit',
  title: 'Afterglow Circuit',
  artist: 'Paper Satellites',
  album: 'Built-in demo',
  duration: 80,
  url: '',
};

/** Square cover drawn from a palette, so the demo needs no image files: a low sun over dark water. */
export function coverFor(palette) {
  const size = 320;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const css = (c, a = 1) => `rgb(${c[0]} ${c[1]} ${c[2]} / ${a})`;

  const sky = ctx.createLinearGradient(0, 0, 0, size * 0.62);
  sky.addColorStop(0, '#141016');
  sky.addColorStop(0.55, css(palette[3], 0.85));
  sky.addColorStop(1, css(palette[0]));
  ctx.fillStyle = '#141016';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, size, size * 0.62);

  const sun = ctx.createRadialGradient(size * 0.62, size * 0.58, 0, size * 0.62, size * 0.58, size * 0.3);
  sun.addColorStop(0, 'rgb(255 236 206 / .95)');
  sun.addColorStop(0.22, css(palette[2], 0.8));
  sun.addColorStop(1, css(palette[0], 0));
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, size, size * 0.62);

  const water = ctx.createLinearGradient(0, size * 0.62, 0, size);
  water.addColorStop(0, css(palette[1], 0.9));
  water.addColorStop(1, '#0c0d12');
  ctx.fillStyle = water;
  ctx.fillRect(0, size * 0.62, size, size * 0.38);

  // The sun's reflection, in broken horizontal strokes.
  ctx.fillStyle = 'rgb(255 228 190 / .5)';
  for (let i = 0; i < 9; i++) {
    const y = size * 0.64 + i * 11;
    const w = 46 - i * 4;
    ctx.fillRect(size * 0.62 - w / 2 + ((i * 7) % 5) - 2, y, w, 2);
  }
  return canvas.toDataURL('image/png');
}
