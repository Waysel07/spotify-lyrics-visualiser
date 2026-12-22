// The picture behind the words (album art, or a slow colour mesh) and the film grain above them.
// How each preset treats the art lives in style.css; this file only swaps images and moves grain.

const GRAIN_FPS = 13;
const TILE = 256;

function grainTile() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = TILE;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(TILE, TILE);
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    // Grey speckle around the middle: neutral under overlay blending, texture everywhere else.
    const v = ((Math.random() + Math.random()) / 2) * 255;
    data[i] = data[i + 1] = data[i + 2] = v;
    data[i + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL('image/png');
}

export class Background {
  /**
   * @param {HTMLElement} backdrop gets two art images for cross-fading
   * @param {HTMLElement} grain a layer one tile larger than the screen, shifted by up to a tile
   */
  constructor(backdrop, grain, { reducedMotion }) {
    this.images = [0, 1].map(() => {
      const img = document.createElement('img');
      img.className = 'art';
      img.alt = '';
      img.decoding = 'async';
      return img;
    });
    backdrop.prepend(...this.images);
    this.front = 0;
    this.art = null;
    this.grain = grain;
    this.reduced = reducedMotion;
    this.nextGrain = 0;
    grain.style.backgroundImage = `url(${grainTile()})`;
  }

  /** Cross-fades to new art, or fades it out with null. */
  setArt(url) {
    if (url === this.art) return;
    this.art = url;
    const current = this.images[this.front];
    if (!url) {
      for (const img of this.images) img.classList.remove('shown');
      return;
    }
    const next = this.images[1 - this.front];
    next.onload = () => {
      if (this.art !== url) return;
      next.classList.add('shown');
      current.classList.remove('shown');
      this.front = 1 - this.front;
    };
    next.onerror = () => {
      if (this.art === url) current.classList.remove('shown');
    };
    next.src = url;
  }

  frame(now) {
    if (now < this.nextGrain) return;
    // Real grain changes every frame of film; ~13 times a second reads as film, not as TV static.
    this.nextGrain = now + 1000 / GRAIN_FPS;
    if (this.reduced.matches) {
      if (this.grain.style.transform) this.grain.style.transform = '';
      return;
    }
    const x = Math.floor(Math.random() * TILE);
    const y = Math.floor(Math.random() * TILE);
    this.grain.style.transform = `translate3d(${-x}px, ${-y}px, 0)`;
  }
}
