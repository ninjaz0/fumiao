import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  Ban,
  Columns2,
  FileUp,
  FolderOpen,
  MousePointer2,
  RotateCcw,
  Upload,
  X,
} from "lucide-react";
import {
  colorControls,
  colorPresets,
  decodePresetCharts,
  type ColorLook,
  defaultGrade,
  gradePixels,
  parseCube,
  referenceLook,
  sampleColors,
  type ColorGrade,
} from "@fumiao/plugin-sdk/canvas-color-grade";
import "./color-grade.css";
import { loadRaster, png, renderEdits } from "./raster-edit";
import type { WorkAsset } from "./CompositionEditor";
import type { PreparedImage } from "./useImageEditGeneration";

const tabs = ["调色", "滤镜", "AI 追色", "LUT"] as const;
function snapshot(image: HTMLImageElement, limit: number) {
  const cv = renderEdits(image, [], limit);
  return cv.getContext("2d")!.getImageData(0, 0, cv.width, cv.height);
}
function ColorSlider({
  label,
  hint,
  value,
  min,
  change,
}: {
  label: string;
  hint?: string;
  value: number;
  min: number;
  change: (n: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  function commit(text: string) {
    const n = Math.min(100, Math.max(min, Math.round(Number(text) || 0)));
    change(n);
    setDraft(String(n));
  }
  const pct = ((value - min) / (100 - min)) * 100;
  return (
    <div className="wb-grade-slider" title={hint}>
      <span>{label}</span>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={100}
        step={1}
        value={value}
        style={
          {
            "--range-start": Math.min(min < 0 ? 50 : 0, pct) + "%",
            "--range-end": Math.max(min < 0 ? 50 : 0, pct) + "%",
          } as CSSProperties
        }
        onChange={(e) => change(Number(e.target.value))}
      />
      <input
        type="number"
        aria-label={label + "数值"}
        min={min}
        max={100}
        step={1}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = e.target.valueAsNumber;
          if (Number.isInteger(n) && n >= min && n <= 100) change(n);
        }}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
    </div>
  );
}
function FilterPreview({
  pixels,
  filter,
}: {
  pixels: ImageData;
  filter: ColorLook;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    ref.current?.getContext("2d")?.putImageData(
      new ImageData(
        gradePixels(pixels.data, {
          ...defaultGrade,
          preset: 1,
          filter,
          presetStrength: 100,
        }),
        pixels.width,
        pixels.height,
      ),
      0,
      0,
    );
  }, [pixels, filter]);
  return (
    <canvas
      ref={ref}
      width={pixels.width}
      height={pixels.height}
      aria-hidden="true"
    />
  );
}

export type ColorGradeSession = {
  media: string;
  grade: ColorGrade;
  refPreview: string;
  lutName: string;
};
export function ColorGradeEdit({
  media,
  title,
  assets,
  initial,
  remember,
  pickCanvas,
  save,
}: {
  media: string;
  title: string;
  assets: WorkAsset[];
  initial?: ColorGradeSession;
  remember: (value: ColorGradeSession) => void;
  pickCanvas: (select: (media: string) => void) => void;
  save: (v: PreparedImage) => Promise<void>;
}) {
  const previous = initial?.media === media ? initial : undefined;
  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    tabsRef.current
      ?.querySelector<HTMLButtonElement>("button")
      ?.focus({ preventScroll: true });
  }, []);
  const [tab, setTab] = useState<(typeof tabs)[number]>("调色"),
    [image, setImage] = useState<HTMLImageElement | null>(null);
  const [grade, setGrade] = useState<ColorGrade>(
      previous?.grade ?? defaultGrade,
    ),
    [error, setError] = useState("");
  const [refPreview, setRefPreview] = useState(previous?.refPreview ?? ""),
    [lutName, setLutName] = useState(previous?.lutName ?? "");
  const [picker, setPicker] = useState<"import" | "assets" | null>(null),
    [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null),
    imageFile = useRef<HTMLInputElement>(null),
    lutFile = useRef<HTMLInputElement>(null);
  const loadId = useRef(0),
    lock = useRef(false),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    void loadRaster(media)
      .then((im) => {
        if (mounted.current) setImage(im);
      })
      .catch(() => {
        if (mounted.current) setError("无法读取原图");
      });
    return () => {
      mounted.current = false;
      loadId.current++;
    };
  }, [media]);
  const preview = useMemo(() => (image ? snapshot(image, 720) : null), [image]);
  const [looks, setLooks] = useState<ColorLook[]>([]);
  const [thumb, setThumb] = useState<ImageData | null>(null);
  const [compare, setCompare] = useState(false);
  useEffect(() => {
    let active = true;
    const chart = new Image();
    chart.src = "/canvas-grade/presets-v1.png";
    void chart
      .decode()
      .then(() => {
        if (!active) return;
        const data = snapshot(chart, Infinity);
        setLooks(decodePresetCharts(data.data, data.width, data.height));
      })
      .catch(() => {
        if (active) setError("滤镜色卡加载失败，请重新打开图片调色");
      });
    const photo = new Image();
    photo.src = "/canvas-grade/filter-example-v1.webp";
    void photo
      .decode()
      .then(() => {
        if (active) setThumb(snapshot(photo, 160));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  const sourceSample = useMemo(
    () => (image ? snapshot(image, 180) : null),
    [image],
  );
  useEffect(() => {
    if (!preview || !canvas.current) return;
    const raf = requestAnimationFrame(() => {
      const ctx = canvas.current?.getContext("2d");
      if (ctx)
        ctx.putImageData(
          new ImageData(
            compare
              ? new Uint8ClampedArray(preview.data)
              : gradePixels(preview.data, grade),
            preview.width,
            preview.height,
          ),
          0,
          0,
        );
    });
    return () => cancelAnimationFrame(raf);
  }, [preview, grade, compare]);
  const changed =
    Object.values(grade.manual).some(Boolean) ||
    !!(grade.preset && grade.presetStrength) ||
    !!(grade.match && grade.matchStrength) ||
    !!(grade.lut && grade.lutStrength);
  const canReset = changed || !!grade.preset || !!grade.match || !!grade.lut;
  function reset() {
    loadId.current++;
    setLoading(false);
    setGrade(defaultGrade);
    setPicker(null);
    setError("");
    setRefPreview("");
    setLutName("");
  }
  async function importReference(source: string | File) {
    if (!sourceSample) return;
    const id = ++loadId.current;
    setLoading(true);
    setError("");
    setPicker(null);
    let url = "";
    try {
      let reference: HTMLImageElement;
      if (typeof source === "string") reference = await loadRaster(source);
      else {
        url = URL.createObjectURL(source);
        reference = new Image();
        reference.src = url;
        await reference.decode();
      }
      if (id !== loadId.current) return;
      const small = renderEdits(reference, [], 180),
        ctx = small.getContext("2d")!;
      const match = referenceLook(
        sampleColors(sourceSample.data),
        sampleColors(ctx.getImageData(0, 0, small.width, small.height).data),
      );
      setGrade((g) => ({ ...g, match, matchStrength: 100 }));
      setRefPreview(small.toDataURL("image/png"));
    } catch (e) {
      if (id === loadId.current)
        setError((e as Error).message || "无法读取参考图");
    } finally {
      if (url) URL.revokeObjectURL(url);
      if (id === loadId.current) setLoading(false);
    }
  }
  async function importLut(file: File) {
    const id = ++loadId.current;
    setLoading(true);
    setError("");
    try {
      if (!/\.cube$/i.test(file.name) || file.size > 64 * 1024 * 1024)
        throw new Error("请选择 64 MB 以内的 .cube 文件");
      const lut = parseCube(await file.text());
      if (id !== loadId.current) return;
      setGrade((g) => ({ ...g, lut, lutStrength: 100 }));
      setLutName(file.name);
    } catch (e) {
      if (id === loadId.current) setError((e as Error).message);
    } finally {
      if (id === loadId.current) setLoading(false);
    }
  }
  async function apply() {
    if (!image || lock.current || !changed || loading) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const full = renderEdits(image, []),
        ctx = full.getContext("2d", { willReadFrequently: true })!;
      const rows = Math.max(1, Math.floor(400000 / full.width));
      for (let y = 0; y < full.height; y += rows) {
        if (!mounted.current) return;
        const height = Math.min(full.height - y, rows),
          pixels = ctx.getImageData(0, y, full.width, height);
        pixels.data.set(gradePixels(pixels.data, grade));
        ctx.putImageData(pixels, 0, y);
        if (y + rows < full.height)
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      const file = new File([await png(full)], title + " · 图片调色.png", {
        type: "image/png",
      });
      if (mounted.current) {
        await save({ file, width: full.width, height: full.height });
        remember({ media, grade, refPreview, lutName });
      }
    } catch (e) {
      if (mounted.current) setError((e as Error).message);
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  const toggleTab = (name: typeof tab) => {
    setTab(name);
    setPicker(null);
  };
  return (
    <div className="wb-color-editor">
      <figure className="wb-color-preview">
        {preview && (
          <>
            <canvas
              ref={canvas}
              width={preview.width}
              height={preview.height}
              aria-label="调色效果预览"
            />
            <figcaption>效果预览</figcaption>
            {changed && (
              <button
                className="wb-grade-compare"
                aria-label="按住对比原图"
                title="按住对比原图"
                aria-pressed={compare}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setCompare(true);
                }}
                onPointerUp={() => setCompare(false)}
                onLostPointerCapture={() => setCompare(false)}
                onBlur={() => setCompare(false)}
                onKeyDown={(e) => {
                  if (e.key === " " || e.key === "Enter") {
                    e.preventDefault();
                    setCompare(true);
                  }
                }}
                onKeyUp={(e) => {
                  if (e.key === " " || e.key === "Enter") {
                    e.preventDefault();
                    setCompare(false);
                  }
                }}
              >
                <Columns2 size={16} />
              </button>
            )}
          </>
        )}
      </figure>
      <section className="wb-grade-panel">
        <header>
          <div
            className="wb-grade-tabs"
            ref={tabsRef}
            role="tablist"
            aria-label="图片调色工具"
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              const i =
                (tabs.indexOf(tab) +
                  (e.key === "ArrowRight" ? 1 : -1) +
                  tabs.length) %
                tabs.length;
              toggleTab(tabs[i]);
              e.currentTarget
                .querySelectorAll<HTMLButtonElement>("[role=tab]")
                [i]?.focus();
            }}
          >
            {tabs.map((name) => (
              <button
                key={name}
                role="tab"
                aria-selected={tab === name}
                data-edited={
                  {
                    调色: Object.values(grade.manual).some(Boolean),
                    滤镜: !!grade.preset,
                    "AI 追色": !!grade.match,
                    LUT: !!grade.lut,
                  }[name] || undefined
                }
                tabIndex={tab === name ? 0 : -1}
                onClick={() => toggleTab(name)}
              >
                {name}
              </button>
            ))}
          </div>
          {canReset && (
            <button className="wb-grade-reset" disabled={busy} onClick={reset}>
              重置 <RotateCcw size={12} />
            </button>
          )}
        </header>
        <div
          className="wb-grade-content"
          role="tabpanel"
          aria-label={tab}
          aria-busy={loading}
        >
          {tab === "调色" &&
            colorControls.map(([key, label, hint]) => (
              <ColorSlider
                key={key}
                label={label}
                hint={hint}
                value={grade.manual[key]}
                min={-100}
                change={(n) =>
                  setGrade((g) => ({ ...g, manual: { ...g.manual, [key]: n } }))
                }
              />
            ))}
          {tab === "滤镜" && (
            <>
              <div className="wb-grade-presets">
                {colorPresets.map((look, i) => (
                  <div className="wb-grade-preset" key={look}>
                    <button
                      aria-pressed={grade.preset === i}
                      disabled={i > 0 && !looks[i - 1]}
                      onClick={() =>
                        setGrade((g) => ({
                          ...g,
                          preset: i,
                          filter: looks[i - 1],
                          presetStrength:
                            i === g.preset ? g.presetStrength : 80,
                        }))
                      }
                    >
                      <span>
                        {i === 0 ? (
                          <Ban size={17} />
                        ) : (
                          thumb &&
                          looks[i - 1] && (
                            <FilterPreview
                              pixels={thumb}
                              filter={looks[i - 1]}
                            />
                          )
                        )}
                      </span>
                      {look}
                    </button>
                    {i > 0 && grade.preset === i && (
                      <div
                        className="wb-preset-strength"
                        style={
                          {
                            "--strength": grade.presetStrength + "%",
                          } as CSSProperties
                        }
                      >
                        <input
                          type="range"
                          aria-label="强度"
                          title={"强度 " + grade.presetStrength}
                          min={0}
                          max={100}
                          value={grade.presetStrength}
                          onChange={(e) =>
                            setGrade((g) => ({
                              ...g,
                              presetStrength: Number(e.target.value),
                            }))
                          }
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
          {tab === "AI 追色" && (
            <>
              <div
                className={
                  "wb-grade-import" + (refPreview ? " has-reference" : "")
                }
              >
                {refPreview && (
                  <div className="wb-grade-swatch">
                    <img src={refPreview} alt="追色参考图" />
                    <button
                      aria-label="移除参考图"
                      onClick={() => {
                        setGrade((g) => ({ ...g, match: undefined }));
                        setRefPreview("");
                      }}
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}
                <button
                  className="wb-grade-import-button"
                  aria-expanded={!!picker}
                  onClick={() => setPicker((p) => (p ? null : "import"))}
                >
                  <Upload size={15} />
                  {loading ? "正在读取…" : "导入图片"}
                </button>
                {!refPreview && (
                  <small>提取参考图的色彩风格，并应用到当前图片</small>
                )}
                {picker === "import" && (
                  <div className="wb-grade-menu">
                    <button
                      onClick={() => {
                        setPicker(null);
                        pickCanvas((id) => void importReference(id));
                      }}
                    >
                      <MousePointer2 size={15} />
                      从画布选择
                    </button>
                    <button onClick={() => setPicker("assets")}>
                      <FolderOpen size={15} />
                      从资产库添加
                    </button>
                    <button
                      onClick={() => {
                        setPicker(null);
                        imageFile.current?.click();
                      }}
                    >
                      <Upload size={15} />
                      上传图片
                    </button>
                  </div>
                )}
              </div>
              {picker === "assets" && (
                <div className="wb-grade-assets" aria-label="资产库图片">
                  {assets
                    .filter((a) => a.kind === "image")
                    .map((a) => (
                      <button
                        key={a.id}
                        aria-label={a.title}
                        onClick={() => void importReference(a.id)}
                      >
                        <img
                          loading="lazy"
                          src={"/media/" + encodeURIComponent(a.id)}
                          alt=""
                        />
                        <span>{a.title}</span>
                      </button>
                    ))}
                  {!assets.some((a) => a.kind === "image") && (
                    <p>资产库暂无图片</p>
                  )}
                </div>
              )}
              {grade.match && (
                <ColorSlider
                  label="强度"
                  value={grade.matchStrength}
                  min={0}
                  change={(n) => setGrade((g) => ({ ...g, matchStrength: n }))}
                />
              )}
            </>
          )}
          {tab === "LUT" && (
            <>
              <div className="wb-grade-lut">
                <button
                  className="wb-grade-import-button"
                  onClick={() => lutFile.current?.click()}
                >
                  <FileUp size={18} />
                  {lutName || "导入 LUT 文件"}
                </button>
                {lutName ? (
                  <button
                    aria-label="移除 LUT"
                    onClick={() => {
                      setGrade((g) => ({ ...g, lut: undefined }));
                      setLutName("");
                    }}
                  >
                    <X size={15} />
                  </button>
                ) : (
                  <small>支持 .cube 格式文件</small>
                )}
              </div>
              {grade.lut && (
                <ColorSlider
                  label="强度"
                  value={grade.lutStrength}
                  min={0}
                  change={(n) => setGrade((g) => ({ ...g, lutStrength: n }))}
                />
              )}
            </>
          )}
          <input
            ref={imageFile}
            type="file"
            accept="image/*"
            aria-label="上传追色图片"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void importReference(file);
            }}
          />
          <input
            ref={lutFile}
            type="file"
            accept=".cube"
            aria-label="选择 LUT 文件"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void importLut(file);
            }}
          />
        </div>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button
            className="primary"
            disabled={!image || busy || loading || !changed}
            onClick={() => void apply()}
          >
            {busy ? "保存中…" : "确认"}
          </button>
        </footer>
      </section>
    </div>
  );
}
