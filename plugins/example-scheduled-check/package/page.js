export default {
  async view(input, host) {
    const last = await host.data.get("last");
    return {
      schema: 2,
      title: "定时巡检",
      blocks: [
        {
          type: "list",
          empty: "暂无记录",
          rows: [
            {
              id: "review",
              title: "每分钟巡检",
              status: last || "尚无巡检记录",
              actions: [
                { action: "start", label: "开始巡检" },
                { action: "stop", label: "取消巡检" },
              ],
            },
          ],
        },
      ],
    };
  },
  async action(id, payload, input, host) {
    if (id === "start") {
      await host.schedule.register("review", 60);
      return { notice: "已登记每分钟巡检" };
    }
    await host.schedule.cancel("review");
    return { notice: "已取消巡检" };
  },
};
