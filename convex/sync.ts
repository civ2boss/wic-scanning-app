import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { normalizeUpc } from "./lib/upc";

// === Mutations ===

export const bulkUpsertProducts = mutation({
  args: {
    products: v.array(
      v.object({
        upc: v.string(),
        categoryDescription: v.string(),
        subCategoryDescription: v.string(),
        brandName: v.string(),
        foodDescription: v.string(),
        packageSize: v.string(),
        uom: v.string(),
      }),
    ),
    syncTimestamp: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const stampedAt = args.syncTimestamp ?? Date.now();
    let processed = 0;
    let inserted = 0;
    let updated = 0;

    for (const product of args.products) {
      const normalizedUpc = normalizeUpc(product.upc);
      if (!normalizedUpc) continue;

      const record = {
        ...product,
        upc: normalizedUpc,
        lastSyncedAt: stampedAt,
      };

      const existing = await ctx.db
        .query("products")
        .withIndex("by_upc", (q) => q.eq("upc", normalizedUpc))
        .first();

      if (existing) {
        await ctx.db.patch(existing._id, record);
        updated++;
      } else {
        await ctx.db.insert("products", record);
        inserted++;
      }
      processed++;
    }

    console.log(
      `bulkUpsertProducts: processed ${processed}, inserted ${inserted}, updated ${updated}`,
    );
    return { processed, inserted, updated };
  },
});

export const purgeStaleProducts = mutation({
  args: {
    syncTimestamp: v.number(),
    cursor: v.optional(v.union(v.string(), v.null())),
    batchSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const batchSize = args.batchSize ?? 250;
    // In Convex index ordering, missing/undefined optional fields sort below all numbers,
    // so lt(syncTimestamp) sweeps both legacy rows without lastSyncedAt and older syncs.
    const staleDocs = await ctx.db
      .query("products")
      .withIndex("by_lastSyncedAt", (q) =>
        q.lt("lastSyncedAt", args.syncTimestamp),
      )
      .take(batchSize);

    for (const doc of staleDocs) {
      await ctx.db.delete(doc._id);
    }

    return {
      deletedCount: staleDocs.length,
      continueCursor: null,
      isDone: staleDocs.length < batchSize,
    };
  },
});

export const updateSyncMetadata = mutation({
  args: {
    totalProducts: v.number(),
    syncTimestamp: v.optional(v.number()),
    sourceUrl: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db.query("syncMetadata").first();
    const lastSyncDate = args.syncTimestamp ?? Date.now();

    if (existing) {
      await ctx.db.patch(existing._id, {
        lastSyncDate,
        totalProducts: args.totalProducts,
        ...(args.sourceUrl ? { sourceUrl: args.sourceUrl } : {}),
      });
    } else {
      await ctx.db.insert("syncMetadata", {
        lastSyncDate,
        totalProducts: args.totalProducts,
        ...(args.sourceUrl ? { sourceUrl: args.sourceUrl } : {}),
      });
    }
  },
});

// === Queries ===

export const getSyncMetadata = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db.query("syncMetadata").first();
  },
});

export const getProductsPaginated = query({
  args: {
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("products")
      .order("asc")
      .paginate(args.paginationOpts);
  },
});

export const getAllProducts = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db.query("products").take(8000);
  },
});
