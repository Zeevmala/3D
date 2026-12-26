// Counts what the page asks the graphics card for: bytes allocated, draw calls and triangles.
//
// WebGL has no way to ask how much memory is in use, so this wraps the calls that allocate it and adds the sizes
// up. It is an estimate: drivers pad, and compress or tile textures as they like. It also slows every wrapped
// call, so it runs on a page load of its own and never while frames are timed.
(() => {
  const P = WebGL2RenderingContext.prototype;
  const sizes = new WeakMap();
  const meter = { bufferBytes: 0, textureBytes: 0, renderbufferBytes: 0, draws: 0, triangles: 0 };
  window.__glMeter = meter;
  const set = (object, kind, bytes) => {
    if (!object) return;
    const old = sizes.get(object) ?? 0;
    sizes.set(object, bytes);
    meter[kind] += bytes - old;
  };
  const wrap = (name, before) => {
    const original = P[name];
    P[name] = function (...args) {
      before.call(this, args);
      return original.apply(this, args);
    };
  };
  const bound = { buffer: {}, texture: {}, unit: 0, renderbuffer: null };
  wrap('bindBuffer', ([target, b]) => { bound.buffer[target] = b; });
  // A vertex array carries its own index buffer, so after it is bound the remembered one is stale.
  wrap('bindVertexArray', () => { delete bound.buffer[0x8893]; });
  wrap('activeTexture', ([unit]) => { bound.unit = unit; });
  wrap('bindTexture', ([target, t]) => { bound.texture[`${bound.unit}/${target}`] = t; });
  wrap('bindRenderbuffer', ([, r]) => { bound.renderbuffer = r; });
  wrap('bufferData', ([target, data, , , length]) => {
    const bytes = typeof data === 'number' ? data : data ? (length ? length * (data.BYTES_PER_ELEMENT ?? 1) : data.byteLength) : 0;
    set(bound.buffer[target], 'bufferBytes', bytes);
  });
  wrap('deleteBuffer', ([b]) => set(b, 'bufferBytes', 0));
  wrap('deleteTexture', ([t]) => set(t, 'textureBytes', 0));
  wrap('deleteRenderbuffer', ([r]) => set(r, 'renderbufferBytes', 0));

  // Bytes a pixel for the formats this map uses; anything else is taken as 4.
  const BPP = { 0x8229: 1, 0x822b: 2, 0x8051: 3, 0x8d62: 2, 0x822d: 2, 0x822f: 4, 0x881a: 8, 0x8814: 16, 0x822e: 4, 0x81a5: 2, 0x1909: 1, 0x1906: 1 };
  const bpp = (format) => BPP[format] ?? 4;
  const texture = (target) => {
    const face = target >= 0x8515 && target <= 0x851a;
    return bound.texture[`${bound.unit}/${face ? 0x8513 : target}`];
  };
  const imageSize = (args) => {
    if (args.length >= 8) return [args[3], args[4]];
    const source = args[5];
    return [source?.width ?? 0, source?.height ?? 0];
  };
  wrap('texImage2D', (args) => {
    if (args[1] !== 0) return; // smaller levels are added by generateMipmap's third, below
    const [w, h] = imageSize(args);
    set(texture(args[0]), 'textureBytes', w * h * bpp(args[2]));
  });
  wrap('texStorage2D', ([target, levels, format, w, h]) => set(texture(target), 'textureBytes', w * h * bpp(format) * (levels > 1 ? 4 / 3 : 1)));
  wrap('texStorage3D', ([target, levels, format, w, h, d]) => set(texture(target), 'textureBytes', w * h * d * bpp(format) * (levels > 1 ? 4 / 3 : 1)));
  wrap('texImage3D', ([target, level, format, w, h, d]) => { if (level === 0) set(texture(target), 'textureBytes', w * h * d * bpp(format)); });
  const grown = new WeakSet();
  wrap('generateMipmap', function ([target]) {
    const t = texture(target);
    // An immutable texture was counted with its levels when it was allocated.
    if (!t || grown.has(t) || this.getTexParameter(target, 0x912f)) return;
    grown.add(t);
    set(t, 'textureBytes', ((sizes.get(t) ?? 0) * 4) / 3);
  });
  wrap('renderbufferStorage', ([, format, w, h]) => set(bound.renderbuffer, 'renderbufferBytes', w * h * bpp(format)));
  wrap('renderbufferStorageMultisample', ([, samples, format, w, h]) => set(bound.renderbuffer, 'renderbufferBytes', w * h * bpp(format) * Math.max(1, samples)));

  const TRIANGLES = 4;
  const count = (mode, n, instances = 1) => {
    meter.draws++;
    if (mode === TRIANGLES) meter.triangles += (n / 3) * instances;
    else if (mode === 5 || mode === 6) meter.triangles += Math.max(0, n - 2) * instances;
  };
  wrap('drawElements', ([mode, n]) => count(mode, n));
  wrap('drawRangeElements', ([mode, , , n]) => count(mode, n));
  wrap('drawArrays', ([mode, , n]) => count(mode, n));
  wrap('drawElementsInstanced', ([mode, n, , , k]) => count(mode, n, k));
  wrap('drawArraysInstanced', ([mode, , n, k]) => count(mode, n, k));
})();
