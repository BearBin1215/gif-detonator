import './style.css';
import { decodeGif, type DecodedGif, type GifFrame } from './gif/decode';
import { accelerate, fillBox } from './gif/transform';
import { encodeGif } from './gif/encode';
import { nextTick } from './utils';

const MAX_INPUT_BYTES = 20 * 1024 * 1024;
const MAX_OUTPUT_WIDTH = 480;
const MAX_SOURCE_FRAMES = 500;

function must<T extends Element>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`缺少元素：${selector}`);
  return el;
}

const els = {
  dropzone: must<HTMLLabelElement>('#dropzone'),
  fileInput: must<HTMLInputElement>('#file-input'),
  dzEmpty: must<HTMLElement>('#dz-empty'),
  dzSelected: must<HTMLElement>('#dz-selected'),
  dzThumb: must<HTMLImageElement>('#dz-thumb'),
  dzName: must<HTMLParagraphElement>('#dz-name'),
  dzSub: must<HTMLParagraphElement>('#dz-sub'),
  speed: must<HTMLInputElement>('#speed'),
  speedValue: must<HTMLOutputElement>('#speed-value'),
  accel: must<HTMLInputElement>('#accel'),
  accelValue: must<HTMLOutputElement>('#accel-value'),
  fps: must<HTMLInputElement>('#fps'),
  fpsValue: must<HTMLOutputElement>('#fps-value'),
  generate: must<HTMLButtonElement>('#generate'),
  progress: must<HTMLDivElement>('#progress'),
  progressFill: must<HTMLElement>('#progress-fill'),
  progressText: must<HTMLParagraphElement>('#progress-text'),
  error: must<HTMLParagraphElement>('#error'),
  resultPanel: must<HTMLElement>('#result-panel'),
  previewResult: must<HTMLImageElement>('#preview-result'),
  resultMeta: must<HTMLParagraphElement>('#result-meta'),
  download: must<HTMLAnchorElement>('#download'),
};

let sourceFile: File | null = null;
let sourceBytes: ArrayBuffer | null = null;
let sourceUrl: string | null = null;
let resultUrl: string | null = null;
let explosionPromise: Promise<DecodedGif> | null = null;
let busy = false;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDuration(ms: number): string {
  return `${(ms / 1000).toFixed(1)} 秒`;
}

/**
 * 爆炸素材取自公有领域的 Trinity 核试验影片，已预先剪到火球绽放成
 * 蘑菇云的片段（影片开头过曝一片白，结尾切换到另一个更暗的镜头），
 * 并预先加速到约 1.5 倍。未处理的原始影片保存在仓库之外。
 */
async function fetchAndDecodeExplosion(): Promise<DecodedGif> {
  const response = await fetch(new URL('explosion.gif', document.baseURI));
  if (!response.ok) throw new Error('爆炸素材加载失败，刷新页面再试。');
  return decodeGif(await response.arrayBuffer(), 2048);
}

function loadExplosion(): Promise<DecodedGif> {
  explosionPromise ??= fetchAndDecodeExplosion().catch((err) => {
    explosionPromise = null;
    throw err;
  });
  return explosionPromise;
}

function showError(message: string): void {
  els.error.textContent = message;
  els.error.hidden = false;
}

function clearError(): void {
  els.error.hidden = true;
  els.error.textContent = '';
}

function setProgress(fraction: number, text: string): void {
  els.progressFill.style.width = `${Math.round(fraction * 100)}%`;
  els.progressText.textContent = text;
}

function totalDuration(frames: { delayMs: number }[]): number {
  return frames.reduce((sum, frame) => sum + frame.delayMs, 0);
}

async function selectFile(file: File): Promise<void> {
  if (busy) return;
  clearError();

  if (file.type !== 'image/gif' && !/\.gif$/i.test(file.name)) {
    showError('只支持 GIF 文件。');
    return;
  }
  if (file.size > MAX_INPUT_BYTES) {
    showError(`文件超过 20 MB（当前 ${formatBytes(file.size)}）。`);
    return;
  }

  try {
    sourceBytes = await file.arrayBuffer();
  } catch {
    showError('读取文件失败。');
    return;
  }

  sourceFile = file;
  if (sourceUrl) URL.revokeObjectURL(sourceUrl);
  sourceUrl = URL.createObjectURL(file);

  els.dzThumb.src = sourceUrl;
  els.dzName.textContent = file.name;
  els.dzSub.textContent = formatBytes(file.size);
  els.dzEmpty.hidden = true;
  els.dzSelected.hidden = false;
  els.dropzone.classList.add('has-file');

  els.generate.disabled = false;
  els.resultPanel.hidden = true;
  els.progress.hidden = true;
}

async function generate(): Promise<void> {
  if (!sourceBytes || busy) return;

  busy = true;
  els.generate.disabled = true;
  els.resultPanel.hidden = true;
  els.progress.hidden = false;
  clearError();

  const peakSpeed = Number(els.speed.value);
  const accel = Number(els.accel.value);
  const fps = Number(els.fps.value);

  try {
    await nextTick();
    setProgress(0.05, '处理中');
    let source: DecodedGif;
    try {
      source = await decodeGif(sourceBytes, MAX_OUTPUT_WIDTH);
    } catch (err) {
      // 浏览器不支持时原样抛出，保留 decodeGif 给出的具体提示；其余错误统一换成固定的报错文案。
      if (err instanceof Error && err.name === 'UnsupportedBrowserError') throw err;
      throw new Error('这个 GIF 解析不了。');
    }

    if (source.frames.length > MAX_SOURCE_FRAMES) {
      throw new Error(`原图 ${source.frames.length} 帧，超过 ${MAX_SOURCE_FRAMES} 帧上限。`);
    }

    setProgress(0.3, '加速中');
    await nextTick();
    const accelerated = accelerate(source, { peakSpeed, accel, fps });
    const explosion = fillBox(await loadExplosion(), source.width, source.height);

    setProgress(0.45, '编码中');
    await nextTick();

    const frames: GifFrame[] = [...accelerated.frames, ...explosion];
    const blob = await encodeGif(frames, source.width, source.height, (fraction) => {
      setProgress(0.45 + fraction * 0.55, `编码 ${Math.round(fraction * 100)}%`);
    });

    renderResult(blob, source, frames);
    els.progress.hidden = true;
  } catch (err) {
    els.progress.hidden = true;
    showError(err instanceof Error ? err.message : '生成失败。');
  } finally {
    busy = false;
    els.generate.disabled = !sourceBytes;
  }
}

function renderResult(blob: Blob, source: DecodedGif, frames: GifFrame[]): void {
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  resultUrl = URL.createObjectURL(blob);

  els.previewResult.src = resultUrl;
  els.resultMeta.textContent = [
    `${frames.length} 帧`,
    `${source.width}×${source.height}`,
    formatDuration(totalDuration(frames)),
    formatBytes(blob.size),
  ].join(' · ');

  const baseName = (sourceFile?.name ?? 'gif').replace(/\.gif$/i, '');
  els.download.href = resultUrl;
  els.download.download = `${baseName}-boosted.gif`;
  els.resultPanel.hidden = false;
  els.resultPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

els.fileInput.addEventListener('change', () => {
  const file = els.fileInput.files?.[0];
  if (file) void selectFile(file);
  els.fileInput.value = '';
});

['dragenter', 'dragover'].forEach((type) => {
  els.dropzone.addEventListener(type, (event) => {
    event.preventDefault();
    els.dropzone.classList.add('is-over');
  });
});

['dragleave', 'drop'].forEach((type) => {
  els.dropzone.addEventListener(type, (event) => {
    event.preventDefault();
    els.dropzone.classList.remove('is-over');
  });
});

els.dropzone.addEventListener('drop', (event) => {
  const file = (event as DragEvent).dataTransfer?.files?.[0];
  if (file) void selectFile(file);
});

els.speed.addEventListener('input', () => {
  els.speedValue.textContent = `${els.speed.value}×`;
});

els.accel.addEventListener('input', () => {
  els.accelValue.textContent = `${els.accel.value}×/s`;
});

els.fps.addEventListener('input', () => {
  els.fpsValue.textContent = `${els.fps.value} fps`;
});

els.generate.addEventListener('click', () => {
  void generate();
});
