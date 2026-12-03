"""Fumiao Studio CLI and Blender / Maya render bridge (Python 3.8+)."""
import argparse
import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import tempfile
import uuid
import webbrowser
from decimal import Decimal, InvalidOperation
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

bl_info = {
    "name": "Fumiao Studio Render Bridge", "author": "Fumiao",
    "version": (1, 0, 0), "blender": (3, 6, 0),
    "location": "3D View > Object", "category": "Render",
}


class DirectRequest(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Studio:
    def __init__(self):
        self.origin = os.environ.get("FUMIAO_STUDIO_URL", "http://localhost:3000").rstrip("/")
        address = urlsplit(self.origin)
        local = address.hostname in ("localhost", "127.0.0.1", "::1") or (address.hostname or "").endswith(".localhost")
        if address.path or address.query or address.fragment or address.username or address.password or not address.hostname or not (
            address.scheme == "https" or (address.scheme == "http" and local)
        ):
            raise ValueError("FUMIAO_STUDIO_URL 须为 Studio 的 HTTPS 地址，本机环境可使用 HTTP")
        self.token = os.environ.get("FUMIAO_TOKEN")
        if not self.token:
            raise ValueError("请在环境变量 FUMIAO_TOKEN 中设置工作区 API Token")
        self.client = build_opener(DirectRequest())

    def request(self, path, data=None, headers=None):
        request_headers = {"Authorization": "Bearer " + self.token, **(headers or {})}
        if isinstance(data, dict):
            request_headers["Content-Type"] = "application/json"
            data = json.dumps(data, ensure_ascii=False).encode()
        request = Request(self.origin + path, data=data, headers=request_headers)
        try:
            with self.client.open(request, timeout=180) as response:
                return json.load(response)
        except HTTPError as error:
            try:
                message = json.load(error).get("detail", "")
            except (TypeError, ValueError):
                message = ""
            raise RuntimeError("Studio HTTP %s %s" % (error.code, str(message)[:400])) from None

    def upload(self, name):
        path = Path(name)
        mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        kind = mime.split("/")[0]
        if kind not in ("image", "video", "audio"):
            raise ValueError("请选择图片、视频或音频")
        if path.stat().st_size > ((16 if kind == "image" else 64) << 20):
            raise ValueError("素材超过 Studio 上传大小限制")
        return self.request("/api/assets" + ("" if kind == "image" else "?kind=" + kind),
                            path.read_bytes(), {"Content-Type": mime, "X-File-Name": quote(path.name, safe="")})

    def open_render(self, name, animated=False):
        state = self.request("/api/state")
        asset = self.upload(name)
        link = self.origin + "/studio?" + urlencode({
            "page": "tools", "tool": "video-edit" if animated else "image-edit",
            "source": asset["id"], "workspace": state["workspace_id"],
        })
        webbrowser.open(link)
        return link

    def run(self, canvas, node, max_credits, uid=None):
        project_path = "/api/canvases/" + quote(canvas, safe="")
        project = self.request(project_path)
        if not project.get("creative_tool"):
            raise ValueError("请选择从 AI 工具创建的画布")
        node_data = next((n for n in project["document"]["nodes"] if n["id"] == node), None)
        if not node_data or node_data["type"] != "image":
            raise ValueError("请选择图片生成节点")
        model = node_data.get("params", {}).get("model")
        if model not in project["tool_models"]["image"]:
            raise ValueError("请在画布保存已启用的官方图片模型")
        # A precheck resolves the graph and its references on the server, just like Studio.
        selection = {"expected_revision": project["revision"], "node_ids": [node], "stages": ["image"]}
        check = self.request(project_path + "/batch-precheck", selection)
        summary = check["summary"]
        price = str(summary["exact_total_credits"])
        limit = Decimal(max_credits)
        if (not limit.is_finite() or limit < 0 or Decimal(price) > limit or check["stale_revision"]
                or summary["runnable"] != 1 or not summary["sufficient"] or summary["budget_blocked"]):
            raise ValueError("报价超过授权或节点暂不可运行：" + json.dumps(check, ensure_ascii=False))
        return self.request(project_path + "/batch-runs", {
            **selection, "uid": uid or str(uuid.uuid4()), "precheck_token": check["precheck_token"],
            "executable_keys": check["executable_keys"], "expected_total_credits": price,
            "price_revision": check["price_revision"],
        })


def encode_frames(directory, fps):
    def frame_number(path):
        # Blender uses view-0001 and view--0001 for positive and negative frames.
        # Maya numbers its playblast frames after a dot, starting at zero.
        suffix = path.stem[5:] if path.stem.startswith("view-") else path.stem
        match = re.search(r"-?\d+$", suffix)
        return int(match.group()) if match else 0

    images = sorted(Path(directory).glob("*.png"), key=frame_number)
    if not images or fps <= 0:
        raise ValueError("渲染没有产生可用画面")
    if len(images) == 1:
        return images[0]
    if not shutil.which("ffmpeg"):
        raise ValueError("导出动画需安装 FFmpeg 并将其加入 PATH")
    for index, file in enumerate(images):
        file.rename(Path(directory) / ("frame-%06d.png" % index))
    output = Path(directory) / "preview.mp4"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-framerate", str(fps), "-i",
                    str(Path(directory) / "frame-%06d.png"), "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2",
                    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(output)], check=True)
    return output


_blender_class = None


def blender_menu(self, context):
    for animation, label in [(False, "发送当前渲染到弗淼"), (True, "发送动画渲染到弗淼")]:
        self.layout.operator("fumiao.send_render", text=label).animation = animation


def register():
    import bpy
    global _blender_class

    class SendRender(bpy.types.Operator):
        bl_idname = "fumiao.send_render"
        bl_label = "发送渲染到弗淼 Studio"
        animation: bpy.props.BoolProperty(default=False)

        def execute(self, context):
            scene = context.scene
            render = scene.render
            previous = (render.filepath, render.image_settings.file_format, render.use_file_extension, scene.frame_current)
            try:
                studio = Studio()
                with tempfile.TemporaryDirectory(prefix="fumiao-render-") as directory:
                    render.image_settings.file_format = "PNG"
                    render.use_file_extension = True
                    render.filepath = str(Path(directory) / ("view-" if self.animation else "view.png"))
                    bpy.ops.render.render(animation=self.animation, write_still=not self.animation)
                    fps = render.fps / render.fps_base / (scene.frame_step if self.animation else 1)
                    path = encode_frames(directory, fps)
                    studio.open_render(path, path.suffix == ".mp4")
                return {"FINISHED"}
            except Exception as error:
                self.report({"ERROR"}, str(error))
                return {"CANCELLED"}
            finally:
                render.filepath, render.image_settings.file_format, render.use_file_extension = previous[:3]
                scene.frame_set(previous[3])

    _blender_class = SendRender
    bpy.utils.register_class(SendRender)
    bpy.types.VIEW3D_MT_object.append(blender_menu)


def unregister():
    import bpy
    bpy.types.VIEW3D_MT_object.remove(blender_menu)
    bpy.utils.unregister_class(_blender_class)


def maya_render(animation=False):
    from maya import cmds
    from maya.api import OpenMaya as om
    studio = Studio()
    with tempfile.TemporaryDirectory(prefix="fumiao-playblast-") as directory:
        start = cmds.playbackOptions(query=True, minTime=True) if animation else cmds.currentTime(query=True)
        end = cmds.playbackOptions(query=True, maxTime=True) if animation else start
        cmds.playblast(filename=str(Path(directory) / "view"), format="image", compression="png",
                       framePadding=6, indexFromZero=True, startTime=start, endTime=end, viewer=False,
                       percent=100, showOrnaments=False, offScreen=True, forceOverwrite=True)
        fps = 1.0 / om.MTime(1, om.MTime.uiUnit()).asUnits(om.MTime.kSeconds)
        path = encode_frames(directory, fps)
        studio.open_render(path, path.suffix == ".mp4")


def onMayaDroppedPythonFile(*args):
    from maya import cmds
    from maya.mel import eval as mel_eval
    name = "fumiaoStudioRenderMenu"
    if cmds.menu(name, exists=True):
        cmds.deleteUI(name)
    menu = cmds.menu(name, label="弗淼 Studio", parent=mel_eval("$tmp = $gMainWindow"))
    cmds.menuItem(parent=menu, label="发送当前视口", command=lambda *_: maya_render())
    cmds.menuItem(parent=menu, label="发送动画预览", command=lambda *_: maya_render(True))


def main():
    parser = argparse.ArgumentParser(description="弗淼 Studio 工作区创作工具")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("canvases", help="列出工作区画布")
    sub.add_parser("upload", help="上传素材").add_argument("file")
    sub.add_parser("open", help="上传渲染并在创作工具中打开").add_argument("file")
    sub.add_parser("draft", help="从 JSON 工具文档创建画布，保留文件内的 uid 供重试").add_argument("file")
    sub.add_parser("runs", help="读取画布任务和成品 ID").add_argument("canvas")
    run = sub.add_parser("run", help="按当前画布预检价提交图片节点")
    run.add_argument("canvas")
    run.add_argument("node")
    run.add_argument("--max-credits", required=True)
    run.add_argument("--uid", help="为重试复用同一请求 UUID")
    args = parser.parse_args()
    studio = Studio()
    if args.command == "canvases":
        result = studio.request("/api/canvases")
    elif args.command == "upload":
        result = studio.upload(args.file)
    elif args.command == "open":
        video = (mimetypes.guess_type(args.file)[0] or "").startswith("video/")
        result = {"url": studio.open_render(args.file, video)}
    elif args.command == "draft":
        body = json.loads(Path(args.file).read_text(encoding="utf-8"))
        if not body.get("tool") or not body.get("uid"):
            raise ValueError("工具 JSON 需要 tool、uid 和 document 字段")
        result = studio.request("/api/canvases", body)
    elif args.command == "runs":
        result = studio.request("/api/canvases/" + quote(args.canvas, safe="") + "/runs")
    else:
        result = studio.run(args.canvas, args.node, args.max_credits, args.uid)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__" and "bpy" not in sys.modules and "maya" not in sys.modules:
    try:
        main()
    except (OSError, ValueError, InvalidOperation, RuntimeError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
