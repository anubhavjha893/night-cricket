// Extract and quantize the supplied Match Ball Studio export. No source scripts
// are executed. Usage: node scripts/prepare-match-ball.mjs <export.html>
import fs from "node:fs/promises";
import sharp from "sharp";
import { gzipSync } from "node:zlib";
import { MeshoptSimplifier } from "meshoptimizer";

await MeshoptSimplifier.ready;

const html = await fs.readFile(process.argv[2], "utf8");
const glb = Buffer.from(
  html.match(/<script id="model"[^>]*>([^<]+)/)[1],
  "base64",
);
const jsonLength = glb.readUInt32LE(12);
const source = JSON.parse(glb.subarray(20, 20 + jsonLength).toString());
const start = 28 + jsonLength;
const view = (id) => {
  const item = source.bufferViews[id];
  return glb.subarray(
    start + (item.byteOffset || 0),
    start + (item.byteOffset || 0) + item.byteLength,
  );
};
const parts = [];
let offset = 0;
function append(bytes) {
  const result = { offset, length: bytes.length };
  parts.push(bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4));
  offset += bytes.length + ((4 - (bytes.length % 4)) % 4);
  return result;
}
const textures = await Promise.all(
  source.images.map(async (image) =>
    append(
      await sharp(view(image.bufferView))
        .resize({ width: 768, withoutEnlargement: true })
        .webp({ quality: 86 })
        .toBuffer(),
    ),
  ),
);
const meshes = source.meshes[0].primitives.map((primitive) => {
  const positions = view(
    source.accessors[primitive.attributes.POSITION].bufferView,
  );
  const originalIndices = view(source.accessors[primitive.indices].bufferView);
  const indexArray = new Uint32Array(
    originalIndices.buffer,
    originalIndices.byteOffset,
    originalIndices.length / 4,
  );
  const [simplified] = MeshoptSimplifier.simplify(
    indexArray,
    new Float32Array(
      positions.buffer,
      positions.byteOffset,
      positions.length / 4,
    ),
    3,
    Math.floor((indexArray.length * 0.32) / 3) * 3,
    0.002,
  );
  const [remap, vertexCount] = MeshoptSimplifier.compactMesh(simplified);
  const attributes = Object.entries(primitive.attributes).map(([name, id]) => {
    const accessor = source.accessors[id];
    const bytes = view(accessor.bufferView);
    const values = new Float32Array(
      bytes.buffer,
      bytes.byteOffset,
      bytes.length / 4,
    );
    const normal = name === "NORMAL";
    const uv = name === "TEXCOORD_0";
    const scale = uv || normal ? 1 : 1.04;
    const size = uv ? 2 : 3;
    const packed = normal
      ? new Int8Array(vertexCount * size)
      : uv
        ? new Uint16Array(vertexCount * size)
        : new Int16Array(vertexCount * size);
    for (let i = 0; i < accessor.count; i++) {
      if (remap[i] >= vertexCount) continue;
      for (let j = 0; j < size; j++)
        packed[remap[i] * size + j] = Math.round(
          (values[i * size + j] / scale) * (normal ? 127 : uv ? 65535 : 32767),
        );
    }
    return {
      ...append(Buffer.from(packed.buffer)),
      location: uv ? 2 : normal ? 1 : 0,
      size: uv ? 2 : 3,
      type: normal ? 5120 : uv ? 5123 : 5122,
    };
  });
  const indices = simplified;
  if (indices.some((index) => index > 65535))
    throw new Error("Mesh exceeds the 16-bit vertex budget");
  return {
    attributes,
    indices: append(Buffer.from(new Uint16Array(indices).buffer)),
    count: indices.length,
    material: primitive.material,
  };
});
const metadata = Buffer.from(JSON.stringify({ textures, meshes }));
const length = Buffer.alloc(4);
length.writeUInt32LE(metadata.length);
const model = Buffer.concat([
  length,
  metadata,
  Buffer.alloc((4 - (metadata.length % 4)) % 4),
  ...parts,
]);
await fs.mkdir("frontend/public/assets/match-ball", { recursive: true });
await fs.writeFile("frontend/public/assets/match-ball/model.bin", model);
const poster = Buffer.from(
  html.match(/src="data:image\/webp;base64,([^"]+)"/)[1],
  "base64",
);
await fs.writeFile("frontend/public/assets/match-ball/poster.webp", poster);
const vertex = html
  .match(/const vs=`([^`]+)`/)[1]
  .replace("P=rot*p", "P=rot*(p*1.04)");
const fragment = html.match(/const fs=`([^`]+)`/)[1];
await fs.writeFile(
  "frontend/src/utils/matchBallShaders.js",
  `// Shaders adapted from the supplied Match Ball Studio export.\nexport const vertexSource = ${JSON.stringify(vertex)};\nexport const fragmentSource = ${JSON.stringify(fragment)};\n`,
);
console.log(
  JSON.stringify({
    originalHTML: Buffer.byteLength(html),
    originalModel: glb.length,
    optimizedModel: model.length,
    gzipModel: gzipSync(model).length,
    poster: poster.length,
  }),
);
