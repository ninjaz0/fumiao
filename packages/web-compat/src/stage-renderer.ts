import * as T from "three";
import { attachRig, poseRig } from "./stage-rig.ts";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { SVGRenderer } from "three/addons/renderers/SVGRenderer.js";
import type {
  Stage,
  StageObject,
  Vec3,
} from "./canvas-workbench.ts";
export type TransformMode = "select" | "translate" | "rotate" | "scale";
type Callbacks = {
  select(id: string | null): void;
  move(
    id: string,
    coordinates: Pick<StageObject, "position" | "rotation" | "scale">,
  ): void;
  camera(eye: Vec3, target: Vec3): void;
  textureLoaded?(): void;
};
type CameraPose = Pick<Stage, "eye" | "target" | "lens">;
const tuple = (v: T.Vector3): Vec3 =>
  [v.x, v.y, v.z].map((n) => Number(n.toFixed(4))) as Vec3;

function geometry(item: StageObject) {
  const root = new T.Group();
  let poseFigure: ((object: StageObject) => void) | undefined;
  const paint = new T.MeshLambertMaterial({ color: item.color });
  function part(shape: T.BufferGeometry, x: number, y: number, z: number) {
    const mesh = new T.Mesh(shape, paint);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
    return mesh;
  }
  function box(
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
  ) {
    return part(new T.BoxGeometry(w, h, d), x, y, z);
  }
  function oval(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
  ) {
    const m = part(new T.SphereGeometry(1, 16, 12), x, y, z);
    m.scale.set(w, h, d);
    return m;
  }
  // Lathed shells define the changes in silhouette between joints.
  function shell(rings: [number,number][], x:number, y:number, z:number, depth=1) {
    const shape=new T.LatheGeometry(rings.map(([height,radius])=>new T.Vector2(radius,height)),14);
    const mesh=part(shape,x,y,z);
    mesh.scale.z=depth;
    return mesh;
  }
  function limb(a: Vec3, b: Vec3, radius: number) {
    const vector=new T.Vector3(...b).sub(new T.Vector3(...a));
    const h=vector.length();
    const section = shell([[h*.04,0],[h*.08,radius*.65],[h*.22,radius],[h*.42,radius*.97],
      [h*.68,radius*.7],[h*.9,radius*.54],[h*.96,0]],...a,.88);
    const up = new T.Vector3(0, 1, 0);
    const end = new T.Vector3();
    const orient = (from: Vec3, to: Vec3) => {
      section.position.fromArray(from);
      vector.fromArray(to).sub(end.fromArray(from)).normalize();
      section.quaternion.setFromUnitVectors(up, vector);
    };
    orient(a, b);
    return orient;
  }
  switch (item.kind) {
    case "person": {
      const seated = item.pose === "seated",
        walk = item.pose === "walking",
        hip = seated ? 0.55 : 0.92;
      const female=item.figure?.frame==="female", age=item.figure?.age;
      const shoulderWidth=female?.176:.202, pelvisWidth=female?.177:.157;
      const headScale=age==="child"?1.26:age==="youth"?1.1:1;
      const head=shell([[-.142,0],[-.133,.05],[-.095,female?.069:.077],[-.06,.088],
        [.003,.102],[.066,.105],[.106,.089],[.137,.059],[.15,0]],0,hip+.69,.005,1.13);
      head.scale.multiplyScalar(headScale);
      const graphite = new T.MeshLambertMaterial({ color: "#33363a" });
      const bearing = (v: Vec3, radius: number) => {
        const m = oval(v[0], v[1], v[2], radius, radius, radius);
        m.material = graphite;
        return m;
      };
      bearing([0, hip + 0.531, 0], 0.055);
      const bend = (v: Vec3, anchor: Vec3, deg: number): Vec3 => {
        const a = T.MathUtils.degToRad(deg),
          y = v[1] - anchor[1],
          z = v[2] - anchor[2];
        return [
          v[0],
          anchor[1] + y * Math.cos(a) - z * Math.sin(a),
          anchor[2] + y * Math.sin(a) + z * Math.cos(a),
        ];
      };
      shell([[.205,0],[.22,.128],[.29,.15],[.365,shoulderWidth],[.43,shoulderWidth*1.04],
        [.473,shoulderWidth*.93],[.512,.085],[.52,0]],0,hip,0,.66);
      const core = oval(0, hip + 0.168, 0, .123, .08, .092);
      core.material = graphite;
      shell([[-.09,0],[-.08,.09],[-.032,pelvisWidth],[.048,pelvisWidth*1.03],[.115,pelvisWidth*.86],[.13,0]],0,hip,0,.71);
      const poseSides = [-1, 1].map((side) => {
        const x = side * 0.11,
          step = walk ? side * 0.22 : 0;
        const pelvis: Vec3 = [x, hip, 0],
          shoulder: Vec3 = [side * shoulderWidth, hip + 0.445, 0],
          prefix = side < 0 ? ("left" as const) : ("right" as const);
        const restKnee: Vec3 = [x, seated ? 0.5 : 0.48, seated ? 0.41 : step];
        const restAnkle: Vec3 = [x + side * 0.03, 0.09, seated ? 0.41 : step * 1.6];
        const restElbow: Vec3 = [side * 0.29, hip + 0.22, walk ? -step : 0.01];
        const restWrist: Vec3 = [
          side * 0.29, hip + (seated ? 0.17 : -0.02),
          seated ? 0.3 : walk ? -step * 1.5 : 0.06,
        ];
        const thigh = limb(pelvis, restKnee, 0.095);
        const kneeBearing = bearing(restKnee, 0.074);
        const shin = limb(restKnee, restAnkle, 0.07);
        const foot = oval(0, 0, 0, 0.055, 0.056, 0.126);
        const upperArm = limb(shoulder, restElbow, 0.07);
        bearing(shoulder, 0.073);
        const elbowBearing = bearing(restElbow, 0.053);
        const forearm = limb(restElbow, restWrist, 0.056);
        const hand = oval(0, 0, 0, 0.046, 0.072, 0.038);
        return (angles: NonNullable<StageObject["joints"]>) => {
          const leg = angles[`${prefix}Leg`] ?? 0;
          const arm = angles[`${prefix}Arm`] ?? 0;
          const knee = bend(restKnee, pelvis, leg);
          const ankle = bend(bend(restAnkle, pelvis, leg), knee, angles[`${prefix}Knee`] ?? 0);
          const elbow = bend(restElbow, shoulder, arm);
          const wrist = bend(bend(restWrist, shoulder, arm), elbow, angles[`${prefix}Elbow`] ?? 0);
          thigh(pelvis, knee);
          kneeBearing.position.fromArray(knee);
          shin(knee, ankle);
          foot.position.set(ankle[0], ankle[1] - 0.024, ankle[2] + 0.055);
          upperArm(shoulder, elbow);
          elbowBearing.position.fromArray(elbow);
          forearm(elbow, wrist);
          hand.position.set(wrist[0], wrist[1] - 0.04, wrist[2]);
        };
      });
      poseFigure = (object) => {
        const angles = object.joints ?? {};
        head.rotation.y = T.MathUtils.degToRad(angles.head ?? 0);
        for (const pose of poseSides) pose(angles);
      };
      poseFigure(item);
      break;
    }
    case "cube":
      box(1, 1, 1, 0, 0.5, 0);
      break;
    case "wall":
      box(2.8, 2.4, 0.12, 0, 1.2, 0);
      break;
    case "sphere":
      oval(0, 0.55, 0, 0.55, 0.55, 0.55);
      break;
    case "cylinder":
      part(new T.CylinderGeometry(0.48, 0.48, 1.1, 32), 0, 0.55, 0);
      break;
    case "chair":
    case "table": {
      const table = item.kind === "table",
        w = table ? 1.75 : 0.55,
        d = table ? 0.88 : 0.54,
        h = table ? 0.77 : 0.48;
      box(w, 0.08, d, 0, h, 0);
      for (const sx of [-1, 1])
        for (const sz of [-1, 1])
          box(
            0.055,
            h,
            0.055,
            sx * (w / 2 - 0.055),
            h / 2,
            sz * (d / 2 - 0.055),
          );
      if (!table) box(w, 0.52, 0.065, 0, 0.78, -d / 2 + 0.025);
      break;
    }
    case "model": {
      if (!item.mesh) break;
      const str = atob(item.mesh),
        bytes = Uint8Array.from(str, (c) => c.charCodeAt(0)),
        view = new DataView(bytes.buffer);
      const vertices = new Float32Array(bytes.length / 2);
      for (let i = 0; i < vertices.length; i++)
        vertices[i] = view.getInt16(i * 2, true) / 8000;
      const shape = new T.BufferGeometry();
      shape.setAttribute("position", new T.BufferAttribute(vertices, 3));
      shape.computeVertexNormals();
      if (item.rig) root.add(attachRig(shape, paint, item.rig));
      else part(shape, 0, 0, 0);
      break;
    }
    case "tree":
      part(new T.CylinderGeometry(0.1, 0.14, 0.95, 12), 0, 0.47, 0);
      oval(0, 1.5, 0, 0.76, 0.86, 0.76);
      break;
  }
  root.userData.id = item.id;
  return { mesh: root, poseFigure };
}
function disposeObject(object: T.Object3D) {
  const materials = new Set<T.Material>();
  object.traverse((child) => {
    const mesh = child as T.Mesh;
    if (child instanceof T.SkinnedMesh) child.skeleton.dispose();
    mesh.geometry?.dispose();
    if (mesh.material)
      for (const m of Array.isArray(mesh.material)
        ? mesh.material
        : [mesh.material])
        materials.add(m);
  });
  materials.forEach((m) => m.dispose());
}

export function createStageView(host: HTMLDivElement, callbacks: Callbacks) {
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(43, 1, 0.03, 400);
  const haze = new T.FogExp2(0x171717,0.032);
  let renderer: T.WebGLRenderer | SVGRenderer;
  try {
    renderer = new T.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFShadowMap;
  } catch {
    renderer = new SVGRenderer();
  }
  host.appendChild(renderer.domElement);
  const orbit = new OrbitControls(camera, host);
  orbit.minDistance = 0.3;
  orbit.maxDistance = 60;
  orbit.maxPolarAngle = Math.PI * 0.495;
  const gizmo = new TransformControls(camera, host);
  gizmo.setSize(0.85);
  const helper = gizmo.getHelper();
  scene.add(helper);
  const ambient = new T.HemisphereLight(0xffffff, 0x858994, 1.8);
  const key = new T.DirectionalLight(0xfff7eb, 2.2);
  key.position.set(5, 9, 4);
  key.castShadow = true;
  Object.assign(key.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8 });
  key.shadow.mapSize.set(1024, 1024);
  const rim = new T.DirectionalLight(0xffffff, 0.8);
  rim.position.set(-4, 3, -6);
  scene.add(rim);
  const ground = new T.Mesh(
    new T.PlaneGeometry(140, 140),
    new T.MeshLambertMaterial({ color: "#242424", transparent: true }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  // Draw the grid with a screen-space line width so foreground lines survive antialiasing.
  const grid = renderer instanceof T.WebGLRenderer
    ? new T.Mesh(new T.PlaneGeometry(140,140), new T.ShaderMaterial({
        transparent: true, depthWrite:false,
        vertexShader: `
          varying vec2 floorPoint;
          varying float depth;
          void main() {
            floorPoint = position.xy;
            vec4 viewPoint = modelViewMatrix * vec4(position,1.0);
            depth = -viewPoint.z;
            gl_Position = projectionMatrix * viewPoint;
          }`,
        fragmentShader: `
          varying vec2 floorPoint;
          varying float depth;
          float gridLine(vec2 p) {
            vec2 distanceToLine = abs(fract(p + 0.5) - 0.5) / max(fwidth(p), vec2(0.0001));
            return 1.0-smoothstep(0.15,1.3,min(distanceToLine.x,distanceToLine.y));
          }
          void main() {
            float line = max(0.35*gridLine(floorPoint), 0.7*gridLine(floorPoint/5.0));
            float fade = 1.0-smoothstep(7.0,35.0,depth);
            gl_FragColor = vec4(vec3(0.45),line*fade);
          }`,
      }))
    : new T.GridHelper(100,100,0x66666a,0x414145);
  if (grid instanceof T.Mesh) grid.rotation.x=-Math.PI/2;
  grid.renderOrder=1;
  grid.position.y = 0.005;
  scene.add(ambient, key, ground, grid);
  let pano: string | undefined,
    texture: T.Texture | undefined,
    panoramaPending: Promise<void> | undefined,
    panoramaRequest = 0,
    panoramaFailed = false,
    disposed = false,
    bgColor = "#e6e7e9";
  const textureLoader = new T.TextureLoader();
  const items = new Map<string, ReturnType<typeof geometry> & { key: string }>();
  const labels = new Map<string, HTMLSpanElement>(),
    mark = new T.Vector3();
  const labelLayer = document.createElement("div");
  labelLayer.className = "wb-viewport-labels";
  labelLayer.ariaHidden = "true";
  host.appendChild(labelLayer);
  let width = 1,
    height = 1,
    renderWidth = 0,
    renderHeight = 0,
    interacting = false,
    focalLength = camera.getFocalLength(),
    selectedId: string | null = null;
  let updating = false;
  const render = () => {
    if (updating) return;
    renderer.render(scene, camera);
    for (const [id, label] of labels) {
      const obj = items.get(id)?.mesh;
      if (!obj) continue;
      mark.copy(obj.position);
      mark.y += obj.scale.y * Number(obj.userData.labelHeight ?? 2.1);
      mark.project(camera);
      label.hidden =
        !obj.visible ||
        Math.abs(mark.z) > 1 ||
        Math.abs(mark.x) > 1.1 ||
        Math.abs(mark.y) > 1.1;
      if (!label.hidden) {
        label.style.left = (mark.x + 1) * 50 + "%";
        label.style.top = (1 - mark.y) * 50 + "%";
      }
    }
  };
  function loadPanorama() {
    const request = ++panoramaRequest;
    panoramaFailed = false;
    const source = pano;
    panoramaPending = source ? new Promise<void>((resolve) => {
      textureLoader.load(
        "/media/" + source,
        (loaded) => {
          try {
            if (disposed || panoramaRequest !== request) {
              loaded.dispose();
              return;
            }
            loaded.colorSpace = T.SRGBColorSpace;
            loaded.mapping = T.EquirectangularReflectionMapping;
            texture = loaded;
            scene.background = loaded;
            scene.fog = null;
            render();
            callbacks.textureLoaded?.();
          } finally {
            resolve();
          }
        },
        undefined,
        () => {
          if (!disposed && panoramaRequest === request) panoramaFailed = true;
          resolve();
        },
      );
    }) : undefined;
  }
  function requirePanorama() {
    if (!pano) return;
    if (!(renderer instanceof T.WebGLRenderer))
      throw new Error("全景背景取景需要启用浏览器图形加速");
    if (texture) return;
    if (panoramaFailed) {
      loadPanorama();
      throw new Error("全景背景读取失败，正在重新加载，请稍后重试");
    }
    throw new Error("全景背景正在加载，请稍后重试");
  }
  const resize = () => {
    const nextWidth = Math.max(1, host.clientWidth),
      nextHeight = Math.max(1, host.clientHeight);
    camera.aspect = nextWidth / nextHeight;
    camera.setFocalLength(focalLength);
    width = nextWidth;
    height = nextHeight;
    if (renderWidth !== width || renderHeight !== height) {
      renderWidth = width;
      renderHeight = height;
      renderer.setSize(width, height);
    }
    render();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  orbit.addEventListener("change", render);
  orbit.addEventListener("end", () => {
    const eye = tuple(camera.position), target = tuple(orbit.target);
    if (!eye.every((value, i) => value === lastEye[i]) || !target.every((value, i) => value === lastTarget[i])) {
      callbacks.camera(eye, target);
    }
  });
  gizmo.addEventListener("change", render);
  gizmo.addEventListener("dragging-changed", (e) => {
    orbit.enabled = !e.value;
    if (e.value) interacting = true;
    else if (gizmo.object && selectedId) {
      const o = gizmo.object;
      callbacks.move(selectedId, {
        position: tuple(o.position),
        rotation: [o.rotation.x, o.rotation.y, o.rotation.z],
        scale: tuple(o.scale.clampScalar(0.01, 100)),
      });
    }
  });
  let lastEye = tuple(camera.position), lastTarget = tuple(orbit.target);
  let downX = 0,
    downY = 0;
  const down = (e: PointerEvent) => {
    if (!orbit.enabled && !gizmo.enabled) return;
    downX = e.clientX;
    downY = e.clientY;
    interacting = false;
  };
  const up = (e: PointerEvent) => {
    if (
      (!orbit.enabled && !gizmo.enabled) ||
      interacting ||
      gizmo.axis ||
      e.button !== 0 ||
      Math.hypot(e.clientX - downX, e.clientY - downY) > 4
    )
      return;
    const rect = host.getBoundingClientRect(),
      ray = new T.Raycaster();
    ray.setFromCamera(
      new T.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        1 - ((e.clientY - rect.top) / rect.height) * 2,
      ),
      camera,
    );
    let hit: T.Object3D | null =
      ray.intersectObjects(
        [...items.values()].map((i) => i.mesh).filter((object) => object.visible),
        true,
      )[0]?.object ?? null;
    while (hit && !hit.userData.id) hit = hit.parent;
    callbacks.select(hit?.userData.id ?? null);
  };
  host.addEventListener("pointerdown", down, true);
  host.addEventListener("pointerup", up);
  function shotCamera(shot: CameraPose | undefined, aspect: number) {
    const cam = camera.clone();
    cam.aspect = aspect;
    if (shot) {
      cam.position.fromArray(shot.eye);
      cam.lookAt(new T.Vector3(...shot.target));
    }
    cam.setFocalLength(shot?.lens ?? focalLength);
    return cam;
  }
  return {
    webgl: renderer instanceof T.WebGLRenderer,
    groundPoint(x: number, y: number, elevation: number): Vec3 | null {
      const ray = new T.Raycaster();
      ray.setFromCamera(new T.Vector2(x * 2 - 1, 1 - y * 2), camera);
      const hit = ray.ray.intersectPlane(
        new T.Plane(new T.Vector3(0, 1, 0), -elevation),
        new T.Vector3(),
      );
      return hit && hit.length() < 100 ? tuple(hit) : null;
    },
    trace(enabled: boolean) {
      orbit.enabled = !enabled;
      gizmo.enabled = !enabled;
    },
    update(data: Stage, selected: string | null, mode: TransformMode, redraw = true) {
      updating = true;
      bgColor = data.background;
      if (pano !== data.panorama) {
        pano = data.panorama;
        texture?.dispose();
        texture = undefined;
        loadPanorama();
      }
      const backdrop = new T.Color(bgColor);
      scene.background = texture ?? backdrop;
      haze.color.copy(backdrop);
      scene.fog = texture ? null : haze;
      ground.visible = !pano && data.showFloor !== false;
      ground.material.color.set(data.floor ?? data.background);
      ground.material.opacity = data.floorOpacity ?? 1;
      key.color.set(data.keyColor ?? "#ffffff");
      key.castShadow = data.shadows !== false;
      const angle = ((data.keyAngle ?? 35) * Math.PI) / 180,
        height = ((data.keyHeight ?? 52) * Math.PI) / 180;
      key.position.set(
        10 * Math.cos(height) * Math.sin(angle),
        10 * Math.sin(height),
        10 * Math.cos(height) * Math.cos(angle),
      );
      ambient.color.set(data.fillColor ?? "#ffffff");
      ambient.intensity = data.fillPower ?? 1.6;
      rim.color.set(data.rimColor ?? "#ffffff");
      rim.intensity = data.rimPower ?? 0.8;
      if (renderer instanceof T.WebGLRenderer)
        renderer.toneMappingExposure = data.exposure ?? 1.05;
      grid.visible = data.grid;
      key.intensity = data.light;
      selectedId = selected;
      for (const [id, entry] of items)
        if (!data.objects.some((obj) => obj.id === id)) {
          if (gizmo.object === entry.mesh) gizmo.detach();
          scene.remove(entry.mesh);
          disposeObject(entry.mesh);
          items.delete(id);
          labels.get(id)?.remove();
          labels.delete(id);
        }
      for (const obj of data.objects) {
        const key = [
          obj.kind,
          obj.color, obj.figure?.frame, obj.figure?.age,
          obj.rig ? JSON.stringify(obj.rig.pivots) : obj.pose,
          obj.rig?.weights,
          obj.mesh,
        ].join("/");
        let entry = items.get(obj.id);
        if (!entry || entry.key !== key) {
          if (entry) {
            if (gizmo.object === entry.mesh) gizmo.detach();
            scene.remove(entry.mesh);
            disposeObject(entry.mesh);
          }
          entry = { ...geometry(obj), key };
          items.set(obj.id, entry);
          scene.add(entry.mesh);
        }
        entry.mesh.visible = !obj.hidden;
        let label = labels.get(obj.id);
        if (!label) {
          label = document.createElement("span");
          labelLayer.appendChild(label);
          labels.set(obj.id, label);
        }
        if (label.textContent !== obj.name) label.textContent = obj.name;
        entry.mesh.userData.labelHeight =
          obj.kind === "person" || obj.kind === "model"
            ? 2.05
            : obj.kind === "wall"
              ? 2.6
              : obj.kind === "tree"
                ? 2.65
                : 1.3;
        const rig = entry.mesh.children[0];
        if (rig instanceof T.SkinnedMesh) poseRig(rig, obj);
        entry.poseFigure?.(obj);
        entry.mesh.userData.locked = obj.locked;
        entry.mesh.position.fromArray(obj.position);
        entry.mesh.rotation.set(...obj.rotation);
        entry.mesh.scale.fromArray(obj.scale);
      }
      camera.position.fromArray(data.eye);
      orbit.target.fromArray(data.target);
      camera.lookAt(orbit.target);
      lastEye = tuple(camera.position);
      lastTarget = tuple(orbit.target);
      focalLength = data.lens;
      const target = selected ? items.get(selected)?.mesh : undefined;
      if (
        mode !== "select" &&
        target &&
        target.visible &&
        !target.userData.locked
      ) {
        if (gizmo.object !== target) gizmo.attach(target);
      } else if (gizmo.object) gizmo.detach();
      if (mode !== "select" && gizmo.mode !== mode) gizmo.setMode(mode);
      updating = false;
      if (redraw) resize();
    },
    preview(target: HTMLCanvasElement, shot: CameraPose, ratio: string) {
      if (!(renderer instanceof T.WebGLRenderer)) return;
      const [w, h] = ratio.split(":").map(Number);
      const cam = shotCamera(shot, w / h);
      const seen = helper.visible;
      helper.visible = false;
      renderer.render(scene, cam);
      const height = Math.round((264 * h) / w);
      if (target.width !== 264 || target.height !== height) {
        target.width = 264;
        target.height = height;
      }
      target
        .getContext("2d")
        ?.drawImage(renderer.domElement, 0, 0, target.width, target.height);
      helper.visible = seen;
      render();
    },
    recordFrame(canvas: HTMLCanvasElement, shot?: CameraPose) {
      if (!(renderer instanceof T.WebGLRenderer))
        throw new Error("视频录制需要启用浏览器图形加速");
      requirePanorama();
      if (renderWidth !== canvas.width || renderHeight !== canvas.height) {
        renderWidth = canvas.width;
        renderHeight = canvas.height;
        renderer.setSize(renderWidth, renderHeight, false);
      }
      const seen = helper.visible;
      helper.visible = false;
      try {
        renderer.render(scene, shotCamera(shot, canvas.width / canvas.height));
      } finally {
        helper.visible = seen;
      }
      canvas
        .getContext("2d")
        ?.drawImage(renderer.domElement, 0, 0, canvas.width, canvas.height);
    },
    async capture(ratio: string, shot?: CameraPose, waitForPanorama = false) {
      if (waitForPanorama) await panoramaPending;
      requirePanorama();
      const [w, h] = ratio.split(":").map(Number),
        targetWidth = w >= h ? 1280 : Math.round((1280 * w) / h),
        targetHeight = Math.round((targetWidth * h) / w);
      const frame = document.createElement("canvas");
      frame.width = targetWidth;
      frame.height = targetHeight;
      const ctx = frame.getContext("2d");
      if (!ctx) throw new Error("无法创建取景图");
      const visible = helper.visible;
      try {
        helper.visible = false;
        renderer.setSize(targetWidth, targetHeight);
        renderer.render(scene, shotCamera(shot, w / h));
        if (renderer.domElement instanceof HTMLCanvasElement)
          ctx.drawImage(renderer.domElement, 0, 0, targetWidth, targetHeight);
        else {
          const svg = renderer.domElement.cloneNode(true) as SVGSVGElement;
          svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
          const url = URL.createObjectURL(
            new Blob([new XMLSerializer().serializeToString(svg)], {
              type: "image/svg+xml",
            }),
          );
          try {
            const img = new Image();
            img.src = url;
            await img.decode();
            ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
          } finally {
            URL.revokeObjectURL(url);
          }
        }
      } finally {
        helper.visible = visible;
        renderWidth = 0;
        resize();
      }
      return new Promise<Blob>((resolve, reject) =>
        frame.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("取景图导出失败"))),
          "image/png",
        ),
      );
    },
    dispose() {
      disposed = true;
      texture?.dispose();
      observer.disconnect();
      host.removeEventListener("pointerdown", down, true);
      host.removeEventListener("pointerup", up);
      gizmo.detach();
      scene.remove(helper);
      gizmo.dispose();
      orbit.dispose();
      disposeObject(scene);
      key.shadow.dispose();
      if (renderer instanceof T.WebGLRenderer) {
        renderer.dispose();
        renderer.forceContextLoss();
      }
      renderer.domElement.remove();
      labelLayer.remove();
    },
  };
}

export function renderThumbnails(
  assets: { id: string; kind: StageObject["kind"]; scale: Vec3; figure?:StageObject["figure"] }[],
) {
  const result = new Map<string, string>();
  let renderer: T.WebGLRenderer;
  try {
    renderer = new T.WebGLRenderer({ antialias: true });
  } catch {
    return result;
  }
  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera(31, 1.32, 0.02, 20);
  scene.background = new T.Color("#0b0b0c");
  const hemi = new T.HemisphereLight(0xffffff, 0x818184, 2);
  const lamp = new T.DirectionalLight(0xffffff, 3);
  lamp.position.set(2, 4, 3);
  scene.add(hemi, lamp);
  const ground=new T.Mesh(new T.PlaneGeometry(30,30),new T.MeshLambertMaterial({color:0x323234}));
  ground.rotation.x=-Math.PI/2;
  scene.add(ground);
  renderer.setSize(176, 132);
  try {
    for (const asset of assets) {
      const { mesh: obj } = geometry({
        id: asset.id,
        kind: asset.kind,
        name: "",figure:asset.figure,
        color: "#c8c9ca",
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: asset.scale,
        pose: "standing",
      });
      obj.scale.fromArray(asset.scale);
      scene.add(obj);
      const bounds = new T.Box3().setFromObject(obj),
        center = bounds.getCenter(new T.Vector3());
      const extent = bounds.getSize(new T.Vector3());
      const distance = 2.3 * Math.max(extent.y, extent.x, extent.z, 0.5);
      cam.position
        .copy(center)
        .add(new T.Vector3(0.32, 0.17, 1).normalize().multiplyScalar(distance));
      cam.lookAt(center);
      renderer.render(scene, cam);
      result.set(asset.id, renderer.domElement.toDataURL("image/png"));
      scene.remove(obj);
      disposeObject(obj);
    }
  } finally {
    ground.geometry.dispose();ground.material.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
  return result;
}
