import { GIFEncoder, applyPalette, quantize } from '@techsquidtv/gifenc';
import type { Palette } from '@techsquidtv/gifenc';
import { nextTick } from '../utils';
import type { GifFrame } from './decode';

const SAMPLE_FRAME_COUNT = 12;
const MAX_SAMPLE_PIXELS = 160_000;

/**
 * 所有帧共用一个调色板，可以减小文件体积、加快编码速度。
 * 颜色样本取自整段序列，原图和爆炸片段都会参与取样。
 */
function buildPalette(frames: GifFrame[], width: number, height: number): Palette {
  const sampledFrames = Math.min(frames.length, SAMPLE_FRAME_COUNT);
  const frameStep = Math.max(1, Math.floor(frames.length / sampledFrames));
  const pixelCount = width * height;
  const pixelStep = Math.max(1, Math.ceil((pixelCount * sampledFrames) / MAX_SAMPLE_PIXELS));

  const samples = new Uint8Array(Math.ceil(pixelCount / pixelStep) * sampledFrames * 4);
  let cursor = 0;

  for (let f = 0; f < sampledFrames; f++) {
    const frame = frames[Math.min(frames.length - 1, f * frameStep)];
    for (let p = 0; p < pixelCount; p += pixelStep) {
      const i = p * 4;
      samples[cursor++] = frame.rgba[i];
      samples[cursor++] = frame.rgba[i + 1];
      samples[cursor++] = frame.rgba[i + 2];
      samples[cursor++] = frame.rgba[i + 3];
    }
  }

  return quantize(samples, 256, { format: 'rgb565' });
}

export async function encodeGif(
  frames: GifFrame[],
  width: number,
  height: number,
  onProgress?: (fraction: number) => void
): Promise<Blob> {
  if (frames.length === 0) throw new Error('没有可编码的画面');

  const palette = buildPalette(frames, width, height);
  const encoder = GIFEncoder();

  for (let i = 0; i < frames.length; i++) {
    const indexed = applyPalette(frames[i].rgba, palette, 'rgb565');
    encoder.writeFrame(indexed, width, height, {
      palette: i === 0 ? palette : undefined,
      delay: frames[i].delayMs,
      repeat: 0,
    });
    onProgress?.((i + 1) / frames.length);
    if ((i & 7) === 7) await nextTick();
  }

  encoder.finish();
  // bytes() 返回独立拷贝，底层一定是普通 ArrayBuffer，断言只是让类型声明与运行时一致
  return new Blob([encoder.bytes() as Uint8Array<ArrayBuffer>], { type: 'image/gif' });
}
