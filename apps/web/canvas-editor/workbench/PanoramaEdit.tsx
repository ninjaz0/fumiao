import { useEffect, useRef, useState } from "react";
import type { Studio } from "../types";
import { PanoramaView } from "./FrameStudy";
import { loadRaster, png } from "./raster-edit";
import {
  useImageEditGeneration,
  type PreparedImage,
} from "./useImageEditGeneration";

export function PanoramaEdit({
  media,
  title,
  panoramic,
  models,
  studio,
  save,
}: {
  media: string;
  title: string;
  panoramic: boolean;
  models: [string, string][];
  studio: Studio;
  save: (v: PreparedImage) => Promise<void>;
}) {
  const [image, setImage] = useState<HTMLImageElement | null>(null),
    [tab, setTab] = useState<"generate" | "view" | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false);
  useEffect(() => {
    let live = true;
    void loadRaster(media)
      .then((im) => {
        if (live) setImage(im);
      })
      .catch(() => {
        if (live) setError("无法读取图片");
      });
    return () => {
      live = false;
    };
  }, [media]);
  const view =
    tab ??
    (panoramic ||
    (image && Math.abs(image.naturalWidth / image.naturalHeight - 2) < 0.01)
      ? "view"
      : "generate");
  const generation = useImageEditGeneration(
    studio,
    models,
    media,
    2,
    1,
    Boolean(image && view === "generate"),
  );
  async function generate(draft: boolean) {
    if (!image || lock.current || (!draft && !generation.authorization)) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await save({
        width: 2048,
        height: 1024,
        label: "720°全景图",
        panoramic: true,
        model: generation.model || undefined,
        params: generation.params,
        authorization: draft ? undefined : generation.authorization,
        prompt:
          "将参考图中的场景拓展成一张完整的球形等距柱状投影全景图（equirectangular panorama）。水平覆盖 360°，垂直覆盖从天顶至地底的 180°。以原构图为正前方，延展两侧和背后的环境，使左右边缘无缝衔接。保持同一机位、场景比例、材质、时间与光照。满幅输出展开的全景，不添加边框、标注或分格。",
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  return (
    <div className="wb-panorama-editor">
      <div role="group" aria-label="全景操作" className="wb-panorama-mode">
        {(
          [
            ["generate", "生成全景图"],
            ["view", "全景取景"],
          ] as const
        ).map(([id, name]) => (
          <button
            key={id}
            aria-pressed={view === id}
            onClick={() => setTab(id)}
          >
            {name}
          </button>
        ))}
      </div>
      {view === "view" && image ? (
        <PanoramaView
          media={media}
          save={async (frame, label) =>
            save({
              label,
              width: frame.width,
              height: frame.height,
              file: new File(
                [await png(frame)],
                title + " · " + label + ".png",
                { type: "image/png" },
              ),
            })
          }
        />
      ) : (
        view === "generate" && (
          <>
            {image && (
              <div className="wb-pano-source">
                <img src={image.src} alt="全景生成参考图" />
              </div>
            )}
            <div className="wb-pano-options">
              {models.length > 0 && (
                <select
                  aria-label="全景模型"
                  value={generation.model}
                  onChange={(e) => generation.setModel(e.target.value)}
                >
                  {models.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                  <option value="">仅创建节点</option>
                </select>
              )}
              {generation.model && (
                <span aria-live="polite">{generation.cost}</span>
              )}
              <button
                className="primary"
                disabled={
                  !image ||
                  busy ||
                  (!!generation.model && !generation.authorization)
                }
                onClick={() => void generate(!generation.model)}
              >
                {generation.model ? "生成720°全景图" : "创建全景节点"}
              </button>
            </div>
          </>
        )
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
