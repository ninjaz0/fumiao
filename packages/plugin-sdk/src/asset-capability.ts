import { z } from "zod";

export const assetPublicId = z.string().regex(/^[a-f0-9]{32}$/);
export const assetLinkOptions = z
  .object({ ttlSeconds: z.number().int().min(1).max(300).default(300) })
  .strict();
const output = z.object({
  kind: z.enum(["image", "audio", "video"]),
  name: z.string().trim().min(1).max(120).optional(),
});
export const assetSaveInput = z.union([
  output.extend({ url: z.string().url().max(2048) }).strict(),
  output
    .extend({
      base64: z
        .string()
        .min(4)
        .max(256 * 1024)
        .regex(/^[A-Za-z0-9+/]+={0,2}$/)
        .refine((s) => s.length % 4 === 0),
    })
    .strict(),
]);
export type AssetSaveInput = z.infer<typeof assetSaveInput>;
export type AssetMetadata = {
  id: string;
  kind: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  seconds: number | null;
  name: string;
};
export type AssetLink = { url: string; expiresAt: number };
