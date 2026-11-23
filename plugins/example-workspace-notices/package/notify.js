export default {
  async handle(event, host) {
    const job = event.type === "job.completed";
    await host.notify.send({
      key: event.type + "/" + event.id,
      title: job ? "生成任务已完成" : "素材已就绪",
      message: job ? "任务 #" + event.resource.id + " 已完成，可在生成历史中查看。" : "素材 " + event.resource.id + " 已保存到当前工作区的资产库。",
    });
    return true;
  },
};
