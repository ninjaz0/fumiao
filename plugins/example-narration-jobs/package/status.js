export default {
  async run(task, values, host) {
    try {
      const job = await host.jobs.get(task.id);
      const states = {
        queued: "排队中", dispatching: "派发中", running: "生成中", finalizing: "正在保存",
        uncertain: "等待确认", completed: "已完成", failed: "失败", cancelled: "已取消",
      };
      return { notice: "旁白任务 #" + job.id + " · " + (states[job.state] || job.state) };
    } catch {
      return { notice: "在当前工作区找不到你通过此插件提交的这条任务" };
    }
  },
};
