const { z } = require("zod");

const MAX_CLEAR_IDS = 100;

/**
 * Body for clearing feed items (notifications or project activity):
 * either `{ ids: [...] }` for selected items or `{ all: true }` for everything.
 */
const clearItemsSchema = z
  .object({
    ids: z
      .array(z.string().trim().min(1, { message: "Item IDs can't be empty." }), {
        error: "ids must be an array of item IDs.",
      })
      .min(1, { message: "Select at least one item to clear." })
      .max(MAX_CLEAR_IDS, { message: `You can clear at most ${MAX_CLEAR_IDS} selected items at once.` })
      .transform((ids) => [...new Set(ids)])
      .optional(),
    all: z.literal(true, { error: "all must be true." }).optional(),
  })
  .refine((body) => Boolean(body.ids) !== Boolean(body.all), {
    message: "Send either ids (selected items) or all: true, not both.",
  });

module.exports = {
  MAX_CLEAR_IDS,
  clearItemsSchema,
};
