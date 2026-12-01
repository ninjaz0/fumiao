import { memo, useMemo } from "react";
import { useViewport } from "@xyflow/react";
import { Plus, Tags } from "lucide-react";
import type { CanvasNode } from "./types";
import { boundsOf } from "./selection";

export const SelectionOverlay = memo(function SelectionOverlay({
  nodes,
  children,
  connect,
  tag,
  canConnect,
}: {
  nodes: CanvasNode[];
  children: React.ReactNode;
  connect: () => void;
  tag: () => void;
  canConnect: boolean;
}) {
  const vp = useViewport();
  const bounds = useMemo(() => boundsOf(nodes), [nodes]);
  const x = vp.x + bounds.x * vp.zoom - 14,
    y = vp.y + bounds.y * vp.zoom - 16;
  const w = bounds.width * vp.zoom + 28,
    h = bounds.height * vp.zoom + 30;
  return (
    <div
      className="wb-selection-overlay"
      style={
        {
          "--wb-selection-center": x + w / 2 + "px",
          "--wb-selection-y": y + "px",
        } as React.CSSProperties
      }
    >
      <div
        className="wb-selection-outline"
        style={{ left: x, top: y, width: w, height: h }}
      >
        <button
          type="button"
          className="wb-tag-trigger menu-trigger"
          aria-label="为所选节点添加标签"
          onClick={tag}
        >
          <Tags size={14} />
        </button>
        {canConnect && (
          <button
            type="button"
            className="wb-selection-connect"
            aria-label="从所选节点新建连接"
            onClick={connect}
          >
            <Plus size={16} />
          </button>
        )}
      </div>
      {children}
    </div>
  );
});
