import { unstable_cache } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { ADMIN_CACHE_TAGS, ADMIN_CACHE_TTL } from "@/lib/admin-cache";
import { getTerraPromotions, getAvailableCollectionGroups } from "@/actions/terra-promotions";
import DiscountHubClient from "./DiscountHubClient";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "จัดการส่วนลด & โปรโมชัน | Admin",
  description: "ศูนย์จัดการส่วนลดหน้าร้าน POS และโปรโมชันคอลเลกชัน/คูปองเว็บ Terra",
};

const PRODUCT_CHUNK_SIZE = 500;

function formatDiscountProduct(p: any) {
  const totalStock = Array.isArray(p.stock)
    ? p.stock.reduce((sum: number, s: any) => sum + (Number(s.qty) || 0), 0)
    : 0;
  const s = p.specs && typeof p.specs === "object" ? p.specs : {};
  const subCategory =
    p.collection_groups?.product_sup ||
    p.collection_groups?.name ||
    s.spec_type ||
    s.type ||
    null;
  const color = p.color || s.color || s.colour || s.color_craft || s.tone || null;
  const material = s.material || null;
  const rawSup = s.brand || s.supplier || s.factory || p.factory_name || null;
  const supplier = rawSup ? String(rawSup).trim() : null;

  const height = Number(p.thickness_cm ?? s.thickness_cm ?? s.height_cm ?? s.H ?? 0) || null;
  const width = Number(p.width_cm ?? s.width_cm ?? s.W ?? 0) || null;
  const length = Number(p.length_cm ?? s.length_cm ?? s.depth_cm ?? s.D ?? 0) || null;

  return {
    id: p.id,
    name: p.name,
    sku: p.sku,
    price: p.price,
    image_url: p.image_url,
    category_id: p.category_id || "prop",
    sub_category: subCategory ? String(subCategory).trim() : null,
    supplier,
    color: color ? String(color).trim() : null,
    material: material ? String(material).trim() : null,
    height_cm: height,
    width_cm: width,
    length_cm: length,
    total_stock: totalStock,
    stock: p.stock || [],
    specs: s,
    collection_groups: p.collection_groups || null,
    product_sup: p.collection_groups?.product_sup || null,
  };
}

function getCachedProductChunk(from: number) {
  const run = unstable_cache(
    async () => {
      const { data: chunk, error } = await supabaseAdmin
        .from("products")
        .select(`
          id, name, sku, price, image_url, category_id,
          color, length_cm, width_cm, thickness_cm, specs, factory_name,
          collection_groups ( id, name, product_sup, tag ),
          stock ( branch_id, qty )
        `)
        .order("sku")
        .range(from, from + PRODUCT_CHUNK_SIZE - 1);

      if (error) {
        console.error(`[DiscountsPage] product chunk ${from} error:`, error);
        return [];
      }
      return (chunk || []).map(formatDiscountProduct);
    },
    ["admin:discounts-products-chunk:v1", String(from)],
    {
      revalidate: ADMIN_CACHE_TTL.MASTER_SECONDS,
      tags: [ADMIN_CACHE_TAGS.INVENTORY_META],
    }
  );
  return run();
}

async function getCachedAllDiscountProducts() {
  let allProducts: any[] = [];
  let from = 0;
  while (true) {
    const chunk = await getCachedProductChunk(from);
    if (!chunk || chunk.length === 0) break;
    allProducts = allProducts.concat(chunk);
    if (chunk.length < PRODUCT_CHUNK_SIZE) break;
    from += PRODUCT_CHUNK_SIZE;
  }
  return allProducts;
}

export default async function DiscountsPage() {
  const supabase = await createClient();

  // ดึงข้อมูลส่วนลด & โปรโมชันแบบสด (Fresh) พร้อมกับดึงข้อมูลสินค้าจาก Vercel Data Cache (1 ปี / auto-clear เมื่อแก้สินค้า)
  const [
    { data: discounts },
    branchesRes,
    terraPromotions,
    collectionGroups,
    formattedProducts,
  ] = await Promise.all([
    supabase
      .from("discounts")
      .select("*, discount_rules(*)")
      .order("created_at", { ascending: false }),
    supabase.from("branches").select("id, branch_name"),
    getTerraPromotions(),
    getAvailableCollectionGroups(),
    getCachedAllDiscountProducts(),
  ]);

  return (
    <main className="min-h-screen bg-slate-50/60 p-4 sm:p-6 lg:p-8">
      <DiscountHubClient
        initialPosDiscounts={discounts || []}
        products={formattedProducts}
        branches={branchesRes.data || []}
        initialTerraPromotions={terraPromotions || []}
        collectionGroups={collectionGroups || []}
      />
    </main>
  );
}