import { useEffect, useState } from "react";
import { Box, PersonStanding } from "lucide-react";
import {
  stageItems,
  type StageObject,
  type Vec3,
  type Figure,
} from "@fumiao/web-compat/canvas-workbench";
import { renderThumbnails } from "./stage-renderer";
const bodyTypes: [string, Vec3][] = [
  ["标准", [1, 1, 1]],
  ["少年", [0.85, 0.88, 0.88]],
  ["儿童", [0.66, 0.62, 0.67]],
  ["纤瘦", [0.8, 1, 0.8]],
  ["健壮", [1.24, 1.02, 1.14]],
  ["丰腴", [1.2, 0.98, 1.23]],
];
export const actorPresets = bodyTypes.flatMap(([type, scale]) =>
  ["男性", "女性"].map((gender, index) => ({
    name: gender + " · " + type,
    figure: {frame:index===0?"male":"female",age:type==="儿童"?"child":type==="少年"?"youth":"adult"} as Figure,
    scale: scale.map(
      (v, axis) => v * (index === 0 ? 1 : axis === 1 ? 0.94 : 0.87),
    ) as Vec3,
  })),
);
const key = (kind: string, scale: Vec3) => kind + scale.join(",");
const base: Vec3 = [1, 1, 1];
let images: Map<string, string> | undefined;
export function StageThumb({
  kind,
  scale = base,
}: {
  kind: StageObject["kind"];
  scale?: Vec3;
}) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    if (!images) {
      const all = [
        ...actorPresets.map((a) => ({
          kind: "person" as const,
          scale: a.scale,figure:a.figure,
        })),
        ...(Object.keys(stageItems) as StageObject["kind"][])
          .filter((k) => k !== "model" && k !== "person")
          .map((k) => ({ kind: k, scale: base })),
      ];
      images = renderThumbnails(
        all.map((a) => ({ ...a, id: key(a.kind, a.scale) })),
      );
    }
    setSrc(images.get(key(kind, scale)) ?? "");
  }, [kind, scale]);
  return src ? (
    <img src={src} alt="" />
  ) : kind === "person" ? (
    <PersonStanding />
  ) : (
    <Box />
  );
}
