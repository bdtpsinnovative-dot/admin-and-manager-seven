//src/actions/woodslab.ts

"use server"

import { createClient } from "../lib/supabase/server"
import { supabaseAdmin } from "../lib/supabase/admin"
import { revalidatePath, unstable_cache } from "next/cache"
import { CATEGORY_MAP } from "@/lib/propFilterModel"
import { requestR2Object } from "../lib/r2"
import { revalidateZenslabCache } from "../lib/revalidateZenslab"
import { revalidateTerraCache } from "../lib/revalidateTerra"
import { ADMIN_CACHE_TAGS, ADMIN_CACHE_TTL, invalidateAdminTags } from "../lib/admin-cache"
import { clearPosCache } from "./pos"

const TABLE_NAME = "products"
const STORAGE_BUCKET = "product-images"

function revalidateAllProductAndPropsPaths(extraPath?: string) {
  invalidateAdminTags(ADMIN_CACHE_TAGS.INVENTORY_META, ADMIN_CACHE_TAGS.FILTERS);
  clearPosCache();
  revalidatePath('/inventory')
  revalidatePath('/props')
  revalidatePath('/propsfina')
  revalidatePath('/propsfinatest')
  revalidatePath('/propsfinatest2')
  revalidatePath('/props2')
  revalidatePath('/sales-history')
  revalidatePath('/dashboard')
  revalidatePath('/manager/damage-history')
  revalidatePath('/manager/stocklog')
  revalidatePath('/sale/stocklog')
  revalidatePath('/manager/stock-compare')
  revalidatePath('/manager/stock-audit')
  revalidatePath('/sale/publicstock')
  revalidatePath('/manager/publicstock')
  revalidatePath('/admin/stock-all')
  revalidatePath('/admin/lots')
  revalidatePath('/manager/lots')
  revalidatePath('/sale/pos')
  revalidatePath('/manager/pos')
  if (extraPath) revalidatePath(extraPath)
}

function isZenslabCategory(categoryId?: string | null): boolean {
  if (!categoryId) return true
  return categoryId === 'SLABS' || categoryId === 'rough_wood'
}

function isTerraCategory(categoryId?: string | null): boolean {
  if (!categoryId) return true
  return categoryId === 'prop'
}

// --- Helper เช็คสิทธิ์การดูต้นทุน (Cost Visibility) ---
export async function checkCanViewCosts(): Promise<boolean> {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return false

    const initialRes = await supabaseAdmin
      .from('profiles')
      .select('role, can_view_costs')
      .eq('user_id', user.id)
      .maybeSingle()

    let profile: any = initialRes.data

    // กรณีตารางยังไม่ได้รัน SQL Migration เพิ่มคอลัมน์ can_view_costs
    if (initialRes.error && initialRes.error.message?.includes('can_view_costs')) {
      const fallback = await supabaseAdmin
        .from('profiles')
        .select('role')
        .eq('user_id', user.id)
        .maybeSingle()
      profile = fallback.data
    }

    if (!profile) return false
    const role = profile.role || 'staff'

    if (profile.can_view_costs !== undefined && profile.can_view_costs !== null) {
      return Boolean(profile.can_view_costs)
    }

    return ['admin', 'manager', 'data_analyst'].includes(role)
  } catch (err) {
    console.error("Error checking can_view_costs in woodslab.ts:", err)
    return false
  }
}

// ⚡ Persistent Vercel Data Cache สำหรับกลุ่มหมวดหมู่ (collection_groups) — ล้างอัตโนมัติเมื่อแก้สินค้า/ฟิลเตอร์
const getCachedCollectionGroupsPersistent = unstable_cache(
  async () => {
    const { data } = await supabaseAdmin.from('collection_groups').select('id, product_sup, tag')
    return (data || []) as Array<{ id: string; product_sup: string | null; tag: string | null }>
  },
  ['admin:collection-groups:v1'],
  {
    revalidate: ADMIN_CACHE_TTL.MASTER_SECONDS,
    tags: [ADMIN_CACHE_TAGS.INVENTORY_META, ADMIN_CACHE_TAGS.FILTERS],
  }
)

let colGroupsCache: { data: Array<{ id: string; product_sup: string | null; tag: string | null }>; timestamp: number } | null = null

async function getCachedCollectionGroups(_supabase?: any) {
  return getCachedCollectionGroupsPersistent()
}

// --- Helper เช็คสิทธิ์ (ถ้าไม่ล็อกอิน จะ Error) ---
async function checkAuth(supabase: any) {
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user) throw new Error("Unauthorized: กรุณาเข้าสู่ระบบ")
  return user
}

// ✅ 1. ฟังก์ชันอัปโหลดไฟล์ (ใช้โดย Form เดิม)
export async function uploadFile(formData: FormData) {
  const supabase = await createClient()

  const file = formData.get('file') as File
  const path = formData.get('path') as string

  if (!file || !path) return { error: "Missing file or path" }

  const { error } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(path, file, { upsert: true, contentType: 'image/webp' })

  if (error) return { error: error.message }
  return { success: true }
}

// ✅ 1.1 ฟังก์ชันอัปโหลด/เปลี่ยนรูปสินค้าอัจฉริยะ (เขียนทับไฟล์เดิมบน Cloudflare R2 หรือ Supabase Storage โดยใช้ URL เดิม)
export async function uploadProductImage(formData: FormData): Promise<{
  success?: boolean
  url?: string
  overwritten?: boolean
  storage?: 'r2' | 'supabase'
  error?: string
}> {
  try {
    const supabase = await createClient()
    await checkAuth(supabase)

    const file = formData.get('file') as File | null
    const existingUrl = ((formData.get('existingUrl') as string) || '').trim()
    const productId = ((formData.get('productId') as string) || 'temp').trim()
    const role = ((formData.get('role') as string) || 'main').trim()

    if (!file) return { error: "ไม่พบไฟล์รูปภาพที่ต้องการอัปโหลด" }

    const body = Buffer.from(await file.arrayBuffer())
    const contentType = file.type || 'image/webp'
    const r2PublicBase = (
      process.env.NEXT_PUBLIC_R2_PUBLIC_URL ||
      process.env.R2_PUBLIC_URL ||
      'https://pub-258bd10e7e8c4a7690a74c54cfbdef93.r2.dev'
    ).replace(/\/+$/, '')

    // กรณีที่ 1: รูปเดิมอยู่บน Cloudflare R2 -> เขียนทับ Key เดิมบน R2 ทันที (URL เดิมไม่เปลี่ยน!)
    if (existingUrl && (existingUrl.includes('.r2.dev/') || existingUrl.startsWith(r2PublicBase))) {
      try {
        const parsedUrl = new URL(existingUrl)
        const r2Key = decodeURIComponent(parsedUrl.pathname.replace(/^\/+/, ''))
        if (r2Key) {
          let targetBucket = 'wallcraft'
          const headWallcraft = await requestR2Object('HEAD', r2Key, { bucket: 'wallcraft' })
          if (!headWallcraft.ok) {
            const headHr = await requestR2Object('HEAD', r2Key, { bucket: 'hr-immage' })
            if (headHr.ok) targetBucket = 'hr-immage'
          }

          const putRes = await requestR2Object('PUT', r2Key, {
            body,
            contentType,
            bucket: targetBucket,
          })

          if (!putRes.ok) {
            const errText = await putRes.text()
            return { error: `อัปโหลดทับไฟล์ R2 ไม่สำเร็จ (${putRes.status}): ${errText}` }
          }

          return {
            success: true,
            url: existingUrl,
            overwritten: true,
            storage: 'r2',
          }
        }
      } catch (r2Err: any) {
        console.error("R2 overwrite error:", r2Err)
        return { error: `เกิดข้อผิดพลาดในการเขียนทับไฟล์ R2: ${r2Err.message}` }
      }
    }

    // กรณีที่ 2: รูปเดิมอยู่บน Supabase Storage -> เขียนทับ Path เดิมด้วย upsert: true (URL เดิมไม่เปลี่ยน!)
    if (
      existingUrl &&
      (existingUrl.includes(`/storage/v1/object/public/${STORAGE_BUCKET}/`) || !existingUrl.startsWith('http'))
    ) {
      let storagePath = existingUrl
      if (existingUrl.includes(`/storage/v1/object/public/${STORAGE_BUCKET}/`)) {
        storagePath = decodeURIComponent(
          existingUrl.split(`/storage/v1/object/public/${STORAGE_BUCKET}/`)[1].split('?')[0]
        )
      } else {
        storagePath = existingUrl.split('?')[0].replace(/^\/+/, '')
      }

      const { error: upErr } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(storagePath, body, { upsert: true, contentType })

      if (upErr) return { error: upErr.message }

      if (existingUrl.startsWith('http')) {
        return {
          success: true,
          url: existingUrl,
          overwritten: true,
          storage: 'supabase',
        }
      } else {
        const { data: pubData } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(storagePath)
        return {
          success: true,
          url: pubData.publicUrl,
          overwritten: true,
          storage: 'supabase',
        }
      }
    }

    // กรณีที่ 3: ยังไม่มีรูปเดิม หรือเป็นรูปจากเว็บภายนอก -> อัปโหลดขึ้น Cloudflare R2 (wallcraft) เป็นมาตรฐานหลัก
    if (process.env.R2_ACCOUNT_ID && process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY) {
      const folder = role === 'extra' ? 'extra' : role === 'group' ? 'group' : 'original'
      const rand = Math.floor(Math.random() * 900) + 100
      const newKey = `${folder}/${Date.now()}-${rand}.webp`
      const putRes = await requestR2Object('PUT', newKey, {
        body,
        contentType,
        bucket: 'wallcraft',
      })

      if (putRes.ok) {
        return {
          success: true,
          url: `${r2PublicBase}/${newKey}`,
          overwritten: false,
          storage: 'r2',
        }
      }
    }

    // Fallback กรณีไม่ได้ตั้งค่า R2 -> อัปโหลดเข้า Supabase Storage
    const fallbackPath = `products/${productId}/${role}_${Date.now()}.webp`
    const { error: fbErr } = await supabase.storage
      .from(STORAGE_BUCKET)
      .upload(fallbackPath, body, { upsert: true, contentType })

    if (fbErr) return { error: fbErr.message }
    const { data: pubData } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(fallbackPath)

    return {
      success: true,
      url: pubData.publicUrl,
      overwritten: false,
      storage: 'supabase',
    }
  } catch (err: any) {
    console.error("uploadProductImage error:", err)
    return { error: err.message || "อัปโหลดรูปภาพไม่สำเร็จ" }
  }
}

export interface ProductExtraFilters {
  material?: string
  grade?: string
  craft?: string
  color?: string
  brand?: string
  size?: string
  minH?: number
  maxH?: number
  minW?: number
  maxW?: number
  minL?: number
  maxL?: number
  location?: string
}

// ⚡ 1. Live Stock Fetcher — ดึงสดเฉพาะ stock ของสินค้า 250 รายการในหน้านั้น (ไม่แคชสต็อก)
async function fetchLiveStockForProducts(productIds: (number | string)[]) {
  if (!productIds || productIds.length === 0) return new Map<string, any[]>()

  const { data, error } = await supabaseAdmin
    .from('stock')
    .select('product_id, branch_id, qty, branches(id, branch_name, branch_type)')
    .in('product_id', productIds)

  if (error || !data) {
    console.warn('[fetchLiveStockForProducts] error:', error)
    return new Map<string, any[]>()
  }

  const map = new Map<string, any[]>()
  for (const s of data) {
    const pid = String(s.product_id)
    if (!map.has(pid)) map.set(pid, [])
    map.get(pid)!.push(s)
  }
  return map
}

// ⚡ 2. Cached Product Metadata — แคช Metadata สินค้า 1 ปี (ล้างอัตโนมัติเมื่อแก้สินค้า/นำเข้า)
async function getCachedProductsMeta(params: {
  category?: string
  specType?: string
  searchQuery?: string
  statusFilter?: string
  extraFilters?: ProductExtraFilters
  costFilter?: string
  canViewCosts: boolean
  offset: number
  limit: number
}) {
  const {
    category,
    specType,
    searchQuery,
    statusFilter,
    extraFilters,
    costFilter,
    canViewCosts,
    offset,
    limit,
  } = params

  const cacheKey = JSON.stringify({
    c: category || '',
    st: specType || '',
    q: (searchQuery || '').trim().toLowerCase(),
    s: statusFilter || '',
    m: extraFilters?.material?.trim() || '',
    g: extraFilters?.grade?.trim() || '',
    cr: extraFilters?.craft?.trim() || '',
    cl: extraFilters?.color?.trim() || '',
    b: extraFilters?.brand?.trim() || '',
    sz: extraFilters?.size?.trim() || '',
    minH: extraFilters?.minH ?? '',
    maxH: extraFilters?.maxH ?? '',
    minW: extraFilters?.minW ?? '',
    maxW: extraFilters?.maxW ?? '',
    minL: extraFilters?.minL ?? '',
    maxL: extraFilters?.maxL ?? '',
    cf: costFilter || '',
    cvc: Boolean(canViewCosts),
    off: offset,
    lim: limit,
  })

  const run = unstable_cache(
    async () => {
      let query = supabaseAdmin
        .from(TABLE_NAME)
        .select('*, collection_groups(id, name, cover_image_url, product_sup)', { count: 'exact' })

      if (canViewCosts) {
        query = query.order('cost', { ascending: false, nullsFirst: false })
      }
      query = query.order('created_at', { ascending: false })

      if (category) {
        query = query.eq('category_id', category)
      }

      if (specType) {
        const trimmedType = specType.trim()
        if (category === 'prop') {
          const allowed = (CATEGORY_MAP[trimmedType] || CATEGORY_MAP[trimmedType.toUpperCase()] || [trimmedType.toLowerCase()]).map(s => s.trim().toLowerCase())
          const colGroups = await getCachedCollectionGroupsPersistent()
          const matchedIds = colGroups
            .filter(c => c.product_sup && allowed.some(a => c.product_sup!.toLowerCase().includes(a) || a.includes(c.product_sup!.toLowerCase().trim())))
            .map(c => c.id)

          if (matchedIds.length > 0) {
            query = query.in('collection_group_id', matchedIds)
          } else {
            query = query.or(`specs->>type.ilike.%${trimmedType}%,specs->>spec_type.ilike.%${trimmedType}%`)
          }
        } else if (category === 'furniture') {
          const lower = trimmedType.toLowerCase()
          const colGroups = await getCachedCollectionGroupsPersistent()
          const matchedIds = colGroups
            .filter(c => c.product_sup && c.product_sup.toLowerCase().includes(lower))
            .map(c => c.id)

          if (matchedIds.length > 0) {
            query = query.in('collection_group_id', matchedIds)
          } else {
            query = query.or(`specs->>type.ilike.%${trimmedType}%,specs->>spec_type.ilike.%${trimmedType}%`)
          }
        } else {
          query = query.or(`specs->>type.ilike.%${trimmedType}%,specs->>spec_type.ilike.%${trimmedType}%`)
        }
      }

      if (statusFilter) {
        if (statusFilter === 'active') {
          query = query.or('status.eq.active,status.is.null')
        } else {
          query = query.eq('status', statusFilter)
        }
      }

      // 💰 ฟิลเตอร์ต้นทุน (Cost) - เฉพาะผู้มีสิทธิ์ดูต้นทุนเท่านั้น
      if (canViewCosts) {
        if (costFilter === 'has_cost') {
          query = query.gt('cost', 0)
        } else if (costFilter === 'no_cost') {
          query = query.or('cost.eq.0,cost.is.null')
        }
      }

      if (extraFilters?.material) {
        query = query.ilike('specs->>material', `%${extraFilters.material.trim()}%`)
      }
      if (extraFilters?.grade) {
        query = query.ilike('specs->>grade', `%${extraFilters.grade.trim()}%`)
      }
      if (extraFilters?.craft) {
        query = query.ilike('specs->>panel_craft', `%${extraFilters.craft.trim()}%`)
      }
      if (extraFilters?.color) {
        query = query.ilike('color', `%${extraFilters.color.trim()}%`)
      }
      if (extraFilters?.brand) {
        query = query.ilike('specs->>brand', extraFilters.brand.trim())
      }
      if (extraFilters?.size) {
        const s = extraFilters.size.trim()
        if (category === 'prop' || category === 'furniture') {
          const isStd = ['s', 'm', 'l', 'xl', 'XXL'].includes(s.toLowerCase())
          if (isStd) {
            query = query.ilike('specs->>group_size', s)
          } else {
            query = query.or(`specs->>group_size.ilike.%${s}%,specs->>size.ilike.%${s}%`)
          }
        } else if (category === 'SLABS') {
          query = query.ilike('specs->>size', `%${s}%`)
        } else if (category === 'rough_wood') {
          query = query.or(`specs->>size_raw.ilike.%${s}%,specs->>size.ilike.%${s}%`)
        } else {
          query = query.or(`specs->>group_size.ilike.${s},specs->>size.ilike.%${s}%,specs->>size_raw.ilike.%${s}%`)
        }
      }

      // 📏 Custom Dimensions (แบบรูปที่ 2: ความสูง, ความกว้าง, ความลึก/ความยาว Min - Max ซม.)
      const isMmUnit = category === 'SLABS' || category === 'rough_wood'

      if (extraFilters?.minH !== undefined && !isNaN(extraFilters.minH)) {
        const val = isMmUnit && extraFilters.minH < 500 ? extraFilters.minH * 10 : extraFilters.minH
        query = query.gte('specs->thickness_cm', val)
      }
      if (extraFilters?.maxH !== undefined && !isNaN(extraFilters.maxH)) {
        const val = isMmUnit && extraFilters.maxH < 500 ? extraFilters.maxH * 10 : extraFilters.maxH
        query = query.lte('specs->thickness_cm', val)
      }

      if (extraFilters?.minW !== undefined && !isNaN(extraFilters.minW)) {
        const val = isMmUnit && extraFilters.minW < 500 ? extraFilters.minW * 10 : extraFilters.minW
        query = query.gte('specs->width_cm', val)
      }
      if (extraFilters?.maxW !== undefined && !isNaN(extraFilters.maxW)) {
        const val = isMmUnit && extraFilters.maxW < 500 ? extraFilters.maxW * 10 : extraFilters.maxW
        query = query.lte('specs->width_cm', val)
      }

      if (extraFilters?.minL !== undefined && !isNaN(extraFilters.minL)) {
        const val = isMmUnit && extraFilters.minL < 500 ? extraFilters.minL * 10 : extraFilters.minL
        query = query.gte('specs->length_cm', val)
      }
      if (extraFilters?.maxL !== undefined && !isNaN(extraFilters.maxL)) {
        const val = isMmUnit && extraFilters.maxL < 500 ? extraFilters.maxL * 10 : extraFilters.maxL
        query = query.lte('specs->length_cm', val)
      }

      // 💡 ค้นหาจากชื่อ, SKU หรือ Barcode
      if (searchQuery) {
        query = query.or(`sku.ilike.%${searchQuery}%,name.ilike.%${searchQuery}%,barcode.ilike.%${searchQuery}%`)
      }

      // ⚡ แบ่งหน้าทีละ limit รายการ (เช่น 250) เพื่อประหยัด Database
      const from = Math.max(0, offset)
      const to = from + limit - 1
      query = query.range(from, to)

      const { data, count, error } = await query
      if (error) {
        console.error('[getCachedProductsMeta] Error:', error)
        return { data: [], count: 0, error: error.message }
      }
      return { data: data || [], count: count || 0, error: null }
    },
    ['admin:inventory-products-meta:v1', cacheKey],
    {
      revalidate: ADMIN_CACHE_TTL.MASTER_SECONDS,
      tags: [ADMIN_CACHE_TAGS.INVENTORY_META],
    }
  )

  try {
    return await run()
  } catch (err) {
    console.warn('[getCachedProductsMeta] fallback to direct query:', err)
    const from = Math.max(0, offset)
    const to = from + limit - 1
    const { data, count, error } = await supabaseAdmin
      .from(TABLE_NAME)
      .select('*, collection_groups(id, name, cover_image_url, product_sup)', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, to)
    return { data: data || [], count: count || 0, error: error ? error.message : null }
  }
}

export async function getProducts(
  category?: string, 
  specType?: string, 
  searchQuery?: string, 
  statusFilter?: string,
  extraFilters?: ProductExtraFilters,
  costFilter?: string,
  offset: number = 0,
  limit: number = 250
) {
  const supabase = await createClient()
  const canViewCosts = await checkCanViewCosts()

  const from = Math.max(0, offset)
  const loc = extraFilters?.location?.trim().toLowerCase()
  let rawData: any[] = []
  let totalCount = 0

  if (!loc) {
    // ⚡ 1. ดึง Metadata สินค้าจาก Cache 1 ปี (และล้างอัตโนมัติเมื่อแก้สินค้า/นำเข้า)
    const cached = await getCachedProductsMeta({
      category,
      specType,
      searchQuery,
      statusFilter,
      extraFilters,
      costFilter,
      canViewCosts,
      offset,
      limit,
    })

    if (cached.error) {
      console.error("Error fetching products from cache:", cached.error)
      return { data: [], count: 0, hasMore: false, nextOffset: offset, error: cached.error }
    }

    // ⚡ 2. ดึงสต็อกสด (Live Stock) จาก Supabase ใน 1 Query สำหรับสินค้าในหน้านี้ (ไม่แคชสต็อกเด็ดขาด)
    const productIds = (cached.data || []).map((item: any) => item.id)
    const liveStockMap = await fetchLiveStockForProducts(productIds)

    rawData = (cached.data || []).map((item: any) => ({
      ...item,
      stock: liveStockMap.get(String(item.id)) || [],
    }))
    totalCount = cached.count || 0
  } else {
    // 🔍 กรณีมีการฟิลเตอร์เจาะจงสถานที่/คลัง (เช่น showroom, warehouse, in_stock, branch_X) -> Query สดผ่าน Stock Join
    let query: any

    if (loc === 'showroom') {
      query = supabase
        .from(TABLE_NAME)
        .select('*, collection_groups(id, name, cover_image_url, product_sup), stock!inner(branch_id, qty, branches!inner(id, branch_name, branch_type))', { count: 'exact' })
        .gt('stock.qty', 0)
        .eq('stock.branches.branch_type', 'SHOWROOM')
    } else if (loc === 'warehouse') {
      query = supabase
        .from(TABLE_NAME)
        .select('*, collection_groups(id, name, cover_image_url, product_sup), stock!inner(branch_id, qty, branches!inner(id, branch_name, branch_type))', { count: 'exact' })
        .gt('stock.qty', 0)
        .eq('stock.branches.branch_type', 'FACTORY')
    } else if (loc === 'in_stock') {
      query = supabase
        .from(TABLE_NAME)
        .select('*, collection_groups(id, name, cover_image_url, product_sup), stock!inner(branch_id, qty, branches(id, branch_name, branch_type))', { count: 'exact' })
        .gt('stock.qty', 0)
    } else if (loc === 'out_of_stock') {
      const { data: positiveStock } = await supabase.from('stock').select('product_id').gt('qty', 0)
      const positiveIds = Array.from(new Set(positiveStock?.map((s: any) => s.product_id) || []))
      query = supabase
        .from(TABLE_NAME)
        .select('*, collection_groups(id, name, cover_image_url, product_sup), stock(branch_id, qty, branches(id, branch_name, branch_type))', { count: 'exact' })
      if (positiveIds.length > 0) {
        query = query.not('id', 'in', `(${positiveIds.join(',')})`)
      }
    } else if (loc?.startsWith('branch_')) {
      const branchId = parseInt(loc.replace('branch_', ''), 10)
      query = supabase
        .from(TABLE_NAME)
        .select('*, collection_groups(id, name, cover_image_url, product_sup), stock!inner(branch_id, qty, branches(id, branch_name, branch_type))', { count: 'exact' })
        .gt('stock.qty', 0)
        .eq('stock.branch_id', branchId)
    } else if (loc === 'both') {
      const [whRes, srRes] = await Promise.all([
        supabase.from('stock').select('product_id, branches!inner(branch_type)').gt('qty', 0).eq('branches.branch_type', 'FACTORY'),
        supabase.from('stock').select('product_id, branches!inner(branch_type)').gt('qty', 0).eq('branches.branch_type', 'SHOWROOM')
      ])
      const whIds = new Set(whRes.data?.map((s: any) => s.product_id) || [])
      const bothIds = Array.from(new Set((srRes.data || []).map((s: any) => s.product_id).filter((id: any) => whIds.has(id))))
      query = supabase
        .from(TABLE_NAME)
        .select('*, collection_groups(id, name, cover_image_url, product_sup), stock(branch_id, qty, branches(id, branch_name, branch_type))', { count: 'exact' })
      if (bothIds.length > 0) {
        query = query.in('id', bothIds)
      } else {
        query = query.eq('id', -999999)
      }
    } else {
      query = supabase
        .from(TABLE_NAME)
        .select('*, collection_groups(id, name, cover_image_url, product_sup), stock(branch_id, qty, branches(id, branch_name, branch_type))', { count: 'exact' })
    }

    if (canViewCosts) {
      query = query.order('cost', { ascending: false, nullsFirst: false })
    }
    query = query.order('created_at', { ascending: false })

    if (category) {
      query = query.eq('category_id', category)
    }

    if (specType) {
      const trimmedType = specType.trim()
      if (category === 'prop') {
        const allowed = (CATEGORY_MAP[trimmedType] || CATEGORY_MAP[trimmedType.toUpperCase()] || [trimmedType.toLowerCase()]).map(s => s.trim().toLowerCase())
        const colGroups = await getCachedCollectionGroups(supabase)
        const matchedIds = colGroups
          .filter(c => c.product_sup && allowed.some(a => c.product_sup!.toLowerCase().includes(a) || a.includes(c.product_sup!.toLowerCase().trim())))
          .map(c => c.id)

        if (matchedIds.length > 0) {
          query = query.in('collection_group_id', matchedIds)
        } else {
          query = query.or(`specs->>type.ilike.%${trimmedType}%,specs->>spec_type.ilike.%${trimmedType}%`)
        }
      } else if (category === 'furniture') {
        const lower = trimmedType.toLowerCase()
        const colGroups = await getCachedCollectionGroups(supabase)
        const matchedIds = colGroups
          .filter(c => c.product_sup && c.product_sup.toLowerCase().includes(lower))
          .map(c => c.id)

        if (matchedIds.length > 0) {
          query = query.in('collection_group_id', matchedIds)
        } else {
          query = query.or(`specs->>type.ilike.%${trimmedType}%,specs->>spec_type.ilike.%${trimmedType}%`)
        }
      } else {
        query = query.or(`specs->>type.ilike.%${trimmedType}%,specs->>spec_type.ilike.%${trimmedType}%`)
      }
    }

    if (statusFilter) {
      if (statusFilter === 'active') {
        query = query.or('status.eq.active,status.is.null')
      } else {
        query = query.eq('status', statusFilter)
      }
    }

    // 💰 ฟิลเตอร์ต้นทุน (Cost) - เฉพาะผู้มีสิทธิ์ดูต้นทุนเท่านั้น
    if (canViewCosts) {
      if (costFilter === 'has_cost') {
        query = query.gt('cost', 0)
      } else if (costFilter === 'no_cost') {
        query = query.or('cost.eq.0,cost.is.null')
      }
    }

    if (extraFilters?.material) {
      query = query.ilike('specs->>material', `%${extraFilters.material.trim()}%`)
    }
    if (extraFilters?.grade) {
      query = query.ilike('specs->>grade', `%${extraFilters.grade.trim()}%`)
    }
    if (extraFilters?.craft) {
      query = query.ilike('specs->>panel_craft', `%${extraFilters.craft.trim()}%`)
    }
    if (extraFilters?.color) {
      query = query.ilike('color', `%${extraFilters.color.trim()}%`)
    }
    if (extraFilters?.brand) {
      query = query.ilike('specs->>brand', extraFilters.brand.trim())
    }
    if (extraFilters?.size) {
      const s = extraFilters.size.trim()
      if (category === 'prop' || category === 'furniture') {
        const isStd = ['s', 'm', 'l', 'xl', 'xxl'].includes(s.toLowerCase())
        if (isStd) {
          query = query.ilike('specs->>group_size', s)
        } else {
          query = query.or(`specs->>group_size.ilike.%${s}%,specs->>size.ilike.%${s}%`)
        }
      } else if (category === 'SLABS') {
        query = query.ilike('specs->>size', `%${s}%`)
      } else if (category === 'rough_wood') {
        query = query.or(`specs->>size_raw.ilike.%${s}%,specs->>size.ilike.%${s}%`)
      } else {
        query = query.or(`specs->>group_size.ilike.${s},specs->>size.ilike.%${s}%,specs->>size_raw.ilike.%${s}%`)
      }
    }

    // 📏 Custom Dimensions (แบบรูปที่ 2: ความสูง, ความกว้าง, ความลึก/ความยาว Min - Max ซม.)
    const isMmUnit = category === 'SLABS' || category === 'rough_wood'

    if (extraFilters?.minH !== undefined && !isNaN(extraFilters.minH)) {
      const val = isMmUnit && extraFilters.minH < 500 ? extraFilters.minH * 10 : extraFilters.minH
      query = query.gte('specs->thickness_cm', val)
    }
    if (extraFilters?.maxH !== undefined && !isNaN(extraFilters.maxH)) {
      const val = isMmUnit && extraFilters.maxH < 500 ? extraFilters.maxH * 10 : extraFilters.maxH
      query = query.lte('specs->thickness_cm', val)
    }

    if (extraFilters?.minW !== undefined && !isNaN(extraFilters.minW)) {
      const val = isMmUnit && extraFilters.minW < 500 ? extraFilters.minW * 10 : extraFilters.minW
      query = query.gte('specs->width_cm', val)
    }
    if (extraFilters?.maxW !== undefined && !isNaN(extraFilters.maxW)) {
      const val = isMmUnit && extraFilters.maxW < 500 ? extraFilters.maxW * 10 : extraFilters.maxW
      query = query.lte('specs->width_cm', val)
    }

    if (extraFilters?.minL !== undefined && !isNaN(extraFilters.minL)) {
      const val = isMmUnit && extraFilters.minL < 500 ? extraFilters.minL * 10 : extraFilters.minL
      query = query.gte('specs->length_cm', val)
    }
    if (extraFilters?.maxL !== undefined && !isNaN(extraFilters.maxL)) {
      const val = isMmUnit && extraFilters.maxL < 500 ? extraFilters.maxL * 10 : extraFilters.maxL
      query = query.lte('specs->length_cm', val)
    }

    // 💡 ค้นหาจากชื่อ, SKU หรือ Barcode
    if (searchQuery) {
      query = query.or(`sku.ilike.%${searchQuery}%,name.ilike.%${searchQuery}%,barcode.ilike.%${searchQuery}%`)
    }

    // ⚡ แบ่งหน้าทีละ limit รายการ (เช่น 250) เพื่อประหยัด Database
    const to = from + limit - 1
    query = query.range(from, to)

    const { data, count, error } = await query

    if (error) {
      console.error("Error fetching products:", error)
      return { data: [], count: 0, hasMore: false, nextOffset: offset, error: error.message }
    }
    rawData = data || []
    totalCount = count || 0
  }

  const processedData = (rawData || []).map((item: any) => {
    let publicUrl = null
    if (item.image_url) {
       if(item.image_url.startsWith('http')) {
           publicUrl = item.image_url
       } else {
           const { data } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(item.image_url)
           publicUrl = data.publicUrl
       }
    }
    const cleanItem = { ...item, image_url: publicUrl }
    if (!canViewCosts) {
      cleanItem.cost = null
      if (cleanItem.specs) {
        cleanItem.specs = { ...cleanItem.specs }
        delete cleanItem.specs.cost_dollar
        delete cleanItem.specs.cost_th_shipping
      }
    }

    const stockList = Array.isArray(item.stock) ? item.stock : []
    const showroomStock = stockList.filter((s: any) => s.branches?.branch_type === 'SHOWROOM' && s.qty > 0)
    const warehouseStock = stockList.filter((s: any) => s.branches?.branch_type === 'FACTORY' && s.qty > 0)
    const showroomQty = showroomStock.reduce((acc: number, s: any) => acc + (s.qty || 0), 0)
    const warehouseQty = warehouseStock.reduce((acc: number, s: any) => acc + (s.qty || 0), 0)
    const totalStockQty = showroomQty + warehouseQty

    cleanItem.showroom_qty = showroomQty
    cleanItem.warehouse_qty = warehouseQty
    cleanItem.total_stock_qty = totalStockQty
    cleanItem.showroom_locations = showroomStock.map((s: any) => ({
      branch_id: s.branch_id,
      branch_name: s.branches?.branch_name || 'โชว์รูม',
      qty: s.qty
    }))
    cleanItem.warehouse_locations = warehouseStock.map((s: any) => ({
      branch_id: s.branch_id,
      branch_name: s.branches?.branch_name || 'โกดัง',
      qty: s.qty
    }))

    return cleanItem
  })

  const returnedCount = processedData.length
  const hasMore = from + returnedCount < totalCount

  return { 
    data: processedData, 
    count: totalCount, 
    hasMore, 
    nextOffset: from + returnedCount, 
    error: null 
  }
}

// ⚡ Server Action สำหรับโหลดข้อมูลเพิ่มทีละ 250 รายการจาก Client
export async function loadMoreProducts(params: {
  category?: string
  specType?: string
  searchQuery?: string
  statusFilter?: string
  extraFilters?: ProductExtraFilters
  costFilter?: string
  offset: number
  limit?: number
}) {
  return await getProducts(
    params.category,
    params.specType,
    params.searchQuery,
    params.statusFilter,
    params.extraFilters,
    params.costFilter,
    params.offset,
    params.limit || 250
  )
}

async function getCachedCategoryCountsRaw(category: string) {
  const run = unstable_cache(
    async () => {
      const [{ count: totalCount }, { count: withCostCount }] = await Promise.all([
        supabaseAdmin.from(TABLE_NAME).select('*', { count: 'exact', head: true }).eq('category_id', category),
        supabaseAdmin.from(TABLE_NAME).select('*', { count: 'exact', head: true }).eq('category_id', category).gt('cost', 0),
      ])
      const total = totalCount ?? 0
      const withCost = withCostCount ?? 0
      const noCost = Math.max(0, total - withCost)
      return { total, withCost, noCost }
    },
    ['admin:category-counts:v1', category],
    {
      revalidate: ADMIN_CACHE_TTL.MASTER_SECONDS,
      tags: [ADMIN_CACHE_TAGS.INVENTORY_META],
    }
  )
  return run()
}

export async function getCategoryCounts(category: string) {
  try {
    // ตรวจสิทธิ์ดูต้นทุนสดทุกครั้งก่อนคืนค่า (พนักงานที่ไม่มีสิทธิ์จะไม่เห็น withCost/noCost)
    const canViewCosts = await checkCanViewCosts()
    const counts = await getCachedCategoryCountsRaw(category)
    if (!canViewCosts) {
      return { total: counts.total, withCost: 0, noCost: 0 }
    }
    return counts
  } catch (err) {
    console.error("Error fetching category counts:", err)
    return { total: 0, withCost: 0, noCost: 0 }
  }
}

export async function getCategoryTotalCount(category: string) {
  try {
    const counts = await getCachedCategoryCountsRaw(category)
    return counts.total
  } catch (err) {
    console.error("Error fetching category total count:", err)
    return 0
  }
}

// ⚡ Persistent Vercel Data Cache สำหรับตัวเลือกฟิลเตอร์ในแต่ละหมวดหมู่ (ล้างอัตโนมัติเมื่อแก้สินค้า/สาขา)
const filterOptionsCache: Record<string, { data: any; timestamp: number }> = {}

export async function getCategoryFilterOptions(category: string) {
  const run = unstable_cache(
    async () => {
      const types = new Set<string>()
      const materials = new Set<string>()
      const grades = new Set<string>()
      const crafts = new Set<string>()
      const colors = new Set<string>()
      const brands = new Set<string>()
      const sizes = new Set<string>()

      let from = 0
      const step = 1000

      while (true) {
        const { data, error } = await supabaseAdmin
          .from(TABLE_NAME)
          .select('color, specs')
          .eq('category_id', category)
          .range(from, from + step - 1)

        if (error || !data || data.length === 0) break

        for (const item of data) {
          const specs = item.specs || {}
          const t = specs.type || specs.spec_type
          if (t && typeof t === 'string' && t.trim() !== '' && t.trim() !== '-') types.add(t.trim())

          const m = specs.material
          if (m && typeof m === 'string' && m.trim() !== '' && m.trim() !== '-') materials.add(m.trim())

          const g = specs.grade
          if (g && typeof g === 'string' && g.trim() !== '' && g.trim() !== '-') grades.add(g.trim())

          const c = specs.panel_craft
          if (c && typeof c === 'string' && c.trim() !== '' && c.trim() !== '-') crafts.add(c.trim())

          if (item.color && typeof item.color === 'string' && item.color.trim() !== '' && item.color.trim() !== '-') {
            colors.add(item.color.trim())
          }

          const b = specs.brand
          if (b && typeof b === 'string' && b.trim() !== '' && b.trim() !== '-') brands.add(b.trim())

          const s = specs.group_size || specs.size
          if (s && typeof s === 'string' && s.trim() !== '' && s.trim() !== '-') sizes.add(s.trim())
        }

        if (data.length < step) break
        from += step
      }

      // เติมหมวดหมู่สินค้าสำหรับ Props และ Furniture จากกลุ่มสินค้า (collection_groups)
      if (category === 'prop') {
        const colGroups = await getCachedCollectionGroupsPersistent()
        colGroups.forEach(c => {
          if (c.product_sup && (c.tag?.toLowerCase().includes('prop') || !c.tag)) {
            types.add(c.product_sup.trim())
          }
        })
      } else if (category === 'furniture') {
        const colGroups = await getCachedCollectionGroupsPersistent()
        colGroups.forEach(c => {
          if (c.product_sup && (c.tag?.toLowerCase().includes('furn') || !c.tag?.toLowerCase().includes('prop'))) {
            types.add(c.product_sup.trim())
          }
        })
      }

      // จัดเรียงไซส์มาตรฐาน S, M, L, XL, XXL ให้อยู่บนสุดเสมอ
      const sizePriority: Record<string, number> = { 'S': 1, 'M': 2, 'L': 3, 'XL': 4, 'XXL': 5 }
      const sortedSizes = Array.from(sizes).sort((a, b) => {
        const prioA = sizePriority[a.toUpperCase()] ?? 99
        const prioB = sizePriority[b.toUpperCase()] ?? 99
        if (prioA !== prioB) return prioA - prioB
        return a.localeCompare(b)
      })

      // Fetch branches for stock location filter
      const { data: branchData } = await supabaseAdmin
        .from('branches')
        .select('id, branch_name, branch_type')
        .order('id', { ascending: true })

      return {
        types: Array.from(types).sort(),
        materials: Array.from(materials).sort(),
        grades: Array.from(grades).sort(),
        crafts: Array.from(crafts).sort(),
        colors: Array.from(colors).sort(),
        brands: Array.from(brands).sort(),
        sizes: sortedSizes,
        branches: (branchData || []).map((b: any) => ({
          id: b.id,
          name: b.branch_name,
          type: b.branch_type
        }))
      }
    },
    ['admin:category-filter-options:v1', category],
    {
      revalidate: ADMIN_CACHE_TTL.MASTER_SECONDS,
      tags: [ADMIN_CACHE_TAGS.INVENTORY_META, ADMIN_CACHE_TAGS.FILTERS, ADMIN_CACHE_TAGS.BRANCHES],
    }
  )

  return run()
}

export async function getAllProductsForExport() {
  const supabase = await createClient()
  const canViewCosts = await checkCanViewCosts()
  let allData: any[] = []
  let hasMore = true
  let page = 0
  const limit = 1000

  while (hasMore) {
    const from = page * limit
    const to = from + limit - 1

    const { data, error } = await supabase
      .from(TABLE_NAME)
      .select('*, collection_groups(id, name, cover_image_url, product_sup)')
      .order('created_at', { ascending: false })
      .range(from, to)

    if (error) {
      console.error("Error fetching all products:", error)
      return { data: [], error: error.message }
    }

    if (data && data.length > 0) {
      allData = [...allData, ...data]
      if (data.length < limit) {
        hasMore = false
      } else {
        page++
      }
    } else {
      hasMore = false
    }
  }

  const processedData = allData.map((item) => {
    let publicUrl = null
    if (item.image_url) {
       if(item.image_url.startsWith('http')) {
           publicUrl = item.image_url
       } else {
           const { data } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(item.image_url)
           publicUrl = data.publicUrl
       }
    }
    const cleanItem = { ...item, image_url: publicUrl }
    if (!canViewCosts) {
      cleanItem.cost = null
      if (cleanItem.specs) {
        cleanItem.specs = { ...cleanItem.specs }
        delete cleanItem.specs.cost_dollar
        delete cleanItem.specs.cost_th_shipping
      }
    }

    const stockList = Array.isArray(item.stock) ? item.stock : []
    const showroomStock = stockList.filter((s: any) => s.branches?.branch_type === 'SHOWROOM' && s.qty > 0)
    const warehouseStock = stockList.filter((s: any) => s.branches?.branch_type === 'FACTORY' && s.qty > 0)
    const showroomQty = showroomStock.reduce((acc: number, s: any) => acc + (s.qty || 0), 0)
    const warehouseQty = warehouseStock.reduce((acc: number, s: any) => acc + (s.qty || 0), 0)
    const totalStockQty = showroomQty + warehouseQty

    cleanItem.showroom_qty = showroomQty
    cleanItem.warehouse_qty = warehouseQty
    cleanItem.total_stock_qty = totalStockQty
    cleanItem.showroom_locations = showroomStock.map((s: any) => ({
      branch_id: s.branch_id,
      branch_name: s.branches?.branch_name || 'โชว์รูม',
      qty: s.qty
    }))
    cleanItem.warehouse_locations = warehouseStock.map((s: any) => ({
      branch_id: s.branch_id,
      branch_name: s.branches?.branch_name || 'โกดัง',
      qty: s.qty
    }))

    return cleanItem
  })

  return { data: processedData, error: null }
}

// ✅ 3. ดึงสินค้าชิ้นเดียว (Edit Page ใช้ตัวนี้)
export async function getProductById(id: string) {
  const supabase = await createClient()
  const canViewCosts = await checkCanViewCosts()
  const { data, error } = await supabase
    .from(TABLE_NAME)
    .select('*, collection_groups(id, name, cover_image_url, image_url, product_sup, tag, description)')
    .eq('id', id)
    .single()

  if (error) return { data: null, error: error.message }

  // 3.1 แปลงรูปหลัก
  if (data.image_url && !data.image_url.startsWith('http')) {
      const { data: imgData } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(data.image_url)
      data.image_url = imgData.publicUrl
  }

  // 3.2 แปลงรูปย่อยใน Gallery
  if (data.specs && Array.isArray(data.specs.images)) {
      data.specs.images = data.specs.images.map((img: any) => {
          if (img.path && !img.path.startsWith('http')) {
              const { data: imgData } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(img.path)
              return { ...img, path: imgData.publicUrl }
          }
          return img
      })
  }

  if (!canViewCosts && data) {
    data.cost = null
    if (data.specs) {
      delete data.specs.cost_dollar
      delete data.specs.cost_th_shipping
    }
  }

  return { data, error: null }
}

// Helper สำหรับซิงค์ข้อมูลกลุ่มสินค้า (collection_groups) เฉพาะหมวด prop และ furniture
async function syncCollectionGroupIfNeeded(supabase: any, categoryId: string, groupId: string | null | undefined, groupMeta?: any) {
  if (!groupId || (categoryId !== 'prop' && categoryId !== 'furniture')) return
  const cleanId = groupId.trim()
  if (!cleanId) return

  const groupRow: Record<string, any> = {
    id: cleanId,
    tag: categoryId === 'furniture' ? 'Furniture' : 'Props',
  }
  if (groupMeta?.product_sup !== undefined && groupMeta.product_sup !== '') {
    groupRow.product_sup = groupMeta.product_sup
  }
  if (groupMeta?.name !== undefined && groupMeta.name !== '') {
    groupRow.name = groupMeta.name
  }
  if (groupMeta?.cover_image_url !== undefined && groupMeta.cover_image_url !== '') {
    groupRow.cover_image_url = groupMeta.cover_image_url
  }

  const { error } = await supabase.from('collection_groups').upsert([groupRow], { onConflict: 'id' })
  if (error) {
    console.warn("syncCollectionGroupIfNeeded warning:", error.message)
  } else {
    colGroupsCache = null
    delete filterOptionsCache[categoryId]
  }
}

// ✅ 4. สร้างสินค้าใหม่
export async function createInitialProduct(productData: any) {
  const supabase = await createClient()
  await checkAuth(supabase) 
  const canViewCosts = await checkCanViewCosts()

  const { _group_meta, ...cleanProductData } = productData || {}

  if (!canViewCosts) {
    cleanProductData.cost = null
    if (cleanProductData.specs) {
      delete cleanProductData.specs.cost_dollar
      delete cleanProductData.specs.cost_th_shipping
    }
  }

  if (cleanProductData.collection_group_id) {
    await syncCollectionGroupIfNeeded(
      supabase,
      cleanProductData.category_id,
      cleanProductData.collection_group_id,
      _group_meta
    )
  }

  const { data, error } = await supabase.from(TABLE_NAME).insert([cleanProductData]).select('id').single()
  if (error) return { error: error.message }
  
  revalidateAllProductAndPropsPaths()
  invalidateAdminTags(ADMIN_CACHE_TAGS.INVENTORY_META, ADMIN_CACHE_TAGS.FILTERS)
  if (isZenslabCategory(cleanProductData.category_id)) {
    await revalidateZenslabCache({ scope: 'products', productIds: [data.id] })
  }
  if (isTerraCategory(cleanProductData.category_id)) {
    await revalidateTerraCache({ scope: 'products', productIds: [data.id], reason: 'create-product' })
  }
  return { id: data.id }
}

// ✅ 5. อัปเดตสินค้า
export async function updateProduct(id: string | number, updateData: any) {
  const supabase = await createClient()
  await checkAuth(supabase)
  const canViewCosts = await checkCanViewCosts()

  const { _group_meta, ...cleanUpdateData } = updateData || {}

  if (cleanUpdateData.collection_group_id) {
    await syncCollectionGroupIfNeeded(
      supabase,
      cleanUpdateData.category_id,
      cleanUpdateData.collection_group_id,
      _group_meta
    )
  }

  // 🛡️ Data Protection: ถ้าไม่มีสิทธิ์ดูต้นทุน ห้ามลบหรือเขียนทับต้นทุนในฐานข้อมูลเด็ดขาด!
  if (!canViewCosts) {
    delete cleanUpdateData.cost
    if (cleanUpdateData.specs) {
      const { data: existing } = await supabase.from(TABLE_NAME).select('specs').eq('id', id).single()
      if (existing?.specs) {
        if (existing.specs.cost_dollar !== undefined) {
          cleanUpdateData.specs.cost_dollar = existing.specs.cost_dollar
        }
        if (existing.specs.cost_th_shipping !== undefined) {
          cleanUpdateData.specs.cost_th_shipping = existing.specs.cost_th_shipping
        }
      }
    }
  }

  const { error } = await supabase.from(TABLE_NAME).update(cleanUpdateData).eq('id', id)
  if (error) return { error: error.message }

  if (cleanUpdateData.category_id) {
    delete filterOptionsCache[cleanUpdateData.category_id]
  }

  revalidateAllProductAndPropsPaths()
  invalidateAdminTags(ADMIN_CACHE_TAGS.INVENTORY_META, ADMIN_CACHE_TAGS.FILTERS)
  revalidatePath(`/inventory/${id}`)
  if (isZenslabCategory(cleanUpdateData.category_id)) {
    await revalidateZenslabCache({ scope: 'products', productIds: [id] })
  }
  if (isTerraCategory(cleanUpdateData.category_id)) {
    await revalidateTerraCache({ scope: 'products', productIds: [id], reason: 'update-product' })
  }
  return { success: true }
}

// ✅ 6. ลบสินค้าเดี่ยว (ผ่านการตรวจสอบเงื่อนไขความปลอดภัยและเคลียร์สต็อก)
export async function deleteProduct(id: string | number) {
  return await deleteProductsBulk([id])
}

export async function bulkCreateProducts(productsArray: any[]) {
  const supabase = await createClient()
  await checkAuth(supabase)
  const canViewCosts = await checkCanViewCosts()

  // 1. ⚡ ดึงรหัส Collection Group (ID) และ Product Sup ออกมาจาก Excel
  const uniqueGroupsMap = new Map<string, any>()
  
  productsArray.forEach(p => {
    // 🎯 ห้ามยุ่งหรือบันทึกลง collection_groups เด็ดขาดสำหรับสินค้าประเภทอื่นที่ไม่ใช่ prop หรือ furniture
    if (p.collection_group_id && (p.category_id === 'prop' || p.category_id === 'furniture')) {
      const groupData: any = {
        id: p.collection_group_id,
        product_sup: p._temp_product_sup
      }
      if (p._temp_name_image_group) {
        groupData.name = p._temp_name_image_group
      }
      if (p._temp_image_group) {
        groupData.cover_image_url = p._temp_image_group
      }
      if (p.category_id === 'prop') {
        groupData.tag = 'Props'
      } else if (p.category_id === 'furniture') {
        groupData.tag = 'Furniture'
      }
      uniqueGroupsMap.set(p.collection_group_id, groupData)
    }
  })
  
  const uniqueGroups = Array.from(uniqueGroupsMap.values())

  // 2. ⚡ บันทึกลงตาราง collection_groups (ถ้า ID ชน จะอัปเดตคำ product_sup ให้ใหม่)
  if (uniqueGroups.length > 0) {
    const { error: groupError } = await supabase
      .from('collection_groups')
      .upsert(uniqueGroups, { onConflict: 'id' }) 

    if (groupError) {
      console.error("Error upserting collection groups:", groupError.message)
      return { error: "เกิดข้อผิดพลาดในการบันทึกหมวดหมู่สินค้า: " + groupError.message }
    }
  }

  // 3. ⚡ ลบฟิลด์ชั่วคราวออกก่อนบันทึกลงตาราง Products หลัก
  const cleanProductsArray = productsArray.map(p => {
    const { _temp_product_sup, _temp_name_image_group, _temp_image_group, ...actualProductData } = p;
    return actualProductData;
  });

  // 4. บันทึกข้อมูลสินค้าลงตาราง products (แบ่ง Chunk ทีละ 100 เพื่อความเสถียร)
  let totalSaved = 0
  const CHUNK_SIZE = 100

  for (let i = 0; i < cleanProductsArray.length; i += CHUNK_SIZE) {
    const chunk = cleanProductsArray.slice(i, i + CHUNK_SIZE)

    // 🛡️ Data Protection: ถ้าไม่มีสิทธิ์ดูต้นทุน ห้ามเขียนทับต้นทุนเดิมในฐานข้อมูลเด็ดขาด!
    if (!canViewCosts) {
      const chunkSkus = chunk.map((p: any) => p.sku).filter(Boolean)
      if (chunkSkus.length > 0) {
        const { data: existingProducts } = await supabase
          .from('products')
          .select('sku, cost, specs')
          .in('sku', chunkSkus)

        const existingMap = new Map<string, any>(
          (existingProducts || []).map((item: any) => [item.sku, item])
        )

        chunk.forEach((p: any) => {
          const existing = existingMap.get(p.sku)
          if (existing) {
            // สินค้ามีอยู่ในระบบแล้ว: รักษาค่าต้นทุนเดิมในฐานข้อมูลไว้ 100%
            p.cost = existing.cost
            if (p.specs && existing.specs) {
              if (existing.specs.cost_dollar !== undefined) {
                p.specs.cost_dollar = existing.specs.cost_dollar
              }
              if (existing.specs.cost_th_shipping !== undefined) {
                p.specs.cost_th_shipping = existing.specs.cost_th_shipping
              }
            }
          } else {
            // สินค้าใหม่: ไม่อนุญาตให้พนักงานที่ไม่มีสิทธิ์กำหนดต้นทุน
            p.cost = null
            if (p.specs) {
              delete p.specs.cost_dollar
              delete p.specs.cost_th_shipping
            }
          }
        })
      }
    }

    const { data, error } = await supabase
      .from('products')
      .upsert(chunk, { onConflict: 'sku' }) 
      .select('id')

    if (error) {
      console.error("Error upserting products chunk:", error.message)
      return { error: error.message }
    }
    totalSaved += (data?.length || 0)
  }

  revalidateAllProductAndPropsPaths()
  invalidateAdminTags(ADMIN_CACHE_TAGS.INVENTORY_META, ADMIN_CACHE_TAGS.FILTERS)
  const hasZenslabItems = cleanProductsArray.some((p: any) => isZenslabCategory(p?.category_id))
  const hasTerraItems = cleanProductsArray.some((p: any) => isTerraCategory(p?.category_id))
  if (hasZenslabItems && totalSaved > 0) {
    await revalidateZenslabCache({ scope: 'products' })
  }
  if (hasTerraItems && totalSaved > 0) {
    await revalidateTerraCache({ scope: 'products', reason: 'bulk-create-products' })
  }
  return { success: true, count: totalSaved }
}

// ✅ ฟังก์ชันตรวจว่า SKU ไหนมีในระบบแล้วบ้าง (แบ่ง Chunk ทีละ 100 เพื่อป้องกัน URL ยาวเกินจนเกิด Bad Request)
export async function checkExistingSkus(skus: string[]): Promise<{ existing: string[]; error?: string }> {
  try {
    if (!skus || skus.length === 0) return { existing: [] }

    const cleanSkus = Array.from(new Set(
      skus
        .map(s => String(s || '').trim())
        .filter(s => s.length > 0)
    ))

    if (cleanSkus.length === 0) return { existing: [] }

    const supabase = await createClient()
    const CHUNK_SIZE = 100
    let allExisting: string[] = []

    for (let i = 0; i < cleanSkus.length; i += CHUNK_SIZE) {
      const chunk = cleanSkus.slice(i, i + CHUNK_SIZE)
      const { data, error } = await supabase
        .from(TABLE_NAME)
        .select('sku')
        .in('sku', chunk)

      if (error) {
        console.error("Error checking SKUs chunk:", error)
        return { existing: allExisting, error: error.message }
      }

      if (data && data.length > 0) {
        allExisting = allExisting.concat(data.map((d: any) => d.sku))
      }
    }

    return { existing: allExisting }
  } catch (error) {
    console.error("Unexpected error checking SKUs:", error)
    return { existing: [], error: error instanceof Error ? error.message : 'ไม่สามารถเชื่อมต่อฐานข้อมูลได้' }
  }
}

// ✅ ฟังก์ชันตรวจว่า Collection Group ไหนมีในระบบแล้วบ้าง (แบ่ง Chunk ทีละ 100)
export async function checkExistingGroups(groupIds: string[]): Promise<{ existing: string[]; error?: string }> {
  try {
    if (!groupIds || groupIds.length === 0) return { existing: [] }
    
    const cleanGroupIds = Array.from(new Set(
      groupIds
        .map(g => String(g || '').trim())
        .filter(g => g.length > 0)
    ))

    if (cleanGroupIds.length === 0) return { existing: [] }

    const supabase = await createClient()
    const CHUNK_SIZE = 100
    let allExisting: string[] = []

    for (let i = 0; i < cleanGroupIds.length; i += CHUNK_SIZE) {
      const chunk = cleanGroupIds.slice(i, i + CHUNK_SIZE)
      const { data, error } = await supabase
        .from('collection_groups')
        .select('id')
        .in('id', chunk)

      if (error) {
        console.error("Error checking Groups chunk:", error)
        return { existing: allExisting, error: error.message }
      }

      if (data && data.length > 0) {
        allExisting = allExisting.concat(data.map((d: any) => d.id))
      }
    }

    return { existing: allExisting }
  } catch (error) {
    console.error("Unexpected error checking Groups:", error)
    return { existing: [], error: error instanceof Error ? error.message : 'ไม่สามารถเชื่อมต่อฐานข้อมูลได้' }
  }
}

// 🛡️ ฟังก์ชันตรวจสอบเงื่อนไขความปลอดภัยก่อนลบสินค้า
// 1. ยอดสต็อกต้องเป็น 0 ทุกสาขา (หากมีสต็อก != 0 ไม่ว่าบวกหรือลบ ห้ามลบเด็ดขาด)
// 2. ต้องไม่มีประวัติการเคลื่อนไหวสต็อก (stock_movements)
// 3. ต้องไม่มีประวัติการขายในคำสั่งซื้อ (order_items)
// 4. ต้องไม่มีแท็ก RFID ผูกค้างอยู่ (product_rfid_tags)
export async function validateProductsBeforeDelete(supabase: any, ids: (string | number)[]) {
  const numericIds = Array.from(new Set(ids.map(id => Number(id)).filter(id => !isNaN(id) && id > 0)))
  if (numericIds.length === 0) {
    return { canDelete: false, error: 'ไม่พบรายการสินค้าที่ระบุ' }
  }

  // 1. ดึงข้อมูลสินค้าที่ต้องการลบ
  const { data: products, error: pError } = await supabase
    .from(TABLE_NAME)
    .select('id, name, sku')
    .in('id', numericIds)

  if (pError) {
    return { canDelete: false, error: `ไม่สามารถดึงข้อมูลสินค้าเพื่อตรวจสอบได้: ${pError.message}` }
  }

  const productMap = new Map<number, { id: number; name: string; sku: string }>()
  products?.forEach((p: any) => productMap.set(p.id, { id: p.id, name: p.name || 'ไม่มีชื่อสินค้า', sku: p.sku || '-' }))

  // เก็บข้อผิดพลาดของแต่ละสินค้า: productId -> string[]
  const errorsByProduct = new Map<number, string[]>()
  const addError = (pId: number, msg: string) => {
    if (!errorsByProduct.has(pId)) errorsByProduct.set(pId, [])
    errorsByProduct.get(pId)!.push(msg)
  }

  // 2. ตรวจสอบสต็อก (Stock) - ถ้าสต็อกไม่ใช่ 0 (ไม่ว่าจะเป็นบวกหรือลบ เช่น 1 หรือ -1) ห้ามลบเด็ดขาด!
  const { data: stockRows, error: sError } = await supabase
    .from('stock')
    .select('product_id, branch_id, qty')
    .in('product_id', numericIds)

  if (!sError && stockRows) {
    for (const s of stockRows) {
      const qty = Number(s.qty) || 0
      if (qty !== 0) {
        addError(s.product_id, `มียอดสต็อกคงเหลือ ${qty} ชิ้น (ต้องมียอดสต็อกเป็น 0 ทุกสาขาเท่านั้นจึงจะลบได้)`)
      }
    }
  }

  // 3. ตรวจสอบประวัติการเคลื่อนไหวสต็อก (stock_movements)
  const [movementsBigint, movementsId] = await Promise.all([
    supabase.from('stock_movements').select('product_id_bigint').in('product_id_bigint', numericIds),
    supabase.from('stock_movements').select('product_id').in('product_id', numericIds)
  ])

  const movementCounts = new Map<number, number>()
  if (!movementsBigint.error && movementsBigint.data) {
    for (const m of movementsBigint.data) {
      const pId = Number(m.product_id_bigint)
      if (pId) movementCounts.set(pId, (movementCounts.get(pId) || 0) + 1)
    }
  }
  if (!movementsId.error && movementsId.data) {
    for (const m of movementsId.data) {
      const pId = Number(m.product_id)
      if (pId) movementCounts.set(pId, (movementCounts.get(pId) || 0) + 1)
    }
  }
  for (const [pId, count] of movementCounts.entries()) {
    addError(pId, `มีประวัติการเคลื่อนไหวสต็อก (Movement) ในระบบแล้ว ${count} รายการ เพื่อป้องกันประวัติคลังเสียหายจึงไม่อนุญาตให้ลบ`)
  }

  // 4. ตรวจสอบประวัติการขายใน Order (order_items)
  const { data: orderItems, error: oError } = await supabase
    .from('order_items')
    .select('product_id')
    .in('product_id', numericIds)

  if (!oError && orderItems && orderItems.length > 0) {
    const orderCounts = new Map<number, number>()
    for (const item of orderItems) {
      const pId = Number(item.product_id)
      if (pId) orderCounts.set(pId, (orderCounts.get(pId) || 0) + 1)
    }
    for (const [pId, count] of orderCounts.entries()) {
      addError(pId, `มีประวัติการขายในคำสั่งซื้อแล้ว ${count} รายการ`)
    }
  }

  // 5. ตรวจสอบแท็ก RFID (product_rfid_tags)
  const { data: rfidTags, error: rError } = await supabase
    .from('product_rfid_tags')
    .select('product_id')
    .in('product_id', numericIds)

  if (!rError && rfidTags && rfidTags.length > 0) {
    const rfidCounts = new Map<number, number>()
    for (const t of rfidTags) {
      const pId = Number(t.product_id)
      if (pId) rfidCounts.set(pId, (rfidCounts.get(pId) || 0) + 1)
    }
    for (const [pId, count] of rfidCounts.entries()) {
      addError(pId, `มีแท็ก RFID ผูกค้างอยู่ ${count} แท็ก`)
    }
  }

  // หากมีรายการใดติดเงื่อนไข ส่งข้อความแจ้งเตือนอย่างละเอียด
  if (errorsByProduct.size > 0) {
    const blockedCount = errorsByProduct.size
    if (numericIds.length === 1) {
      const pId = numericIds[0]
      const p = productMap.get(pId)
      const reasons = errorsByProduct.get(pId) || []
      return {
        canDelete: false,
        error: `ไม่สามารถลบสินค้าได้:\nสินค้า: "${p?.name || 'ไม่มีชื่อสินค้า'}" (SKU: ${p?.sku || '-'})\nสาเหตุ:\n${reasons.map(r => `• ${r}`).join('\n')}`
      }
    } else {
      const lines: string[] = []
      for (const [pId, reasons] of errorsByProduct.entries()) {
        const p = productMap.get(pId)
        lines.push(`• [${p?.sku || '-'}] ${p?.name || 'สินค้า'}: ${reasons.join(', ')}`)
      }
      return {
        canDelete: false,
        error: `ไม่สามารถลบสินค้าที่เลือกได้ (${blockedCount} จาก ${numericIds.length} รายการ ติดเงื่อนไขความปลอดภัย):\n\n${lines.join('\n')}\n\nกรุณาตรวจสอบข้อมูลก่อนดำเนินการอีกครั้งครับ`
      }
    }
  }

  return { canDelete: true, numericIds }
}

// ✅ ฟังก์ชันลบสินค้าหลายรายการพร้อมกัน (Bulk Delete ปลอดภัย เคลียร์ stock ที่เป็น 0 ก่อนลบ)
export async function deleteProductsBulk(ids: (string | number)[]) {
  const supabase = await createClient()
  await checkAuth(supabase)

  // 1. ตรวจสอบเงื่อนไขความปลอดภัยก่อนลบ
  const validation = await validateProductsBeforeDelete(supabase, ids)
  if (!validation.canDelete || !validation.numericIds) {
    return { error: validation.error }
  }

  const { numericIds } = validation

  // 2. เคลียร์แถวในตาราง stock ของสินค้าเหล่านี้ก่อน (ยอดสต็อกเป็น 0 ทุกสาขาเรียบร้อยแล้ว)
  const { error: stockDelError } = await supabase
    .from('stock')
    .delete()
    .in('product_id', numericIds)

  if (stockDelError) {
    console.error("Stock delete error before product deletion:", stockDelError.message)
    return { error: `เกิดข้อผิดพลาดในการเคลียร์ข้อมูลสต็อก: ${stockDelError.message}` }
  }

  // 3. ลบสินค้าออกจากตาราง products
  const { error } = await supabase
    .from(TABLE_NAME)
    .delete()
    .in('id', numericIds)

  if (error) {
    console.error("Bulk delete error:", error.message)
    return { error: `เกิดข้อผิดพลาดในการลบสินค้า: ${error.message}` }
  }

  // 4. ล้างแคชตัวเลือกฟิลเตอร์
  for (const key of Object.keys(filterOptionsCache)) {
    delete filterOptionsCache[key]
  }

  revalidateAllProductAndPropsPaths()
  invalidateAdminTags(ADMIN_CACHE_TAGS.INVENTORY_META, ADMIN_CACHE_TAGS.FILTERS)
  await Promise.allSettled([
    revalidateZenslabCache({ scope: 'products', productIds: numericIds }),
    revalidateTerraCache({ scope: 'products', productIds: numericIds, reason: 'bulk-delete-products' }),
  ])
  return { success: true }
}

// ✅ ดึงข้อมูลกลุ่มคอลเลกชันพร้อมจำนวนสินค้าในแต่ละกลุ่ม
export async function getCollectionGroupsWithCounts(tag: 'furniture' | 'prop') {
  const supabase = await createClient()
  
  const { data, error } = await supabase
    .from('collection_groups')
    .select('*, products(id)')
    .eq('tag', tag)
    .order('created_at', { ascending: false })

  if (error) {
    console.error("Error fetching collection groups:", error.message)
    return { data: [], error: error.message }
  }

  const processed = (data || []).map((g: any) => ({
    id: g.id,
    name: g.name,
    description: g.description,
    product_sup: g.product_sup,
    cover_image_url: g.cover_image_url,
    image_url: g.cover_image_url || g.image_url,
    tag: g.tag,
    itemCount: g.products?.length || 0
  }))

  return { data: processed, error: null }
}

// ✅ ลบกลุ่มสินค้า (Cascade ลบสินค้าภายในผ่านทางโค้ดเท่านั้น โดยผ่านเงื่อนไขความปลอดภัย)
export async function deleteCollectionGroup(groupId: string) {
  const supabase = await createClient()
  await checkAuth(supabase)

  // 1. ดึงข้อมูลสินค้าที่ผูกอยู่กับกลุ่มนี้
  const { data: productsInGroup, error: fetchError } = await supabase
    .from(TABLE_NAME)
    .select('id')
    .eq('collection_group_id', groupId)

  if (fetchError) return { error: fetchError.message }

  if (productsInGroup && productsInGroup.length > 0) {
    const productIds = productsInGroup.map((p: any) => p.id)
    
    // 2. ลบสินค้าภายในกลุ่มด้วย bulk delete ที่มี validation
    const deleteRes = await deleteProductsBulk(productIds)
    if (deleteRes.error) {
      return { error: `ไม่สามารถลบกลุ่มสินค้าได้ เนื่องจากติดเงื่อนไขของสินค้าภายในกลุ่ม:\n${deleteRes.error}` }
    }
  }

  // 3. ลบกลุ่มคอลเลกชันสินค้า
  const { error: groupDeleteError } = await supabase
    .from('collection_groups')
    .delete()
    .eq('id', groupId)

  if (groupDeleteError) {
    return { error: groupDeleteError.message }
  }

  revalidateAllProductAndPropsPaths()
  invalidateAdminTags(ADMIN_CACHE_TAGS.INVENTORY_META, ADMIN_CACHE_TAGS.FILTERS)
  return { success: true }
}
