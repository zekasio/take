import { CanvasTexture, type Texture } from 'three';

/**
 * Large textures hurt low end mobile GPUs. This shrinks anything above
 * maxSize pixels before it reaches the GPU.
 */
export function downscaleTexture(texture: Texture, maxSize = 1024): Texture {
  const image = texture.image as (CanvasImageSource & { width?: number; height?: number }) | undefined;
  const width = Number(image?.width ?? 0);
  const height = Number(image?.height ?? 0);
  if (!image || !width || !height || Math.max(width, height) <= maxSize) return texture;

  const scale = maxSize / Math.max(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return texture;
  try {
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  } catch {
    return texture; // CORS-tainted canvas: keep the original texture.
  }
  const result = new CanvasTexture(canvas);
  result.colorSpace = texture.colorSpace;
  result.wrapS = texture.wrapS;
  result.wrapT = texture.wrapT;
  result.needsUpdate = true;
  texture.dispose();
  return result;
}
