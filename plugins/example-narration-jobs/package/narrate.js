export default {
  async run(source, values, host) {
    const result = await host.jobs.submit({
      key: source.requestId,
      kind: "audio",
      draft: { model: "breeze-tts-2", prompt: values.text },
    });
    return { notice: "已提交旁白任务 #" + result.id };
  },
};
