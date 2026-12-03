import { Box, Download, Terminal } from "lucide-react";

const script = "/studio-integrations/fumiao_studio.py";
export function StudioIntegrations({ workspace }: { workspace: number }) {
  const settings = "/studio?settings=apiTokens&workspace=" + workspace;
  return (
    <section className="creative-group">
      <h2>接入与插件</h2>
      <div className="creative-integrations">
        <details>
          <summary>
            <Terminal size={19} />
            Agent 与 CLI
          </summary>
          <p>
            在 Agent 中连接工作区 MCP，或用 Python 3
            创建画布、上传素材、预检积分和提交节点。
          </p>
          <a href={settings}>配置工作区 Token 与 MCP</a>
          <p>
            设置环境变量 <code>FUMIAO_STUDIO_URL</code> 和{" "}
            <code>FUMIAO_TOKEN</code> 后运行
          </p>
          <pre>python3 fumiao_studio.py --help</pre>
          <a href={script} download>
            <Download size={15} />
            下载 Python CLI
          </a>
        </details>
        <details>
          <summary>
            <Box size={19} />
            Blender 与 Maya 渲染插件
          </summary>
          <p>发送当前帧或整段动画，在 Studio 中标记修改位置并生成新画面。</p>
          <p>
            在 Blender 的插件设置中从磁盘安装脚本，然后打开 3D
            视图的「物体」菜单。在 Maya 中把脚本拖入视口，使用「弗淼
            Studio」菜单。
          </p>
          <p>
            启动软件前设置 <code>FUMIAO_STUDIO_URL</code> 和{" "}
            <code>FUMIAO_TOKEN</code>
            。上传需要工作区的画布读权限和素材写权限，动画编码使用本机 FFmpeg。
          </p>
          <a href={script} download>
            <Download size={15} />
            下载渲染插件
          </a>
        </details>
      </div>
    </section>
  );
}
