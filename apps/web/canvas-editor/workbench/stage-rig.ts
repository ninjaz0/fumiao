import * as T from "three";
import {
  jointNames,
  type StageObject,
  type StageRig,
} from "@fumiao/web-compat/canvas-workbench";

type Joint = (typeof jointNames)[number];
const mixamo: Record<string, Joint> = {
  head: "head",
  leftarm: "leftArm",
  rightarm: "rightArm",
  leftforearm: "leftElbow",
  rightforearm: "rightElbow",
  leftupleg: "leftLeg",
  rightupleg: "rightLeg",
  leftleg: "leftKnee",
  rightleg: "rightKnee",
};
const parent: Partial<Record<Joint, Joint>> = {
  leftElbow: "leftArm",
  rightElbow: "rightArm",
  leftKnee: "leftLeg",
  rightKnee: "rightLeg",
};
export function mappedJoint(bone: T.Object3D): Joint | undefined {
  return mixamo[
    bone.name
      .toLowerCase()
      .replace(/^.*mixamorig\d*[:_]?/, "")
      .replace(/[^a-z]/g, "")
  ];
}
export function boneSlot(bone: T.Bone) {
  for (let b: T.Object3D | null = bone; b; b = b.parent) {
    const joint = mappedJoint(b);
    if (joint) return jointNames.indexOf(joint) + 1;
  }
  return 0;
}
export function encodeBytes(bytes: Uint8Array) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}
export function attachRig(
  shape: T.BufferGeometry,
  material: T.Material,
  rig: StageRig,
) {
  const packed = Uint8Array.from(atob(rig.weights), (c) => c.charCodeAt(0)),
    indices = new Uint16Array(packed.length),
    weights = new Float32Array(packed.length);
  packed.forEach((v, i) => {
    const slot = v >> 4;
    indices[i] = slot <= jointNames.length ? slot : 0;
    weights[i] = (v & 15) / 15;
  });
  shape.setAttribute("skinIndex", new T.Uint16BufferAttribute(indices, 4));
  shape.setAttribute("skinWeight", new T.Float32BufferAttribute(weights, 4));
  const mesh = new T.SkinnedMesh(shape, material),
    root = new T.Bone();
  const bones = jointNames.map((key) => {
    const b = new T.Bone();
    b.name = key;
    return b;
  });
  jointNames.forEach((key, i) => {
    const ancestor = parent[key],
      p = ancestor ? bones[jointNames.indexOf(ancestor)] : root;
    const pivot = rig.pivots[key] ??
      (ancestor && rig.pivots[ancestor]) ?? [0, 0, 0];
    bones[i].position.fromArray(pivot);
    if (ancestor && rig.pivots[ancestor])
      bones[i].position.sub(new T.Vector3(...rig.pivots[ancestor]));
    p.add(bones[i]);
  });
  mesh.add(root);
  mesh.updateMatrixWorld(true);
  mesh.bind(new T.Skeleton([root, ...bones]));
  mesh.normalizeSkinWeights();
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
export function poseRig(mesh: T.SkinnedMesh, item: StageObject) {
  const presets: Partial<Record<Joint, number>> =
    item.pose === "seated"
      ? { leftLeg: -80, rightLeg: -80, leftKnee: 85, rightKnee: 85 }
      : item.pose === "walking"
        ? { leftLeg: -26, rightLeg: 23, leftArm: 19, rightArm: -18 }
        : {};
  jointNames.forEach((key, i) => {
    const angle = T.MathUtils.degToRad(
      (item.joints?.[key] ?? 0) + (presets[key] ?? 0),
    );
    const b = mesh.skeleton.bones[i + 1];
    if (key === "head") b.rotation.y = angle;
    else b.rotation.x = angle;
  });
  mesh.updateMatrixWorld(true);
  mesh.skeleton.update();
}
