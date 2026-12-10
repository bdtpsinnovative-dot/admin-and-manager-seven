"use server"

import { createServerClient } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import { unstable_cache } from 'next/cache'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { ADMIN_CACHE_TAGS, ADMIN_CACHE_TTL } from '@/lib/admin-cache'
import {
  matchesStorefrontCategory,
  productColorValues,
  productMaterialValues,
  productMatchesDimensions,
  getPosColorOptions,
  getPosMaterialOptions,
  getStorefrontCategoryOrder,
  DimensionFilter,
  EMPTY_DIMENSION_FILTER,
  hasActiveDimensions,
  getProductBrand,
  getPosBrandOptions,
  ProductBrandOption
} from '@/lib/propFilterModel'
import {
  ENABLE_SPECIAL_DISCOUNT_TIER_LOCK,
  getMaxSpecialDiscountPercent,
  getMaxSpecialDiscountBaht,
} from '@/lib/specialDiscountTiers'

export interface PosSetBundle {
  id: number;
  name: string;
  categoryName: string;
  imageUrl: string | null;
  items: any[];
  totalOriginalPrice: number;
  totalPrice: number;
  discountAmount: number;
  discountPercent: number;
  promoId?: string;
  promoTitle?: string;
}

// ✨ ระบบ In-Memory Cache เพื่อประหยัด Egress Data และลดการยิง Query ซ้ำซ้อนไปที่ Supabase
interface PosCache {
  timestamp: number;
  discountsSignature: string;
  products: any[];
  branches: any[];
  categories: any[];
  sets: PosSetBundle[];
}

let posCache: PosCache | null = null;
const CACHE_TTL = 10 * 60 * 1000; // แคชไว้ 10 นาที เพื่อประหยัดทรัพยากรเซิร์ฟเวอร์สูงสุด

interface FurnitureCache {
  timestamp: number;
  products: any[];
  subcategories: string[];
  brands: string[];
}
let furnitureCache: FurnitureCache | null = null;
const FURNITURE_CACHE_TTL = 10 * 60 * 1000; // แคชเฟอร์นิเจอร์ไว้ 10 นาที

interface SlabsCache {
  timestamp: number;
  products: any[];
  subcategories: string[];
  brands: string[];
}
let slabsCache: SlabsCache | null = null;
const SLABS_CACHE_TTL = 10 * 60 * 1000; // แคชแผ่นไม้สแลปไว้ 10 นาที

interface PosBranchDiscountInfo {
  price: number;
  discount_label: string;
  discount_id: number;
  discount_name: string | null;
  allow_ontop: boolean;
}

function computeDiscountInfo(originalPrice: number, disc: any): PosBranchDiscountInfo | null {
  if (!disc || disc.active !== true) return null
  const discValue = Number(disc.value) || 0
  if (discValue <= 0) return null

  let finalPrice = originalPrice
  let discountPercentString = ""

  if (disc.discount_type === 'FIXED') {
    finalPrice = Math.max(0, originalPrice - discValue)
    if (originalPrice > 0) discountPercentString = `-${Math.round((discValue / originalPrice) * 100)}%`
  } else if (disc.discount_type === 'PERCENT') {
    finalPrice = Math.max(0, originalPrice - (originalPrice * (discValue / 100)))
    discountPercentString = `-${discValue}%`
  }

  return {
    price: finalPrice,
    discount_label: discountPercentString,
    discount_id: Number(disc.id),
    discount_name: disc.name || null,
    allow_ontop: disc.allow_ontop !== false,
  }
}

function resolveProductDiscountForBranch<T extends Record<string, any>>(product: T, branchId: number): T {
  const originalPrice = Number(product.original_price) || 0
  const branchDisc: PosBranchDiscountInfo | undefined = product.branch_discounts?.[branchId]
  const globalDisc: PosBranchDiscountInfo | null | undefined = product.global_discount
  const applied = branchDisc || globalDisc || null

  if (!applied) {
    return {
      ...product,
      price: originalPrice,
      discount_label: '',
      discount_id: null,
      discount_name: null,
      allow_ontop: true,
    }
  }

  return {
    ...product,
    price: applied.price,
    discount_label: applied.discount_label,
    discount_id: applied.discount_id,
    discount_name: applied.discount_name,
    allow_ontop: applied.allow_ontop,
  }
}

export async function clearPosCache() {
  posCache = null;
  furnitureCache = null;
  slabsCache = null;
}

const getCachedPromotionsState = unstable_cache(
  async (): Promise<{ signature: string; noOntopIds: number[] }> => {
    const [{ data: discounts }, { data: noOntopRules }, { count: rulesCount }, { data: latestRule }] = await Promise.all([
      supabaseAdmin
        .from('discounts')
        .select('id, active, allow_ontop, value, discount_type, name')
        .order('id', { ascending: true }),
      supabaseAdmin
        .from('discount_rules')
        .select('product_id, discounts!inner(active, allow_ontop)')
        .eq('discounts.active', true)
        .eq('discounts.allow_ontop', false),
      supabaseAdmin
        .from('discount_rules')
        .select('*', { count: 'exact', head: true }),
      supabaseAdmin
        .from('discount_rules')
        .select('id')
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ])

    const noOntopIds = Array.from(
      new Set((noOntopRules || []).map((r: any) => Number(r.product_id)).filter(Boolean))
    )

    return {
      signature: JSON.stringify({ discounts: discounts || [], rulesCount: rulesCount || 0, latestRuleId: latestRule?.id || 0 }),
      noOntopIds,
    }
  },
  ['admin:pos-promotions-state:v1'],
  {
    revalidate: ADMIN_CACHE_TTL.MASTER_SECONDS,
    tags: [ADMIN_CACHE_TAGS.PROMOTIONS],
  }
)

export async function getCartAllowOntopMap(productIds: number[]): Promise<Record<number, boolean>> {
  const uniqueIds = Array.from(new Set(productIds.filter(id => Number.isFinite(id) && id > 0)))
  if (uniqueIds.length === 0) return {}

  const { noOntopIds } = await getCachedPromotionsState()
  const noOntopSet = new Set(noOntopIds)
  const map: Record<number, boolean> = {}
  for (const id of uniqueIds) {
    map[id] = !noOntopSet.has(id)
  }
  return map
}

async function ensurePosCache(forceRefresh: boolean = false) {
  const cookieStore = await cookies() 
  const supabase = createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
    cookies: { getAll() { return cookieStore.getAll() } }
  })

  const now = Date.now();
  const { signature: currentSignature } = await getCachedPromotionsState();
  if (!forceRefresh && posCache && (now - posCache.timestamp < CACHE_TTL) && posCache.discountsSignature === currentSignature) {
    return { success: true, fromCache: true }
  }
  if (posCache && posCache.discountsSignature !== currentSignature) {
    furnitureCache = null;
    slabsCache = null;
  }

  const { data: branches, error: branchError } = await supabase
    .from('branches')
    .select('id, branch_name')
    .order('id', { ascending: true })

  const { data: collections, error: colError } = await supabase
    .from('collection_groups')
    .select('product_sup')
    .ilike('tag', '%prop%')

  if (branchError || colError) {
    return { success: false, error: "เกิดข้อผิดพลาดในการโหลดข้อมูลสาขาหรือหมวดหมู่" }
  }

  // ✨ ดึงจำนวนรายการทั้งหมดเพื่อยิงแบบคู่ขนาน (Parallel Fetching) ลดเวลารอจาก 5 วิเหลือ < 1 วิ
  const { count } = await supabase
    .from('products')
    .select('id', { count: 'exact', head: true })
    .eq('category_id', 'prop')

  const totalPropCount = count || 5000
  const chunkSize = 1000
  const numChunks = Math.ceil(totalPropCount / chunkSize)
  const chunkPromises = []

  const { data: globalDiscountRules } = await supabase
    .from('discount_rules')
    .select('branch_id, discounts ( * )')
    .is('product_id', null)

  const globalBranchDiscountsByBranchId: Record<number, any> = {}
  let globalAllBranchDiscount: any = null
  for (const r of globalDiscountRules || []) {
    const disc = Array.isArray(r.discounts) ? r.discounts[0] : r.discounts
    if (!disc || disc.active !== true) continue
    if (r.branch_id !== null && r.branch_id !== undefined) {
      const bId = Number(r.branch_id)
      if (!globalBranchDiscountsByBranchId[bId]) {
        globalBranchDiscountsByBranchId[bId] = disc
      }
    } else if (!globalAllBranchDiscount) {
      globalAllBranchDiscount = disc
    }
  }

  for (let i = 0; i < numChunks; i++) {
    const offset = i * chunkSize
    chunkPromises.push(
      supabase
        .from('products')
        .select(`
          id, name, sku, price, status, image_url, barcode, specs,
          collection_groups ( product_sup, tag, image_url, cover_image_url ),
          stock ( branch_id, qty ),
          discount_rules (
            branch_id,
            discounts ( * )
          )
        `)
        .eq('category_id', 'prop')
        .order('id', { ascending: true })
        .range(offset, offset + chunkSize - 1)
    )
  }

  const chunkResults = await Promise.all(chunkPromises)
  let allProducts: any[] = []
  for (const res of chunkResults) {
    if (res.data && res.data.length > 0) {
      allProducts.push(...res.data)
    }
  }

  const uniqueCategories = Array.from(new Set(collections?.map(c => (c.product_sup || '').trim()).filter(Boolean))).sort()

  const formattedProducts = allProducts
    .filter(p => !p.collection_groups || !p.collection_groups.tag || p.collection_groups.tag.toLowerCase().includes('prop'))
    .map(p => {
      const originalPrice = Number(p.price) || 0
      const branchDiscounts: Record<number, PosBranchDiscountInfo> = {}
      let globalDiscountInfo: PosBranchDiscountInfo | null = null

      for (const r of p.discount_rules || []) {
        const disc = Array.isArray(r.discounts) ? r.discounts[0] : r.discounts
        const info = computeDiscountInfo(originalPrice, disc)
        if (!info) continue

        if (r.branch_id !== null && r.branch_id !== undefined) {
          const bId = Number(r.branch_id)
          if (!branchDiscounts[bId]) {
            branchDiscounts[bId] = info
          }
        } else if (!globalDiscountInfo) {
          globalDiscountInfo = info
        }
      }

      for (const [bIdStr, disc] of Object.entries(globalBranchDiscountsByBranchId)) {
        const bId = Number(bIdStr)
        if (!branchDiscounts[bId]) {
          const info = computeDiscountInfo(originalPrice, disc)
          if (info) branchDiscounts[bId] = info
        }
      }

      if (!globalDiscountInfo && globalAllBranchDiscount) {
        globalDiscountInfo = computeDiscountInfo(originalPrice, globalAllBranchDiscount)
      }

      const finalPrice = globalDiscountInfo ? globalDiscountInfo.price : originalPrice
      const discountPercentString = globalDiscountInfo ? globalDiscountInfo.discount_label : ""
      const appliedDiscountId = globalDiscountInfo ? globalDiscountInfo.discount_id : null
      const appliedDiscountName = globalDiscountInfo ? globalDiscountInfo.discount_name : null
      const allowOntop = globalDiscountInfo ? globalDiscountInfo.allow_ontop : true

      const colGroup = Array.isArray(p.collection_groups) ? p.collection_groups[0] : p.collection_groups
      const resolvedImageUrl = p.image_url || colGroup?.image_url || colGroup?.cover_image_url || null

      const brand = getProductBrand(p)

      return {
        id: p.id,
        name: p.name,
        sku: p.sku || '',
        original_price: originalPrice, 
        price: finalPrice,              
        discount_label: discountPercentString, 
        discount_id: appliedDiscountId,
        discount_name: appliedDiscountName,
        allow_ontop: allowOntop,
        branch_discounts: branchDiscounts,
        global_discount: globalDiscountInfo,
        image_url: resolvedImageUrl,
        barcode: p.barcode,
        product_sup: colGroup ? colGroup.product_sup : null,
        category_id: 'prop',
        brand,
        stocks: p.stock || [],
        specs: p.specs ? {
          brand: p.specs.brand || p.specs.Brand || brand || null,
          material: p.specs.material || null,
          color: p.specs.color || p.specs.colour || p.color || null,
          width_cm: p.specs.width_cm || p.specs.W || null,
          length_cm: p.specs.length_cm || p.specs.D || null,
          thickness_cm: p.specs.thickness_cm || p.specs.H || null,
        } : { brand }
      }
    })

  // ✨ ดึงข้อมูลเซ็ตสินค้าที่ผูกไว้ใน Web Gallery (journal_images)
  const { data: linkedImages } = await supabase
    .from('journal_images')
    .select(`
      id,
      image_url,
      alt_text,
      sort_order,
      journal_categories ( id, title_th, title_en ),
      journal_image_products ( product_id )
    `)
    .order('sort_order', { ascending: true })

  const nowIso = new Date().toISOString()
  const { data: activeSetPromos } = await supabase
    .from('terra_collection_promotions')
    .select('*')
    .eq('is_active', true)
    .eq('trigger_type', 'auto')

  const validSetPromos = (activeSetPromos || []).filter(p => {
    if (p.start_date && p.start_date > nowIso) return false
    if (p.end_date && p.end_date < nowIso) return false
    if (p.usage_limit && p.used_count >= p.usage_limit) return false
    return true
  })

  const productMap = new Map<number, any>()
  formattedProducts.forEach(p => productMap.set(p.id, p))

  const setBundles: PosSetBundle[] = []
  const setsWithProducts = (linkedImages || []).filter(img => img.journal_image_products && img.journal_image_products.length > 0)

  for (const s of setsWithProducts) {
    const pIds: number[] = s.journal_image_products.map((p: any) => Number(p.product_id)).filter((id: number) => !isNaN(id))
    const setProducts = pIds.map(id => productMap.get(id)).filter(Boolean)
    if (setProducts.length === 0) continue

    const jCat: any = Array.isArray(s.journal_categories) ? s.journal_categories[0] : s.journal_categories
    const catName = jCat?.title_th || jCat?.title_en || 'เซ็ตตกแต่ง'
    const imgLabel = s.alt_text || `เซ็ต #${s.id}`
    const setName = `${catName} — ${imgLabel} (${setProducts.length} ชิ้น)`

    const totalOriginalPrice = setProducts.reduce((sum, p) => sum + (Number(p.original_price) || 0), 0)
    let totalPrice = setProducts.reduce((sum, p) => sum + (Number(p.price) || 0), 0)
    let discountPercent = 0
    let discountAmount = 0
    let promoId: string | undefined
    let promoTitle: string | undefined

    const matchedPromo = validSetPromos.find(p => String(p.collection_group_id) === String(s.id))
    if (matchedPromo) {
      discountPercent = Number(matchedPromo.discount_value) || 0
      promoId = matchedPromo.id
      promoTitle = matchedPromo.title

      let promoDiscount = (totalPrice * discountPercent) / 100
      if (matchedPromo.max_discount_amount && promoDiscount > Number(matchedPromo.max_discount_amount)) {
        promoDiscount = Number(matchedPromo.max_discount_amount)
      }
      discountAmount = Math.round(promoDiscount)
      totalPrice = Math.max(0, totalPrice - discountAmount)
    }

    setBundles.push({
      id: s.id,
      name: setName,
      categoryName: catName,
      imageUrl: s.image_url || null,
      items: setProducts,
      totalOriginalPrice,
      totalPrice,
      discountAmount,
      discountPercent,
      promoId,
      promoTitle
    })
  }

  posCache = {
    timestamp: now,
    discountsSignature: currentSignature,
    products: formattedProducts,
    branches: branches || [],
    categories: uniqueCategories,
    sets: setBundles
  }

  return { success: true, fromCache: false }
}

function filterAndSortPosProducts(
  products: any[],
  options: {
    searchQuery?: string;
    selectedCategory?: string;
    storefrontCategory?: string;
    selectedColors?: string[];
    selectedMaterials?: string[];
    selectedBrands?: string[];
    dimensionFilter?: DimensionFilter;
    selectedLocation?: number | 'ALL';
    myBranchId?: number;
  }
) {
  const {
    searchQuery = '',
    selectedCategory = 'ALL',
    storefrontCategory = 'All',
    selectedColors = [],
    selectedMaterials = [],
    selectedBrands = [],
    dimensionFilter = EMPTY_DIMENSION_FILTER,
    selectedLocation = 'ALL',
    myBranchId = 1,
  } = options;

  const query = searchQuery.trim().toLowerCase();
  const queryCompact = query.replace(/[-_\s/×x*]/g, '');

  const filtered = products.filter(p => {
    if (query) {
      const nameStr = String(p.name || '').toLowerCase();
      const skuStr = String(p.sku || '').toLowerCase();
      const barcodeStr = String(p.barcode || '').toLowerCase();
      const supStr = String(p.product_sup || '').toLowerCase();
      const matchDirect =
        nameStr.includes(query) ||
        skuStr.includes(query) ||
        barcodeStr.includes(query) ||
        supStr.includes(query);
      const matchCompact =
        queryCompact.length >= 2 &&
        (skuStr.replace(/[-_\s/×x*]/g, '').includes(queryCompact) ||
          barcodeStr.replace(/[-_\s/×x*]/g, '').includes(queryCompact));
      if (!matchDirect && !matchCompact) return false;
    }

    if (selectedCategory !== 'ALL' && p.product_sup !== selectedCategory) return false;

    if (storefrontCategory !== 'All' && storefrontCategory !== 'ALL') {
      if (!matchesStorefrontCategory(p, storefrontCategory)) return false;
    }

    if (selectedColors.length > 0) {
      const pColors = productColorValues(p);
      const hasColor = selectedColors.some(c => pColors.includes(c));
      if (!hasColor) return false;
    }

    if (selectedMaterials.length > 0) {
      const pMats = productMaterialValues(p);
      const hasMat = selectedMaterials.some(m => pMats.includes(m));
      if (!hasMat) return false;
    }

    if (selectedBrands.length > 0) {
      const pBrand = getProductBrand(p);
      if (!selectedBrands.includes(pBrand)) return false;
    }

    if (hasActiveDimensions(dimensionFilter)) {
      if (!productMatchesDimensions(p, dimensionFilter)) return false;
    }

    if (storefrontCategory === 'PRE_ORDER') {
      const checkStock = selectedLocation !== 'ALL'
        ? (p.stocks?.find((s: any) => s.branch_id === selectedLocation)?.qty || 0)
        : (p.stocks?.reduce((sum: number, s: any) => sum + Number(s.qty), 0) || 0);
      if (Number(checkStock) > 0) return false;
    }

    return true;
  }).map(p => {
    const targetBranch = selectedLocation === 'ALL' ? myBranchId : selectedLocation;
    return resolveProductDiscountForBranch(p, Number(targetBranch));
  });

  filtered.sort((a, b) => {
    const targetBranch = selectedLocation === 'ALL' ? myBranchId : selectedLocation;
    const aLocStock = a.stocks?.find((s: any) => s.branch_id === targetBranch)?.qty || 0;
    const bLocStock = b.stocks?.find((s: any) => s.branch_id === targetBranch)?.qty || 0;
    const aTotalStock = a.stocks?.reduce((sum: number, s: any) => sum + Number(s.qty), 0) || 0;
    const bTotalStock = b.stocks?.reduce((sum: number, s: any) => sum + Number(s.qty), 0) || 0;

    const getStockTier = (locStock: number, totalStock: number) => {
      if (locStock > 0) return 0; // มีสต็อกที่สาขาเรา/สาขาที่เลือก
      if (totalStock > 0) return 1; // สาขาเราไม่มี แต่ดึงสต็อกจากสาขาอื่นที่มีได้
      return 2; // สต็อก 0 ทุกสาขา
    };

    const aTier = getStockTier(Number(aLocStock), Number(aTotalStock));
    const bTier = getStockTier(Number(bLocStock), Number(bTotalStock));
    if (aTier !== bTier) return aTier - bTier;

    const aHasPrice = Number(a.price) > 0 ? 0 : 1;
    const bHasPrice = Number(b.price) > 0 ? 0 : 1;
    if (aHasPrice !== bHasPrice) return aHasPrice - bHasPrice;

    const aCatOrder = getStorefrontCategoryOrder(a.product_sup);
    const bCatOrder = getStorefrontCategoryOrder(b.product_sup);
    if (aCatOrder !== bCatOrder) return aCatOrder - bCatOrder;

    const aHasDiscount = a.discount_label ? 0 : 1;
    const bHasDiscount = b.discount_label ? 0 : 1;
    if (aHasDiscount !== bHasDiscount) return aHasDiscount - bHasDiscount;

    if (aTotalStock !== bTotalStock) {
      return bTotalStock - aTotalStock;
    }

    return a.id - b.id;
  });

  return filtered;
}

export async function getPosProductsPage(params: {
  page?: number;
  pageSize?: number;
  searchQuery?: string;
  selectedCategory?: string;
  storefrontCategory?: string;
  selectedColors?: string[];
  selectedMaterials?: string[];
  selectedBrands?: string[];
  dimensionFilter?: DimensionFilter;
  selectedLocation?: number | 'ALL';
  forceRefresh?: boolean;
}) {
  const cookieStore = await cookies();
  const supabase = createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
    cookies: { getAll() { return cookieStore.getAll(); } }
  });

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Unauthorized" };

  const { data: profile } = await supabase.from('profiles').select('branch_id').eq('user_id', user.id).single();
  const branchId = profile?.branch_id || 1;

  const cacheRes = await ensurePosCache(params.forceRefresh || false);
  if (!cacheRes.success || !posCache) {
    return { success: false, error: cacheRes.error || "เกิดข้อผิดพลาดในการโหลดสินค้า" };
  }

  const filtered = filterAndSortPosProducts(posCache.products, {
    searchQuery: params.searchQuery,
    selectedCategory: params.selectedCategory,
    storefrontCategory: params.storefrontCategory,
    selectedColors: params.selectedColors,
    selectedMaterials: params.selectedMaterials,
    selectedBrands: params.selectedBrands,
    dimensionFilter: params.dimensionFilter,
    selectedLocation: params.selectedLocation,
    myBranchId: branchId,
  });

  const page = Math.max(1, params.page || 1);
  const pageSize = Math.max(1, params.pageSize || 100);
  const startIndex = (page - 1) * pageSize;
  const pagedProducts = filtered.slice(startIndex, startIndex + pageSize);

  return {
    success: true,
    products: pagedProducts,
    totalCount: filtered.length,
    catalogTotalCount: posCache.products.length,
    page,
    pageSize,
    hasMore: (startIndex + pageSize) < filtered.length,
    colorOptions: getPosColorOptions(posCache.products, params.storefrontCategory || 'All'),
    materialOptions: getPosMaterialOptions(posCache.products, params.storefrontCategory || 'All'),
    brandOptions: getPosBrandOptions(posCache.products, params.storefrontCategory || 'All'),
  };
}

export async function getPosData(forceRefresh: boolean = false) {
  const cookieStore = await cookies();
  const supabase = createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
    cookies: { getAll() { return cookieStore.getAll(); } }
  });

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Unauthorized" };

  const { data: profile } = await supabase.from('profiles').select('branch_id').eq('user_id', user.id).single();
  const branchId = profile?.branch_id || 1;

  const cacheRes = await ensurePosCache(forceRefresh);
  if (!cacheRes.success || !posCache) {
    return { success: false, error: cacheRes.error || "เกิดข้อผิดพลาดในการโหลดข้อมูล" };
  }

  // ส่งสินค้า 100 ชิ้นแรกที่จัดลำดับตามสต็อกสาขาของพนักงาน (สาขาเรามีของ -> ดึงสาขาอื่น -> สต็อก 0)
  const filtered = filterAndSortPosProducts(posCache.products, {
    selectedLocation: branchId,
    myBranchId: branchId,
  });

  const initialPageSize = 100;
  const initialProducts = filtered.slice(0, initialPageSize);

  return { 
    success: true, 
    products: initialProducts, 
    totalCount: filtered.length,
    catalogTotalCount: posCache.products.length,
    hasMore: filtered.length > initialPageSize,
    branches: posCache.branches, 
    categories: posCache.categories, 
    sets: posCache.sets || [],
    branchId,
    fromCache: cacheRes.fromCache,
    colorOptions: getPosColorOptions(posCache.products, 'All'),
    materialOptions: getPosMaterialOptions(posCache.products, 'All'),
    brandOptions: getPosBrandOptions(posCache.products, 'All'),
  };
}

// ฟังก์ชันค้นหาและจัดเรียงอัจฉริยะสำหรับแคตตาล็อกเฟอร์นิเจอร์และแผ่นไม้สแลป (ทำงานบน Server Memory Cache เร็วระดับ < 5ms)
function filterAndSortCatalogItems(
  items: any[],
  options: {
    searchQuery?: string;
    selectedSubcategory?: string;
    selectedLocation?: number | 'ALL';
    myBranchId: number;
  }
) {
  const {
    searchQuery = '',
    selectedSubcategory = 'ALL',
    selectedLocation = 'ALL',
    myBranchId = 1,
  } = options;

  const targetBranch = selectedLocation === 'ALL' ? myBranchId : selectedLocation;
  const q = searchQuery.trim().toLowerCase();
  const qCompact = q.replace(/[-_\s/×x*]/g, '');

  const matchesSearch = (p: any) => {
    if (!q) return true;
    const fields = [
      p.name,
      p.sku,
      p.barcode,
      p.product_sup,
      p.brand,
      p.specs?.dimensions,
      p.specs?.size,
      p.specs?.material,
      p.specs?.sku,
      p.specs?.barcode,
      p.specs?.code,
    ]
      .filter(Boolean)
      .map((v) => String(v).toLowerCase());

    if (fields.some((f) => f.includes(q))) return true;
    if (qCompact.length >= 2 && fields.some((f) => f.replace(/[-_\s/×x*]/g, '').includes(qCompact))) {
      return true;
    }
    return false;
  };

  let filtered = items;
  if (selectedSubcategory && selectedSubcategory !== 'ALL') {
    filtered = items.filter(
      (p) => p.product_sup === selectedSubcategory || p.specs?.material === selectedSubcategory
    );
  }

  if (q) {
    let searched = filtered.filter(matchesSearch);
    // หากเลือกหมวดย่อย/เนื้อไม้ค้างไว้ แล้วค้นหา SKU หรือ Barcode ที่อยู่อีกหมวดไม่เจอ ให้ค้นหาจากทั้งแคตตาล็อกให้อัตโนมัติ
    if (searched.length === 0 && selectedSubcategory !== 'ALL') {
      searched = items.filter(matchesSearch);
    }
    filtered = searched;
  }

  return [...filtered].sort((a, b) => {
    if (q) {
      const getSearchRank = (item: any) => {
        const sku = String(item.sku || '').toLowerCase();
        const bc = String(item.barcode || '').toLowerCase();
        const skuCompact = sku.replace(/[-_\s/×x*]/g, '');
        const bcCompact = bc.replace(/[-_\s/×x*]/g, '');

        if (sku === q || bc === q || (qCompact.length >= 2 && (skuCompact === qCompact || bcCompact === qCompact))) {
          return 0; // ตรงกับ SKU หรือ Barcode เป๊ะๆ
        }
        if (sku.startsWith(q) || bc.startsWith(q) || (qCompact.length >= 2 && (skuCompact.startsWith(qCompact) || bcCompact.startsWith(qCompact)))) {
          return 1; // ขึ้นต้นด้วย SKU หรือ Barcode
        }
        if (sku.includes(q) || bc.includes(q) || (qCompact.length >= 2 && (skuCompact.includes(qCompact) || bcCompact.includes(qCompact)))) {
          return 2; // มีคำค้นอยู่ใน SKU หรือ Barcode
        }
        return 3;
      };
      const aRank = getSearchRank(a);
      const bRank = getSearchRank(b);
      if (aRank !== bRank) return aRank - bRank;
    }

    const aLocStock = Number(a.stocks?.find((s: any) => s.branch_id === targetBranch)?.qty || 0);
    const bLocStock = Number(b.stocks?.find((s: any) => s.branch_id === targetBranch)?.qty || 0);
    const aTotalStock = a.stocks?.reduce((sum: number, s: any) => sum + Number(s.qty || 0), 0) || 0;
    const bTotalStock = b.stocks?.reduce((sum: number, s: any) => sum + Number(s.qty || 0), 0) || 0;

    const getTier = (loc: number, total: number) => {
      if (loc > 0) return 0; // มีสต็อกที่สาขาเรา
      if (total > 0) return 1; // สาขาเราไม่มี แต่ดึงสต็อกจากสาขาอื่นที่มีของได้
      return 2; // สต็อก 0 ทุกสาขา
    };

    const aTier = getTier(aLocStock, aTotalStock);
    const bTier = getTier(bLocStock, bTotalStock);
    if (aTier !== bTier) return aTier - bTier;

    const aHasPrice = Number(a.price) > 0 ? 0 : 1;
    const bHasPrice = Number(b.price) > 0 ? 0 : 1;
    if (aHasPrice !== bHasPrice) return aHasPrice - bHasPrice;

    if (aTotalStock !== bTotalStock) return bTotalStock - aTotalStock;

    return String(a.name || '').localeCompare(String(b.name || ''));
  });
}

export async function getFurnitureProducts(
  optionsOrForceRefresh:
    | boolean
    | {
        page?: number;
        pageSize?: number;
        searchQuery?: string;
        selectedCategory?: string;
        selectedLocation?: number | 'ALL';
        forceRefresh?: boolean;
        onlyFurniture?: boolean;
      } = false
) {
  const isOptionsObj = typeof optionsOrForceRefresh === 'object' && optionsOrForceRefresh !== null;
  const forceRefresh = isOptionsObj ? Boolean(optionsOrForceRefresh.forceRefresh) : Boolean(optionsOrForceRefresh);

  const cookieStore = await cookies();
  const supabase = createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
    cookies: { getAll() { return cookieStore.getAll(); } }
  });

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Unauthorized" };

  const { data: profile } = await supabase.from('profiles').select('branch_id').eq('user_id', user.id).single();
  const myBranchId = profile?.branch_id || 1;

  const now = Date.now();
  if (forceRefresh || !furnitureCache || (now - furnitureCache.timestamp >= FURNITURE_CACHE_TTL)) {
    // ดึง 2 ช่วง (0..999 และ 1000..1999) แบบคู่ขนานโดยไม่ต้องเสียรอบยิง COUNT ก่อน
    const selectCols = `
      id, name, sku, price, status, image_url, barcode, specs, category_id, length_cm, width_cm, thickness_cm,
      collection_groups ( product_sup, tag, image_url, cover_image_url ),
      stock ( branch_id, qty )
    `;
    const [res0, res1] = await Promise.all([
      supabase.from('products').select(selectCols).in('category_id', ['furniture', 'SLABS']).order('id', { ascending: true }).range(0, 999),
      supabase.from('products').select(selectCols).in('category_id', ['furniture', 'SLABS']).order('id', { ascending: true }).range(1000, 1999),
    ]);

    if (res0.error) {
      return { success: false, error: "เกิดข้อผิดพลาดในการโหลดข้อมูลเฟอร์นิเจอร์: " + res0.error.message };
    }

    const furnitureData: any[] = [...(res0.data || []), ...(res1.data || [])];
    if (res1.data && res1.data.length === 1000) {
      const res2 = await supabase.from('products').select(selectCols).in('category_id', ['furniture', 'SLABS']).order('id', { ascending: true }).range(2000, 2999);
      if (res2.data && res2.data.length > 0) furnitureData.push(...res2.data);
    }

    const subcatSet = new Set<string>();
    const brandSet = new Set<string>();

    const formattedFurniture = furnitureData.map((p) => {
      const rawCol = Array.isArray(p.collection_groups) ? p.collection_groups[0] : p.collection_groups;
      const isSlab = p.category_id === 'SLABS' || (p.sku && (p.sku.startsWith('ZLB-') || p.sku.startsWith('WOODSLABS') || p.sku.startsWith('LEG-')));
      const rawSpecs = (p.specs && typeof p.specs === 'object') ? p.specs : {};
      const resolvedDimensions =
        rawSpecs.dimensions ||
        rawSpecs.size ||
        rawSpecs.size_raw ||
        ((p.length_cm || rawSpecs.length_cm) && (p.width_cm || rawSpecs.width_cm)
          ? `${p.length_cm || rawSpecs.length_cm}-${p.width_cm || rawSpecs.width_cm}${
              p.thickness_cm || rawSpecs.thickness_cm ? `-${p.thickness_cm || rawSpecs.thickness_cm}` : ''
            } MM`
          : undefined);

      let resolvedImage: string | null = null;
      if (p.image_url && typeof p.image_url === 'string' && p.image_url.trim() !== '') {
        resolvedImage = p.image_url;
      } else if (Array.isArray(rawSpecs.images) && rawSpecs.images.length > 0 && rawSpecs.images[0]?.path) {
        resolvedImage = rawSpecs.images[0].path;
      } else if (rawCol?.image_url) {
        resolvedImage = rawCol.image_url;
      } else if (rawCol?.cover_image_url) {
        resolvedImage = rawCol.cover_image_url;
      }

      let subcat = rawCol?.product_sup;
      if (!subcat) {
        subcat = isSlab ? (rawSpecs.material || 'แผ่นไม้ / Wood Slabs') : 'เฟอร์นิเจอร์ทั่วไป';
      }
      subcatSet.add(subcat);

      const brand = getProductBrand(p);
      if (brand && brand !== 'ทั่วไป') {
        brandSet.add(brand);
      }

      return {
        id: p.id,
        name: p.name,
        sku: p.sku || '',
        original_price: Number(p.price) || 0,
        price: Number(p.price) || 0,
        discount_label: '',
        image_url: resolvedImage,
        barcode: p.barcode || null,
        product_sup: subcat,
        category_id: p.category_id || (isSlab ? 'SLABS' : 'furniture'),
        isFurniture: p.category_id === 'furniture' || (!isSlab && p.sku?.startsWith('EMBER-')),
        isSlab,
        stocks: Array.isArray(p.stock) ? p.stock : [],
        specs: {
          dimensions: resolvedDimensions || null,
          size: rawSpecs.size || resolvedDimensions || null,
          material: rawSpecs.material || null,
          color: rawSpecs.color || rawSpecs.colour || null,
          brand: rawSpecs.brand || rawSpecs.Brand || null,
          width_cm: p.width_cm || rawSpecs.width_cm || null,
          length_cm: p.length_cm || rawSpecs.length_cm || null,
          thickness_cm: p.thickness_cm || rawSpecs.thickness_cm || null,
          sku: rawSpecs.sku || null,
          barcode: rawSpecs.barcode || null,
          code: rawSpecs.code || null,
        },
        brand: brand || (isSlab ? 'ZENSLABS' : 'Ember & Ash'),
      };
    });

    if (formattedFurniture.some((p) => p.isFurniture || p.sku?.startsWith('EMBER-'))) {
      brandSet.add('Ember & Ash');
    }
    if (formattedFurniture.some((p) => p.isSlab || p.sku?.startsWith('ZLB-') || p.sku?.startsWith('LEG-'))) {
      brandSet.add('ZENSLABS');
    }

    furnitureCache = {
      timestamp: now,
      products: formattedFurniture,
      subcategories: Array.from(subcatSet).sort(),
      brands: Array.from(brandSet).sort(),
    };
  }

  let basePool = furnitureCache.products;
  let subcats = furnitureCache.subcategories;

  if (isOptionsObj && optionsOrForceRefresh.onlyFurniture) {
    const onlyFurn = basePool.filter((p: any) => !p.isSlab && p.category_id !== 'SLABS');
    if (onlyFurn.length > 0) {
      basePool = onlyFurn;
      subcats = Array.from(new Set(onlyFurn.map((p: any) => p.product_sup).filter(Boolean))).sort() as string[];
    }
  }

  const filtered = filterAndSortCatalogItems(basePool, {
    searchQuery: isOptionsObj ? optionsOrForceRefresh.searchQuery : '',
    selectedSubcategory: isOptionsObj ? optionsOrForceRefresh.selectedCategory : 'ALL',
    selectedLocation: isOptionsObj ? optionsOrForceRefresh.selectedLocation : myBranchId,
    myBranchId,
  });

  if (isOptionsObj && (optionsOrForceRefresh.page !== undefined || optionsOrForceRefresh.pageSize !== undefined)) {
    const page = Math.max(1, optionsOrForceRefresh.page || 1);
    const pageSize = Math.max(1, optionsOrForceRefresh.pageSize || 100);
    const startIndex = (page - 1) * pageSize;
    const pagedProducts = filtered.slice(startIndex, startIndex + pageSize);

    return {
      success: true,
      products: pagedProducts,
      totalCount: filtered.length,
      catalogTotalCount: basePool.length,
      page,
      pageSize,
      hasMore: startIndex + pageSize < filtered.length,
      subcategories: subcats,
      brands: furnitureCache.brands,
    };
  }

  return {
    success: true,
    products: filtered,
    totalCount: filtered.length,
    catalogTotalCount: basePool.length,
    hasMore: false,
    subcategories: subcats,
    brands: furnitureCache.brands,
  };
}

export async function getSlabsProducts(
  optionsOrForceRefresh:
    | boolean
    | {
        page?: number;
        pageSize?: number;
        searchQuery?: string;
        selectedWoodMaterial?: string;
        selectedLocation?: number | 'ALL';
        forceRefresh?: boolean;
      } = false
) {
  const isOptionsObj = typeof optionsOrForceRefresh === 'object' && optionsOrForceRefresh !== null;
  const forceRefresh = isOptionsObj ? Boolean(optionsOrForceRefresh.forceRefresh) : Boolean(optionsOrForceRefresh);

  const cookieStore = await cookies();
  const supabase = createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
    cookies: { getAll() { return cookieStore.getAll(); } }
  });

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Unauthorized" };

  const { data: profile } = await supabase.from('profiles').select('branch_id').eq('user_id', user.id).single();
  const myBranchId = profile?.branch_id || 1;

  const now = Date.now();
  if (forceRefresh || !slabsCache || (now - slabsCache.timestamp >= SLABS_CACHE_TTL)) {
    const slabOrFilter = "category_id.eq.SLABS,sku.ilike.ZLB%,sku.ilike.WOODSLABS%,sku.ilike.LEG-%";
    const selectCols = `
      id, name, sku, price, status, image_url, barcode, specs, category_id, length_cm, width_cm, thickness_cm,
      collection_groups ( product_sup, tag, image_url, cover_image_url ),
      stock ( branch_id, qty )
    `;

    // ยิงดึง 2 ช่วง (0..999 และ 1000..1999) พร้อมกันโดยไม่ต้องเสียรอบยิง COUNT ก่อน
    const [res0, res1] = await Promise.all([
      supabase.from('products').select(selectCols).or(slabOrFilter).order('id', { ascending: true }).range(0, 999),
      supabase.from('products').select(selectCols).or(slabOrFilter).order('id', { ascending: true }).range(1000, 1999),
    ]);

    if (res0.error) {
      return { success: false, error: "เกิดข้อผิดพลาดในการโหลดข้อมูลแผ่นไม้ ZENSLABS: " + res0.error.message };
    }

    const rawRows: any[] = [...(res0.data || []), ...(res1.data || [])];
    if (res1.data && res1.data.length === 1000) {
      const res2 = await supabase.from('products').select(selectCols).or(slabOrFilter).order('id', { ascending: true }).range(2000, 2999);
      if (res2.data && res2.data.length > 0) rawRows.push(...res2.data);
    }

    const seenIds = new Set<number>();
    const slabsData: any[] = [];
    for (const row of rawRows) {
      if (!seenIds.has(row.id)) {
        seenIds.add(row.id);
        slabsData.push(row);
      }
    }

    const subcatSet = new Set<string>();

    const formattedSlabs = slabsData.map((p) => {
      const rawCol = Array.isArray(p.collection_groups) ? p.collection_groups[0] : p.collection_groups;
      const rawSpecs = (p.specs && typeof p.specs === 'object') ? p.specs : {};

      const resolvedDimensions =
        rawSpecs.dimensions ||
        rawSpecs.size ||
        rawSpecs.size_raw ||
        ((p.length_cm || rawSpecs.length_cm) && (p.width_cm || rawSpecs.width_cm)
          ? `${p.length_cm || rawSpecs.length_cm}-${p.width_cm || rawSpecs.width_cm}${
              p.thickness_cm || rawSpecs.thickness_cm ? `-${p.thickness_cm || rawSpecs.thickness_cm}` : ''
            } MM`
          : undefined);

      let resolvedImage: string | null = null;
      if (p.image_url && typeof p.image_url === 'string' && p.image_url.trim() !== '') {
        resolvedImage = p.image_url;
      } else if (Array.isArray(rawSpecs.images) && rawSpecs.images.length > 0 && rawSpecs.images[0]?.path) {
        resolvedImage = rawSpecs.images[0].path;
      } else if (rawCol?.image_url) {
        resolvedImage = rawCol.image_url;
      } else if (rawCol?.cover_image_url) {
        resolvedImage = rawCol.cover_image_url;
      }

      let materialCategory = rawSpecs.material || rawCol?.product_sup;
      const lowerName = (p.name || '').toLowerCase();
      const skuLower = (p.sku || '').toLowerCase();
      if (!materialCategory) {
        if (lowerName.includes('walnut')) materialCategory = 'North American Black Walnut';
        else if (lowerName.includes('oak')) materialCategory = 'French White Oak';
        else if (lowerName.includes('maple')) materialCategory = 'European Maple Wood';
        else if (lowerName.includes('olive')) materialCategory = 'Italian Olive Wood';
        else if (lowerName.includes('teak')) materialCategory = 'Burmese Teak';
        else if (lowerName.includes('afromosia')) materialCategory = 'Afromosia';
        else if (lowerName.includes('leg') || lowerName.includes('stand') || skuLower.startsWith('leg')) materialCategory = 'ขาโต๊ะ / ขาตั้ง (Leg & Stand)';
        else materialCategory = 'แผ่นไม้ / Wood Slabs';
      } else if (skuLower.startsWith('leg') || lowerName.includes('leg') || lowerName.includes('ขาโต๊ะ') || lowerName.includes('stand')) {
        materialCategory = 'ขาโต๊ะ / ขาตั้ง (Leg & Stand)';
      }
      subcatSet.add(materialCategory);

      return {
        id: p.id,
        name: p.name,
        sku: p.sku || '',
        original_price: Number(p.price) || 0,
        price: Number(p.price) || 0,
        discount_label: '',
        image_url: resolvedImage,
        barcode: p.barcode || null,
        product_sup: materialCategory,
        category_id: 'SLABS',
        isFurniture: false,
        isSlab: true,
        stocks: Array.isArray(p.stock) ? p.stock : [],
        specs: {
          dimensions: resolvedDimensions || null,
          size: rawSpecs.size || resolvedDimensions || null,
          material: rawSpecs.material || materialCategory || null,
          width_cm: p.width_cm || rawSpecs.width_cm || null,
          length_cm: p.length_cm || rawSpecs.length_cm || null,
          thickness_cm: p.thickness_cm || rawSpecs.thickness_cm || null,
          sku: rawSpecs.sku || null,
          barcode: rawSpecs.barcode || null,
          code: rawSpecs.code || null,
        },
        brand: 'ZENSLABS',
      };
    });

    slabsCache = {
      timestamp: now,
      products: formattedSlabs,
      subcategories: Array.from(subcatSet).sort(),
      brands: ['ZENSLABS'],
    };
  }

  const filtered = filterAndSortCatalogItems(slabsCache.products, {
    searchQuery: isOptionsObj ? optionsOrForceRefresh.searchQuery : '',
    selectedSubcategory: isOptionsObj ? optionsOrForceRefresh.selectedWoodMaterial : 'ALL',
    selectedLocation: isOptionsObj ? optionsOrForceRefresh.selectedLocation : myBranchId,
    myBranchId,
  });

  if (isOptionsObj && (optionsOrForceRefresh.page !== undefined || optionsOrForceRefresh.pageSize !== undefined)) {
    const page = Math.max(1, optionsOrForceRefresh.page || 1);
    const pageSize = Math.max(1, optionsOrForceRefresh.pageSize || 100);
    const startIndex = (page - 1) * pageSize;
    const pagedProducts = filtered.slice(startIndex, startIndex + pageSize);

    return {
      success: true,
      products: pagedProducts,
      totalCount: filtered.length,
      catalogTotalCount: slabsCache.products.length,
      page,
      pageSize,
      hasMore: startIndex + pageSize < filtered.length,
      subcategories: slabsCache.subcategories,
      brands: slabsCache.brands,
    };
  }

  return {
    success: true,
    products: filtered,
    totalCount: filtered.length,
    catalogTotalCount: slabsCache.products.length,
    hasMore: false,
    subcategories: slabsCache.subcategories,
    brands: slabsCache.brands,
  };
}

export async function createOrGetCustomProduct(payload: {
  name: string;
  price: number;
  sku?: string;
  categoryLabel?: string;
  unit?: string;
  note?: string;
  branchId?: number;
}) {
  const cookieStore = await cookies()
  const supabase = createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
    cookies: { getAll() { return cookieStore.getAll() } }
  })

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: "Unauthorized" }

  const cleanName = payload.name.trim()
  if (!cleanName) return { success: false, error: "กรุณาระบุชื่อสินค้า" }
  const cleanPrice = Math.max(0, Number(payload.price) || 0)
  const cleanSku = payload.sku?.trim() || `EXT-${Date.now().toString().slice(-6)}`
  const branchId = payload.branchId || 1

  // 1. ตรวจสอบว่ามี SKU นี้อยู่แล้วหรือไม่
  const { data: existing } = await supabase
    .from('products')
    .select('id, name, sku, price, image_url, barcode, specs, category_id')
    .eq('sku', cleanSku)
    .limit(1)

  let product: any = null
  if (existing && existing.length > 0) {
    product = existing[0]
  } else {
    // 2. สร้างสินค้าใหม่ลงในตาราง products
    const { data: created, error: insertError } = await supabase
      .from('products')
      .insert({
        name: cleanName,
        sku: cleanSku,
        price: cleanPrice,
        unit: payload.unit || 'ชิ้น',
        category_id: payload.categoryLabel?.includes('Prop') ? 'prop' : 'furniture',
        status: 'active',
        specs: {
          is_custom: true,
          note: payload.note || '',
          category_label: payload.categoryLabel || 'เฟอร์นิเจอร์'
        }
      })
      .select('id, name, sku, price, image_url, barcode, specs, category_id')
      .single()

    if (insertError) {
      return { success: false, error: "ไม่สามารถสร้างสินค้านอกระบบได้: " + insertError.message }
    }
    product = created
  }

  // 3. ใส่สต็อกเริ่มต้นสำหรับสาขา เพื่อให้ระบบไม่ติดขัด
  try {
    await supabase.from('stock').upsert({
      product_id: product.id,
      branch_id: branchId,
      qty: 999
    }, { onConflict: 'product_id,branch_id' })
  } catch {}

  const formattedProduct = {
    id: product.id,
    name: product.name,
    sku: product.sku,
    original_price: Number(product.price) || cleanPrice,
    price: Number(product.price) || cleanPrice,
    discount_label: '',
    image_url: product.image_url || null,
    barcode: product.barcode || null,
    product_sup: payload.categoryLabel || 'สินค้านอกรายการ',
    category_id: payload.categoryLabel?.includes('Prop') ? 'prop' : 'furniture',
    isExternal: true,
    isFurniture: !payload.categoryLabel?.includes('Prop'),
    stocks: [{ branch_id: branchId, qty: 999 }],
    specs: product.specs || {}
  }

  return { success: true, product: formattedProduct }
}

export async function validatePosCoupon(code: string, currentSubtotal: number, eligibleSubtotal?: number) {
  if (!code || !code.trim()) {
    return { success: false, error: "กรุณากรอกรหัสคูปอง" }
  }
  const cleanCode = code.trim().toUpperCase()
  const cookieStore = await cookies()
  const supabase = createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
    cookies: { getAll() { return cookieStore.getAll() } }
  })
  const now = new Date().toISOString()

  // 1. ตรวจสอบจาก terra_collection_promotions (Global Coupon Code)
  const { data: terraCoupons } = await supabase
    .from('terra_collection_promotions')
    .select('*')
    .ilike('coupon_code', cleanCode)
    .eq('is_active', true)

  if (terraCoupons && terraCoupons.length > 0) {
    const promo = terraCoupons[0]
    if (promo.start_date && promo.start_date > now) {
      return { success: false, error: "คูปองนี้ยังไม่เริ่มใช้งาน" }
    }
    if (promo.end_date && promo.end_date < now) {
      return { success: false, error: "คูปองนี้หมดอายุแล้ว" }
    }
    if (promo.usage_limit && promo.used_count >= promo.usage_limit) {
      return { success: false, error: "คูปองนี้ถูกใช้งานครบจำนวนสิทธิ์แล้ว" }
    }
    let isTopUp = true;
    let isTiered = false;
    let tiers: any[] = [];
    let attribution: {
      leadSales: string;
      partnerCompany: string;
      partnerSales: string;
      note?: string;
      isTiered?: boolean;
      tiers?: any[];
      isTopUp?: boolean;
    } | null = null;

    try {
      if (promo.description && promo.description.trim().startsWith('{')) {
        const parsed = JSON.parse(promo.description);
        if (parsed.is_top_up !== undefined || parsed.isTopUp !== undefined) {
          isTopUp = parsed.is_top_up !== false && parsed.isTopUp !== false;
        }
        if (parsed.is_tiered && Array.isArray(parsed.tiers) && parsed.tiers.length > 0) {
          isTiered = true;
          tiers = parsed.tiers;
        }
        if (parsed.lead_sales || parsed.partner_company || parsed.partner_sales) {
          attribution = {
            leadSales: parsed.lead_sales || '',
            partnerCompany: parsed.partner_company || '',
            partnerSales: parsed.partner_sales || '',
            note: parsed.note || '',
            isTiered,
            tiers,
            isTopUp: true,
          };
        }
      }
    } catch {}

    // 🏷️ ฐานคำนวณส่วนลดแบบ 2 ชั้น (On-top 2-Tier Compound Discount):
    // ชั้นที่ 1: หักส่วนลดรายชิ้น/โปรเซ็ตออกก่อน ได้ยอดคงเหลือ currentSubtotal (เช่น ลด 45% เหลือ 5,000 บาท)
    // ชั้นที่ 2: นำคูปองมาคำนวณลดจากยอดคงเหลือ currentSubtotal (เช่น ลดเพิ่มอีก 15% ของ 5,000 บาท) เพื่อไม่ให้ลดทับซ้อนจากราคาเต็ม
    const calcBase = currentSubtotal > 0 ? currentSubtotal : (eligibleSubtotal || 0);

    if (calcBase <= 0) {
      return { success: false, error: "ยอดรวมสินค้าในบิลต้องมากกว่า 0 บาท" }
    }

    let discountAmount = 0;
    let effectiveDiscountType = promo.discount_type;
    let effectiveDiscountValue = Number(promo.discount_value);

    if (isTiered && tiers.length > 0) {
      const sortedTiers = [...tiers].sort((a, b) => Number(b.min_spend) - Number(a.min_spend));
      const lowestMinSpend = Number(sortedTiers[sortedTiers.length - 1].min_spend || 0);

      if (calcBase < lowestMinSpend) {
        return {
          success: false,
          error: `ยอดซื้อสินค้าที่ร่วมรายการต้องครบ ฿${lowestMinSpend.toLocaleString()} ขึ้นไป สำหรับโค้ดขั้นบันไดนี้ (ยอดร่วมรายการปัจจุบัน ฿${calcBase.toLocaleString()})`
        };
      }

      const matchedTier = sortedTiers.find((t) => calcBase >= Number(t.min_spend)) || sortedTiers[sortedTiers.length - 1];
      effectiveDiscountType = matchedTier.discount_type || 'percentage';
      effectiveDiscountValue = Number(matchedTier.discount_value);

      if (effectiveDiscountType === 'percentage') {
        discountAmount = (calcBase * effectiveDiscountValue) / 100;
        if (promo.max_discount_amount && discountAmount > Number(promo.max_discount_amount)) {
          discountAmount = Number(promo.max_discount_amount);
        }
      } else {
        discountAmount = Math.min(calcBase, effectiveDiscountValue);
      }
    } else {
      const minSpend = Number(promo.min_spend || 0);
      if (minSpend > 0 && calcBase < minSpend) {
        return { 
          success: false, 
          error: `ยอดซื้อสินค้าที่ร่วมรายการต้องครบ ฿${minSpend.toLocaleString()} ขึ้นไป (ยอดร่วมรายการปัจจุบัน ฿${calcBase.toLocaleString()})` 
        };
      }

      if (promo.discount_type === 'percentage') {
        discountAmount = (calcBase * Number(promo.discount_value)) / 100;
        if (promo.max_discount_amount && discountAmount > Number(promo.max_discount_amount)) {
          discountAmount = Number(promo.max_discount_amount);
        }
      } else {
        discountAmount = Math.min(calcBase, Number(promo.discount_value));
      }
    }

    return {
      success: true,
      coupon: {
        id: promo.id,
        code: cleanCode,
        title: promo.title,
        discountType: (effectiveDiscountType === 'percentage' ? 'percentage' : 'fixed_amount') as 'percentage' | 'fixed_amount',
        discountValue: effectiveDiscountValue,
        discountAmount: Math.round(discountAmount),
        source: 'terra',
        isTopUp,
        isTiered,
        tiers: isTiered ? tiers : undefined,
        minSpend: Number(promo.min_spend || 0),
        maxDiscountAmount: promo.max_discount_amount ? Number(promo.max_discount_amount) : undefined,
        attribution
      }
    }
  }

  // 2. ตรวจสอบจากตาราง discounts (POS Discount Code)
  const { data: posDiscounts } = await supabase
    .from('discounts')
    .select('*')
    .ilike('code', cleanCode)
    .eq('active', true)

  if (posDiscounts && posDiscounts.length > 0) {
    const disc = posDiscounts[0]
    if (disc.start_date && disc.start_date > now) {
      return { success: false, error: "ส่วนลดนี้ยังไม่เริ่มใช้งาน" }
    }
    if (disc.end_date && disc.end_date < now) {
      return { success: false, error: "ส่วนลดนี้หมดอายุแล้ว" }
    }

    const isTopUp = true;
    const calcBase = currentSubtotal > 0 ? currentSubtotal : (eligibleSubtotal || 0);

    if (calcBase <= 0) {
      return { success: false, error: "ยอดรวมสินค้าในบิลต้องมากกว่า 0 บาท" }
    }

    let discountAmount = 0
    if (disc.discount_type === 'PERCENT') {
      discountAmount = (calcBase * Number(disc.value)) / 100
    } else {
      discountAmount = Math.min(calcBase, Number(disc.value))
    }

    return {
      success: true,
      coupon: {
        id: disc.id,
        code: cleanCode,
        title: disc.name,
        discountType: (disc.discount_type === 'PERCENT' ? 'percentage' : 'fixed_amount') as 'percentage' | 'fixed_amount',
        discountValue: Number(disc.value),
        discountAmount: Math.round(discountAmount),
        source: 'pos',
        isTopUp,
      }
    }
  }

  return { success: false, error: "ไม่พบรหัสคูปองนี้ หรือคูปองหมดอายุแล้ว" }
}

export interface CheckoutPayload {
  orderId?: number;          // ✨ รองรับการแก้ไขบิลเดิม
  orderCode?: string;        // ✨ รองรับการแก้ไขบิลเดิม
  customOrderCode?: string | null; // ✨ รหัสออเดอร์ที่ผู้ใช้กรอกเอง
  branchId: number; 
  subtotal: number;       
  discountAmount: number; 
  totalAmount: number;    
  shippingCost?: number;          // 🚚 ค่าจัดส่ง / ค่าบริการส่ง
  shippingWaived?: boolean;        // 🚚 สิทธิ์ไม่คิดค่าส่งกับลูกค้า (ยอดถึง 20,000฿) บันทึกเฉพาะต้นทุน
  saleMode: 'TAKE_AWAY' | 'DELIVERY';
  shippingName?: string | null;
  shippingPhone?: string | null;
  shippingAddress?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  companyNameTh?: string | null;     // ✨ ชื่อบริษัท (ไทย)
  companyNameEn?: string | null;     // ✨ ชื่อบริษัท (อังกฤษ)
  companyAddress?: string | null;  // ✨ เพิ่มข้อมูลบริษัท
  taxId?: string | null;
  customerType?: 'INDIVIDUAL' | 'CORPORATE';
  branchType?: 'HEAD_OFFICE' | 'BRANCH';
  branchCode?: string;           // ✨ เพิ่มข้อมูลบริษัท
  specialDiscountPercent?: number;  // ✨ ส่วนลดพิเศษ %
  specialDiscountBaht?: number;     // ✨ ส่วนลดพิเศษ บาท
  couponId?: number | null;         // 🎟️ ID คูปอง (terra_collection_promotions)
  couponCode?: string | null;       // 🎟️ โค้ดคูปอง
  couponDiscountAmount?: number;    // 🎟️ มูลค่าส่วนลดคูปอง
  couponAttribution?: {             // 🤝 ข้อมูลเซลล์ / คู่ค้าผู้ได้รับสิทธิ์
    leadSales?: string;
    partnerCompany?: string;
    partnerSales?: string;
    note?: string;
  } | null;
  vatAmount?: number;               // ✨ ยอดภาษี VAT (7%)
  setDiscountAmount?: number;       // 📦 มูลค่าส่วนลดเซ็ต
  appliedSetPromos?: any[];         // 📦 ข้อมูลเซ็ตโปรโมชั่นที่ได้รับ
  isSlabOrder?: boolean;            // 🪵 บิลแผ่นไม้ ZENSLABS
  isDepositOrder?: boolean;         // 💰 บิลมัดจำ (เช่น TERRA 50% หรือ ZENSLABS)
  woodPermitFee?: number;           // 📜 ค่าใบกำกับไม้
  depositPercent?: number;          // 💰 เปอร์เซ็นต์มัดจำ (ขั้นต่ำ 50% - 100%)
  depositAmount?: number;           // 💰 ยอดเงินมัดจำที่ระบุ (บาท)
  items: {
    productId: number; 
    qty: number; 
    priceAtSale: number; 
    originalPrice: number;
    fulfillBranchId: number;
    discountId?: number | null;
    discountName?: string | null;
    discountAmountPerPiece: number;
    isExternal?: boolean;
    isFurniture?: boolean;
    isSlab?: boolean;
    category_id?: string | null;
  }[];
}

export interface CheckoutResult {
  success: boolean;
  orderCode?: string;
  orderId?: number;
  error?: string;
  outOfStockProductIds?: string[];
}

export async function processCheckout(payload: CheckoutPayload): Promise<CheckoutResult> {
  const cookieStore = await cookies()
  const supabase = createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
    cookies: { 
      getAll() { return cookieStore.getAll() },
      setAll(cookiesToSet) {
        try { cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options)) } catch (error) {}
      }
    }
  })

  try {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) throw new Error("Unauthorized")

    // 🏷️ กฎเหล็ก: บล็อกการสร้างใบเสนอราคาหากมีสินค้าที่ราคาเป็น 0 ฿ หรือยอดรวม <= 0 ฿
    if (!payload.items || payload.items.length === 0) {
      return { success: false, error: "ไม่สามารถสร้างใบเสนอราคาได้: ไม่มีรายการสินค้าในตะกร้า" }
    }

    const zeroPriceItem = payload.items.find(item => !item.priceAtSale || Number(item.priceAtSale) <= 0)
    if (zeroPriceItem) {
      return {
        success: false,
        error: "ไม่สามารถสร้างใบเสนอราคาได้: มีสินค้าที่ยังไม่ได้ระบุราคา (0 ฿) กรุณาตั้งราคาขายให้ครบทุกรายการก่อนออกใบเสนอราคาครับ"
      }
    }

    if (!payload.totalAmount || Number(payload.totalAmount) <= 0) {
      return {
        success: false,
        error: "ไม่สามารถสร้างใบเสนอราคาได้: ยอดสุทธิของใบเสนอราคาต้องมากกว่า 0 บาท"
      }
    }

    // 🏷️ กฎธุรกิจ: สินค้าพรอพ (Prop) ไม่สามารถรวมกับเฟอร์นิเจอร์ (Furniture) หรือแผ่นไม้ (Wood Slabs) ในบิลเดียวกันได้
    // แต่ เฟอร์นิเจอร์ กับ แผ่นไม้ สามารถรวมในบิลเดียวกันได้!
    const hasProp = payload.items.some(i => !i.isFurniture && !i.isSlab && i.category_id !== 'furniture' && i.category_id !== 'SLABS' && !((i as any).sku && ((i as any).sku.startsWith('ZLB-') || (i as any).sku.startsWith('LEG-'))))
    const hasFurnOrWood = payload.items.some(i => i.isFurniture || i.isSlab || i.category_id === 'furniture' || i.category_id === 'SLABS' || ((i as any).sku && ((i as any).sku.startsWith('ZLB-') || (i as any).sku.startsWith('LEG-'))))
    if (hasProp && hasFurnOrWood) {
      return {
        success: false,
        error: "ไม่สามารถรวมสินค้าพรอพ กับเฟอร์นิเจอร์หรือแผ่นไม้ในบิลเดียวกันได้ (กรุณาแยกบิลครับ)"
      }
    }

    const previousOrderCode = payload.orderCode?.trim()
    const requestedOrderCode = payload.customOrderCode?.trim()
    const orderCode = requestedOrderCode || previousOrderCode || `INV${Date.now()}`

    const isSlabOrder = payload.items.some(i => 
      i.isSlab || 
      i.category_id === 'SLABS' || 
      (typeof (i as any).sku === 'string' && ((i as any).sku.startsWith('ZLB-') || (i as any).sku.startsWith('LEG-') || (i as any).sku.startsWith('WOOD-')))
    )

    // 🛡️ ตรวจสอบเพดานส่วนลดพิเศษท้ายบิล (ควบคุมเปิด-ปิดขั้นบันไดที่ ENABLE_SPECIAL_DISCOUNT_TIER_LOCK)
    const itemPromoDiscountTotal = payload.items.reduce((acc: number, item: any) => acc + (((item.originalPrice || item.priceAtSale) - item.priceAtSale) * item.qty), 0)
    const spendBase = Math.max(0, Number(payload.subtotal || 0) - itemPromoDiscountTotal - (payload.setDiscountAmount || 0) - (payload.couponDiscountAmount || 0))
    const maxAllowedPercent = getMaxSpecialDiscountPercent(spendBase)
    const maxAllowedBaht = getMaxSpecialDiscountBaht(spendBase) + 2 // +2 buffer for rounding

    const reqPercent = Number(payload.specialDiscountPercent || 0)
    const reqBaht = Number(payload.specialDiscountBaht || 0)

    if (reqPercent > maxAllowedPercent) {
      return {
        success: false,
        error: ENABLE_SPECIAL_DISCOUNT_TIER_LOCK
          ? `ส่วนลดพิเศษ (${reqPercent}%) เกินสิทธิ์ขั้นบันไดสูงสุดที่กำหนดสำหรับยอดซื้อ ฿${spendBase.toLocaleString()} (สูงสุด ${maxAllowedPercent}%)`
          : `ส่วนลดพิเศษ (${reqPercent}%) ต้องไม่เกิน ${maxAllowedPercent}%`
      }
    }
    if (reqBaht > maxAllowedBaht && maxAllowedBaht > 0) {
      return {
        success: false,
        error: ENABLE_SPECIAL_DISCOUNT_TIER_LOCK
          ? `ส่วนลดพิเศษ (฿${reqBaht.toLocaleString()}) เกินสิทธิ์ขั้นบันไดสูงสุดที่กำหนดสำหรับยอดซื้อ ฿${spendBase.toLocaleString()} (สูงสุด ฿${(maxAllowedBaht - 2).toLocaleString()})`
          : `ส่วนลดพิเศษ (฿${reqBaht.toLocaleString()}) ต้องไม่เกินยอดซื้อ ฿${(maxAllowedBaht - 2).toLocaleString()}`
      }
    }

    const usedDiscounts = payload.items
      .filter(item => item.discountId)
      .map(item => ({ id: item.discountId, name: item.discountName, amount_per_piece: item.discountAmountPerPiece }))

    const discountSnapshot: any = {
      item_discounts: usedDiscounts,
      customer_type: payload.customerType || ((payload.companyNameTh || payload.companyNameEn || payload.taxId) ? 'CORPORATE' : 'INDIVIDUAL'),
      branch_type: payload.branchType || 'HEAD_OFFICE',
      branch_code: payload.branchCode || null,
      // ไม่ใส่ paid_at ตอนเปิด/แก้ไขบิล PENDING (จะไปบันทึกเมื่อกดอนุมัติรับเงินจริงใน dispatch.ts)
      special_discount: {
        percent: payload.specialDiscountPercent || 0,
        baht: payload.specialDiscountBaht || 0
      }
    }
    const isDepositOrder = isSlabOrder || Boolean(payload.isDepositOrder)

    if (isDepositOrder) {
      const reqPercent = Number(payload.depositPercent)
      const safePercent = !isNaN(reqPercent) && reqPercent > 0 && reqPercent <= 100
        ? Math.round(reqPercent * 100) / 100
        : 50
      discountSnapshot.is_deposit_order = true
      discountSnapshot.deposit_percent = safePercent
    }
    if (isSlabOrder) {
      discountSnapshot.is_slab_order = true
      discountSnapshot.wood_permit_fee = payload.woodPermitFee !== undefined ? Number(payload.woodPermitFee) : 5000
    }
    if (payload.couponCode) {
      discountSnapshot.coupon = {
        id: payload.couponId || null,
        code: payload.couponCode,
        discount_amount: payload.couponDiscountAmount || 0,
        lead_sales: payload.couponAttribution?.leadSales || null,
        partner_company: payload.couponAttribution?.partnerCompany || null,
        partner_sales: payload.couponAttribution?.partnerSales || null,
        note: payload.couponAttribution?.note || null
      }
    }
    if (payload.appliedSetPromos && payload.appliedSetPromos.length > 0) {
      discountSnapshot.set_promotions = payload.appliedSetPromos
      discountSnapshot.set_discount_amount = payload.setDiscountAmount || 0
    }
    if (payload.shippingCost !== undefined && payload.shippingCost !== null) {
      discountSnapshot.shipping_cost = Number(payload.shippingCost) || 0
      discountSnapshot.shipping_waived = Boolean(payload.shippingWaived)
    }
    // ✨ 0. เช็คสต็อก (บันทึกข้อมูลสินค้าที่สต็อกไม่พอลง Snapshot แต่ไม่บล็อกการสร้างใบเสนอราคา)
    const outOfStockItems: string[] = []
    
    // ดึงสต็อกเฉพาะสินค้าที่ต้องตรวจสต็อก (ไม่รวมสินค้านอก, เฟอร์นิเจอร์ หรือแผ่นไม้)
    const stockCheckedItems = payload.items.filter(item => 
      !item.isExternal && 
      !item.isFurniture && 
      !item.isSlab && 
      item.category_id !== 'furniture' && 
      item.category_id !== 'SLABS' &&
      !((item as any).sku && ((item as any).sku.startsWith('ZLB-') || (item as any).sku.startsWith('LEG-')))
    )
    const productIds = stockCheckedItems.map(item => item.productId)
    
    if (productIds.length > 0) {
      const { data: allStocks } = await supabase
        .from('stock')
        .select('product_id, branch_id, qty')
        .in('product_id', productIds)

      for (const item of stockCheckedItems) {
        const stockCheck = allStocks?.find(s => s.product_id === item.productId && s.branch_id === item.fulfillBranchId)
        if (!stockCheck || stockCheck.qty < item.qty) {
          outOfStockItems.push(item.productId.toString())
        }
      }

      if (outOfStockItems.length > 0) {
        discountSnapshot.out_of_stock_products = outOfStockItems
        discountSnapshot.is_preorder = true
      }
    }
    
    // ✨ 1. เช็คหลังบ้านเลยว่า บิลนี้มีการดึงของสาขาอื่นมาด้วยไหม?
    const hasCrossBranchItems = payload.items.some(item => item.fulfillBranchId !== payload.branchId)

    // ✨ 2. บังคับสถานะบิลหลัก: ถ้าเซลล์กดจัดส่ง "หรือ" มีการดึงของข้ามสาขา บังคับบิลนี้เป็น PENDING ทันที
    const orderStatus = 'PENDING'

    // 💰 ปัดเศษทศนิยมให้แม่นยำ 2 ตำแหน่ง ป้องกันปัญหา Floating Point บั๊ก
    const finalSubtotal = Math.round(Number(payload.subtotal) * 100) / 100
    const finalDiscountAmount = Math.round(Number(payload.discountAmount) * 100) / 100
    const finalTotalAmount = Math.round(Number(payload.totalAmount) * 100) / 100
    const finalVatAmount = payload.vatAmount !== undefined && payload.vatAmount !== null
      ? Math.round(Number(payload.vatAmount) * 100) / 100
      : Math.round((finalTotalAmount - (finalTotalAmount / 1.07)) * 100) / 100

    if (isDepositOrder) {
      const reqAmount = Number(payload.depositAmount)
      const safePercent = Number(discountSnapshot.deposit_percent || 50)
      const calculatedByPercent = Math.round(finalTotalAmount * (safePercent / 100) * 100) / 100
      const effectiveDeposit = !isNaN(reqAmount) && reqAmount > 0 && reqAmount <= finalTotalAmount
        ? Math.round(reqAmount * 100) / 100
        : calculatedByPercent

      discountSnapshot.deposit_amount = effectiveDeposit
      discountSnapshot.remaining_balance = Math.max(0, Math.round((finalTotalAmount - effectiveDeposit) * 100) / 100)
      if (finalTotalAmount > 0 && !isNaN(reqAmount) && reqAmount > 0) {
        discountSnapshot.deposit_percent = Math.round((effectiveDeposit / finalTotalAmount) * 10000) / 100
      }
    }

    let order;
    if (payload.orderId) {
      // 🛠️ อัปเดตบิลเก่าที่ยัง PENDING
      const { data: existingOrder } = await supabase.from('orders').select('status').eq('id', payload.orderId).single()
      if (existingOrder?.status !== 'PENDING') throw new Error("บิลนี้ชำระเงินหรือประมวลผลไปแล้ว ไม่สามารถแก้ไขได้")

      // อัปเดตหัวบิลและตรวจเลขซ้ำให้ผ่านก่อน จึงค่อยลบ/สร้างรายการสินค้าใหม่
      const updateRes = await supabase
        .from('orders')
        .update({
          order_code: orderCode,
          subtotal: finalSubtotal, 
          discount_amount: finalDiscountAmount, 
          total_amount: finalTotalAmount, 
          vat_amount: finalVatAmount,
          discount_snapshot: discountSnapshot, 
          shipping_name: payload.shippingName || null,                      
          shipping_phone: payload.shippingPhone || null,
          shipping_address: payload.shippingAddress || null,
          latitude: payload.latitude || null,   
          longitude: payload.longitude || null,
          company_name_th: payload.companyNameTh || null,
          company_name_en: payload.companyNameEn || null,
          company_address: payload.companyAddress || null,
          tax_id: payload.taxId || null,
          special_discount_percent: payload.specialDiscountPercent || 0,
          special_discount_baht: payload.specialDiscountBaht || 0
        })
        .eq('id', payload.orderId)
        .select('id').single()

      if (updateRes.error) {
        if (updateRes.error.code === '23505') {
          throw new Error("เลข Invoice นี้มีอยู่ในระบบแล้ว กรุณาใช้เลขอื่น")
        }
        throw new Error("อัปเดตบิลไม่สำเร็จ: " + updateRes.error.message)
      }
      order = updateRes.data

      const [deleteRes, oldTransfersRes] = await Promise.all([
        supabase.from('order_items').delete().eq('order_id', payload.orderId),
        supabase.from('stock_transfers').select('id').like('note', `%${previousOrderCode || orderCode}%`)
      ])
      if (deleteRes.error) throw new Error("ล้างรายการสินค้าเดิมไม่สำเร็จ: " + deleteRes.error.message)
      
      // ลบ stock_transfers ของเดิมทิ้งก่อน (ถ้ามี)
      const oldTransfers = oldTransfersRes.data
      if (oldTransfers && oldTransfers.length > 0) {
        const tIds = oldTransfers.map(t => t.id)
        // สามารถรอให้ลบเสร็จได้เลย เพราะเป็นขั้นตอนต่อเนื่อง
        await supabase.from('stock_transfer_items').delete().in('transfer_id', tIds)
        await supabase.from('stock_transfers').delete().in('id', tIds)
      }
    } else {
      // 🆕 สร้างบิลใหม่
      const { data, error: insertError } = await supabase
        .from('orders')
        .insert({
          order_code: orderCode, 
          user_id: user.id, 
          branch_id: payload.branchId,
          subtotal: finalSubtotal, 
          discount_amount: finalDiscountAmount, 
          total_amount: finalTotalAmount, 
          vat_amount: finalVatAmount,
          status: orderStatus, 
          device_type: 'WEB_ADMIN',
          discount_snapshot: discountSnapshot, 
          shipping_name: payload.shippingName || null,                      
          shipping_phone: payload.shippingPhone || null,
          shipping_address: payload.shippingAddress || null,
          latitude: payload.latitude || null,   
          longitude: payload.longitude || null,
          company_name_th: payload.companyNameTh || null,
          company_name_en: payload.companyNameEn || null,
          company_address: payload.companyAddress || null,
          tax_id: payload.taxId || null,
          special_discount_percent: payload.specialDiscountPercent || 0,
          special_discount_baht: payload.specialDiscountBaht || 0
        }).select('id').single()

      if (insertError) {
         if (insertError.code === '23505') {
            throw new Error("รหัสออเดอร์นี้มีอยู่ในระบบแล้ว กรุณาใช้รหัสอื่น")
         }
         throw new Error("สร้างบิลไม่สำเร็จ: " + insertError.message)
      }
      order = data
    }

    // ✨ 3. บังคับสถานะรายชิ้น (หัวใจหลักที่ทำให้บั๊ก!)
    const orderItems = payload.items.map(item => {
      // ถามก่อนว่าชิ้นนี้คือของสาขาเราเองใช่ไหม?
      const isMyBranchItem = item.fulfillBranchId === payload.branchId;
      
     // ❌ ลบหรือคอมเมนต์โค้ดบรรทัดเก่าทิ้งไปเลยครับ
      /*
      const itemStatus = isMyBranchItem 
        ? (payload.saleMode === 'TAKE_AWAY' ? 'DELIVERED' : 'PENDING_SHIPMENT') 
        : 'PENDING_SHIPMENT';
      */
     const itemStatus = 'PENDING_SHIPMENT';
      return {
        order_id: order.id, 
        product_id: item.productId, 
        qty: item.qty,
        price_at_sale: item.priceAtSale, 
        total_item_amount: item.priceAtSale * item.qty,
        fulfill_branch_id: item.fulfillBranchId,
        discount_id: item.discountId || null,
        discount_name: item.discountName || null,
        discount_amount_per_piece: item.discountAmountPerPiece,
        item_status: itemStatus // <--- ใช้สถานะรายชิ้นที่ถูกบังคับแล้ว
      }
    })
    
    const insertOrderItemsPromise = supabase.from('order_items').insert(orderItems)
    const pendingPromises: PromiseLike<any>[] = [insertOrderItemsPromise]

    // 4. แยกกลุ่มตัดสต็อก
    const localItems = payload.items.filter(item => item.fulfillBranchId === payload.branchId)
    const remoteItems = payload.items.filter(item => item.fulfillBranchId !== payload.branchId && !item.isExternal)

    // 4.1 สต็อกในสาขาตัวเอง (ปิดการตัดสต็อกอัตโนมัติชั่วคราว)
    // สำหรับ localItems ยังคอมเมนต์ไว้อยู่ ไม่ต้องทำอะไร

    // 4.2 สต็อกต่างสาขา (Drop Ship) 
    if (remoteItems.length > 0) {
      const groupedByBranch = remoteItems.reduce((acc, item) => {
        if (!acc[item.fulfillBranchId]) acc[item.fulfillBranchId] = []
        acc[item.fulfillBranchId].push(item)
        return acc
      }, {} as Record<number, typeof remoteItems>)

      for (const [remoteBranchId, items] of Object.entries(groupedByBranch)) {
        // ประมวลผลแต่ละสาขาแบบขนานกัน
        const processRemoteBranch = async () => {
          const transferCode = `DP-AUTO-${Date.now()}-${remoteBranchId}`
          const { data: transferOrder, error: tfError } = await supabase
            .from('stock_transfers')
            .insert({
              transfer_code: transferCode,
              from_branch_id: Number(remoteBranchId),
              to_branch_id: payload.branchId, 
              status: 'AWAITING_SHIPMENT', 
              note: `[ใบเบิกแพ็คอัตโนมัติจากใบขาย ${orderCode}] \nผู้รับ: ${payload.shippingName} \nโทร: ${payload.shippingPhone} \nที่อยู่จัดส่ง: ${payload.shippingAddress}`,
              created_by: user.id
            }).select('id').single()

          if (tfError) throw new Error("ระบบสร้างใบแจ้งแพ็คของข้ามสาขาล้มเหลว")

          const transferItems = items.map(item => ({
            transfer_id: transferOrder.id,
            product_id: item.productId,
            qty: item.qty,
            transfer_qty: item.qty,
            item_status: 'AWAITING_SHIPMENT'
          }))
          await supabase.from('stock_transfer_items').insert(transferItems)
        }
        pendingPromises.push(processRemoteBranch())
      }
    }

    // รอให้ทั้ง order_items และ stock_transfers ทำงานเสร็จพร้อมกัน
    const results = await Promise.all(pendingPromises)
    const itemsError = results[0]?.error
    if (itemsError) throw new Error("บันทึกรายการสินค้าล้มเหลว: " + itemsError.message)

    // ✨ เคลียร์แคชเพื่อให้รอบต่อไปดึงข้อมูลสต็อกใหม่ล่าสุด
    posCache = null

    return { success: true, orderCode, orderId: order.id }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
}

export async function getNearbyStock(productId: number, currentBranchId: number) {
  const cookieStore = await cookies() 
  const supabase = createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { cookies: { getAll() { return cookieStore.getAll() } } })
  const { data, error } = await supabase.rpc('get_nearby_stock', { p_current_branch_id: currentBranchId, p_product_id: productId })
  if (error) return { success: false, error: error.message }
  return { success: true, data }
}

export async function getOrderForEdit(orderCode: string) {
  const cookieStore = await cookies()
  const supabase = createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { 
    cookies: { getAll() { return cookieStore.getAll() } } 
  })

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: "กรุณาเข้าสู่ระบบก่อนทำรายการ" }

  const { data: profile } = await supabase.from('profiles').select('role').eq('user_id', user.id).maybeSingle()
  const isAdmin = profile?.role === 'admin'

  const { data: order, error } = await supabase
    .from('orders')
    .select(`
      id, order_code, user_id, status, shipping_name, shipping_phone, shipping_address, latitude, longitude, company_name_th, company_name_en, company_address, tax_id, special_discount_percent, special_discount_baht, discount_snapshot,
      order_items (
        id, product_id, qty, price_at_sale, fulfill_branch_id, discount_id, discount_name, discount_amount_per_piece,
        branches!order_items_fulfill_branch_fk ( branch_name ),
        products!order_items_product_fk (
          id, name, sku, price, image_url, barcode, specs, width_cm, length_cm, thickness_cm, category_id,
          collection_groups ( product_sup ),
          stock ( branch_id, qty )
        )
      )
    `)
    .eq('order_code', orderCode)
    .single()

  if (error || !order) return { success: false, error: error?.message || "ไม่พบบิลนี้ในระบบ" }
  if (order.status !== 'PENDING') return { success: false, error: "บิลนี้ชำระเงินหรือประมวลผลไปแล้ว ไม่สามารถแก้ไขได้" }

  // 🔒 Security Check: เฉพาะผู้สร้าง Quotation หรือ Admin เท่านั้น
  if (!isAdmin && order.user_id && order.user_id !== user.id) {
    return { success: false, error: "ไม่มีสิทธิ์แก้ไขบิลนี้: สิทธิ์การแก้ไขสงวนเฉพาะผู้เปิดบิล (Quotation) หรือ Admin เท่านั้น" }
  }

  return { success: true, order }
}

export async function updateProductPrice(productId: number, newPrice: number) {
  try {
    const cookieStore = await cookies()
    const supabase = createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { 
      cookies: { getAll() { return cookieStore.getAll() } } 
    })

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { success: false, error: "กรุณาเข้าสู่ระบบก่อนทำรายการ" }

    const cleanId = Number(productId)
    const cleanPrice = Math.round(Number(newPrice) * 100) / 100

    if (!cleanId || isNaN(cleanId)) {
      return { success: false, error: "รหัสสินค้าไม่ถูกต้อง" }
    }

    if (isNaN(cleanPrice) || cleanPrice <= 0) {
      return { success: false, error: "กรุณาระบุราคาขายที่มากกว่า 0 บาท" }
    }

    // 💡 ใช้ Supabase Service Role เพื่อบันทึกราคาลงตาราง products ในฐานข้อมูลจริง
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY!
    const adminClient = createClient(process.env.SUPABASE_URL!, supabaseKey)

    const { data, error } = await adminClient
      .from('products')
      .update({ price: cleanPrice })
      .eq('id', cleanId)
      .select('id, name, sku, price')
      .single()

    if (error) {
      console.error("updateProductPrice error:", error)
      return { success: false, error: "ไม่สามารถบันทึกราคาลงฐานข้อมูลได้: " + error.message }
    }

    // ล้าง In-memory cache เพื่อให้การโหลดครั้งต่อไปดึงราคาใหม่ทันที
    await clearPosCache()

    return { 
      success: true, 
      product: data, 
      price: cleanPrice,
      message: `บันทึกราคา ฿${cleanPrice.toLocaleString()} ลงฐานข้อมูลเรียบร้อยแล้ว` 
    }
  } catch (err: any) {
    console.error("updateProductPrice unexpected error:", err)
    return { success: false, error: "เกิดข้อผิดพลาด: " + (err.message || String(err)) }
  }
}
