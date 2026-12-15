import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { SAFE_ID } from "./security";

/** Request validation with Zod. A failure answers 400 `{error}` naming the first bad field. */
export const v = <T extends z.ZodType, Target extends "json" | "param" | "query">(target: Target, schema: T) =>
  zValidator(target, schema, (result, c) => {
    if (!result.success) {
      const i = result.error.issues[0];
      const where = i?.path.length ? `${i.path.join(".")}: ` : "";
      return c.json({ error: `${where}${i?.message ?? "invalid request"}` }, 400);
    }
  });

export const safeId = z.string().regex(SAFE_ID, "must be 1-80 letters, digits, . _ or -");
