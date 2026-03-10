import type { FFmpeg } from '@ffmpeg/ffmpeg';

let ffmpegInstancePromise: Promise<FFmpeg> | null = null;

const createFfmpeg = async (
  onProgress?: (payload: { progressPct: number; message: string }) => void
): Promise<FFmpeg> => {
  const [{ FFmpeg }, { fetchFile }, coreUrlModule, wasmUrlModule] = await Promise.all([
    import('@ffmpeg/ffmpeg'),
    import('@ffmpeg/util'),
    import('@ffmpeg/core?url'),
    import('@ffmpeg/core/wasm?url'),
  ]);

  const ffmpeg = new FFmpeg();
  ffmpeg.on('progress', ({ progress }) => {
    onProgress?.({
      progressPct: Math.round(Math.max(0, Math.min(1, progress || 0)) * 100),
      message: 'Extracting audio from video locally...',
    });
  });
  await ffmpeg.load({
    coreURL: String(coreUrlModule.default || coreUrlModule),
    wasmURL: String(wasmUrlModule.default || wasmUrlModule),
  });

  // Warm the filesystem once so later calls are faster.
  await ffmpeg.createDir('/work').catch(() => undefined);
  return Object.assign(ffmpeg, { __fetchFile: fetchFile }) as FFmpeg;
};

const getFfmpeg = async (
  onProgress?: (payload: { progressPct: number; message: string }) => void
): Promise<FFmpeg & { __fetchFile?: (file: File) => Promise<Uint8Array> }> => {
  if (!ffmpegInstancePromise) {
    ffmpegInstancePromise = createFfmpeg(onProgress);
  }
  return ffmpegInstancePromise as Promise<FFmpeg & { __fetchFile?: (file: File) => Promise<Uint8Array> }>;
};

export const extractAudioFromVideoFile = async (
  file: File,
  options?: {
    signal?: AbortSignal;
    onProgress?: (payload: { progressPct: number; message: string }) => void;
  }
): Promise<Blob> => {
  const ffmpeg = await getFfmpeg(options?.onProgress);
  const fetchFile = ffmpeg.__fetchFile;
  if (!fetchFile) {
    throw new Error('FFmpeg file loader is unavailable.');
  }

  const safeName = `input_${Date.now().toString(36)}.${(file.name.split('.').pop() || 'mp4').toLowerCase()}`;
  const outputName = `output_${Date.now().toString(36)}.wav`;
  const inputPath = `/work/${safeName}`;
  const outputPath = `/work/${outputName}`;
  const signalOptions = options?.signal ? { signal: options.signal } : {};
  const bytes = await fetchFile(file);
  await ffmpeg.writeFile(inputPath, bytes, signalOptions);
  const status = await ffmpeg.exec(
    ['-i', inputPath, '-vn', '-acodec', 'pcm_s16le', '-ar', '44100', '-ac', '2', outputPath],
    undefined,
    signalOptions
  );
  if (status !== 0) {
    throw new Error('FFmpeg failed to extract audio from the imported video.');
  }
  const output = await ffmpeg.readFile(outputPath, undefined, signalOptions);
  await ffmpeg.deleteFile(inputPath).catch(() => undefined);
  await ffmpeg.deleteFile(outputPath).catch(() => undefined);
  if (typeof output === 'string') {
    throw new Error('FFmpeg returned text output instead of extracted audio bytes.');
  }
  const array = output instanceof Uint8Array ? output : new Uint8Array(output);
  return new Blob([array.buffer.slice(array.byteOffset, array.byteOffset + array.byteLength)], { type: 'audio/wav' });
};
