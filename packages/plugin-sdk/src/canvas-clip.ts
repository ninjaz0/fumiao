import { z } from "zod";

const fraction = z.number().finite().min(0).max(1);
const editSchema = z
  .object({
    output: z.enum(["video", "audio"]),
    start: z.number().min(0).max(3600).default(0),
    end: z.number().positive().max(3600).optional(),
    speed: z.number().min(0.25).max(4).default(1),
    rotation: z
      .union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])
      .default(0),
    reverse: z.boolean().default(false),
    preserveResolution: z.literal(true).optional(),
    frameRate: z.number().int().min(1).max(60).optional(),
    preserveAudio: z.literal(true).optional(),
    upscale: z.union([z.literal(2), z.literal(3)]).optional(),
    interpolate: z.union([z.literal(30), z.literal(48), z.literal(60)]).optional(),
    audioStem: z.enum(["voice", "background"]).optional(),
    lighting: z
      .object({
        brightness: z.number().finite().min(-0.5).max(0.5),
        contrast: z.number().finite().min(0.5).max(2),
        saturation: z.number().finite().min(0).max(2),
      })
      .strict()
      .optional(),
    sharpness: z.number().finite().min(0).max(1.5).default(0),
    crop: z
      .object({
        x: fraction,
        y: fraction,
        width: fraction.min(0.01),
        height: fraction.min(0.01),
      })
      .strict()
      .optional(),
  })
  .strict();
const nativeAudioSchema = editSchema.extend({
  output: z.literal("audio"),
  preserveAudio: z.literal(true),
  speed: z.number().min(0.1).max(10).default(1),
});
const posterSchema = editSchema.pick({ start: true, end: true }).extend({
  output: z.literal("gif"),
  posterRatio: z.number().finite().positive().optional(),
}).strict();
const frameSchema = z.object({
  output: z.literal("png"),
  time: z.number().finite().min(0).max(3600),
}).strict();
export const clipSchema = z.union([editSchema, nativeAudioSchema, posterSchema, frameSchema]);
export type CanvasClipRequest = z.input<typeof clipSchema>;
export type PosterClip = z.output<typeof posterSchema>;
