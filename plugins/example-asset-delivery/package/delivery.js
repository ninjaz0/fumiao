export default {
  async view(input, host) {
    const blocks = [
      {
        type: "form",
        id: "source",
        presentation: "inline",
        fields: [
          {
            name: "source",
            label: "公开图片地址或 PNG 数据地址",
            type: "text",
            required: true,
          },
        ],
        submit: { action: "save", label: "保存参考图" },
      },
    ];
    const id = await host.data.get("latest");
    if (id) {
      let asset;
      try {
        asset = await host.assets.metadata(id);
      } catch {
        blocks.push({ type: "text", text: "上次保存的素材已不可用。" });
      }
      if (asset) {
        blocks.push(
          {
            type: "media",
            kind: "image",
            asset: asset.id,
            label: "已保存的参考图",
          },
          {
            type: "list",
            empty: "暂无素材",
            rows: [
              {
                id: asset.id,
                title: asset.name || "参考图",
                status:
                  asset.width +
                  " × " +
                  asset.height +
                  " · " +
                  asset.size +
                  " 字节",
                actions: [
                  {
                    action: "share",
                    label: "生成五分钟下载链接",
                    payload: { asset: asset.id },
                  },
                ],
              },
            ],
          },
        );
        const link = await host.data.get("link");
        if (link && link.asset === id)
          blocks.push({
            type: "text",
            text:
              link.expiresAt * 1000 > Date.now() ? link.url : "下载链接已过期",
          });
      }
    }
    return { schema: 2, title: "素材交付", blocks };
  },
  async action(action, payload, input, host) {
    if (action === "save") {
      const source = String(payload.source || "").trim(),
        prefix = "data:image/png;base64,";
      const asset = await host.assets.save({
        kind: "image",
        name: "交付参考图",
        ...(source.startsWith(prefix)
          ? { base64: source.slice(prefix.length) }
          : { url: source }),
      });
      await host.data.put("latest", asset.id);
      await host.data.delete("link");
      return { notice: "参考图已保存到工作区" };
    }
    if (action === "share") {
      const link = await host.assets.signedUrl(payload.asset, {
        ttlSeconds: 300,
      });
      await host.data.put("link", { asset: payload.asset, ...link });
      return { notice: "下载链接已生成，五分钟内有效" };
    }
    throw Error("未知操作");
  },
};
