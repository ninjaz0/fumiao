export default {
  async handle(event, host) {
    await host.data.put("last", event.resource.scheduledAt);
    return { key: event.resource.key };
  },
};
