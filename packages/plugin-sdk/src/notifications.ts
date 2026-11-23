import { z } from "zod";

export const notificationInput = z
  .object({
    key: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}$/),
    recipient: z
      .number()
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
    title: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((v) => !v.includes("\0")),
    message: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .refine((v) => !v.includes("\0")),
  })
  .strict();
export type NotificationInput = z.infer<typeof notificationInput>;
export type PluginNotification = {
  id: number;
  plugin: string;
  source: string;
  title: string;
  message: string;
  created: string;
  read: boolean;
};
export type NotificationPage = {
  items: PluginNotification[];
  next: number | null;
};
