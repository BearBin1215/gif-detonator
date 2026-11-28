import { MIN_DELAY_MS, type DecodedGif, type GifFrame } from './decode';

/** 加速段总时长不足这个值时，就继续循环源片段。 */
const MIN_RAMP_MS = 2400;
const MAX_LOOPS = 8;
const MAX_RAMP_FRAMES = 1500;

interface Pass {
  frames: GifFrame[];
  durationMs: number;
}

/**
 * 循环播放源片段并重新计时，播放从原速开始，结尾加速到 `peakSpeed`。
 * 速度按整体进度计算，所以后一轮明显比前一轮快；达不到 GIF 格式
 * 20ms 下限的帧会被丢弃，结尾因此更加急促。
 */
export function accelerate(gif: DecodedGif, peakSpeed: number): DecodedGif {
  let loops = 1;
  let pass = buildPass(gif, peakSpeed, loops);

  while (pass.durationMs < MIN_RAMP_MS && loops < MAX_LOOPS) {
    if (gif.frames.length * (loops + 1) > MAX_RAMP_FRAMES) break;
    loops += 1;
    pass = buildPass(gif, peakSpeed, loops);
  }

  return { width: gif.width, height: gif.height, frames: pass.frames };
}

function buildPass(gif: DecodedGif, peakSpeed: number, loops: number): Pass {
  const source = gif.frames;
  const totalFrames = source.length * loops;
  const frames: GifFrame[] = [];
  let durationMs = 0;
  let pending = 0;
  let index = 0;

  for (let loop = 0; loop < loops; loop++) {
    for (let i = 0; i < source.length; i++, index++) {
      const progress = totalFrames > 1 ? index / (totalFrames - 1) : 1;
      const speed = 1 + (peakSpeed - 1) * progress * progress;
      pending += source[i].delayMs / speed;

      if (pending >= MIN_DELAY_MS || index === totalFrames - 1) {
        const delayMs = Math.max(MIN_DELAY_MS, Math.round(pending / 10) * 10);
        frames.push({ rgba: source[i].rgba, delayMs });
        durationMs += delayMs;
        pending = 0;
      }
    }
  }

  return { frames, durationMs };
}

/**
 * 把 GIF 等比缩放到铺满目标区域，再居中裁掉超出的部分，
 * 画面占满整个边框，不会出现黑边或留白。
 */
export function fillBox(gif: DecodedGif, boxWidth: number, boxHeight: number): GifFrame[] {
  const source = document.createElement('canvas');
  source.width = gif.width;
  source.height = gif.height;
  const sourceCtx = source.getContext('2d')!;

  const canvas = document.createElement('canvas');
  canvas.width = boxWidth;
  canvas.height = boxHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const scale = Math.max(boxWidth / gif.width, boxHeight / gif.height);
  const drawWidth = Math.max(1, Math.round(gif.width * scale));
  const drawHeight = Math.max(1, Math.round(gif.height * scale));
  const offsetX = Math.round((boxWidth - drawWidth) / 2);
  const offsetY = Math.round((boxHeight - drawHeight) / 2);

  return gif.frames.map((frame) => {
    sourceCtx.putImageData(new ImageData(frame.rgba, gif.width, gif.height), 0, 0);
    ctx.clearRect(0, 0, boxWidth, boxHeight);
    ctx.drawImage(source, offsetX, offsetY, drawWidth, drawHeight);
    return {
      rgba: new Uint8ClampedArray(ctx.getImageData(0, 0, boxWidth, boxHeight).data),
      delayMs: frame.delayMs,
    };
  });
}
