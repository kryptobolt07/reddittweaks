/* Convert images to bounded, metadata-free uploads and prepare a local preview. */

const MAX_IMAGE_DIM = 1280;

export function base64ToBlob(base64: string, mimeType: string) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

// Re-encode uploaded/pasted images on an offscreen canvas to cap dimensions and strip EXIF/GPS metadata.
export async function prepareImageBlob(blob: Blob | null | undefined) {
  if (!blob || !(blob.type?.startsWith('image/') || blob.size > 0)) {
    throw Error('Select a valid image file (PNG, JPG, WebP, or GIF).');
  }
  if (blob.size > 25 * 1024 * 1024) {
    throw Error('Image file is larger than 25 MB.');
  }
  let previewUrl = '';
  try {
    const objectUrl = URL.createObjectURL(blob);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(Error('Could not read that image.'));
      el.src = objectUrl;
    }).finally(() => URL.revokeObjectURL(objectUrl));

    const natW = img.naturalWidth || img.width || 1;
    const natH = img.naturalHeight || img.height || 1;
    const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(natW, natH));
    const width = Math.max(1, Math.round(natW * scale));
    const height = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('Could not prepare that image.');
    ctx.drawImage(img, 0, 0, width, height);

    const encode = (type: string) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.88));
    const outBlob = (await encode('image/webp')) || (await encode('image/jpeg'));
    if (!outBlob) throw Error('Could not prepare that image.');
    const mimeType = outBlob.type;
    // Read encoded bytes as a string. Firefox's canvas Blob can return a page-owned ArrayBuffer,
    // whose typed-array views may throw on operations such as subarray in a content script.
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') resolve(reader.result);
        else reject(Error('Could not read the prepared image.'));
      };
      reader.onerror = () => reject(Error('Could not read the prepared image.'));
      reader.readAsDataURL(outBlob);
    });
    const dataBase64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    previewUrl = URL.createObjectURL(outBlob);
    let thumbDataUrl = '';
    try {
      const thumbScale = Math.min(1, 160 / Math.max(width, height));
      const tc = document.createElement('canvas');
      tc.width = Math.max(1, Math.round(width * thumbScale));
      tc.height = Math.max(1, Math.round(height * thumbScale));
      tc.getContext('2d')?.drawImage(canvas, 0, 0, tc.width, tc.height);
      const url = tc.toDataURL('image/jpeg', 0.72);
      if (url.length < 30_000) thumbDataUrl = url;
    } catch {}
    return { dataBase64, mimeType, previewUrl, thumbDataUrl, width, height };
  } catch (error) {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    throw error;
  }
}
