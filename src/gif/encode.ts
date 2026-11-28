import { GIFEncoder, applyPalette, quantize } from '@techsquidtv/gifenc';
import type { Palette } from '@techsquidtv/gifenc';
import { nextTick } from '../utils';
import type { GifFrame } from './decode';

const SAMPLE_FRAME_COUNT = 12;
const MAX_SAMPLE_PIXELS = 160_000;
// 调色板保留一个颜色位置给透明索引。applyPalette 只对内容调色板取色，
// 内容像素因此永远不会占用这个索引，它才能放心用作帧间差分的透明标记。
const MAX_CONTENT_COLORS = 255;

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

  // gifenc 默认的 rgb565 分组更细，rgb444 分组更粗，相邻像素更容易映射
  // 到同一个索引，LZW 压缩率更高；色彩损失在这个工具里可以接受。
  return quantize(samples, MAX_CONTENT_COLORS, { format: 'rgb444' });
}

function sameContent(a: Uint8Array, b: Uint8Array): boolean {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export async function encodeGif(
  frames: GifFrame[],
  width: number,
  height: number,
  onProgress?: (fraction: number) => void
): Promise<Blob> {
  if (frames.length === 0) throw new Error('没有可编码的画面');

  const contentPalette = buildPalette(frames, width, height);
  const palette: Palette = [...contentPalette, [0, 0, 0]];
  const transparentIndex = palette.length - 1;

  // 与上一帧相同的像素改写成透明索引，LZW 能把大片相同的索引压缩得很小，
  // 静止背景越多，体积节省越明显。
  const pixelCount = width * height;
  const diff = new Uint8Array(pixelCount);
  const encoder = GIFEncoder();

  // prev 保存最近一次写入帧的完整内容索引，供下一帧差分比较。
  // pending 是已经就绪、还没有写入的帧：与它完全相同的重复帧会把停留时间
  // 并进 pending，让当前画面显示得更久，下一帧不会提前出现。
  let prev: Uint8Array | null = null;
  let pending: Uint8Array | null = null;
  let pendingDelayMs = 0;

  const flushPending = () => {
    if (pending === null) return;

    if (prev === null) {
      // 第一帧完整写入；dispose: 1 让解码器保留画布内容，后续帧在上面叠加。
      encoder.writeFrame(pending, width, height, {
        palette,
        dispose: 1,
        delay: pendingDelayMs,
        repeat: 0,
      });
    } else {
      for (let p = 0; p < pixelCount; p++) {
        const value = pending[p];
        if (value !== prev[p]) {
          diff[p] = value;
        } else {
          diff[p] = transparentIndex;
        }
      }
      // transparent 时 gifenc 默认搭配 dispose=2（恢复背景色），那会让未
      // 变化区域显示成背景，不会保留上一帧内容，必须显式传 dispose: 1。
      encoder.writeFrame(diff, width, height, {
        transparent: true,
        transparentIndex,
        dispose: 1,
        delay: pendingDelayMs,
      });
    }

    prev = pending;
    pending = null;
    pendingDelayMs = 0;
  };

  for (let i = 0; i < frames.length; i++) {
    const indexed = applyPalette(frames[i].rgba, contentPalette, 'rgb444');

    if (pending !== null && sameContent(pending, indexed)) {
      pendingDelayMs += frames[i].delayMs;
    } else {
      flushPending();
      pending = indexed;
      pendingDelayMs = frames[i].delayMs;
    }

    onProgress?.((i + 1) / frames.length);
    if ((i & 7) === 7) await nextTick();
  }

  // 最后一帧没有后续帧触发写入，收尾时补上。
  flushPending();

  encoder.finish();
  // bytes() 返回独立拷贝，底层一定是普通 ArrayBuffer，断言只是让类型声明与运行时一致
  return new Blob([encoder.bytes() as Uint8Array<ArrayBuffer>], { type: 'image/gif' });
}
