import { inspectLegacyProviderMedia, ProviderMediaError } from "@fumiao/media-runtime/provider-output.js";
import { ArtifactValidationError, type ProviderPlugin } from "@fumiao/plugin-sdk/index.js";
import { museDownload } from "./download.js";
export const museArtifacts: ProviderPlugin = {
  ...museDownload,
  manifest: {
    ...museDownload.manifest,
    version: "1.9.0",
    artifactValidation: { version: 2 },
    queue: {
      ...museDownload.manifest.queue!,
      timingVersions: [...museDownload.manifest.queue!.timingVersions, "1.9.0"],
    },
  },
  async validateArtifact(job, bytes, _receipt, signal) {
    try {
      return { metadata: await inspectLegacyProviderMedia(bytes, job.kind, signal) };
    } catch (error) {
      if (error instanceof ArtifactValidationError && error.status === 503)
        throw error;
      throw new ArtifactValidationError(
        error instanceof ProviderMediaError
          ? error.kind === "image-format"
            ? "Muse 返回的图片格式或尺寸无效"
            : error.kind === "video"
              ? "Muse 返回的视频无法验证或方向异常"
              : "Muse 成品保存失败，请检查后重新生成"
          : "Muse 成品保存失败，请检查后重新生成",
      );
    }
  },
};
