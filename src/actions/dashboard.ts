"use server"

import { createClient } from "../lib/supabase/server"
import { resolveCategoryInfo } from "../lib/propFilterModel"
import { type DashboardBrandKey, isMatchingBrand } from "../lib/dashboardBrand"
import { parseDashboardBranchIds } from "../lib/dashboardBranch"
import { getCachedProductsMapByIds } from "@/lib/cached-product-lookup"
import {
  type DamageReasonCategory,
  type DashboardDamageCategoryStats,
  classifyDamageReason,
} from "@/lib/damage-classification"

export type { DashboardBrandKey } from "../lib/dashboardBrand"

export interface DashboardCategorySubItem {
  key: string
  name: string
  thaiName?: string
  quantity: number
  grossSales: number
  discountAmount: number
  netBeforeVat: number
  vatAmount: number
  sales: number
  billCount: number
  shareOfParent: number
}

export interface DashboardBrandSummary {
  key: 'ZENSLAB' | 'TERRA' | 'EMBER_ASH'
  name: string
  thaiName: string
  groupType: 'wood' | 'prop' | 'furniture'
  grossSales: number
  totalDiscount: number
  netBeforeVat: number
  totalVat: number
  netSales: number
  billCount: number
  quantity: number
  shareOfTotal: number
}

export interface DashboardCategorySummary {
  key: string
  name: string
  thaiName: string
  groupType: 'prop' | 'furniture' | 'wood' | 'other'
  quantity: number
  grossSales: number
  discountAmount: number
  discountPercent: number
  netBeforeVat: number
  vatAmount: number
  sales: number
  billCount: number
  shareOfTotal: number
  subcategories: DashboardCategorySubItem[]
}

export interface DashboardBranchSummary {
  id: number
  name: string
  billCount: number
  grossSales: number
  netBeforeVat: number
  netSales: number
  totalDiscount: number
  totalVat: number
  cancelledCount: number
  cancelledSales: number
  lastSaleAt: string | null
}

export interface DashboardOrder {
  id: number
  orderCode: string
  createdAt: string
  completedAt?: string | null
  branchName: string
  subtotal: number
  discountAmount: number
  discountPercent: number
  netBeforeVat: number
  vatAmount: number
  totalAmount: number
  status: string
  shippingCost?: number
  shippingWaived?: boolean
  shippingPayer?: 'COMPANY' | 'CUSTOMER' | 'NONE'
  isDropShip?: boolean
  dropShipAmount?: number
  dropShipBranchNames?: string[]
  isDeposit?: boolean
  depositAmount?: number
  remainingBalance?: number
  depositPaid?: boolean
  balancePaid?: boolean
}

export interface DashboardShippingSummary {
  companyPaidCount: number
  companyPaidTotal: number
  customerPaidCount: number
  customerPaidTotal: number
}

export interface DashboardProductSummary {
  key: string
  name: string
  sku: string | null
  imageUrl: string | null
  groupType?: 'prop' | 'furniture' | 'wood' | 'other'
  categoryKey?: string | null
  categoryName?: string | null
  categoryThaiName?: string | null
  quantity: number
  grossSales: number
  discountAmount: number
  discountPercent: number
  netBeforeVat: number
  vatAmount: number
  sales: number
  billCount: number
  lastSaleAt: string | null
}

export interface DashboardAvailableBranch {
  id: number
  name: string
}

export interface VatOrderItem {
  id: number
  orderCode: string
  totalAmount: number
  subtotal: number
  discountAmount: number
  netBeforeVat: number
  vatAmount: number
}

export interface DashboardVatBreakdown {
  totalVat: number
  totalSales: number
  netSalesBeforeVat: number
  includedVat: {
    billCount: number
    salesAmount: number
    netBeforeVat: number
    vatAmount: number
    orders: VatOrderItem[]
  }
  excludedVat: {
    billCount: number
    salesAmount: number
    netBeforeVat: number
    vatAmount: number
    orders: VatOrderItem[]
  }
}

export interface DashboardDamageItem {
  id: number
  productId?: number
  productName: string
  productSku: string
  productBarcode?: string
  productImageUrl?: string
  qty: number
  reason: string
  category: DamageReasonCategory
  branchId: number
  branchName: string
  cost: number
  price: number
  totalCost: number
  totalRetail: number
  recordedBy: string
  createdAt: string
  rfidTag?: string
}

export interface DashboardDamageSummary {
  totalQty: number
  totalRecords: number
  totalCostValue: number
  totalRetailValue: number
  items: DashboardDamageItem[]
  actualBroken: DashboardDamageCategoryStats
  duplicateStock: DashboardDamageCategoryStats
  factoryOut: DashboardDamageCategoryStats
  staffGift: DashboardDamageCategoryStats
  other: DashboardDamageCategoryStats
  nonDamageAdjustment: DashboardDamageCategoryStats
}

export interface DashboardDayOrder {
  id: number
  orderCode: string
  time: string
  amount: number
  status: string
}

export interface DashboardDaySale {
  dateStr: string
  day: number
  dayOfWeek: string
  amount: number
  billCount: number
  orders: DashboardDayOrder[]
}

export interface DashboardMonthBreakdown {
  monthKey: string
  year: number
  month: number
  label: string
  fullLabel: string
  totalAmount: number
  billCount: number
  daysCount: number
  days: DashboardDaySale[]
}

export interface DashboardTrendPoint {
  label: string
  fullLabel?: string
  amount: number
  billCount?: number
  key?: string
}

export interface DashboardSalesTrend {
  title: string
  subtitle: string
  mode: "hourly" | "daily" | "monthly"
  points: DashboardTrendPoint[]
  totalAmount: number
}

export interface DashboardData {
  summary: {
    grossSales: number
    netSales: number
    totalDiscount: number
    totalVat: number
    netSalesBeforeVat: number
    billCount: number
    cancelledCount: number
    cancelledSales: number
    cancelledGrossSales?: number
    cancelledDiscount?: number
    cancelledVat?: number
    cancelledNetBeforeVat?: number
    cancelledBranchCount?: number
    pendingCount: number
    pendingSales: number
    pendingGrossSales?: number
    pendingDiscount?: number
    pendingVat?: number
    pendingNetBeforeVat?: number
    pendingBranchCount?: number
    dropShipCount: number
    dropShipSales: number
    dropShipGrossSales?: number
    dropShipDiscount?: number
    dropShipBranchCount?: number
    branchCount: number
  }
  brandSummaries: DashboardBrandSummary[]
  vatBreakdown: DashboardVatBreakdown
  damageSummary: DashboardDamageSummary
  shippingSummary: DashboardShippingSummary
  branches: DashboardBranchSummary[]
  availableBranches: DashboardAvailableBranch[]
  categories: DashboardCategorySummary[]
  products: DashboardProductSummary[]
  monthlySales: { label: string; amount: number; monthKey?: string }[]
  monthlyBreakdowns: DashboardMonthBreakdown[]
  recentOrders: DashboardOrder[]
  salesTrend?: DashboardSalesTrend
  error: string | null
}

const emptyDashboard = (error: string | null = null): DashboardData => ({
  summary: { grossSales: 0, netSales: 0, totalDiscount: 0, totalVat: 0, netSalesBeforeVat: 0, billCount: 0, cancelledCount: 0, cancelledSales: 0, pendingCount: 0, pendingSales: 0, dropShipCount: 0, dropShipSales: 0, branchCount: 0 },
  brandSummaries: [],
  vatBreakdown: {
    totalVat: 0,
    totalSales: 0,
    netSalesBeforeVat: 0,
    includedVat: { billCount: 0, salesAmount: 0, netBeforeVat: 0, vatAmount: 0, orders: [] },
    excludedVat: { billCount: 0, salesAmount: 0, netBeforeVat: 0, vatAmount: 0, orders: [] },
  },
  damageSummary: {
    totalQty: 0,
    totalRecords: 0,
    totalCostValue: 0,
    totalRetailValue: 0,
    items: [],
    actualBroken: { qty: 0, cost: 0, retail: 0, recordCount: 0 },
    duplicateStock: { qty: 0, cost: 0, retail: 0, recordCount: 0 },
    factoryOut: { qty: 0, cost: 0, retail: 0, recordCount: 0 },
    staffGift: { qty: 0, cost: 0, retail: 0, recordCount: 0 },
    other: { qty: 0, cost: 0, retail: 0, recordCount: 0 },
    nonDamageAdjustment: { qty: 0, cost: 0, retail: 0, recordCount: 0 },
  },
  shippingSummary: {
    companyPaidCount: 0,
    companyPaidTotal: 0,
    customerPaidCount: 0,
    customerPaidTotal: 0,
  },
  branches: [],
  availableBranches: [],
  categories: [],
  products: [],
  monthlySales: [],
  monthlyBreakdowns: [],
  recentOrders: [],
  salesTrend: {
    title: "แนวโน้มยอดขาย",
    subtitle: "ไม่พบข้อมูล",
    mode: "monthly",
    points: [],
    totalAmount: 0,
  },
  error,
})

function normalizeCategoryString(str: string): string {
  try {
    return decodeURIComponent(str).trim().toLowerCase()
  } catch {
    return str.trim().toLowerCase()
  }
}

function isMatchingCategoryKey(catInfo: ReturnType<typeof resolveCategoryInfo>, targetKey: string): boolean {
  if (!targetKey || targetKey === "ALL") return true
  const target = normalizeCategoryString(targetKey)
  return (
    normalizeCategoryString(catInfo.mainKey) === target ||
    normalizeCategoryString(catInfo.mainLabel) === target ||
    normalizeCategoryString(catInfo.subKey) === target ||
    normalizeCategoryString(catInfo.subLabel) === target
  )
}

export async function getDashboardData(
  requestedBranchId = "ALL",
  dateFrom?: string,
  dateTo?: string,
  selectedCategoryKey = "ALL",
  periodType?: "daily" | "monthly" | "yearly" | "custom" | "all",
  selectedBrand = "ALL"
): Promise<DashboardData> {
  const supabase = await createClient()

  try {
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return emptyDashboard("กรุณาเข้าสู่ระบบก่อนดู Dashboard")

    const { data: profile } = await supabase
      .from("profiles")
      .select("role, branch_id")
      .eq("user_id", user.id)
      .single()

    const isAdmin = profile?.role === "admin"
    const selectedBranchIds = isAdmin ? parseDashboardBranchIds(requestedBranchId) : []
    const selectedBranchSet = new Set(selectedBranchIds)

    let branchesQuery = supabase
      .from("branches")
      .select("id, branch_name")
      .order("id", { ascending: true })

    let ordersQuery = supabase
      .from("orders")
      .select(`
        id,
        order_code,
        created_at,
        branch_id,
        subtotal,
        discount_amount,
        vat_amount,
        total_amount,
        status,
        discount_snapshot,
        branches!orders_branch_fk ( branch_name ),
        order_items (
          product_id,
          qty,
          price_at_sale,
          total_item_amount,
          discount_amount_per_piece,
          fulfill_branch_id,
          branches:fulfill_branch_id ( branch_name )
        )
      `)
      .order("created_at", { ascending: false })

    let damageQuery = supabase
      .from("damaged_goods_records")
      .select(`
        id,
        product_id,
        qty,
        reason,
        rfid_tag,
        recorded_by_name,
        created_at,
        branch_id,
        branches ( id, branch_name ),
        profiles!damaged_goods_records_profile_fk ( full_name )
      `)
      .order("created_at", { ascending: false })

    // ผู้ดูแลเห็นทุกสาขา ส่วน role อื่นจะเห็นเฉพาะสาขาที่ผูกกับบัญชี
    if (!isAdmin && profile?.branch_id) {
      branchesQuery = branchesQuery.eq("id", profile.branch_id)
      ordersQuery = ordersQuery.eq("branch_id", profile.branch_id)
      damageQuery = damageQuery.eq("branch_id", profile.branch_id)
    }

    // กำหนด date range เฉพาะเมื่อมีการระบุ dateFrom และ dateTo (ถ้าไม่ระบุ หรือส่ง "ALL" หมายถึง ทุกช่วงเวลา)
    const isAllTime = !dateFrom || dateFrom === "ALL"
    if (!isAllTime && dateTo) {
      damageQuery = damageQuery
        .gte("created_at", dateFrom)
        .lte("created_at", dateTo)
    }

    if (selectedBranchIds.length === 1) {
      ordersQuery = ordersQuery.eq("branch_id", selectedBranchIds[0])
      damageQuery = damageQuery.eq("branch_id", selectedBranchIds[0])
    } else if (selectedBranchIds.length > 1) {
      ordersQuery = ordersQuery.in("branch_id", selectedBranchIds)
      damageQuery = damageQuery.in("branch_id", selectedBranchIds)
    }

    const [
      { data: branches, error: branchesError },
      { data: orders, error: ordersError },
      { data: damageRecords }
    ] = await Promise.all([
      branchesQuery,
      ordersQuery,
      damageQuery,
    ])

    if (branchesError) throw new Error(branchesError.message)
    if (ordersError) throw new Error(ordersError.message)

    // ⚡ ดึงข้อมูลสินค้าเฉพาะ product_id ในออเดอร์และของชำรุดเหล่านี้จาก Cache (ไม่ต้อง Join SQL ให้ช้า)
    const allProductIds = [
      ...(orders || []).flatMap((o: any) => (o.order_items || []).map((i: any) => i.product_id)),
      ...(damageRecords || []).map((d: any) => (d as any).product_id),
    ]
    const productMetaMap = await getCachedProductsMapByIds(allProductIds)

    const availableBranches = (branches || []).map((branch: { id: number; branch_name: string | null }) => ({
      id: branch.id,
      name: branch.branch_name || `สาขา ${branch.id}`,
    }))
    const branchesForSummary = selectedBranchIds.length === 0
      ? branches || []
      : (branches || []).filter((branch: { id: number }) => selectedBranchSet.has(branch.id))
    const branchMap = new Map<number, DashboardBranchSummary>()
    ;(branchesForSummary || []).forEach((branch: { id: number; branch_name: string | null }) => {
      branchMap.set(branch.id, {
        id: branch.id,
        name: branch.branch_name || `สาขา ${branch.id}`,
        billCount: 0,
        grossSales: 0,
        netBeforeVat: 0,
        netSales: 0,
        totalDiscount: 0,
        totalVat: 0,
        cancelledCount: 0,
        cancelledSales: 0,
        lastSaleAt: null,
      })
    })

    let grossSales = 0
    let netSales = 0
    let totalDiscount = 0
    let totalVat = 0
    let billCount = 0
    let cancelledCount = 0
    let cancelledSales = 0
    let cancelledGrossSales = 0
    let cancelledDiscount = 0
    let cancelledVat = 0
    let cancelledNetBeforeVat = 0
    const cancelledBranchSet = new Set<number>()

    let pendingCount = 0
    let pendingSales = 0
    let pendingGrossSales = 0
    let pendingDiscount = 0
    let pendingVat = 0
    let pendingNetBeforeVat = 0
    const pendingBranchSet = new Set<number>()

    let dropShipCount = 0
    let dropShipSales = 0
    let dropShipGrossSales = 0
    let dropShipDiscount = 0
    const dropShipBranchSet = new Set<number>()

    let companyPaidCount = 0
    let companyPaidTotal = 0
    let customerPaidCount = 0
    let customerPaidTotal = 0
    const monthlyMap = new Map<string, number>()
    const productMap = new Map<string, DashboardProductSummary>()
    type CategoryMapEntry = {
      key: string
      name: string
      thaiName: string
      groupType: 'prop' | 'furniture' | 'wood' | 'other'
      quantity: number
      grossSales: number
      discountAmount: number
      netBeforeVat: number
      vatAmount: number
      sales: number
      billOrderIds: Set<number>
      subcategories: Map<string, {
        key: string
        name: string
        thaiName?: string
        quantity: number
        grossSales: number
        discountAmount: number
        netBeforeVat: number
        vatAmount: number
        sales: number
        billOrderIds: Set<number>
      }>
    }
    const categoryMap = new Map<string, CategoryMapEntry>()
    const brandTracker = {
      ZENSLAB: {
        key: 'ZENSLAB' as const,
        name: 'ZenSlab',
        thaiName: 'สแลป & ไม้ดิบ',
        groupType: 'wood' as const,
        grossSales: 0,
        discountAmount: 0,
        netBeforeVat: 0,
        vatAmount: 0,
        sales: 0,
        billOrderIds: new Set<number>(),
        quantity: 0,
      },
      TERRA: {
        key: 'TERRA' as const,
        name: 'Terra',
        thaiName: 'พร็อพของแต่งบ้าน',
        groupType: 'prop' as const,
        grossSales: 0,
        discountAmount: 0,
        netBeforeVat: 0,
        vatAmount: 0,
        sales: 0,
        billOrderIds: new Set<number>(),
        quantity: 0,
      },
      EMBER_ASH: {
        key: 'EMBER_ASH' as const,
        name: 'Ember & Ash',
        thaiName: 'เฟอร์นิเจอร์',
        groupType: 'furniture' as const,
        grossSales: 0,
        discountAmount: 0,
        netBeforeVat: 0,
        vatAmount: 0,
        sales: 0,
        billOrderIds: new Set<number>(),
        quantity: 0,
      },
    }
    const recentOrders: DashboardOrder[] = []
    const validOrdersForTrend: {
      bkkYear: number
      bkkMonth: number
      bkkDay: number
      bkkHour: number
      dateStr: string
      amount: number
    }[] = []

    const now = new Date()
    const monthKeyMap = new Map<string, DashboardMonthBreakdown>()
    const thaiDayNames = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."]

    // เริ่มต้นเตรียมข้อมูลย้อนหลัง 12 เดือน (รวมเดือนปัจจุบัน)
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
      const year = d.getFullYear()
      const month = d.getMonth() + 1
      const monthKey = `${year}-${String(month).padStart(2, "0")}`
      const daysInMonth = new Date(year, month, 0).getDate()
      const label = d.toLocaleDateString("th-TH", { month: "short", year: "numeric" })
      const fullLabel = d.toLocaleDateString("th-TH", { month: "long", year: "numeric" })

      const dayList: DashboardDaySale[] = []
      for (let day = 1; day <= daysInMonth; day++) {
        const dayDate = new Date(year, month - 1, day)
        const dateStr = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
        dayList.push({
          dateStr,
          day,
          dayOfWeek: thaiDayNames[dayDate.getDay()],
          amount: 0,
          billCount: 0,
          orders: [],
        })
      }

      monthKeyMap.set(monthKey, {
        monthKey,
        year,
        month,
        label,
        fullLabel,
        totalAmount: 0,
        billCount: 0,
        daysCount: daysInMonth,
        days: dayList,
      })
    }

    const isAllCategory = !selectedCategoryKey || selectedCategoryKey === "ALL"

    const includedOrders: VatOrderItem[] = []
    const excludedOrders: VatOrderItem[] = []
    let includedSales = 0
    let includedVat = 0
    let includedNet = 0
    let excludedSales = 0
    let excludedVat = 0
    let excludedNet = 0

    ;(orders || []).forEach((order: {
      id: number
      order_code: string | null
      created_at: string
      branch_id: number
      subtotal: number | null
      discount_amount: number | null
      vat_amount: number | null
      total_amount: number | null
      status: string | null
      discount_snapshot?: any
      branches: { branch_name: string | null }[] | null
      order_items: {
        product_id: number | null
        qty: number | null
        price_at_sale: number | null
        total_item_amount: number | null
        discount_amount_per_piece: number | null
        fulfill_branch_id?: number | null
        branches?: { branch_name: string | null } | { branch_name: string | null }[] | null
        products?: { name: string | null; sku: string | null; image_url: string | null; price?: number | null } | { name: string | null; sku: string | null; image_url: string | null; price?: number | null }[] | null
      }[] | null
    }) => {
      const branchId = Number(order.branch_id)
      const amount = Number(order.total_amount) || 0
      const discount = Number(order.discount_amount) || 0
      const orderSubtotal = Number(order.subtotal) > 0 ? Number(order.subtotal) : (amount + discount)
      const status = String(order.status || "")
      const isCancelled = status === "CANCELLED"
      const isPending = status === "PENDING"
      const isCompleted = status === "COMPLETED" || status === "PROCESSING"

      // 🌟 คำนวณวันขายจริง / วันรับชำระเงิน (Sales Date) vs วันจัดส่งสำเร็จ (Delivery Date)
      let snapCompletedAt: string | null = null
      let snapPaidAt: string | null = null
      if (order.discount_snapshot) {
        const snap = typeof order.discount_snapshot === "string"
          ? (() => { try { return JSON.parse(order.discount_snapshot) } catch { return {} } })()
          : order.discount_snapshot
        snapCompletedAt = snap?.completed_at || snap?.delivered_at || null
        snapPaidAt = snap?.paid_at || null
      }
      const isPaid = status === "COMPLETED" || status === "PROCESSING"
      const completedAt = snapCompletedAt || (isPaid ? order.created_at : null)
      // 🌟 ยอดขายบน Dashboard ยึดตาม "วันขายจริง/วันรับชำระเงิน" เป็นหลัก 100%
      // บิลขายสำเร็จ วันที่เกิดยอดขายคือวันรับเงิน (snapPaidAt หรือ order.created_at)
      // ส่วน completedAt (วันส่งของสำเร็จ) ยังคงเก็บไว้ดูประวัติการขนส่ง ไม่เอามาดึงยอดขายข้ามเดือน
      const effectiveOrderDate = snapPaidAt || order.created_at

      // ตรวจสอบช่วงเวลา (dateFrom, dateTo) ด้วย effectiveOrderDate
      if (!isAllTime && dateFrom && dateTo) {
        const effTime = new Date(effectiveOrderDate).getTime()
        const fromTime = new Date(dateFrom).getTime()
        const toTime = new Date(dateTo).getTime()
        if (effTime < fromTime || effTime > toTime) {
          return // ข้ามออเดอร์นี้เพราะไม่อยู่ในช่วงเวลาที่เลือก
        }
      }
      // คำนวณ VAT 7% จากยอดสุทธิ (ถ้าระบุ vat_amount > 0 ให้ใช้ค่านั้น หรือคำนวณตามสูตร Included VAT 7%: total - total/1.07)
      const orderVat = Number(order.vat_amount) > 0
        ? Number(order.vat_amount)
        : (amount - (amount / 1.07))
      const branch = branchMap.get(branchId)

      // คำนวณยอดจัดส่งข้ามสาขา (Drop Ship) ของออเดอร์นี้
      let orderMyBranchRevenue = 0
      let orderOtherBranchRevenue = 0
      const orderRemoteBranchNames: string[] = []

      order.order_items?.forEach((item: any) => {
        const fulfillBranchId = item.fulfill_branch_id
        const itemTotal = Number(item.total_item_amount) || 0
        const fulfillBranchName = item.branches?.branch_name || null

        if (fulfillBranchId && Number(fulfillBranchId) !== branchId) {
          orderOtherBranchRevenue += itemTotal
          if (fulfillBranchName && !orderRemoteBranchNames.includes(fulfillBranchName)) {
            orderRemoteBranchNames.push(fulfillBranchName)
          }
        } else {
          orderMyBranchRevenue += itemTotal
        }
      })

      // สัดส่วนส่วนลดของบิลนี้ (ถ้ามี เช่น คูปอง หรือส่วนลดท้ายบิล)
      const billDiscountRatio = orderSubtotal > 0 && discount > 0
        ? Math.min(1, Math.max(0, discount / orderSubtotal))
        : 0

      // 1. ประมวลผล order_items ก่อน เพื่อจัดกลุ่ม categoryMap, productMap และคำนวณยอดที่ตรงกับหมวดหมู่ที่เลือก
      let orderCatGross = 0
      let orderCatDiscount = 0
      let orderCatNet = 0
      let orderCatVat = 0
      let orderCatNetBeforeVat = 0
      let orderCatOtherBranchRevenue = 0
      let hasMatchingItemInOrder = false

      order.order_items?.forEach((item) => {
        const product = (item.product_id ? productMetaMap.get(item.product_id) : undefined) ||
          (Array.isArray((item as any).products) ? (item as any).products[0] : (item as any).products)
        const productKey = String(item.product_id ?? product?.sku ?? product?.name ?? "unknown")
        const current: DashboardProductSummary = productMap.get(productKey) || {
          key: productKey,
          name: product?.name || "ไม่พบชื่อสินค้า",
          sku: product?.sku || null,
          imageUrl: product?.image_url || null,
          categoryKey: null,
          categoryName: null,
          categoryThaiName: null,
          quantity: 0,
          grossSales: 0,
          discountAmount: 0,
          discountPercent: 0,
          netBeforeVat: 0,
          vatAmount: 0,
          sales: 0,
          billCount: 0,
          lastSaleAt: null,
        }

        const itemQty = Number(item.qty) || 0
        const itemTotalAmount = Number(item.total_item_amount) || 0
        const itemPriceAtSale = Number(item.price_at_sale) || (itemQty > 0 ? (itemTotalAmount / itemQty) : 0)
        const itemDiscountPerPiece = Number((item as any).discount_amount_per_piece) || 0

        // ยอดก่อนลด (Gross) ของรายการนี้: ราคาเต็ม x จำนวนชิ้น
        let itemGross = (itemPriceAtSale + itemDiscountPerPiece) * itemQty
        if (itemGross <= 0 && Number((product as any)?.price) > 0) {
          itemGross = Number((product as any)?.price) * itemQty
        }
        if (itemGross < itemTotalAmount) {
          itemGross = itemTotalAmount
        }

        // ยอดหลังลด (Net) ของสินค้ารายการนี้ (รวม VAT)
        const itemNet = billDiscountRatio > 0
          ? Math.round(itemGross * (1 - billDiscountRatio) * 100) / 100
          : (itemDiscountPerPiece > 0 ? itemTotalAmount : (itemGross > 0 ? itemGross : itemTotalAmount))

        const itemDiscount = Math.max(0, Math.round((itemGross - itemNet) * 100) / 100)

        // คำนวณ VAT (7%) ของรายการนี้ตามสัดส่วนของบิล
        const itemVat = amount > 0
          ? Math.round((itemNet / amount) * orderVat * 100) / 100
          : 0
        // ยอดก่อน VAT ของรายการนี้ (ไม่รวมภาษี)
        const itemNetBeforeVat = Math.max(0, Math.round((itemNet - itemVat) * 100) / 100)

        const catInfo = resolveCategoryInfo(product)
        const itemMatchesCategory = isMatchingCategoryKey(catInfo, selectedCategoryKey)
        const itemMatchesBrand = isMatchingBrand(catInfo.groupType, selectedBrand)

        if (itemMatchesCategory && itemMatchesBrand) {
          hasMatchingItemInOrder = true
          orderCatGross += itemGross
          orderCatDiscount += itemDiscount
          orderCatNet += itemNet
          orderCatVat += itemVat
          orderCatNetBeforeVat += itemNetBeforeVat
          if (item.fulfill_branch_id && Number(item.fulfill_branch_id) !== branchId) {
            orderCatOtherBranchRevenue += Number(item.total_item_amount) || 0
          }
        }

        if (!isCancelled && !isPending) {
          current.groupType = catInfo.groupType
          current.quantity += itemQty
          current.grossSales += itemGross
          current.discountAmount += itemDiscount
          current.netBeforeVat += itemNetBeforeVat
          current.vatAmount += itemVat
          current.sales += itemNet
          current.billCount += 1
          if (!current.lastSaleAt || new Date(effectiveOrderDate) > new Date(current.lastSaleAt)) {
            current.lastSaleAt = effectiveOrderDate
          }

          // 🏢 บันทึกสถิติแยกตามแบรนด์
          if (catInfo.groupType === 'wood') {
            brandTracker.ZENSLAB.quantity += itemQty
            brandTracker.ZENSLAB.grossSales += itemGross
            brandTracker.ZENSLAB.discountAmount += itemDiscount
            brandTracker.ZENSLAB.netBeforeVat += itemNetBeforeVat
            brandTracker.ZENSLAB.vatAmount += itemVat
            brandTracker.ZENSLAB.sales += itemNet
            brandTracker.ZENSLAB.billOrderIds.add(order.id)
          } else if (catInfo.groupType === 'prop') {
            brandTracker.TERRA.quantity += itemQty
            brandTracker.TERRA.grossSales += itemGross
            brandTracker.TERRA.discountAmount += itemDiscount
            brandTracker.TERRA.netBeforeVat += itemNetBeforeVat
            brandTracker.TERRA.vatAmount += itemVat
            brandTracker.TERRA.sales += itemNet
            brandTracker.TERRA.billOrderIds.add(order.id)
          } else if (catInfo.groupType === 'furniture') {
            brandTracker.EMBER_ASH.quantity += itemQty
            brandTracker.EMBER_ASH.grossSales += itemGross
            brandTracker.EMBER_ASH.discountAmount += itemDiscount
            brandTracker.EMBER_ASH.netBeforeVat += itemNetBeforeVat
            brandTracker.EMBER_ASH.vatAmount += itemVat
            brandTracker.EMBER_ASH.sales += itemNet
            brandTracker.EMBER_ASH.billOrderIds.add(order.id)
          }

          // 🏷️ จัดกลุ่มหมวดหมู่ขายดี (Best-Selling Categories)
          current.categoryKey = catInfo.mainKey
          current.categoryName = catInfo.mainLabel
          current.categoryThaiName = catInfo.mainThaiLabel
          productMap.set(productKey, current)

          let catEntry = categoryMap.get(catInfo.mainKey)
          if (!catEntry) {
            catEntry = {
              key: catInfo.mainKey,
              name: catInfo.mainLabel,
              thaiName: catInfo.mainThaiLabel,
              groupType: catInfo.groupType,
              quantity: 0,
              grossSales: 0,
              discountAmount: 0,
              netBeforeVat: 0,
              vatAmount: 0,
              sales: 0,
              billOrderIds: new Set<number>(),
              subcategories: new Map(),
            }
            categoryMap.set(catInfo.mainKey, catEntry)
          }

          catEntry.quantity += itemQty
          catEntry.grossSales += itemGross
          catEntry.discountAmount += itemDiscount
          catEntry.netBeforeVat += itemNetBeforeVat
          catEntry.vatAmount += itemVat
          catEntry.sales += itemNet
          catEntry.billOrderIds.add(order.id)

          // จัดกลุ่มหมวดหมู่ย่อย (Subcategories)
          let subEntry = catEntry.subcategories.get(catInfo.subKey)
          if (!subEntry) {
            subEntry = {
              key: catInfo.subKey,
              name: catInfo.subLabel,
              thaiName: catInfo.subThaiLabel,
              quantity: 0,
              grossSales: 0,
              discountAmount: 0,
              netBeforeVat: 0,
              vatAmount: 0,
              sales: 0,
              billOrderIds: new Set<number>(),
            }
            catEntry.subcategories.set(catInfo.subKey, subEntry)
          }

          subEntry.quantity += itemQty
          subEntry.grossSales += itemGross
          subEntry.discountAmount += itemDiscount
          subEntry.netBeforeVat += itemNetBeforeVat
          subEntry.vatAmount += itemVat
          subEntry.sales += itemNet
          subEntry.billOrderIds.add(order.id)
        }
      })

      // กำหนดยอดของบิลนี้ที่จะนำไปรวมในภาพรวม
      let effGross = orderSubtotal
      let effDiscount = discount
      let effNet = amount
      let effVat = orderVat
      let effNetBeforeVat = Math.max(0, amount - orderVat)
      let shouldIncludeOrder = true

      const isFiltered = !isAllCategory || (selectedBrand && selectedBrand !== "ALL")

      if (isFiltered) {
        if (!hasMatchingItemInOrder) {
          shouldIncludeOrder = false
        } else {
          effGross = orderCatGross
          effDiscount = orderCatDiscount
          effNet = orderCatNet
          effVat = orderCatVat
          effNetBeforeVat = orderCatNetBeforeVat
        }
      }

      if (shouldIncludeOrder) {
        if (branch) {
          if (isCancelled) {
            branch.cancelledCount += 1
            branch.cancelledSales += effNet > 0 ? effNet : effGross
          } else if (isPending) {
            // บิลรอคิดเงิน ไม่รวมในยอดสำเร็จของสาขา
          } else {
            branch.billCount += 1
            branch.grossSales += effGross
            branch.netSales += effNet
            branch.totalDiscount += effDiscount
            branch.totalVat += effVat
            branch.netBeforeVat += effNetBeforeVat
          }
          if (!branch.lastSaleAt || new Date(effectiveOrderDate) > new Date(branch.lastSaleAt)) {
            branch.lastSaleAt = effectiveOrderDate
          }
        }

        const effDropShip = isFiltered ? orderCatOtherBranchRevenue : orderOtherBranchRevenue
        if (!isCancelled && effDropShip > 0) {
          dropShipCount += 1
          dropShipSales += effDropShip
          dropShipGrossSales += effGross
          dropShipDiscount += effDiscount
          if (order.branch_id) dropShipBranchSet.add(order.branch_id)
        }

        if (isCancelled) {
          cancelledCount += 1
          cancelledSales += effNet > 0 ? effNet : effGross
          cancelledGrossSales += effGross
          cancelledDiscount += effDiscount
          cancelledVat += effVat
          cancelledNetBeforeVat += effNetBeforeVat
          if (order.branch_id) cancelledBranchSet.add(order.branch_id)
        } else if (isPending) {
          pendingCount += 1
          pendingSales += effNet > 0 ? effNet : effGross
          pendingGrossSales += effGross
          pendingDiscount += effDiscount
          pendingVat += effVat
          pendingNetBeforeVat += effNetBeforeVat
          if (order.branch_id) pendingBranchSet.add(order.branch_id)
        } else {
          billCount += 1
          grossSales += effGross
          netSales += effNet
          totalDiscount += effDiscount
          totalVat += effVat

          // ✨ จำแนกประเภทการคิด VAT แบบ Dynamic จากข้อมูลบิลจริง (ห้าม Hardcode)
          const afterDiscount = Math.round(Math.max(0, effGross - effDiscount) * 100) / 100
          const isExcludedVat = afterDiscount > 0 && Math.abs(effNet - (afterDiscount * 1.07)) < 0.05
          const roundedVat = Math.round(effVat * 100) / 100
          const roundedNet = Math.round(effNetBeforeVat * 100) / 100

          const vatItem: VatOrderItem = {
            id: order.id,
            orderCode: order.order_code || `ORD-${order.id}`,
            totalAmount: effNet,
            subtotal: effGross,
            discountAmount: effDiscount,
            netBeforeVat: roundedNet,
            vatAmount: roundedVat,
          }

          if (isExcludedVat) {
            excludedOrders.push(vatItem)
            excludedSales += effNet
            excludedVat += effVat
            excludedNet += effNetBeforeVat
          } else {
            includedOrders.push(vatItem)
            includedSales += effNet
            includedVat += effVat
            includedNet += effNetBeforeVat
          }

          const orderDate = new Date(effectiveOrderDate)
          const bangkokDateStr = orderDate.toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" })
          const [oYear, oMonth, oDay] = bangkokDateStr.split("-").map(Number)
          const oMonthKey = `${oYear}-${String(oMonth).padStart(2, "0")}`

          monthlyMap.set(oMonthKey, (monthlyMap.get(oMonthKey) || 0) + effNet)

          if (!monthKeyMap.has(oMonthKey)) {
            const d = new Date(oYear, oMonth - 1, 1)
            const daysInMonth = new Date(oYear, oMonth, 0).getDate()
            const label = d.toLocaleDateString("th-TH", { month: "short", year: "numeric" })
            const fullLabel = d.toLocaleDateString("th-TH", { month: "long", year: "numeric" })
            const dayList: DashboardDaySale[] = []
            for (let day = 1; day <= daysInMonth; day++) {
              const dayDate = new Date(oYear, oMonth - 1, day)
              const dateStr = `${oYear}-${String(oMonth).padStart(2, "0")}-${String(day).padStart(2, "0")}`
              dayList.push({
                dateStr,
                day,
                dayOfWeek: thaiDayNames[dayDate.getDay()],
                amount: 0,
                billCount: 0,
                orders: [],
              })
            }
            monthKeyMap.set(oMonthKey, {
              monthKey: oMonthKey,
              year: oYear,
              month: oMonth,
              label,
              fullLabel,
              totalAmount: 0,
              billCount: 0,
              daysCount: daysInMonth,
              days: dayList,
            })
          }

          const monthObj = monthKeyMap.get(oMonthKey)
          if (monthObj) {
            monthObj.totalAmount += effNet
            monthObj.billCount += 1
            const dayObj = monthObj.days[oDay - 1]
            if (dayObj) {
              dayObj.amount += effNet
              dayObj.billCount += 1
              const timeStr = orderDate.toLocaleTimeString("th-TH", {
                timeZone: "Asia/Bangkok",
                hour: "2-digit",
                minute: "2-digit",
              })
              dayObj.orders.push({
                id: order.id,
                orderCode: order.order_code || `#${order.id}`,
                time: `${timeStr} น.`,
                amount: effNet,
                status,
              })
            }
          }

          // บันทึกข้อมูลเพื่อใช้คำนวณกราฟแนวโน้มยอดขายตามช่วงเวลา (Sales Trend)
          const bkk = new Date(new Date(effectiveOrderDate).getTime() + 7 * 3600 * 1000)
          const bkkYear = bkk.getUTCFullYear()
          const bkkMonth = bkk.getUTCMonth() + 1
          const bkkDay = bkk.getUTCDate()
          const bkkHour = bkk.getUTCHours()
          const bkkDateStr = `${bkkYear}-${String(bkkMonth).padStart(2, "0")}-${String(bkkDay).padStart(2, "0")}`

          validOrdersForTrend.push({
            bkkYear,
            bkkMonth,
            bkkDay,
            bkkHour,
            dateStr: bkkDateStr,
            amount: effNet,
          })
        }

        const discountSnapshot = (order as any).discount_snapshot
        const shippingCost = Number(discountSnapshot?.shipping_cost || 0)
        const netGoods = Math.max(0, effGross - effDiscount)
        const isOver20k = netGoods >= 20000
        const shippingWaived = Boolean(discountSnapshot?.shipping_waived && isOver20k)
        let shippingPayer: 'COMPANY' | 'CUSTOMER' | 'NONE' = 'NONE'

        if (shippingCost > 0) {
          if (shippingWaived) {
            shippingPayer = 'COMPANY'
            if (!isCancelled) {
              companyPaidCount += 1
              companyPaidTotal += shippingCost
            }
          } else {
            shippingPayer = 'CUSTOMER'
            if (!isCancelled) {
              customerPaidCount += 1
              customerPaidTotal += shippingCost
            }
          }
        }

        if (recentOrders.length < 200) {
          let snapCompletedAt: string | null = null
          let isDeposit = false
          let depositAmount = 0
          let remainingBalance = 0
          let depositPaid = false
          let balancePaid = false
          if (order.discount_snapshot) {
            const snap = typeof order.discount_snapshot === "string"
              ? (() => { try { return JSON.parse(order.discount_snapshot) } catch { return {} } })()
              : order.discount_snapshot
            snapCompletedAt = snap?.completed_at || null
            depositAmount = Number(snap?.deposit_amount || 0)
            isDeposit = Boolean(snap?.is_deposit_order || snap?.is_slab_order || snap?.is_deposit) || depositAmount > 0
            remainingBalance = isDeposit ? Number(snap?.remaining_balance ?? Math.max(0, effNet - depositAmount)) : 0
            depositPaid = isDeposit && (Boolean(snap?.deposit_paid) || status === "PROCESSING" || status === "COMPLETED")
            balancePaid = Boolean(snap?.balance_paid) || status === "COMPLETED"
          }
          const isPaid = status === "COMPLETED" || status === "PROCESSING"
          const completedAt = snapCompletedAt || (isPaid ? order.created_at : null)

          recentOrders.push({
            id: order.id,
            orderCode: order.order_code || `#${order.id}`,
            createdAt: order.created_at,
            completedAt,
            branchName: order.branches?.[0]?.branch_name || (order.branches as any)?.branch_name || branch?.name || "ไม่ระบุสาขา",
            subtotal: effGross,
            discountAmount: effDiscount,
            discountPercent: effGross > 0 ? Math.round((effDiscount / effGross) * 1000) / 10 : 0,
            netBeforeVat: Math.max(0, Math.round((effNet - effVat) * 100) / 100),
            vatAmount: effVat,
            totalAmount: effNet,
            status,
            shippingCost,
            shippingWaived,
            shippingPayer,
            isDropShip: effDropShip > 0,
            dropShipAmount: effDropShip,
            dropShipBranchNames: orderRemoteBranchNames,
            isDeposit,
            depositAmount,
            remainingBalance,
            depositPaid,
            balancePaid,
          })
        }
      }
    })

    const monthlyBreakdowns = Array.from(monthKeyMap.values()).sort((a, b) => b.monthKey.localeCompare(a.monthKey))

    const monthlySales = Array.from({ length: 12 }, (_, index) => {
      const date = new Date(now.getFullYear(), now.getMonth() - 11 + index, 1)
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`
      const mObj = monthKeyMap.get(key)
      return {
        label: date.toLocaleDateString("th-TH", { month: "short" }),
        amount: mObj ? mObj.totalAmount : (monthlyMap.get(key) || 0),
        monthKey: key,
      }
    })

    // -------------------------------------------------------------------------
    // 📈 คำนวณแนวโน้มยอดขาย (Sales Trend) แบบ Dynamic ตามช่วงเวลาที่ผู้ใช้เลือก:
    // - รายวัน (Daily): แสดงกราฟรายชั่วโมง 00:00 - 23:00 น. ของวันนั้น
    // - รายเดือน (Monthly): แสดงกราฟรายวัน วันที่ 1 - 31 ของเดือนนั้น
    // - รายปี (Yearly): แสดงกราฟ 12 เดือน ม.ค. - ธ.ค. ของปี พ.ศ. นั้น
    // - กำหนดช่วงวัน (Custom): แสดงกราฟรายวันตลอดช่วงที่เลือก
    // - ทุกช่วงเวลา (All): แสดงกราฟย้อนหลัง 12 เดือน
    // -------------------------------------------------------------------------
    let detectedPeriodType = periodType
    if (!detectedPeriodType) {
      if (!dateFrom || dateFrom === "ALL") {
        detectedPeriodType = "all"
      } else if (dateFrom.slice(0, 10) === dateTo?.slice(0, 10)) {
        detectedPeriodType = "daily"
      } else if (
        dateFrom.slice(0, 7) === dateTo?.slice(0, 7) &&
        dateFrom.slice(8, 10) === "01"
      ) {
        detectedPeriodType = "monthly"
      } else if (
        dateFrom.slice(0, 4) === dateTo?.slice(0, 4) &&
        dateFrom.slice(5, 10) === "01-01" &&
        dateTo?.slice(5, 10) === "12-31"
      ) {
        detectedPeriodType = "yearly"
      } else {
        detectedPeriodType = "custom"
      }
    }

    let salesTrend: DashboardSalesTrend

    const thaiMonthFullNames = [
      "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
      "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"
    ]
    const thaiMonthShortNames = [
      "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
      "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."
    ]

    const toBkkDateStr = (d: Date) => {
      const y = d.getFullYear()
      const m = String(d.getMonth() + 1).padStart(2, "0")
      const day = String(d.getDate()).padStart(2, "0")
      return `${y}-${m}-${day}`
    }

    if (detectedPeriodType === "daily") {
      const targetDate = dateFrom ? dateFrom.slice(0, 10) : toBkkDateStr(now)
      const [ty, tm, td] = targetDate.split("-").map(Number)
      const dt = new Date(ty, tm - 1, td)
      const formattedDate = dt.toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" })

      // 24 ชั่วโมง (00:00 - 23:00 น.)
      const hourlyPoints: DashboardTrendPoint[] = Array.from({ length: 24 }, (_, h) => {
        const hStr = `${String(h).padStart(2, "0")}:00`
        const nextHStr = `${String((h + 1) % 24).padStart(2, "0")}:00`
        return {
          label: h % 2 === 0 ? hStr : "",
          fullLabel: `เวลา ${hStr} – ${nextHStr} น.`,
          amount: 0,
          billCount: 0,
          key: String(h),
        }
      })

      validOrdersForTrend.forEach((o) => {
        if (o.dateStr === targetDate && o.bkkHour >= 0 && o.bkkHour < 24) {
          hourlyPoints[o.bkkHour].amount += o.amount
          hourlyPoints[o.bkkHour].billCount = (hourlyPoints[o.bkkHour].billCount || 0) + 1
        }
      })

      const totalAmount = hourlyPoints.reduce((acc, p) => acc + p.amount, 0)
      salesTrend = {
        title: `แนวโน้มยอดขายรายชั่วโมง`,
        subtitle: `ยอดขายแยกตามช่วงเวลารายชั่วโมง (วันที่ ${formattedDate})`,
        mode: "hourly",
        points: hourlyPoints,
        totalAmount: Math.round(totalAmount * 100) / 100,
      }
    } else if (detectedPeriodType === "monthly") {
      const targetMonth = dateFrom ? dateFrom.slice(0, 7) : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`
      const [my, mm] = targetMonth.split("-").map(Number)
      const daysInMonth = new Date(my, mm, 0).getDate()
      const mName = thaiMonthFullNames[mm - 1] || ""
      const mShort = thaiMonthShortNames[mm - 1] || ""
      const thYear = my + 543

      const dailyPoints: DashboardTrendPoint[] = Array.from({ length: daysInMonth }, (_, i) => {
        const day = i + 1
        const dObj = new Date(my, mm - 1, day)
        const dayOfWeek = thaiDayNames[dObj.getDay()]
        const dStr = `${my}-${String(mm).padStart(2, "0")}-${String(day).padStart(2, "0")}`
        return {
          label: String(day),
          fullLabel: `วัน${dayOfWeek}ที่ ${day} ${mName} ${thYear}`,
          amount: 0,
          billCount: 0,
          key: dStr,
        }
      })

      validOrdersForTrend.forEach((o) => {
        if (o.bkkYear === my && o.bkkMonth === mm && o.bkkDay >= 1 && o.bkkDay <= daysInMonth) {
          dailyPoints[o.bkkDay - 1].amount += o.amount
          dailyPoints[o.bkkDay - 1].billCount = (dailyPoints[o.bkkDay - 1].billCount || 0) + 1
        }
      })

      const totalAmount = dailyPoints.reduce((acc, p) => acc + p.amount, 0)
      salesTrend = {
        title: `แนวโน้มยอดขายรายวัน (เดือน${mName} ${thYear})`,
        subtitle: `ยอดขายแยกตามแต่ละวันตลอดทั้งเดือน (1 – ${daysInMonth} ${mShort})`,
        mode: "daily",
        points: dailyPoints,
        totalAmount: Math.round(totalAmount * 100) / 100,
      }
    } else if (detectedPeriodType === "yearly") {
      const targetYear = dateFrom ? Number(dateFrom.slice(0, 4)) : now.getFullYear()
      const thYear = targetYear + 543

      const yearPoints: DashboardTrendPoint[] = Array.from({ length: 12 }, (_, i) => {
        const m = i + 1
        const mKey = `${targetYear}-${String(m).padStart(2, "0")}`
        return {
          label: thaiMonthShortNames[i],
          fullLabel: `เดือน${thaiMonthFullNames[i]} พ.ศ. ${thYear}`,
          amount: 0,
          billCount: 0,
          key: mKey,
        }
      })

      validOrdersForTrend.forEach((o) => {
        if (o.bkkYear === targetYear && o.bkkMonth >= 1 && o.bkkMonth <= 12) {
          yearPoints[o.bkkMonth - 1].amount += o.amount
          yearPoints[o.bkkMonth - 1].billCount = (yearPoints[o.bkkMonth - 1].billCount || 0) + 1
        }
      })

      const totalAmount = yearPoints.reduce((acc, p) => acc + p.amount, 0)
      salesTrend = {
        title: `แนวโน้มยอดขายรายเดือน (ปี พ.ศ. ${thYear})`,
        subtitle: `ยอดขายแยกตาม 12 เดือนของปี พ.ศ. ${thYear}`,
        mode: "monthly",
        points: yearPoints,
        totalAmount: Math.round(totalAmount * 100) / 100,
      }
    } else if (detectedPeriodType === "custom") {
      const sDateStr = dateFrom ? dateFrom.slice(0, 10) : toBkkDateStr(now)
      const eDateStr = dateTo ? dateTo.slice(0, 10) : toBkkDateStr(now)
      const [sy, sm, sd] = sDateStr.split("-").map(Number)
      const [ey, em, ed] = eDateStr.split("-").map(Number)
      const sDate = new Date(sy, sm - 1, sd)
      const eDate = new Date(ey, em - 1, ed)
      const diffDays = Math.max(1, Math.round((eDate.getTime() - sDate.getTime()) / (1000 * 3600 * 24)) + 1)

      const sFormatted = sDate.toLocaleDateString("th-TH", { day: "numeric", month: "short" })
      const eFormatted = eDate.toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" })

      if (diffDays <= 31) {
        const customPoints: DashboardTrendPoint[] = []
        const dateMap = new Map<string, DashboardTrendPoint>()

        for (let i = 0; i < diffDays; i++) {
          const cur = new Date(sy, sm - 1, sd + i)
          const cy = cur.getFullYear()
          const cm = cur.getMonth() + 1
          const cd = cur.getDate()
          const dStr = `${cy}-${String(cm).padStart(2, "0")}-${String(cd).padStart(2, "0")}`
          const point: DashboardTrendPoint = {
            label: cur.toLocaleDateString("th-TH", { day: "numeric", month: "short" }),
            fullLabel: cur.toLocaleDateString("th-TH", { day: "numeric", month: "long", year: "numeric" }),
            amount: 0,
            billCount: 0,
            key: dStr,
          }
          customPoints.push(point)
          dateMap.set(dStr, point)
        }

        validOrdersForTrend.forEach((o) => {
          const p = dateMap.get(o.dateStr)
          if (p) {
            p.amount += o.amount
            p.billCount = (p.billCount || 0) + 1
          }
        })

        const totalAmount = customPoints.reduce((acc, p) => acc + p.amount, 0)
        salesTrend = {
          title: `แนวโน้มยอดขายรายวัน (${sFormatted} – ${eFormatted})`,
          subtitle: `ยอดขายแยกตามวันในช่วงที่เลือก (${diffDays} วัน)`,
          mode: "daily",
          points: customPoints,
          totalAmount: Math.round(totalAmount * 100) / 100,
        }
      } else {
        const totalAmount = monthlySales.reduce((acc, p) => acc + p.amount, 0)
        salesTrend = {
          title: `แนวโน้มยอดขาย (${sFormatted} – ${eFormatted})`,
          subtitle: `ยอดขายแยกตามช่วงเวลาที่เลือก`,
          mode: "monthly",
          points: monthlySales,
          totalAmount: Math.round(totalAmount * 100) / 100,
        }
      }
    } else {
      const totalAmount = monthlySales.reduce((acc, p) => acc + p.amount, 0)
      salesTrend = {
        title: "แนวโน้มยอดขาย 12 เดือนล่าสุด",
        subtitle: "ยอดสุทธิจากใบขายย้อนหลัง 12 เดือน",
        mode: "monthly",
        points: monthlySales,
        totalAmount: Math.round(totalAmount * 100) / 100,
      }
    }

    const netSalesBeforeVat = Math.max(0, netSales - totalVat)

    const vatBreakdown: DashboardVatBreakdown = {
      totalVat: Math.round(totalVat * 100) / 100,
      totalSales: Math.round(netSales * 100) / 100,
      netSalesBeforeVat: Math.round(netSalesBeforeVat * 100) / 100,
      includedVat: {
        billCount: includedOrders.length,
        salesAmount: Math.round(includedSales * 100) / 100,
        netBeforeVat: Math.round(includedNet * 100) / 100,
        vatAmount: Math.round(includedVat * 100) / 100,
        orders: includedOrders,
      },
      excludedVat: {
        billCount: excludedOrders.length,
        salesAmount: Math.round(excludedSales * 100) / 100,
        netBeforeVat: Math.round(excludedNet * 100) / 100,
        vatAmount: Math.round(excludedVat * 100) / 100,
        orders: excludedOrders,
      },
    }

    let damageTotalQty = 0
    let damageTotalCost = 0
    let damageTotalRetail = 0
    const damageItems: DashboardDamageItem[] = []

    const catStats: Record<DamageReasonCategory, { qty: number; cost: number; retail: number; recordCount: number }> = {
      actual_broken: { qty: 0, cost: 0, retail: 0, recordCount: 0 },
      duplicate_stock: { qty: 0, cost: 0, retail: 0, recordCount: 0 },
      factory_out: { qty: 0, cost: 0, retail: 0, recordCount: 0 },
      staff_gift: { qty: 0, cost: 0, retail: 0, recordCount: 0 },
      other: { qty: 0, cost: 0, retail: 0, recordCount: 0 },
    }

    for (const item of (damageRecords || [])) {
      const product = ((item as any).product_id ? productMetaMap.get((item as any).product_id) : undefined) ||
        (Array.isArray((item as any).products) ? (item as any).products[0] : (item as any).products)
      const catInfo = resolveCategoryInfo(product)
      if (!isAllCategory && !isMatchingCategoryKey(catInfo, selectedCategoryKey)) {
        continue
      }
      if (selectedBrand && selectedBrand !== "ALL" && !isMatchingBrand(catInfo.groupType, selectedBrand)) {
        continue
      }

      const q = Number(item.qty || 0)
      damageTotalQty += q
      const price = Number((product as any)?.price || 0)
      const cost = Number((product as any)?.cost || 0)
      const totalCost = Math.round(q * cost * 100) / 100
      const totalRetail = Math.round(q * price * 100) / 100
      damageTotalRetail += totalRetail
      damageTotalCost += totalCost

      const reason = (item.reason || '').trim() || 'ไม่ระบุสาเหตุ'
      const category = classifyDamageReason(reason)

      catStats[category].qty += q
      catStats[category].cost += totalCost
      catStats[category].retail += totalRetail
      catStats[category].recordCount += 1

      damageItems.push({
        id: item.id,
        productId: (product as any)?.id ?? (item as any).product_id,
        productName: (product as any)?.name || 'ไม่ระบุชื่อสินค้า',
        productSku: (product as any)?.sku || '-',
        productBarcode: (product as any)?.barcode || undefined,
        productImageUrl: (product as any)?.image_url || undefined,
        qty: q,
        reason,
        category,
        branchId: item.branch_id,
        branchName: (item.branches as any)?.branch_name || `สาขา ${item.branch_id}`,
        cost,
        price,
        totalCost,
        totalRetail,
        recordedBy: item.recorded_by_name || (item.profiles as any)?.full_name || 'ไม่ระบุผู้บันทึก',
        createdAt: item.created_at,
        rfidTag: item.rfid_tag || undefined,
      })
    }

    const nonDamageQty =
      catStats.duplicate_stock.qty +
      catStats.factory_out.qty +
      catStats.staff_gift.qty +
      catStats.other.qty
    const nonDamageCost =
      catStats.duplicate_stock.cost +
      catStats.factory_out.cost +
      catStats.staff_gift.cost +
      catStats.other.cost
    const nonDamageRetail =
      catStats.duplicate_stock.retail +
      catStats.factory_out.retail +
      catStats.staff_gift.retail +
      catStats.other.retail
    const nonDamageRecords =
      catStats.duplicate_stock.recordCount +
      catStats.factory_out.recordCount +
      catStats.staff_gift.recordCount +
      catStats.other.recordCount

    const damageSummary: DashboardDamageSummary = {
      totalQty: damageTotalQty,
      totalRecords: damageItems.length,
      totalCostValue: Math.round(damageTotalCost * 100) / 100,
      totalRetailValue: Math.round(damageTotalRetail * 100) / 100,
      items: damageItems,
      actualBroken: {
        qty: catStats.actual_broken.qty,
        cost: Math.round(catStats.actual_broken.cost * 100) / 100,
        retail: Math.round(catStats.actual_broken.retail * 100) / 100,
        recordCount: catStats.actual_broken.recordCount,
      },
      duplicateStock: {
        qty: catStats.duplicate_stock.qty,
        cost: Math.round(catStats.duplicate_stock.cost * 100) / 100,
        retail: Math.round(catStats.duplicate_stock.retail * 100) / 100,
        recordCount: catStats.duplicate_stock.recordCount,
      },
      factoryOut: {
        qty: catStats.factory_out.qty,
        cost: Math.round(catStats.factory_out.cost * 100) / 100,
        retail: Math.round(catStats.factory_out.retail * 100) / 100,
        recordCount: catStats.factory_out.recordCount,
      },
      staffGift: {
        qty: catStats.staff_gift.qty,
        cost: Math.round(catStats.staff_gift.cost * 100) / 100,
        retail: Math.round(catStats.staff_gift.retail * 100) / 100,
        recordCount: catStats.staff_gift.recordCount,
      },
      other: {
        qty: catStats.other.qty,
        cost: Math.round(catStats.other.cost * 100) / 100,
        retail: Math.round(catStats.other.retail * 100) / 100,
        recordCount: catStats.other.recordCount,
      },
      nonDamageAdjustment: {
        qty: nonDamageQty,
        cost: Math.round(nonDamageCost * 100) / 100,
        retail: Math.round(nonDamageRetail * 100) / 100,
        recordCount: nonDamageRecords,
      },
    }

    const totalBrandNetBeforeVat =
      brandTracker.ZENSLAB.netBeforeVat +
      brandTracker.TERRA.netBeforeVat +
      brandTracker.EMBER_ASH.netBeforeVat

    const brandSummaries: DashboardBrandSummary[] = [
      {
        key: 'ZENSLAB',
        name: 'ZenSlab',
        thaiName: 'สแลป & ไม้ดิบ',
        groupType: 'wood',
        grossSales: Math.round(brandTracker.ZENSLAB.grossSales * 100) / 100,
        totalDiscount: Math.round(brandTracker.ZENSLAB.discountAmount * 100) / 100,
        netBeforeVat: Math.round(brandTracker.ZENSLAB.netBeforeVat * 100) / 100,
        totalVat: Math.round(brandTracker.ZENSLAB.vatAmount * 100) / 100,
        netSales: Math.round(brandTracker.ZENSLAB.sales * 100) / 100,
        billCount: brandTracker.ZENSLAB.billOrderIds.size,
        quantity: brandTracker.ZENSLAB.quantity,
        shareOfTotal: totalBrandNetBeforeVat > 0
          ? Math.round((brandTracker.ZENSLAB.netBeforeVat / totalBrandNetBeforeVat) * 1000) / 10
          : 0,
      },
      {
        key: 'TERRA',
        name: 'Terra',
        thaiName: 'พร็อพของแต่งบ้าน',
        groupType: 'prop',
        grossSales: Math.round(brandTracker.TERRA.grossSales * 100) / 100,
        totalDiscount: Math.round(brandTracker.TERRA.discountAmount * 100) / 100,
        netBeforeVat: Math.round(brandTracker.TERRA.netBeforeVat * 100) / 100,
        totalVat: Math.round(brandTracker.TERRA.vatAmount * 100) / 100,
        netSales: Math.round(brandTracker.TERRA.sales * 100) / 100,
        billCount: brandTracker.TERRA.billOrderIds.size,
        quantity: brandTracker.TERRA.quantity,
        shareOfTotal: totalBrandNetBeforeVat > 0
          ? Math.round((brandTracker.TERRA.netBeforeVat / totalBrandNetBeforeVat) * 1000) / 10
          : 0,
      },
      {
        key: 'EMBER_ASH',
        name: 'Ember & Ash',
        thaiName: 'เฟอร์นิเจอร์',
        groupType: 'furniture',
        grossSales: Math.round(brandTracker.EMBER_ASH.grossSales * 100) / 100,
        totalDiscount: Math.round(brandTracker.EMBER_ASH.discountAmount * 100) / 100,
        netBeforeVat: Math.round(brandTracker.EMBER_ASH.netBeforeVat * 100) / 100,
        totalVat: Math.round(brandTracker.EMBER_ASH.vatAmount * 100) / 100,
        netSales: Math.round(brandTracker.EMBER_ASH.sales * 100) / 100,
        billCount: brandTracker.EMBER_ASH.billOrderIds.size,
        quantity: brandTracker.EMBER_ASH.quantity,
        shareOfTotal: totalBrandNetBeforeVat > 0
          ? Math.round((brandTracker.EMBER_ASH.netBeforeVat / totalBrandNetBeforeVat) * 1000) / 10
          : 0,
      },
    ]

    let rawCategories = Array.from(categoryMap.values())
    if (selectedBrand && selectedBrand !== "ALL") {
      rawCategories = rawCategories.filter((c) => isMatchingBrand(c.groupType, selectedBrand))
    }
    const totalCatSales = rawCategories.reduce((sum, c) => sum + c.netBeforeVat, 0)

    const categories: DashboardCategorySummary[] = rawCategories.map((c) => {
      const parentNet = c.netBeforeVat
      const subcategories: DashboardCategorySubItem[] = Array.from(c.subcategories.values()).map((s) => ({
        key: s.key,
        name: s.name,
        thaiName: s.thaiName,
        quantity: s.quantity,
        grossSales: Math.round(s.grossSales * 100) / 100,
        discountAmount: Math.round(s.discountAmount * 100) / 100,
        netBeforeVat: Math.round(s.netBeforeVat * 100) / 100,
        vatAmount: Math.round(s.vatAmount * 100) / 100,
        sales: Math.round(s.sales * 100) / 100,
        billCount: s.billOrderIds.size,
        shareOfParent: parentNet > 0 ? Math.round((s.netBeforeVat / parentNet) * 1000) / 10 : 0,
      })).sort((a, b) => b.netBeforeVat - a.netBeforeVat)

      return {
        key: c.key,
        name: c.name,
        thaiName: c.thaiName,
        groupType: c.groupType,
        quantity: c.quantity,
        grossSales: Math.round(c.grossSales * 100) / 100,
        discountAmount: Math.round(c.discountAmount * 100) / 100,
        discountPercent: c.grossSales > 0 ? Math.round((c.discountAmount / c.grossSales) * 1000) / 10 : 0,
        netBeforeVat: Math.round(c.netBeforeVat * 100) / 100,
        vatAmount: Math.round(c.vatAmount * 100) / 100,
        sales: Math.round(c.sales * 100) / 100,
        billCount: c.billOrderIds.size,
        shareOfTotal: totalCatSales > 0 ? Math.round((c.netBeforeVat / totalCatSales) * 1000) / 10 : 0,
        subcategories,
      }
    }).sort((a, b) => b.netBeforeVat - a.netBeforeVat)

    let filteredProducts = Array.from(productMap.values())
    if (!isAllCategory) {
      const lower = normalizeCategoryString(selectedCategoryKey)
      filteredProducts = filteredProducts.filter((p) => {
        return (
          (p.categoryKey && normalizeCategoryString(p.categoryKey) === lower) ||
          (p.categoryName && normalizeCategoryString(p.categoryName) === lower) ||
          (p.categoryThaiName && normalizeCategoryString(p.categoryThaiName) === lower)
        )
      })
    }
    if (selectedBrand && selectedBrand !== "ALL") {
      filteredProducts = filteredProducts.filter((p) => isMatchingBrand(p.groupType, selectedBrand))
    }

    const products = filteredProducts.map((p) => ({
      ...p,
      grossSales: Math.round(p.grossSales * 100) / 100,
      discountAmount: Math.round(p.discountAmount * 100) / 100,
      netBeforeVat: Math.round(p.netBeforeVat * 100) / 100,
      vatAmount: Math.round(p.vatAmount * 100) / 100,
      sales: Math.round(p.sales * 100) / 100,
      discountPercent: p.grossSales > 0 ? Math.round((p.discountAmount / p.grossSales) * 1000) / 10 : 0,
    })).sort((a, b) => b.sales - a.sales)

    return {
      summary: {
        grossSales,
        netSales,
        totalDiscount,
        totalVat,
        netSalesBeforeVat,
        billCount,
        cancelledCount,
        cancelledSales,
        cancelledGrossSales: Math.round(cancelledGrossSales * 100) / 100,
        cancelledDiscount: Math.round(cancelledDiscount * 100) / 100,
        cancelledVat: Math.round(cancelledVat * 100) / 100,
        cancelledNetBeforeVat: Math.round(cancelledNetBeforeVat * 100) / 100,
        cancelledBranchCount: cancelledBranchSet.size,
        pendingCount,
        pendingSales: Math.round(pendingSales * 100) / 100,
        pendingGrossSales: Math.round(pendingGrossSales * 100) / 100,
        pendingDiscount: Math.round(pendingDiscount * 100) / 100,
        pendingVat: Math.round(pendingVat * 100) / 100,
        pendingNetBeforeVat: Math.round(pendingNetBeforeVat * 100) / 100,
        pendingBranchCount: pendingBranchSet.size,
        dropShipCount,
        dropShipSales: Math.round(dropShipSales * 100) / 100,
        dropShipGrossSales: Math.round(dropShipGrossSales * 100) / 100,
        dropShipDiscount: Math.round(dropShipDiscount * 100) / 100,
        dropShipBranchCount: dropShipBranchSet.size,
        branchCount: isAllCategory && (!selectedBrand || selectedBrand === "ALL")
          ? branchMap.size
          : Array.from(branchMap.values()).filter((b) => b.billCount > 0).length,
      },
      brandSummaries,
      vatBreakdown,
      damageSummary,
      shippingSummary: {
        companyPaidCount,
        companyPaidTotal,
        customerPaidCount,
        customerPaidTotal,
      },
      branches: Array.from(branchMap.values()).map(b => ({
        ...b,
        grossSales: Math.round(b.grossSales * 100) / 100,
        netBeforeVat: Math.round(b.netBeforeVat * 100) / 100,
        netSales: Math.round(b.netSales * 100) / 100,
        totalDiscount: Math.round(b.totalDiscount * 100) / 100,
        totalVat: Math.round(b.totalVat * 100) / 100,
      })).sort((a, b) => b.netSales - a.netSales),
      availableBranches,
      categories,
      products,
      monthlySales,
      monthlyBreakdowns,
      recentOrders,
      salesTrend,
      error: null,
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "ไม่สามารถโหลดข้อมูล Dashboard ได้"
    console.error("Dashboard Error:", message)
    return emptyDashboard(message)
  }
}
