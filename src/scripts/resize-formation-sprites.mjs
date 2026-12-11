import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { publishedImageSize, resizeAssetRgba, resolveAssetScale } from './building-asset-image.mjs';

const [source, output, targetResolution] = process.argv.slice(2);
const scale = resolveAssetScale(0.5, Number(targetResolution));
const manifest = JSON.parse(await readFile(path.join(source, 'manifest.json'), 'utf8'));
const scaledPages = new Map();

async function resizePage(file, rectangles) {
  if (scaledPages.has(file)) return scaledPages.get(file);
  const { data, info } = await sharp(path.join(source, file)).ensureAlpha().raw()
    .toBuffer({ resolveWithObject: true });
  const size = publishedImageSize(info.width, info.height, scale, true);
  const outputPixels = Buffer.alloc(size.width * size.height * 4);
  const regions = rectangles ?? [[0, 0, info.width, info.height]];
  for (const [x, y, width, height] of regions) {
    const pixels = Buffer.alloc(width * height * 4);
    for (let row = 0; row < height; row++) {
      const start = ((row + y) * info.width + x) * 4;
      data.copy(pixels, row * width * 4, start, start + width * 4);
    }
    const frame = await resizeAssetRgba(pixels, width, height, scale, false, true);
    const left = x * scale;
    const top = y * scale;
    if (!Number.isInteger(left) || !Number.isInteger(top)
      || left + frame.width > size.width || top + frame.height > size.height) {
      throw new Error(`Frame exceeds scaled page: ${file}`);
    }
    for (let row = 0; row < frame.height; row++) {
      const start = row * frame.width * 4;
      frame.data.copy(outputPixels, ((row + top) * size.width + left) * 4, start, start + frame.width * 4);
    }
  }
  const bytes = await sharp(outputPixels, { raw: { ...size, channels: 4 } }).webp({ lossless: true }).toBuffer();
  const relative = path.join(path.dirname(file), createHash('sha256').update(bytes).digest('hex') + '.webp');
  await mkdir(path.join(output, path.dirname(relative)), { recursive: true });
  await writeFile(path.join(output, relative), bytes);
  scaledPages.set(file, relative);
  return relative;
}

for (const profile of Object.values(manifest.profiles)) {
  for (const name of ['static', 'fullBody', 'fullFrameOverlay', 'deviceMarker', 'levelBacking']) {
    if (profile[name]) profile[name] = await resizePage(profile[name]);
  }
  for (const clip of [profile.idle, profile.itemLayers.aboveItems]) {
    for (const [index, file] of clip.pages.entries()) {
      const regions = clip.frames.filter(frame => frame[0] === index).map(frame => frame.slice(1, 5));
      clip.pages[index] = await resizePage(file, regions);
    }
    for (const frame of clip.frames) {
      for (let coordinate = 1; coordinate <= 4; coordinate++) {
        frame[coordinate] *= scale;
        if (!Number.isInteger(frame[coordinate])) throw new Error('Fractional scaled formation frame');
      }
    }
  }
}
await writeFile(path.join(output, 'manifest.json'), JSON.stringify(manifest) + '\n');
