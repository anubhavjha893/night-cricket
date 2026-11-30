const MAX_DIMENSION = 1800;
const RECOMPRESS_OVER_BYTES = 300 * 1024;

export async function optimizePosterImage(file) {
  if (!file || (file.size <= RECOMPRESS_OVER_BYTES && file.type === "image/webp"))
    return file;

  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d", { alpha: true });
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const optimized = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.88),
    );
    if (!optimized || optimized.size >= file.size) return file;
    const baseName = file.name.replace(/\.[^.]+$/, "") || "advertisement";
    return new File([optimized], `${baseName}.webp`, {
      type: "image/webp",
      lastModified: Date.now(),
    });
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
}
