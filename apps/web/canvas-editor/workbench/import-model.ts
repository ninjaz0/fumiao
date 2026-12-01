import * as T from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  truncateCanvasLabel,
  type StageObject,
  type StageRig,
  type Vec3,
} from "@fumiao/web-compat/canvas-workbench";
import { boneSlot, encodeBytes, mappedJoint } from "./stage-rig";

export async function importStageModel(file: File): Promise<StageObject> {
  if (file.size > 16 * 1024 * 1024) throw new Error("请选择 16 MB 以内的模型");
  const manager = new T.LoadingManager();
  manager.setURLModifier((url) => {
    if (url.startsWith("blob:") || url.startsWith("data:")) return url;
    throw new Error("请选择内嵌资源的 GLB 模型");
  });
  let scene: T.Object3D;
  if (/\.obj$/i.test(file.name))
    scene = new OBJLoader(manager).parse(await file.text());
  else if (/\.fbx$/i.test(file.name))
    scene = new FBXLoader(manager).parse(await file.arrayBuffer(), "");
  else if (/\.glb$/i.test(file.name))
    scene = (
      await new GLTFLoader(manager).parseAsync(await file.arrayBuffer(), "")
    ).scene;
  else throw new Error("支持 FBX、GLB 和 OBJ 模型");
  try {
    scene.updateWorldMatrix(true, true);
    const vertices: number[] = [],
      weights: number[] = [],
      box = new T.Box3();
    const pivots: StageRig["pivots"] = {};
    scene.traverse((object) => {
      if (!(object instanceof T.Mesh)) return;
      const g = object.geometry as T.BufferGeometry,
        positions = g.getAttribute("position"),
        index = g.index;
      if (!positions) return;
      const count = index?.count ?? positions.count;
      if (vertices.length + count * 3 > 90_000)
        throw new Error("模型超过一万个三角面，请使用低面数模型");
      const v = new T.Vector3();
      const skin = object instanceof T.SkinnedMesh ? object : null;
      const slots = skin?.skeleton.bones.map((b) => {
        const key = mappedJoint(b);
        if (key)
          pivots[key] = b.getWorldPosition(new T.Vector3()).toArray() as Vec3;
        return boneSlot(b);
      });
      const joints = g.getAttribute("skinIndex"),
        influences = g.getAttribute("skinWeight");
      for (let i = 0; i < count; i++) {
        const vertex = index ? index.getX(i) : i;
        if (skin) skin.getVertexPosition(vertex, v);
        else v.fromBufferAttribute(positions, vertex);
        v.applyMatrix4(object.matrixWorld);
        for (let channel = 0; channel < 4; channel++) {
          const slot =
            slots && joints
              ? (slots[joints.getComponent(vertex, channel)] ?? 0)
              : 0;
          const weight = influences
            ? Math.round(
                T.MathUtils.clamp(
                  influences.getComponent(vertex, channel),
                  0,
                  1,
                ) * 15,
              )
            : channel === 0
              ? 15
              : 0;
          weights.push(slot * 16 + weight);
        }
        if (![v.x, v.y, v.z].every(Number.isFinite))
          throw new Error("模型坐标无效");
        box.expandByPoint(v);
        vertices.push(v.x, v.y, v.z);
      }
    });
    if (!vertices.length || vertices.length % 9)
      throw new Error("模型中没有可用的三角面");
    const center = box.getCenter(new T.Vector3()),
      size = box.getSize(new T.Vector3()),
      scale = Math.max(size.x, size.y, size.z);
    if (!scale) throw new Error("模型尺寸为空");
    const origin = [center.x, box.min.y, center.z],
      bytes = new Uint8Array(vertices.length * 2),
      view = new DataView(bytes.buffer);
    vertices.forEach((v, i) =>
      view.setInt16(
        i * 2,
        Math.round(((v - origin[i % 3]) / scale) * 16000),
        true,
      ),
    );
    for (const pivot of Object.values(pivots))
      for (let i = 0; i < 3; i++)
        pivot[i] = ((pivot[i] - origin[i]) * 2) / scale;
    return {
      kind: "model",
      id: crypto.randomUUID(),
      name: truncateCanvasLabel(file.name.replace(/\.(glb|fbx|obj)$/i, "")),
      color: "#c1bcb5",
      mesh: encodeBytes(bytes),
      ...(Object.keys(pivots).length && {
        rig: { pivots, weights: encodeBytes(Uint8Array.from(weights)) },
      }),
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      pose: "standing",
    };
  } finally {
    const resources = new Set<T.Material | T.Texture>();
    scene.traverse((o) => {
      if (o instanceof T.Mesh) {
        o.geometry.dispose();
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
          resources.add(m);
          for (const v of Object.values(m))
            if (v instanceof T.Texture) resources.add(v);
        }
      }
    });
    resources.forEach((resource) => resource.dispose());
  }
}
