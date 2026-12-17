// Pass Reflector from the SAME Three.js version used by the application:
// import { Reflector } from 'three/addons/objects/Reflector.js';
export function createCabinMirrors({ THREE, Reflector, carGltf, camera, isInterior, maxFps = 20 }) {
  if (!Reflector) throw new Error('Import Reflector from three/addons/objects/Reflector.js');
  const root = carGltf.scene;
  const vehicle = root.getObjectByName('Mercury_Cougar_1970') || root;
  const markers = [];
  root.traverse(o => { if (o.userData.reflectionSurface) markers.push(o); });
  if (markers.length !== 3) throw new Error(`Expected 3 mirror surfaces, found ${markers.length}`);
  root.updateMatrixWorld(true);
  const entries = [];
  const originalVisibility = new Map();
  let override = null;
  let active = false;
  let reflectionPass = false;
  const localCamera = new THREE.Vector3();
  function decodedGeometry(mesh, marker) {
    const source = mesh.geometry.getAttribute('position');
    const array = new Float32Array(source.count * 3);
    for (let i = 0; i < source.count; i++) {
      array[i*3] = source.getX(i);
      array[i*3+1] = source.getY(i);
      array[i*3+2] = source.getZ(i);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(array, 3));
    if (mesh.geometry.index) geometry.setIndex(mesh.geometry.index.clone());
    const transform = marker.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
    geometry.applyMatrix4(transform);
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  }
  for (const marker of markers) {
    const meshes = [];
    marker.traverse(o => { if (o.isMesh && !o.isReflector) meshes.push(o); });
    if (!meshes.length) throw new Error(`Mirror geometry missing: ${marker.name}`);
    const role = marker.userData.mirrorRole;
    const reflection = new Reflector(decodedGeometry(meshes[0], marker), {
      textureWidth: role === 'interior' ? 768 : 384,
      textureHeight: 256,
      clipBias: .001,
      color: 0xbac2c5,
      multisample: 0,
    });
    reflection.name = marker.name + '_Realtime_Reflection';
    reflection.userData.garageMirror = true;
    reflection.position.z = .0003;
    reflection.visible = false;
    marker.add(reflection);
    const materials = [...new Set(meshes.flatMap(o => Array.isArray(o.material) ? o.material : [o.material]))];
    for (const m of materials) if (!originalVisibility.has(m)) originalVisibility.set(m, m.visible);
    const entry = { marker, reflection, materials, last: -Infinity };
    const renderReflection = reflection.onBeforeRender;
    reflection.onBeforeRender = function (renderer, scene, viewCamera) {
      if (!active || reflectionPass) return;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (maxFps > 0 && now-entry.last < 1000/maxFps) return;
      const visibility = entries.map(e => e.reflection.visible);
      reflectionPass = true;
      // Never recursively render the other car mirrors into each other.
      for (const e of entries) e.reflection.visible = false;
      reflection.visible = true;
      try {
        renderReflection.call(this, renderer, scene, viewCamera);
        entry.last = now;
      } finally {
        entries.forEach((e, i) => { e.reflection.visible = visibility[i]; });
        reflectionPass = false;
      }
    };
    entries.push(entry);
  }
  function detectCabin() {
    camera.getWorldPosition(localCamera);
    vehicle.worldToLocal(localCamera);
    return Math.abs(localCamera.x)<.72 && localCamera.y>0 && localCamera.y<.9 && localCamera.z> -1.65 && localCamera.z<.9;
  }
  function update() {
    root.updateMatrixWorld(true);
    const next = override ?? (isInterior ? Boolean(isInterior()) : detectCabin());
    if (next === active) return;
    active = next;
    for (const entry of entries) {
      entry.reflection.visible = active;
      entry.last = -Infinity;
      for (const m of entry.materials) m.visible = active ? false : originalVisibility.get(m);
    }
  }
  return {
    update,
    setEnabled(value) { override = value == null ? null : Boolean(value); update(); },
    get active() { return active; },
    get mirrors() { return entries.map(e => e.reflection); },
    dispose() {
      for (const e of entries) {
        e.reflection.removeFromParent();
        e.reflection.geometry.dispose();
        e.reflection.dispose();
      }
      for (const [m, visible] of originalVisibility) m.visible = visible;
      active = false;
    },
  };
}
