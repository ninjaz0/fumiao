export default {
  run(node) {
    const text = node.text || node.prompt || "";
    const count = value => Array.from(value.trim()).length;
    return {notice: "节点文案 " + count(text) + " 字，旁白 " + count(node.narration_text) + " 字"};
  },
};
