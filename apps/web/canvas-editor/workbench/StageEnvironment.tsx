import type { Stage } from "@fumiao/web-compat/canvas-workbench";

const environments = {
  影棚: {
    background: "#171717",
    floor: "#242424",
    light: 3.4,
    fillPower: 2.1,
    rimPower: 1.1,
  },
  白棚: {
    background: "#e6e7e9",
    floor: "#dddddf",
    light: 2.4,
    fillPower: 2.4,
    rimPower: 1,
  },
  日光: {
    background: "#b6d0e2",
    floor: "#939386",
    light: 3,
    fillPower: 2,
    rimPower: 0.5,
  },
} as const;
type Props = { stage: Stage; patch: (change: Partial<Stage>) => void };
function Colour({
  name,
  value,
  change,
}: {
  name: string;
  value: string;
  change: (value: string) => void;
}) {
  return (
    <div className="wb-stage-colour">
      <span>{name}</span>
      <input
        type="color"
        aria-label={name}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
      <input
        key={value}
        aria-label={name + "色值"}
        defaultValue={value.toUpperCase()}
        maxLength={7}
        spellCheck={false}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const hex = e.currentTarget.value.trim().replace(/^#/, "");
          if (/^[0-9a-f]{6}$/i.test(hex)) change("#" + hex.toLowerCase());
          else e.currentTarget.value = value.toUpperCase();
        }}
      />
    </div>
  );
}
export function StageEnvironment({ stage, patch }: Props) {
  const active =
    Object.entries(environments).find(
      ([, p]) =>
        p.background === stage.background &&
        p.floor === (stage.floor ?? "#242424") &&
        p.light === stage.light &&
        p.fillPower === (stage.fillPower ?? 1.6) &&
        p.rimPower === (stage.rimPower ?? 0.8),
    )?.[0] ?? "";
  return (
    <section className="wb-stage-environment" aria-label="场景环境">
      <label className="wb-stage-preset">
        环境预设
        <select
          value={active}
          onChange={(e) =>
            patch(environments[e.target.value as keyof typeof environments])
          }
        >
          <option disabled value="">
            自定义
          </option>
          {Object.keys(environments).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <Colour
        name="背景颜色"
        value={stage.background}
        change={(background) => patch({ background })}
      />
      <Colour
        name="地面颜色"
        value={stage.floor ?? "#242424"}
        change={(floor) => patch({ floor })}
      />
      <label className="wb-stage-switch">
        显示地面
        <input
          type="checkbox"
          checked={stage.showFloor !== false}
          onChange={(e) => patch({ showFloor: e.target.checked })}
        />
      </label>
      <label className="wb-stage-number">
        地面不透明度
        <input
          type="number"
          min={0}
          max={100}
          step={1}
          disabled={stage.showFloor === false}
          value={Math.round((stage.floorOpacity ?? 1) * 100)}
          onChange={(e) => {
            if (e.target.value !== "" && e.target.validity.valid)
              patch({ floorOpacity: e.target.valueAsNumber / 100 });
          }}
        />
        <span>%</span>
      </label>
      <label className="wb-stage-number">
        曝光
        <input
          type="number"
          min=".1"
          max="3"
          step=".01"
          defaultValue={stage.exposure ?? 1.05}
          key={stage.exposure}
          onBlur={(e) => {
            if (e.target.value !== "" && e.target.validity.valid)
              patch({ exposure: e.target.valueAsNumber });
            else e.target.value = String(stage.exposure ?? 1.05);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
      </label>
      <label className="wb-stage-switch">
        显示网格
        <input
          type="checkbox"
          checked={stage.grid}
          onChange={(e) => patch({ grid: e.target.checked })}
        />
      </label>
      <h4>主光</h4>
      <Colour
        name="灯光颜色"
        value={stage.keyColor ?? "#ffffff"}
        change={(keyColor) => patch({ keyColor })}
      />
      <label>
        灯光
        <input
          type="range"
          min="0"
          max="5"
          step=".1"
          value={stage.light}
          onChange={(e) => patch({ light: +e.target.value })}
        />
      </label>
      <label className="wb-stage-switch">
        阴影
        <input
          type="checkbox"
          checked={stage.shadows !== false}
          onChange={(e) => patch({ shadows: e.target.checked })}
        />
      </label>
      <details>
        <summary>补光与轮廓光</summary>
        <Colour
          name="补光颜色"
          value={stage.fillColor ?? "#ffffff"}
          change={(fillColor) => patch({ fillColor })}
        />
        <Colour
          name="轮廓光颜色"
          value={stage.rimColor ?? "#ffffff"}
          change={(rimColor) => patch({ rimColor })}
        />
        {(
          [
            ["keyAngle", "水平角度", -180, 180, 35],
            ["keyHeight", "仰角", 0, 90, 52],
            ["fillPower", "补光强度", 0, 5, 1.6],
            ["rimPower", "轮廓光强度", 0, 5, 0.8],
          ] as const
        ).map(([key, label, min, max, def]) => (
          <label key={key}>
            {label}
            <input
              type="range"
              min={min}
              max={max}
              step=".05"
              value={stage[key] ?? def}
              onChange={(e) => patch({ [key]: +e.target.value })}
            />
          </label>
        ))}
      </details>
    </section>
  );
}
