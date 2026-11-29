type Rgba = Uint8ClampedArray<ArrayBuffer>;

export interface GifFrame {
  /** 整个画布的 RGBA 像素。 */
  rgba: Rgba;
  delayMs: number;
}

export interface DecodedGif {
  width: number;
  height: number;
  frames: GifFrame[];
}

export const MIN_DELAY_MS = 20;
const FALLBACK_DELAY_MS = 100;

/** 用于区分浏览器不支持解码的情况，调用方可以原样透传这条提示，而不是换成笼统的报错。 */
class UnsupportedBrowserError extends Error {
  constructor() {
    super('当前浏览器不支持原生 GIF 解码，请使用 Chrome、Edge 或 Firefox。');
    this.name = 'UnsupportedBrowserError';
  }
}

/**
 * 使用浏览器原生的 ImageDecoder（WebCodecs）把 GIF 解码成整幅画布的
 * RGBA 帧。前一帧的清理与透明合成由解码器内部完成，每一帧都是完整的
 * 静止画面。
 *
 * 解码的同时会按 `maxWidth` 缩小画面。
 */
export async function decodeGif(buffer: ArrayBuffer, maxWidth: number): Promise<DecodedGif> {
  if (typeof ImageDecoder === 'undefined') throw new UnsupportedBrowserError();

  const decoder = new ImageDecoder({ data: buffer, type: 'image/gif' });
  try {
    await decoder.tracks.ready;
    await decoder.completed;

    const total = decoder.tracks.selectedTrack?.frameCount ?? 0;
    if (total === 0) throw new Error('这个 GIF 里没有可用的画面');

    // 画布尺寸取自第一帧。
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const frames: GifFrame[] = [];
    let width = 0;
    let height = 0;

    for (let index = 0; index < total; index++) {
      const { image } = await decoder.decode({ frameIndex: index });
      try {
        if (width === 0) {
          width = image.displayWidth;
          height = image.displayHeight;
          const scale = Math.min(1, maxWidth / width);
          canvas.width = Math.max(1, Math.round(width * scale));
          canvas.height = Math.max(1, Math.round(height * scale));
        }

        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        frames.push({
          rgba: new Uint8ClampedArray(ctx.getImageData(0, 0, canvas.width, canvas.height).data),
          delayMs: Math.max(
            MIN_DELAY_MS,
            image.duration ? Math.round(image.duration / 1000) : FALLBACK_DELAY_MS
          ),
        });
      } finally {
        image.close();
      }
    }

    return { width: canvas.width, height: canvas.height, frames };
  } finally {
    decoder.close();
  }
}
