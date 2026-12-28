import { loadRenderer } from './renderer.js?v=curtain-ribbon';

const canvas = document.querySelector('#room');
const status = document.querySelector('#status');
const links = document.querySelector('#links');
const rugSelect = document.querySelector('#rug');
const viewSelect = document.querySelector('#view');
const heightControl = document.querySelector('#height');
const radians = Math.PI / 180;
const viewport = window.visualViewport;

function fitVisibleViewport() {
  const root = document.documentElement.style;
  root.setProperty('--viewport-height', `${viewport?.height ?? innerHeight}px`);
  root.setProperty('--viewport-width', `${viewport?.width ?? innerWidth}px`);
  root.setProperty('--viewport-top', `${viewport?.offsetTop ?? 0}px`);
  root.setProperty('--viewport-left', `${viewport?.offsetLeft ?? 0}px`);
}

// A scrolling measurements page can leave Safari's visible viewport shorter
// than the layout viewport when the walkthrough returns from browser history.
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
addEventListener('pageshow', () => {
  scrollTo(0, 0);
  fitVisibleViewport();
  requestAnimationFrame(fitVisibleViewport);
});
addEventListener('resize', fitVisibleViewport);
viewport?.addEventListener('resize', fitVisibleViewport);
viewport?.addEventListener('scroll', fitVisibleViewport);
fitVisibleViewport();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js?v=measurements-nav').catch(error => console.warn('Install support could not start.', error));
}
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];

function rayBox(eye, ray, bounds) {
  let first = 0, last = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(ray[i]) < 1e-6) {
      if (eye[i] < bounds[0][i] || eye[i] > bounds[1][i]) return Infinity;
      continue;
    }
    const a = (bounds[0][i] - eye[i]) / ray[i], b = (bounds[1][i] - eye[i]) / ray[i];
    first = Math.max(first, Math.min(a, b));
    last = Math.min(last, Math.max(a, b));
    if (first > last) return Infinity;
  }
  return first;
}

function options(select, values) {
  for (const [index, label] of values.entries()) select.add(new Option(label, index));
  select.disabled = false;
}

async function start() {
  const renderer = await loadRenderer(canvas);
  const { info } = renderer;
  const { exit } = info;
  const lower = (exit.down - 1) * exit.tread;
  const upper = lower + exit.landing;
  const hall = upper + (exit.up - 1) * exit.tread;
  const furniture = [
    { bounds: [[2.972,0,3.26],[4.604,2.003,3.65]], product: 'bookcase' },
    { bounds: [[3.21,.65,1.069],[4.01,.75,2.569]], product: 'dining' },
    { bounds: [[.547,0,2.82],[2.737,.88,3.65]] },
    { bounds: [[1.052,0,1.60],[2.13,.45,2.35]] },
    { bounds: [[3.906,0,0],[4.804,1.94,.364]] },
  ];
  const solid = furniture.map(({bounds:[a,b]}) => [a[0],a[2],b[0],b[2]]);
  solid.push([.05,3.08,.43,3.5]);
  for (const side of [-1,1]) {
    for (const end of [-1,1]) {
      const x = 3.61 + side*.497, z = 1.819 + end*.355;
      furniture.push({ bounds: [[x-.19,.35,z-.21],[x+.19,.48,z+.21]], product: 'dining' });
      const rear = x+side*.245;
      furniture.push({ bounds: [[rear-.04,.50,z-.20],[rear+.04,.89,z+.20]], product: 'dining' });
      solid.push([x-.22,z-.20,x+.22,z+.20]);
    }
  }

  function level(z) {
    return -exit.down*exit.rise*clamp((-z+.07)/(lower+.14),0,1)
      + exit.up*exit.rise*clamp((-z-upper+.07)/(hall-upper+.14),0,1);
  }

  let x, z, yaw, pitch;
  let rug = 2, dirty = true, activeProduct = null, pointer = null, drag = null;
  let curtain = 0, curtainMotion = null;
  const held = new Set();
  const pressed = new Map();
  const anchor = {
    bookcase: [2.968,1.30,3.445],
    dining: [3.61,.762,1.819],
    rug: [4.10,.018,.92],
  };
  const [dining, bookcase] = info.products.slice(-2);
  const fixed = { bookcase, dining };
  const marker = document.createElement('a');
  marker.className = 'dot';
  marker.target = '_blank';
  marker.rel = 'noopener noreferrer';
  marker.hidden = true;
  marker.addEventListener('pointerleave', event => {
    if (event.pointerType !== 'mouse') return;
    pointer = coords(event);
    refreshMarker(true);
  });
  links.append(marker);

  function camera() {
    const a = yaw*radians, b = pitch*radians;
    const sx = Math.sin(a), cx = Math.cos(a), sy = Math.sin(b), cy = Math.cos(b);
    const aspect = canvas.clientWidth / Math.max(canvas.clientHeight, 1);
    const zoom = Math.min(1/Math.tan(32*radians), aspect/Math.tan(28*radians));
    const eyeHeight = Number(heightControl.value)*.0254;
    return { eye: [x, eyeHeight + level(z), z], right: [cx,0,-sx], up: [sx*sy,cy,cx*sy],
             forward: [sx*cy,-sy,cx*cy], lens: [zoom/aspect,zoom] };
  }

  function coords(event) {
    const box = canvas.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  }

  function rayAt(point, camera) {
    const u = (2*point[0]/canvas.clientWidth - 1)/camera.lens[0];
    const v = (1 - 2*point[1]/canvas.clientHeight)/camera.lens[1];
    const ray = camera.forward.map((axis,i) => axis + camera.right[i]*u + camera.up[i]*v);
    const length = Math.hypot(...ray);
    return ray.map(value => value/length);
  }

  function pick(point, camera) {
    const ray = rayAt(point, camera);
    let best = 12, product = null;
    for (const item of furniture) {
      const hit = rayBox(camera.eye, ray, item.bounds);
      if (hit < best) {
        best = hit;
        product = item.product ?? null;
      }
    }
    const bounds = renderer.rugBounds(rug);
    if (bounds) {
      const hit = rayBox(camera.eye, ray, bounds);
      if (hit < best) {
        best = hit;
        product = 'rug';
      }
    }
    if (renderer.curtainBounds(curtain).some(panel => rayBox(camera.eye, ray, panel) < best)) return 'curtain';
    return product;
  }

  function refreshMarker(followPointer = false) {
    const pose = camera();
    if (followPointer) {
      activeProduct = pointer ? pick(pointer, pose) : null;
      canvas.classList.toggle('curtain-hover',activeProduct === 'curtain');
    }
    const product = activeProduct === 'rug' ? info.products[rug - 1] : fixed[activeProduct];
    marker.hidden = true;
    if (!product?.[2] || drag?.moved) return;
    const delta = anchor[activeProduct].map((position,i) => position - pose.eye[i]);
    const depth = dot(delta, pose.forward);
    if (depth < .025) return;
    const px = .5 + .5*dot(delta,pose.right)*pose.lens[0]/depth;
    const py = .5 - .5*dot(delta,pose.up)*pose.lens[1]/depth;
    if (px < 0 || px > 1 || py < 0 || py > 1) return;
    const length = Math.hypot(...delta);
    const ray = delta.map(value => value/length);
    if (furniture.some(item => item.product !== activeProduct && rayBox(pose.eye,ray,item.bounds) < length-.02)) return;
    marker.href = product[2];
    marker.title = `Open ${product[0]} at ${product[1]}`;
    marker.setAttribute('aria-label', marker.title);
    marker.style.left = `${px*100}%`;
    marker.style.top = `${py*100}%`;
    marker.hidden = false;
  }

  function goTo(index) {
    [, x,z,yaw,pitch] = info.views[index];
    viewSelect.value = index;
    activeProduct = null;
    dirty = true;
  }

  function selectRug(index) {
    rug = index;
    rugSelect.value = index;
    activeProduct = null;
    dirty = true;
  }

  options(rugSelect, info.labels);
  options(viewSelect, info.views.map(view => view[0]));
  goTo(0);
  selectRug(2);
  rugSelect.addEventListener('change', () => selectRug(Number(rugSelect.value)));
  viewSelect.addEventListener('change', () => goTo(Number(viewSelect.value)));
  function updateHeight() {
    const eyeInches = Number(heightControl.value);
    heightControl.setAttribute('aria-valuetext', `${Math.floor(eyeInches/12)} feet ${eyeInches%12} inches`);
    dirty = true;
  }
  heightControl.disabled = false;
  heightControl.addEventListener('input', updateHeight);
  updateHeight();

  const keys = {w:'up',a:'left',s:'down',d:'right',ArrowUp:'up',ArrowLeft:'left',ArrowDown:'down',ArrowRight:'right'};
  addEventListener('keydown', event => {
    if (['SELECT','BUTTON','INPUT','A'].includes(document.activeElement?.tagName) ||
        event.ctrlKey || event.altKey || event.metaKey) return;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (Object.hasOwn(keys,key)) { held.add(keys[key]); event.preventDefault(); }
    if (/^[0-8]$/.test(key)) selectRug(Number(key));
    if (key === 'r') goTo(0);
  });
  addEventListener('keyup', event => held.delete(keys[event.key.length === 1 ? event.key.toLowerCase() : event.key]));
  addEventListener('blur', () => { held.clear(); pressed.clear(); drag = null; });
  for (const button of document.querySelectorAll('[data-move]')) {
    button.addEventListener('pointerdown', event => {
      button.setPointerCapture(event.pointerId);
      pressed.set(event.pointerId,button.dataset.move);
    });
    for (const type of ['pointerup','pointercancel','lostpointercapture']) {
      button.addEventListener(type, event => pressed.delete(event.pointerId));
    }
  }

  canvas.addEventListener('pointerdown', event => {
    if (drag || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    const [px,py] = coords(event);
    drag = { id:event.pointerId, px, py, yaw, pitch, moved:false };
  });
  canvas.addEventListener('pointermove', event => {
    pointer = coords(event);
    if (drag && event.pointerId === drag.id) {
      const dx = pointer[0]-drag.px, dy = pointer[1]-drag.py;
      if (Math.hypot(dx,dy) > 4) drag.moved = true;
      if (drag.moved) {
        yaw = drag.yaw + dx*.21;
        pitch = clamp(drag.pitch - dy*.21,-77,82);
        activeProduct = null;
        canvas.classList.remove('curtain-hover');
        dirty = true;
      }
    } else if (event.pointerType === 'mouse') refreshMarker(true);
  });
  canvas.addEventListener('pointerup', event => {
    if (drag?.id !== event.pointerId) return;
    if (!drag.moved) {
      pointer = coords(event);
      drag = null;
      if (pick(pointer,camera()) === 'curtain') {
        const target = (curtainMotion?.target ?? curtain) >= .5 ? 0 : 1;
        curtainMotion = { start:performance.now(), initial:curtain, target };
        activeProduct = null;
        dirty = true;
        return;
      }
      refreshMarker(true);
    } else drag = null;
  });
  canvas.addEventListener('pointercancel', () => { drag = null; });
  canvas.addEventListener('pointerleave', event => {
    if (!drag && event.pointerType === 'mouse' && event.relatedTarget !== marker) {
      pointer = null;
      refreshMarker(true);
    }
  });
  new ResizeObserver(() => { dirty = true; }).observe(canvas);

  function free(nx,nz) {
    const radius = .17;
    if (nx < radius || nx > 4.85-radius || nz > 3.65-radius || nz < -hall-3.25+radius) return false;
    if (nz < radius && nx > exit.width-radius) return false;
    return !solid.some(([a,b,c,d]) => nx > a-radius && nx < c+radius && nz > b-radius && nz < d+radius);
  }

  let then = performance.now();
  function update(now) {
    const dt = Math.min(.045,(now-then)/1000);
    then = now;
    if (curtainMotion) {
      const phase = clamp((now-curtainMotion.start)/630,0,1);
      const eased = phase*phase*(3-2*phase);
      curtain = curtainMotion.initial+(curtainMotion.target-curtainMotion.initial)*eased;
      if (phase === 1) curtainMotion = null;
      dirty = true;
    }
    const walking = new Set([...held,...pressed.values()]);
    const f = Number(walking.has('up'))-Number(walking.has('down'));
    const s = Number(walking.has('right'))-Number(walking.has('left'));
    if (f || s) {
      const a = yaw*radians, step = dt*1.03/Math.hypot(f,s);
      const nx = x+step*(f*Math.sin(a)+s*Math.cos(a));
      const nz = z+step*(f*Math.cos(a)-s*Math.sin(a));
      if (free(nx,z)) x=nx;
      if (free(x,nz)) z=nz;
      dirty=true;
    }
    if (dirty) {
      renderer.draw(camera(),rug,curtain);
      refreshMarker();
      dirty = false;
    }
    requestAnimationFrame(update);
  }

  renderer.draw(camera(),rug,curtain);
  status.hidden = true;
  requestAnimationFrame(update);
}

start().catch(error => {
  console.error(error);
  status.textContent = `The room could not load. ${location.protocol === 'file:' ?
    'Open this folder through an HTTP server.' : error.message}`;
});

