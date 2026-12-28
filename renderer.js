import * as shaders from './shaders.js?v=curtain-ribbon';

const path = 'scene/';
async function sceneFile(name, format = 'arrayBuffer') {
  const response = await fetch(path + name);
  if (!response.ok) throw new Error(`Could not load ${name} (${response.status})`);
  if (name.endsWith('.gz')) {
    return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  return response[format]();
}

function program(gl, vs, fs) {
  const handle = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(handle, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(handle);
  if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(handle));
  return handle;
}

function uniforms(gl, handle, names) {
  return Object.fromEntries(names.split(' ').map(name => [name, gl.getUniformLocation(handle, name)]));
}

function texture(gl, target, axisCount) {
  const handle = gl.createTexture();
  gl.bindTexture(target, handle);
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R].slice(0, axisCount)) {
    gl.texParameteri(target, axis, gl.CLAMP_TO_EDGE);
  }
  return handle;
}

function makeMesh(gl, source, mesh) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(source, mesh.offset, mesh.vertices * 8), gl.STATIC_DRAW);
  for (const [attrib, size, start] of [[0, 3, 0], [1, 3, 12], [2, 2, 24]]) {
    gl.enableVertexAttribArray(attrib);
    gl.vertexAttribPointer(attrib, size, gl.FLOAT, false, 32, start);
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,
    new Uint32Array(source, mesh.offset + mesh.vertices * 32, mesh.indices), gl.STATIC_DRAW);
  return { ...mesh, vao };
}

export async function loadRenderer(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'high-performance' });
  if (!gl) throw new Error('This browser could not start WebGL 2.');
  const sceneProgram = program(gl, shaders.vertex, shaders.fragment);
  const skyProgram = program(gl, shaders.skyVertex, shaders.skyFragment);
  const scene = uniforms(gl, sceneProgram, 'eye right up forward lens tint kind rugScale rugCenter crop rugBounds remap surface volume baseLight curtainSpan curtain curtainPart');
  const sky = uniforms(gl, skyProgram, 'right up forward lens garden');
  const [info, geometry, light, floor] = await Promise.all([
    sceneFile('room.json', 'json'), sceneFile('geometry.bin.gz'), sceneFile('light.bin.gz'), sceneFile('floor.bin.gz'),
  ]);
  const meshes = info.meshes.map(mesh => makeMesh(gl, geometry, mesh));
  const shell = meshes.filter(mesh => mesh.rug === 0);
  const cloth = shell.find(mesh => mesh.kind === 5).bounds;
  const leftEdge = cloth[0][2], rightEdge = cloth[1][2], panelWidth = .315;
  const originalRugs = Array.from({ length: 5 }, (_, index) => meshes.filter(mesh => mesh.rug === index));
  const extras = new Map(info.extras.map(extra => [extra.slot, extra]));

  const images = new Map();
  const names = new Set([...info.meshes.map(mesh => mesh.kind === 5 ? 'curtain-print' : mesh.image),
                         ...info.extras.map(rug => rug.image), 'garden.hdr']);
  names.delete('');
  const canvases = await Promise.all([...names].map(async name => {
    const blob = await sceneFile(name + '.webp', 'blob');
    return [name, await createImageBitmap(blob, { imageOrientation: 'flipY' })];
  }));
  for (const [name, bitmap] of canvases) {
    images.set(name, texture(gl, gl.TEXTURE_2D, 2));
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    bitmap.close();
  }
  const white = texture(gl, gl.TEXTURE_2D, 2);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
  gl.activeTexture(gl.TEXTURE1);
  texture(gl, gl.TEXTURE_3D, 3);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 84, 40, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(light));
  gl.activeTexture(gl.TEXTURE2);
  texture(gl, gl.TEXTURE_2D, 2);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 320, 240, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(floor));
  gl.activeTexture(gl.TEXTURE0);
  gl.useProgram(sceneProgram);
  gl.uniform1i(scene.surface, 0);
  gl.uniform1i(scene.volume, 1);
  gl.uniform1i(scene.baseLight, 2);
  gl.uniform3f(scene.curtainSpan, leftEdge, rightEdge, panelWidth);

  function cameraBasis(camera, uniforms) {
    gl.uniform3fv(uniforms.right, camera.right);
    gl.uniform3fv(uniforms.up, camera.up);
    gl.uniform3fv(uniforms.forward, camera.forward);
    gl.uniform2fv(uniforms.lens, camera.lens);
  }

  function drawMesh(mesh, extra) {
    const [min, max] = mesh.bounds;
    const width = max[0] - min[0], length = max[2] - min[2];
    const remap = extra && Boolean(mesh.image);
    gl.uniform2f(scene.rugCenter, (max[0] + min[0]) / 2, (max[2] + min[2]) / 2);
    gl.uniform2f(scene.rugScale, extra ? extra.size[0] / width : 1, extra ? extra.size[1] / length : 1);
    gl.uniform4f(scene.rugBounds, min[0], min[2], width, length);
    gl.uniform4fv(scene.crop, remap ? extra.crop : [0, 0, 1, 1]);
    gl.uniform1i(scene.remap, remap ? 1 : 0);
    gl.uniform1i(scene.kind, remap ? extra.kind : mesh.kind);
    gl.uniform1i(scene.curtainPart, mesh.kind === 5 ? 1 : mesh.name === 'Black steel' ? 2 : 0);
    gl.uniform3fv(scene.tint, mesh.color);
    const image = mesh.kind === 5 ? 'curtain-print' : remap ? extra.image : mesh.image;
    gl.bindTexture(gl.TEXTURE_2D, images.get(image) ?? white);
    gl.bindVertexArray(mesh.vao);
    gl.drawElements(gl.TRIANGLES, mesh.indices, gl.UNSIGNED_INT, 0);
  }

  function draw(camera, rug, curtain) {
    const ratio = Math.min(devicePixelRatio, 1.5, 1560 / canvas.clientWidth);
    const w = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const h = Math.max(1, Math.round(canvas.clientHeight * ratio));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(skyProgram);
    cameraBasis(camera, sky);
    gl.bindTexture(gl.TEXTURE_2D, images.get('garden.hdr'));
    gl.bindVertexArray(null);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(sceneProgram);
    cameraBasis(camera, scene);
    gl.uniform3fv(scene.eye, camera.eye);
    gl.uniform1f(scene.curtain, curtain);
    for (const mesh of shell) drawMesh(mesh, null);
    if (rug > 0) for (const mesh of originalRugs[rug] ?? originalRugs[2]) drawMesh(mesh, extras.get(rug));
  }

  function rugBounds(rug) {
    if (!rug) return null;
    const mesh = (originalRugs[rug] ?? originalRugs[2]).find(mesh => mesh.image);
    const [a, b] = mesh.bounds;
    const size = extras.get(rug)?.size ?? [b[0] - a[0], b[2] - a[2]];
    const x = (a[0] + b[0]) / 2, z = (a[2] + b[2]) / 2;
    return [[x-size[0]/2, .004, z-size[1]/2], [x+size[0]/2, .020, z+size[1]/2]];
  }
  function curtainBounds(progress) {
    const width = panelWidth + ((rightEdge-leftEdge)*.5+.010-panelWidth)*progress;
    const [min, max] = cloth;
    return [
      [min, [max[0], max[1], leftEdge+width]],
      [[min[0], min[1], rightEdge-width], max],
    ];
  }
  return { info, draw, rugBounds, curtainBounds };
}
