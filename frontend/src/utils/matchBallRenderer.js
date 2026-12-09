import { vertexSource, fragmentSource } from "./matchBallShaders";

const multiply = (a, b) =>
  a.map((_, i) => {
    const row = i % 3,
      col = i - row;
    return a[row] * b[col] + a[row + 3] * b[col + 1] + a[row + 6] * b[col + 2];
  });
function rotation(axis, angle) {
  const c = Math.cos(angle),
    s = Math.sin(angle);
  return axis === "x"
    ? [1, 0, 0, 0, c, s, 0, -s, c]
    : axis === "y"
      ? [c, 0, -s, 0, 1, 0, s, 0, c]
      : [c, s, 0, -s, c, 0, 0, 0, 1];
}

export async function createMatchBall(canvas, { signal, onReady, onError }) {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: true,
    premultipliedAlpha: false,
    powerPreference: "low-power",
  });
  if (!gl) throw new Error("3D preview is unavailable on this device.");
  const buffers = [],
    textures = [],
    vaos = [],
    shaders = [];
  const listeners = [];
  let program,
    observer,
    resizeObserver,
    raf = 0,
    disposed = false;
  let visible = false,
    drawn = false,
    last = 0,
    phase = 0,
    yaw = 0,
    pitch = 0,
    zoom = 1;
  let dragging = null;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let spinning = !reduced.matches;
  function listen(target, name, handler, options) {
    target.addEventListener(name, handler, options);
    listeners.push(() => target.removeEventListener(name, handler, options));
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(raf);
    observer?.disconnect();
    resizeObserver?.disconnect();
    listeners.forEach((remove) => remove());
    buffers.forEach((item) => gl.deleteBuffer(item));
    textures.forEach((item) => gl.deleteTexture(item));
    vaos.forEach((item) => gl.deleteVertexArray(item));
    shaders.forEach((item) => gl.deleteShader(item));
    if (program) gl.deleteProgram(program);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
  signal.addEventListener("abort", dispose, { once: true });
  try {
    const response = await fetch("/assets/match-ball/model.bin", { signal });
    if (!response.ok) throw new Error("The 3D ball could not be loaded.");
    const bytes = new Uint8Array(await response.arrayBuffer());
    signal.throwIfAborted();
    const length = new DataView(bytes.buffer).getUint32(0, true);
    const model = JSON.parse(
      new TextDecoder().decode(bytes.subarray(4, length + 4)),
    );
    const start = 4 + length + ((4 - (length % 4)) % 4);
    const data = (item) =>
      bytes.subarray(start + item.offset, start + item.offset + item.length);
    program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertexSource],
      [gl.FRAGMENT_SHADER, fragmentSource],
    ]) {
      const shader = gl.createShader(type);
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
        throw new Error("3D graphics are unavailable.");
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw new Error("3D graphics are unavailable.");
    gl.useProgram(program);
    const uniform = (name) => gl.getUniformLocation(program, name);
    const uniforms = {
      rotation: uniform("rot"),
      scale: uniform("scale"),
      material: uniform("material"),
    };
    gl.uniform1f(uniform("shift"), 0);
    // Decode sequentially so aborting during bitmap creation also frees every
    // already-created resource and closes the final decoded bitmap.
    for (const [index, texture] of model.textures.entries()) {
      const bitmap = await createImageBitmap(
        new Blob([data(texture)], { type: "image/webp" }),
      );
      if (signal.aborted) {
        bitmap.close();
        signal.throwIfAborted();
      }
      const handle = gl.createTexture();
      textures.push(handle);
      gl.activeTexture(gl.TEXTURE0 + index);
      gl.bindTexture(gl.TEXTURE_2D, handle);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        bitmap,
      );
      bitmap.close();
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(
        gl.TEXTURE_2D,
        gl.TEXTURE_MIN_FILTER,
        gl.LINEAR_MIPMAP_LINEAR,
      );
      gl.uniform1i(uniform(index ? "bumpTex" : "colorTex"), index);
    }
    const meshes = model.meshes.map((mesh) => {
      const vao = gl.createVertexArray();
      vaos.push(vao);
      gl.bindVertexArray(vao);
      for (const attribute of mesh.attributes) {
        const buffer = gl.createBuffer();
        buffers.push(buffer);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data(attribute), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(attribute.location);
        gl.vertexAttribPointer(
          attribute.location,
          attribute.size,
          attribute.type,
          true,
          0,
          0,
        );
      }
      const indices = gl.createBuffer();
      buffers.push(indices);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
      gl.bufferData(
        gl.ELEMENT_ARRAY_BUFFER,
        data(mesh.indices),
        gl.STATIC_DRAW,
      );
      return { ...mesh, vao };
    });
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.clearColor(0, 0, 0, 0);
    function draw(now) {
      raf = 0;
      if (disposed || !visible || document.hidden) return;
      if (spinning && last && now - last < 1000 / 30) {
        schedule();
        return;
      }
      if (spinning && last) phase += Math.min((now - last) / 1000, 0.05) * 0.4;
      last = now;
      const width = canvas.clientWidth,
        height = canvas.clientHeight;
      if (!width || !height) return;
      const dpr = Math.min(devicePixelRatio || 1, 1.5);
      const w = Math.round(width * dpr),
        h = Math.round(height * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
      const rot = multiply(
        rotation("x", pitch),
        multiply(rotation("y", yaw + 0.56 + phase), rotation("z", -1.08)),
      );
      gl.uniformMatrix3fv(uniforms.rotation, false, rot);
      const diameter = Math.min(width * 0.78, height * 0.74) * zoom;
      gl.uniform2f(uniforms.scale, diameter / width, diameter / height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      for (const mesh of meshes) {
        gl.bindVertexArray(mesh.vao);
        gl.uniform1i(uniforms.material, mesh.material);
        gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
      }
      canvas.dataset.frames = String(Number(canvas.dataset.frames || 0) + 1);
      if (!drawn) {
        drawn = true;
        onReady();
      }
      if (spinning) schedule();
    }
    function schedule() {
      if (!raf && !disposed && visible && !document.hidden)
        raf = requestAnimationFrame(draw);
    }
    const controls = {
      setSpinning(value) {
        spinning = value;
        last = 0;
        schedule();
      },
      detail() {
        yaw = -0.52;
        pitch = 0.05;
        phase = 0;
        zoom = 1.55;
        schedule();
      },
      reset() {
        yaw = pitch = phase = 0;
        zoom = 1;
        schedule();
      },
      dispose,
    };
    observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      last = 0;
      if (visible) schedule();
      else {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    });
    observer.observe(canvas);
    resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(canvas);
    listen(document, "visibilitychange", () => {
      last = 0;
      if (document.hidden) {
        cancelAnimationFrame(raf);
        raf = 0;
      } else schedule();
    });
    listen(reduced, "change", () => {
      if (reduced.matches) controls.setSpinning(false);
    });
    listen(canvas, "webglcontextlost", (event) => {
      event.preventDefault();
      dispose();
      onError("3D preview paused. You can try loading it again.");
    });
    listen(canvas, "pointerdown", (event) => {
      dragging = { id: event.pointerId, x: event.clientX, y: event.clientY };
      canvas.setPointerCapture(event.pointerId);
    });
    listen(canvas, "pointermove", (event) => {
      if (dragging?.id !== event.pointerId) return;
      yaw += (event.clientX - dragging.x) * 0.008;
      pitch += (event.clientY - dragging.y) * 0.008;
      dragging.x = event.clientX;
      dragging.y = event.clientY;
      schedule();
    });
    for (const name of ["pointerup", "pointercancel", "lostpointercapture"])
      listen(canvas, name, () => {
        dragging = null;
      });
    listen(canvas, "keydown", (event) => {
      if (
        ![
          "ArrowLeft",
          "ArrowRight",
          "ArrowUp",
          "ArrowDown",
          "+",
          "=",
          "-",
          "0",
        ].includes(event.key)
      )
        return;
      event.preventDefault();
      if (event.key === "0") controls.reset();
      if (event.key === "ArrowLeft") yaw -= 0.15;
      if (event.key === "ArrowRight") yaw += 0.15;
      if (event.key === "ArrowUp") pitch -= 0.15;
      if (event.key === "ArrowDown") pitch += 0.15;
      if (["+", "="].includes(event.key)) zoom = Math.min(1.8, zoom + 0.1);
      if (event.key === "-") zoom = Math.max(0.7, zoom - 0.1);
      schedule();
    });
    return controls;
  } catch (error) {
    dispose();
    throw error;
  } finally {
    signal.removeEventListener("abort", dispose);
  }
}
