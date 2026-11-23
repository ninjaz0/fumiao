import { z } from "zod";

export const jobSubmissionInput = z
  .object({
    key: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/),
    kind: z.enum(["image", "video", "audio"]),
    draft: z
      .object({
        model: z.string().min(1).max(180),
        prompt: z.string().min(1).max(12000),
        uid: z.never().optional(),
      })
      .catchall(z.unknown()),
  })
  .strict();
export const jobPublicId = z
  .number()
  .int()
  .positive()
  .max(Number.MAX_SAFE_INTEGER);
export type JobSubmissionInput = z.infer<typeof jobSubmissionInput>;
export type PluginJobStatus = {
  id: number;
  kind: JobSubmissionInput["kind"];
  model: string;
  state: string;
};
