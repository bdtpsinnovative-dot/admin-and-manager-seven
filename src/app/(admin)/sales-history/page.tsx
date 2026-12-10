"use client"

import React, { useState, useEffect, useMemo } from 'react'
import { getSalesHistory, getAllBranches, hideCancelledOrder, restoreHiddenOrder, updateOrderDate } from '@/actions/sales-check'
import {
  History, DollarSign, Truck, User, Check, Clock, ChevronDown, ChevronUp,
  Printer, XCircle, EyeOff, Eye, Loader2, ArrowLeft, Building2, Search, Tag, Package, Calendar, Edit3
} from 'lucide-react'
import { toast } from 'sonner'
import PrintDispatchModal from '@/components/PrintDispatchModal'
import PaymentSlipViewer from '@/components/PaymentSlipViewer'
import EditQuotationModal, { EditQuotationTarget } from '@/components/EditQuotationModal'
import DraggableTableWrapper from '@/components/DraggableTableWrapper'
import SalesPeriodFilter from '@/components/SalesPeriodFilter'
import {
  SalesFilters,
  initialSalesFilters,
  filterSalesOrder,
  ActiveFilterBadges,
  ColumnFilterButton,
  ColumnFilterPopover,
} from '@/components/SalesTableFilters'

function getOrderDepositMeta(order: { discountSnapshot?: any; totalAmount: number; status: string }) {
  let snap: any = order.discountSnapshot
  if (typeof snap === 'string') {
    try {
      snap = JSON.parse(snap)
    } catch {
      snap = {}
    }
  }
  const safeSnap = snap && typeof snap === 'object' ? snap : {}
  const depositAmount = Number(safeSnap.deposit_amount || 0)
  const isDeposit = Boolean(safeSnap.is_deposit_order || safeSnap.is_slab_order || safeSnap.is_deposit) || depositAmount > 0
  const remainingBalance = isDeposit
    ? Number(safeSnap.remaining_balance ?? Math.max(0, order.totalAmount - depositAmount))
    : 0
  const depositPaid = isDeposit && (Boolean(safeSnap.deposit_paid) || order.status === 'PROCESSING' || order.status === 'COMPLETED')
  const balancePaid = Boolean(safeSnap.balance_paid) || order.status === 'COMPLETED'
  const unpaidBalance = isDeposit && depositPaid && !balancePaid ? Math.max(0, remainingBalance) : 0
  const hasDepositSlip = Boolean(safeSnap.slip_uploaded_at) && (!safeSnap.slip_deleted_at || safeSnap.slip_uploaded_at > safeSnap.slip_deleted_at)
  const hasBalanceSlip = Boolean(safeSnap.balance_slip_uploaded_at) && (!safeSnap.balance_slip_deleted_at || safeSnap.balance_slip_uploaded_at > safeSnap.balance_slip_deleted_at)
  return { isDeposit, depositAmount, remainingBalance, depositPaid, balancePaid, unpaidBalance, hasDepositSlip, hasBalanceSlip }
}

interface RemoteDetail {
  branch_name: string;
  amount: number;
  qty: number;
}

interface SaleOrder {
  id: number;
  orderCode: string;
  brand?: 'TERRA' | 'ZENSLAB' | 'EMBER_ASH' | string;
  createdAt: string;
  completedAt?: string | null;
  effectiveDate?: string;
  saleName: string;
  branchId?: number;
  branchName?: string;
  subtotal: number;
  discountAmount: number;
  discountPercent: number;
  netBeforeVat: number;
  vatAmount: number;
  totalAmount: number;
  status: string;
  shippingName: string | null;
  shippingPhone?: string | null;
  shippingAddress?: string | null;
  companyNameTh?: string | null;
  companyNameEn?: string | null;
  companyAddress?: string | null;
  taxId?: string | null;
  myBranchRevenue: number;
  otherBranchRevenue: number;
  remoteDetails: RemoteDetail[];
  discountSnapshot?: any;
  items?: {
    id: number;
    qty: number;
    priceAtSale: number;
    totalItemAmount: number;
    productName: string;
    productSku: string;
    imageUrl: string | null;
    fulfillBranchName: string;
  }[];
}

interface Branch {
  id: number;
  branch_name: string;
}

function getCompletedDate(order: SaleOrder) {
  if (order.completedAt) return order.completedAt
  const snap = order.discountSnapshot
  if (snap) {
    if (typeof snap === 'object' && (snap.delivered_at || snap.completed_at)) return snap.delivered_at || snap.completed_at
    if (typeof snap === 'string') {
      try {
        const parsed = JSON.parse(snap)
        if (parsed.delivered_at || parsed.completed_at) return parsed.delivered_at || parsed.completed_at
      } catch (_) {}
    }
  }
  return (order.status === 'COMPLETED' || order.status === 'PROCESSING') ? order.createdAt : null
}

export default function AdminSalesHistoryPage() {
  const [sales, setSales] = useState<SaleOrder[]>([])
  const [branches, setBranches] = useState<Branch[]>([])
  const [selectedBranch, setSelectedBranch] = useState<'ALL' | number>('ALL')
  const [loading, setLoading] = useState(true)
  const [filters, setFilters] = useState<SalesFilters>(initialSalesFilters)
  const [openFilterColumn, setOpenFilterColumn] = useState<string | null>(null)
  const [expandedOrders, setExpandedOrders] = useState<number[]>([])
  const [printOrderCode, setPrintOrderCode] = useState<string | null>(null)
  const [showHidden, setShowHidden] = useState(false)
  const [hiddenCount, setHiddenCount] = useState(0)
  const [updatingOrderId, setUpdatingOrderId] = useState<number | null>(null)
  const [dateEditTarget, setDateEditTarget] = useState<SaleOrder | null>(null)
  const [editDateTime, setEditDateTime] = useState<string>('')
  const [savingDate, setSavingDate] = useState(false)
  const [quotationEditTarget, setQuotationEditTarget] = useState<EditQuotationTarget | null>(null)

  // ฟังก์ชันเปิด Modal แก้ไขวันที่เปิดบิล
  const openEditDateModal = (order: SaleOrder) => {
    setDateEditTarget(order)
    const d = new Date(order.createdAt)
    const localIso = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
    setEditDateTime(localIso)
  }

  const setQuickYesterday = () => {
    if (!editDateTime) return
    const current = new Date(editDateTime)
    current.setDate(current.getDate() - 1)
    const localIso = new Date(current.getTime() - current.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
    setEditDateTime(localIso)
  }

  const setQuickNow = () => {
    const now = new Date()
    const localIso = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
    setEditDateTime(localIso)
  }

  const handleSaveDate = async () => {
    if (!dateEditTarget || !editDateTime) return
    setSavingDate(true)
    try {
      const selectedDate = new Date(editDateTime)
      const res = await updateOrderDate(dateEditTarget.id, selectedDate.toISOString())
      if (res.success) {
        toast.success(`อัปเดตวันที่เปิดบิล ${dateEditTarget.orderCode} เรียบร้อยแล้ว`)
        setSales(prev => prev.map(s => s.id === dateEditTarget.id ? { ...s, createdAt: selectedDate.toISOString() } : s))
        setDateEditTarget(null)
      } else {
        toast.error("บันทึกไม่สำเร็จ: " + res.error)
      }
    } catch (e: any) {
      toast.error("เกิดข้อผิดพลาด: " + (e.message || e))
    } finally {
      setSavingDate(false)
    }
  }

  // โหลดรายชื่อสาขาทั้งหมดครั้งแรก
  useEffect(() => {
    getAllBranches().then(res => {
      if (res.success && res.data) {
        setBranches(res.data)
      }
    })
  }, [])

  // โหลดข้อมูลยอดขายเมื่อสาขาหรือสถานะ showHidden เปลี่ยน
  useEffect(() => {
    let isActive = true
    setLoading(true)
    getSalesHistory(showHidden, selectedBranch).then(res => {
      if (!isActive) return
      if (res.success && res.data) {
        setSales(res.data)
        setHiddenCount(res.hiddenCount || 0)
      } else {
        toast.error("โหลดข้อมูลยอดขายล้มเหลว: " + res.error)
      }
      setLoading(false)
    })

    return () => { isActive = false }
  }, [showHidden, selectedBranch])

  const toggleExpand = (orderId: number) => {
    setExpandedOrders(prev =>
      prev.includes(orderId) ? prev.filter(id => id !== orderId) : [...prev, orderId]
    )
  }

  async function handleVisibilityChange(order: SaleOrder) {
    setUpdatingOrderId(order.id)
    const res = showHidden
      ? await restoreHiddenOrder(order.id)
      : await hideCancelledOrder(order.id)

    if (res.success) {
      setSales(current => current.filter(item => item.id !== order.id))
      setHiddenCount(current => Math.max(0, current + (showHidden ? -1 : 1)))
      toast.success(showHidden ? 'นำบิลกลับมาแสดงแล้ว' : 'ซ่อนบิลจากรายการของคุณแล้ว')
    } else {
      toast.error(res.error || 'เปลี่ยนการแสดงผลไม่สำเร็จ')
    }
    setUpdatingOrderId(null)
  }

  // ดึงรายชื่อพนักงานขายทั้งหมดที่มีในระบบ
  const uniqueSaleNames = useMemo(() => {
    const set = new Set<string>()
    sales.forEach(s => {
      if (s.saleName) set.add(s.saleName)
    })
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'th'))
  }, [sales])

  // ดึงรหัส 4 ตัวหน้า (Prefix) ของเลขที่ใบขายทั้งหมดที่มีในระบบ พร้อมนับจำนวนบิล
  const uniquePrefixes = useMemo(() => {
    const map = new Map<string, number>()
    sales.forEach(s => {
      if (s.orderCode && s.orderCode.trim().length >= 2) {
        const p4 = s.orderCode.trim().length >= 4
          ? s.orderCode.trim().slice(0, 4).toUpperCase()
          : s.orderCode.trim().toUpperCase()
        map.set(p4, (map.get(p4) || 0) + 1)
      }
    })
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([prefix, count]) => ({ prefix, count }))
  }, [sales])

  // ฟิลเตอร์รายการใบขายตามตัวกรองทั้งหมด
  const filteredSales = useMemo(() => {
    return sales.filter(s => filterSalesOrder(s, filters))
  }, [sales, filters])

  // คำนวณยอดสรุปรวมทั้งหมดตามที่กรอง (ยกเว้นฟิลเตอร์ status เพื่อให้การ์ดแสดงยอดครบทั้ง 4 สถานะ)
  const baseSalesForTotals = useMemo(() => {
    const filtersWithoutStatus: SalesFilters = { ...filters, status: 'ALL' }
    return sales.filter(s => filterSalesOrder(s, filtersWithoutStatus))
  }, [sales, filters])

  const totalInvoiced = baseSalesForTotals.filter(s => s.status === 'COMPLETED' || s.status === 'PROCESSING').reduce((sum, s) => sum + s.totalAmount, 0)
  const totalUnpaidDepositBalance = baseSalesForTotals
    .filter(s => s.status === 'PROCESSING')
    .reduce((sum, s) => sum + getOrderDepositMeta(s).unpaidBalance, 0)
  const totalPending = baseSalesForTotals.filter(s => s.status === 'PENDING').reduce((sum, s) => sum + s.totalAmount, 0)
  const totalDropShip = baseSalesForTotals.filter(s => s.status !== 'CANCELLED').reduce((sum, s) => sum + s.otherBranchRevenue, 0)
  const totalCancelled = baseSalesForTotals.filter(s => s.status === 'CANCELLED').reduce((sum, s) => sum + s.totalAmount, 0)

  const handleResetAllFilters = () => {
    setFilters(initialSalesFilters)
    setSelectedBranch('ALL')
  }

  return (
    <div className="min-h-screen bg-[#F4F7F9] p-4 md:p-8 font-sans select-none pb-24">
      <div className="max-w-[1680px] mx-auto space-y-6">

        {/* --- Header Section & Unified Filter Toolbar (แนวเดียวกับ Dashboard) --- */}
        <div className="bg-white p-5 md:p-6 rounded-3xl border border-slate-100 shadow-sm space-y-4">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
            {/* ฝั่งซ้าย: หัวข้อหน้าจอและคำอธิบาย */}
            <div>
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600 shrink-0">
                  <History className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-xl md:text-2xl font-black text-slate-800">
                    ประวัติการขายหน้าร้าน (สำหรับ Admin)
                  </h1>
                  <p className="text-slate-400 text-xs font-medium mt-0.5">
                    ตรวจสอบใบขาย ยอดเงิน และสลิปการโอนเงินแยกตามสาขาหรือดูรวมทุกสาขาทั่วประเทศ
                  </p>
                </div>
              </div>
            </div>

            {/* ฝั่งขวา: Toolbar แบบ Dropdowns สะอาดตา ตรงตามมาตรฐาน Dashboard */}
            <div className="flex items-center gap-2 flex-wrap">
              {/* 1. ตัวกรองช่วงเวลา (ปุ่มปฏิทิน + Popover พรีเซ็ตด่วน / รายเดือน / รายวัน / ช่วงวันที่) */}
              <SalesPeriodFilter
                filters={filters}
                onChange={setFilters}
              />

              {/* 2. ตัวกรองแบรนด์สินค้า */}
              <select
                value={filters.brand}
                onChange={(e) => setFilters(p => ({ ...p, brand: e.target.value as any }))}
                aria-label="เลือกแบรนด์สินค้า"
                className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100 shadow-xs cursor-pointer transition-colors hover:border-slate-300"
              >
                <option value="TERRA">🏺 Terra (เทอร์รา)</option>
                <option value="ZENSLAB">🌲 ZenSlab (เซนสแลบ)</option>
                <option value="EMBER_ASH">🛋️ Ember & Ash</option>
                <option value="ALL">🌐 ทุกแบรนด์</option>
              </select>

              {/* 3. ตัวกรองสาขา */}
              <select
                value={filters.branchId}
                onChange={(e) => {
                  const val = e.target.value
                  const bId = val === 'ALL' ? 'ALL' : Number(val)
                  setSelectedBranch(bId)
                  setFilters(p => ({ ...p, branchId: bId }))
                }}
                aria-label="เลือกสาขา"
                className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100 shadow-xs cursor-pointer transition-colors hover:border-slate-300 max-w-[200px]"
              >
                <option value="ALL">🏢 ดูรวมทุกสาขาทั่วประเทศ</option>
                {branches.map(b => (
                  <option key={b.id} value={b.id}>
                    {b.branch_name}
                  </option>
                ))}
              </select>

              {/* 4. ตัวกรองสถานะใบขาย */}
              <select
                value={filters.status}
                onChange={(e) => setFilters(p => ({ ...p, status: e.target.value as any }))}
                aria-label="เลือกสถานะใบขาย"
                className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100 shadow-xs cursor-pointer transition-colors hover:border-slate-300"
              >
                <option value="COMPLETED">💳 ขายสำเร็จ (Completed)</option>
                <option value="DEPOSIT_PAID">💰 มัดจำแล้ว (Deposit Paid)</option>
                <option value="PENDING">⏳ ยังไม่คิดเงิน (Pending)</option>
                <option value="CANCELLED">❌ ยกเลิกแล้ว (Cancelled)</option>
                <option value="ALL">📋 ทุกสถานะ (All)</option>
              </select>

              {/* 5. ตัวกรองพนักงานขาย (ถ้ามี) */}
              {uniqueSaleNames.length > 0 && (
                <select
                  value={filters.saleName}
                  onChange={(e) => setFilters(p => ({ ...p, saleName: e.target.value }))}
                  aria-label="เลือกพนักงานขาย"
                  className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100 shadow-xs cursor-pointer transition-colors hover:border-slate-300 max-w-[160px]"
                >
                  <option value="ALL">👤 พนักงานขายทั้งหมด ({uniqueSaleNames.length})</option>
                  {uniqueSaleNames.map(name => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
              )}

              {/* 6. ตัวกรองรหัสหน้า 4 ตัว (ถ้ามี) */}
              {uniquePrefixes.length > 0 && (
                <select
                  value={filters.orderCodePrefix || 'ALL'}
                  onChange={(e) => setFilters(p => ({ ...p, orderCodePrefix: e.target.value === 'ALL' ? '' : e.target.value }))}
                  aria-label="เลือกรหัสหน้า 4 ตัว"
                  className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100 shadow-xs cursor-pointer transition-colors hover:border-slate-300 max-w-[150px]"
                >
                  <option value="ALL">🏷️ รหัสหน้าทั้งหมด ({uniquePrefixes.length})</option>
                  {uniquePrefixes.map(item => (
                    <option key={item.prefix} value={item.prefix}>
                      {item.prefix} ({item.count})
                    </option>
                  ))}
                </select>
              )}

              {/* 7. ช่องค้นหา */}
              <div className="relative min-w-[190px] max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder="ค้นหาเลขบิล, ลูกค้า..."
                  value={filters.search}
                  onChange={(e) => setFilters(p => ({ ...p, search: e.target.value }))}
                  className="w-full pl-8 pr-7 py-2 bg-slate-50 hover:bg-slate-100 focus:bg-white text-xs font-semibold text-slate-700 rounded-xl border border-slate-200 outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100 shadow-xs transition-all placeholder:text-slate-400"
                />
                {filters.search && (
                  <button
                    type="button"
                    onClick={() => setFilters(p => ({ ...p, search: '' }))}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs cursor-pointer"
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* แถบล่าง: ป้ายตัวกรองที่เลือก (Active Filter Badges) + จำนวนรายการที่พบ */}
          {!showHidden && (
            <div className="border-t border-slate-100 pt-2.5 flex items-center justify-between gap-2 flex-wrap">
              <ActiveFilterBadges
                filters={filters}
                branches={branches}
                onChange={setFilters}
                onResetAll={handleResetAllFilters}
              />
              <div className="text-[11px] font-bold text-slate-400 ml-auto">
                พบ {filteredSales.length.toLocaleString()} รายการ
              </div>
            </div>
          )}
        </div>

        {/* --- Stat Cards --- */}
        {!showHidden && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm">
              <span className="text-[11px] font-black text-slate-500 uppercase tracking-wider flex items-center justify-between gap-1.5">
                <span className="flex items-center gap-1.5">
                  <DollarSign className="w-3.5 h-3.5 text-blue-500" /> ยอดขายสำเร็จ (Completed)
                </span>
                {filters.brand !== 'ALL' && (
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    filters.brand === 'TERRA'
                      ? 'bg-purple-100 text-purple-700'
                      : filters.brand === 'ZENSLAB'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-stone-100 text-stone-700'
                  }`}>
                    {filters.brand === 'TERRA' ? '🏺 Terra' : filters.brand === 'ZENSLAB' ? '🌲 ZenSlab' : '🛋️ Ember & Ash'}
                  </span>
                )}
              </span>
              <div className="text-2xl font-black text-blue-600 mt-2">
                {totalInvoiced.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿
              </div>
              {totalUnpaidDepositBalance > 0 && (
                <span className="inline-block mt-1.5 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                  รอเก็บยอดคงเหลือ ฿{totalUnpaidDepositBalance.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              )}
              <span className="text-[10px] text-slate-400 block mt-1 font-medium">
                {selectedBranch === 'ALL' ? 'รวมทุกสาขาทั่วประเทศ' : `สาขา: ${branches.find(b => b.id === selectedBranch)?.branch_name || 'สาขาที่เลือก'}`}
              </span>
            </div>

            <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm">
              <span className="text-[11px] font-black text-amber-600 uppercase tracking-wider flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-amber-500" /> ยอดยังไม่คิดเงิน / รอจัดส่ง
              </span>
              <div className="text-2xl font-black text-amber-600 mt-2">
                {totalPending.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿
              </div>
              <span className="text-[10px] text-slate-400 block mt-1 font-medium">
                บิลที่ยังไม่ตัดสต็อก/คิดเงิน ({baseSalesForTotals.filter(s => s.status === 'PENDING').length} รายการ)
              </span>
            </div>

            <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm">
              <span className="text-[11px] font-black text-orange-600 uppercase tracking-wider flex items-center gap-1.5">
                <Truck className="w-3.5 h-3.5 text-orange-600" /> ยอดจัดส่งข้ามสาขา (Drop Ship)
              </span>
              <div className="text-2xl font-black text-orange-600 mt-2">
                {totalDropShip.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿
              </div>
              <span className="text-[10px] text-slate-400 block mt-1 font-medium">ยอดเงินของสินค้าที่ให้สาขาอื่นแพ็คส่ง</span>
            </div>

            <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm">
              <span className="text-[11px] font-black text-red-600 uppercase tracking-wider flex items-center gap-1.5">
                <XCircle className="w-3.5 h-3.5 text-red-500" /> ยอดเงินบิลยกเลิก
              </span>
              <div className="text-2xl font-black text-red-600 mt-2">
                {totalCancelled.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿
              </div>
              <span className="text-[10px] text-slate-400 block mt-1 font-medium">รวมมูลค่าบิลทั้งหมดที่ทำการยกเลิก</span>
            </div>
          </div>
        )}

        {/* --- Filter Tabs & Hidden Toggle --- */}
        {/* --- Status Filters & Hidden Toggle --- */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          {!showHidden ? (
            <div className="flex gap-1.5 p-1 bg-white rounded-2xl w-full md:max-w-3xl border border-slate-100 shadow-3xs overflow-x-auto">
              <button
                type="button"
                onClick={() => setFilters(p => ({ ...p, status: 'ALL' }))}
                className={`py-2 px-3.5 text-xs font-black rounded-xl transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  filters.status === 'ALL'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-500 hover:bg-slate-50'
                }`}
              >
                ทั้งหมด ({baseSalesForTotals.length})
              </button>
              <button
                type="button"
                onClick={() => setFilters(p => ({ ...p, status: 'COMPLETED' }))}
                className={`py-2 px-3.5 text-xs font-black rounded-xl transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  filters.status === 'COMPLETED'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-500 hover:bg-slate-50'
                }`}
              >
                ขายสำเร็จ ({baseSalesForTotals.filter(s => s.status === 'COMPLETED' || s.status === 'PROCESSING').length})
              </button>
              <button
                type="button"
                onClick={() => setFilters(p => ({ ...p, status: 'DEPOSIT_PAID' }))}
                className={`py-2 px-3.5 text-xs font-black rounded-xl transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  filters.status === 'DEPOSIT_PAID'
                    ? 'bg-amber-600 text-white shadow-xs'
                    : 'text-slate-500 hover:bg-slate-50'
                }`}
              >
                มัดจำแล้ว ({baseSalesForTotals.filter(s => s.status === 'PROCESSING' && getOrderDepositMeta(s).unpaidBalance > 0).length})
              </button>
              <button
                type="button"
                onClick={() => setFilters(p => ({ ...p, status: 'PENDING' }))}
                className={`py-2 px-3.5 text-xs font-black rounded-xl transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  filters.status === 'PENDING'
                    ? 'bg-amber-500 text-white shadow-xs'
                    : 'text-slate-500 hover:bg-slate-50'
                }`}
              >
                ยังไม่คิดเงิน ({baseSalesForTotals.filter(s => s.status === 'PENDING').length})
              </button>
              <button
                type="button"
                onClick={() => setFilters(p => ({ ...p, status: 'CANCELLED' }))}
                className={`py-2 px-3.5 text-xs font-black rounded-xl transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  filters.status === 'CANCELLED'
                    ? 'bg-red-600 text-white shadow-xs'
                    : 'text-slate-500 hover:bg-slate-50'
                }`}
              >
                ยกเลิกแล้ว ({baseSalesForTotals.filter(s => s.status === 'CANCELLED').length})
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-sm font-bold text-slate-600">
              <EyeOff className="w-4 h-4 text-slate-400" /> รายการที่ซ่อน ({hiddenCount})
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setLoading(true)
              setShowHidden(current => !current)
              handleResetAllFilters()
            }}
            className="inline-flex items-center gap-1.5 self-start md:self-auto px-2 py-1.5 text-xs font-bold text-slate-500 hover:text-slate-700 bg-white hover:bg-slate-50 rounded-xl border border-slate-200 shadow-3xs transition-colors cursor-pointer"
          >
            {showHidden ? (
              <><ArrowLeft className="w-3.5 h-3.5" /> กลับรายการปกติ</>
            ) : (
              <><EyeOff className="w-3.5 h-3.5" /> รายการที่ซ่อน {hiddenCount > 0 ? `(${hiddenCount})` : ''}</>
            )}
          </button>
        </div>

        {/* --- Main Table --- */}
        <div className="bg-white rounded-3xl shadow-sm border border-slate-100 overflow-hidden">
          <DraggableTableWrapper>
            <table className="w-full text-left text-xs text-slate-600">
              <thead className="bg-slate-50 text-slate-700 border-b border-slate-200 uppercase tracking-wider font-bold select-none">
                <tr>
                  {/* 1. เลขที่ใบขาย & สาขา */}
                  <th className="p-4 w-60 relative">
                    <div className="flex items-center justify-between gap-1.5">
                      <span>เลขที่ใบขาย / สาขา</span>
                      <ColumnFilterButton
                        columnKey="orderCode"
                        isActive={Boolean(filters.orderCode || (filters.orderCodePrefix && filters.orderCodePrefix !== 'ALL') || filters.branchId !== 'ALL' || filters.shippingType !== 'ALL')}
                        isOpen={openFilterColumn === 'orderCode'}
                        onClick={(e) => {
                          e.stopPropagation()
                          setOpenFilterColumn(prev => prev === 'orderCode' ? null : 'orderCode')
                        }}
                      />
                    </div>
                    {openFilterColumn === 'orderCode' && (
                      <ColumnFilterPopover
                        columnKey="orderCode"
                        filters={filters}
                        branches={branches}
                        saleNames={uniqueSaleNames}
                        orderPrefixes={uniquePrefixes}
                        onClose={() => setOpenFilterColumn(null)}
                        onChange={setFilters}
                        align="left"
                      />
                    )}
                  </th>

                  {/* 2. วันที่เปิดบิล */}
                  <th className="p-4 whitespace-nowrap relative">
                    <div className="flex items-center justify-between gap-1.5">
                      <span>วันที่ขาย / เปิดบิล</span>
                      <ColumnFilterButton
                        columnKey="createdAt"
                        isActive={filters.createdDate.mode !== 'ALL'}
                        isOpen={openFilterColumn === 'createdAt'}
                        onClick={(e) => {
                          e.stopPropagation()
                          setOpenFilterColumn(prev => prev === 'createdAt' ? null : 'createdAt')
                        }}
                      />
                    </div>
                    {openFilterColumn === 'createdAt' && (
                      <ColumnFilterPopover
                        columnKey="createdAt"
                        filters={filters}
                        branches={branches}
                        saleNames={uniqueSaleNames}
                        onClose={() => setOpenFilterColumn(null)}
                        onChange={setFilters}
                        align="left"
                      />
                    )}
                  </th>

                  {/* 3. วันที่จัดส่งสำเร็จ (ปิดบิล) */}
                  <th className="p-4 whitespace-nowrap bg-emerald-50/40 text-emerald-900 relative">
                    <div className="flex items-center justify-between gap-1.5">
                      <span>วันที่จัดส่งสำเร็จ (ปิดบิล)</span>
                      <ColumnFilterButton
                        columnKey="completedDate"
                        isActive={filters.completedDate.mode !== 'ALL'}
                        isOpen={openFilterColumn === 'completedDate'}
                        onClick={(e) => {
                          e.stopPropagation()
                          setOpenFilterColumn(prev => prev === 'completedDate' ? null : 'completedDate')
                        }}
                      />
                    </div>
                    {openFilterColumn === 'completedDate' && (
                      <ColumnFilterPopover
                        columnKey="completedDate"
                        filters={filters}
                        branches={branches}
                        saleNames={uniqueSaleNames}
                        onClose={() => setOpenFilterColumn(null)}
                        onChange={setFilters}
                        align="left"
                      />
                    )}
                  </th>

                  {/* 4. สลิป */}
                  <th className="p-4 text-center w-24">
                    <span>สลิป</span>
                  </th>

                  {/* 5. พนักงานขาย (Sale) */}
                  <th className="p-4 relative">
                    <div className="flex items-center justify-between gap-1.5">
                      <span>พนักงานขาย (Sale)</span>
                      <ColumnFilterButton
                        columnKey="saleName"
                        isActive={filters.saleName !== 'ALL'}
                        isOpen={openFilterColumn === 'saleName'}
                        onClick={(e) => {
                          e.stopPropagation()
                          setOpenFilterColumn(prev => prev === 'saleName' ? null : 'saleName')
                        }}
                      />
                    </div>
                    {openFilterColumn === 'saleName' && (
                      <ColumnFilterPopover
                        columnKey="saleName"
                        filters={filters}
                        branches={branches}
                        saleNames={uniqueSaleNames}
                        onClose={() => setOpenFilterColumn(null)}
                        onChange={setFilters}
                        align="left"
                      />
                    )}
                  </th>

                  {/* 6. ยอดก่อนลด */}
                  <th className="p-4 text-right whitespace-nowrap">
                    <span>ยอดก่อนลด</span>
                  </th>

                  {/* 7. ส่วนลด (%) */}
                  <th className="p-4 text-right whitespace-nowrap relative">
                    <div className="flex items-center justify-end gap-1.5">
                      <span>ส่วนลด (%)</span>
                      <ColumnFilterButton
                        columnKey="discount"
                        isActive={filters.hasDiscount !== 'ALL'}
                        isOpen={openFilterColumn === 'discount'}
                        onClick={(e) => {
                          e.stopPropagation()
                          setOpenFilterColumn(prev => prev === 'discount' ? null : 'discount')
                        }}
                      />
                    </div>
                    {openFilterColumn === 'discount' && (
                      <ColumnFilterPopover
                        columnKey="discount"
                        filters={filters}
                        branches={branches}
                        saleNames={uniqueSaleNames}
                        onClose={() => setOpenFilterColumn(null)}
                        onChange={setFilters}
                        align="right"
                      />
                    )}
                  </th>

                  {/* 8. ยอดรับเงินลูกค้า (รวม VAT) */}
                  <th className="p-4 text-right whitespace-nowrap relative">
                    <div className="flex items-center justify-end gap-1.5">
                      <div>
                        <div>ยอดรับเงินลูกค้า</div>
                        <div className="text-[9px] font-medium text-slate-400 normal-case">(รวม VAT)</div>
                      </div>
                      <ColumnFilterButton
                        columnKey="totalAmount"
                        isActive={Boolean(filters.minTotalAmount || filters.maxTotalAmount)}
                        isOpen={openFilterColumn === 'totalAmount'}
                        onClick={(e) => {
                          e.stopPropagation()
                          setOpenFilterColumn(prev => prev === 'totalAmount' ? null : 'totalAmount')
                        }}
                      />
                    </div>
                    {openFilterColumn === 'totalAmount' && (
                      <ColumnFilterPopover
                        columnKey="totalAmount"
                        filters={filters}
                        branches={branches}
                        saleNames={uniqueSaleNames}
                        onClose={() => setOpenFilterColumn(null)}
                        onChange={setFilters}
                        align="right"
                      />
                    )}
                  </th>

                  {/* 9. VAT (7%) */}
                  <th className="p-4 text-right whitespace-nowrap">
                    <div>VAT (7%)</div>
                    <div className="text-[9px] font-medium text-purple-600 normal-case">(ภาษีนำส่งรัฐ)</div>
                  </th>

                  {/* 10. ยอดสาขาออกบิล */}
                  <th className="p-4 text-right whitespace-nowrap">
                    <span>ยอดสาขาออกบิล</span>
                  </th>

                  {/* 11. ยอดข้ามสาขา (Drop Ship) */}
                  <th className="p-4 text-right whitespace-nowrap relative">
                    <div className="flex items-center justify-end gap-1.5">
                      <span>ยอดข้ามสาขา (Drop Ship)</span>
                      <ColumnFilterButton
                        columnKey="dropShip"
                        isActive={filters.dropShip !== 'ALL'}
                        isOpen={openFilterColumn === 'dropShip'}
                        onClick={(e) => {
                          e.stopPropagation()
                          setOpenFilterColumn(prev => prev === 'dropShip' ? null : 'dropShip')
                        }}
                      />
                    </div>
                    {openFilterColumn === 'dropShip' && (
                      <ColumnFilterPopover
                        columnKey="dropShip"
                        filters={filters}
                        branches={branches}
                        saleNames={uniqueSaleNames}
                        onClose={() => setOpenFilterColumn(null)}
                        onChange={setFilters}
                        align="right"
                      />
                    )}
                  </th>

                  {/* 12. เงินเข้าร้าน (ก่อน VAT) */}
                  <th className="p-4 text-right whitespace-nowrap bg-emerald-50/50 relative">
                    <div className="flex items-center justify-end gap-1.5">
                      <div>
                        <div className="text-emerald-800 font-bold">เงินเข้าร้าน (ก่อน VAT)</div>
                        <div className="text-[9px] font-bold text-emerald-600 normal-case">(เงินแท้จริงที่ได้รับ)</div>
                      </div>
                      <ColumnFilterButton
                        columnKey="netBeforeVat"
                        isActive={Boolean(filters.minNetRevenue || filters.maxNetRevenue)}
                        isOpen={openFilterColumn === 'netBeforeVat'}
                        onClick={(e) => {
                          e.stopPropagation()
                          setOpenFilterColumn(prev => prev === 'netBeforeVat' ? null : 'netBeforeVat')
                        }}
                      />
                    </div>
                    {openFilterColumn === 'netBeforeVat' && (
                      <ColumnFilterPopover
                        columnKey="netBeforeVat"
                        filters={filters}
                        branches={branches}
                        saleNames={uniqueSaleNames}
                        onClose={() => setOpenFilterColumn(null)}
                        onChange={setFilters}
                        align="right"
                      />
                    )}
                  </th>

                  {/* 13. สถานะใบขาย */}
                  <th className="p-4 text-center w-32 relative">
                    <div className="flex items-center justify-center gap-1.5">
                      <span>สถานะใบขาย</span>
                      <ColumnFilterButton
                        columnKey="status"
                        isActive={filters.status !== 'ALL'}
                        isOpen={openFilterColumn === 'status'}
                        onClick={(e) => {
                          e.stopPropagation()
                          setOpenFilterColumn(prev => prev === 'status' ? null : 'status')
                        }}
                      />
                    </div>
                    {openFilterColumn === 'status' && (
                      <ColumnFilterPopover
                        columnKey="status"
                        filters={filters}
                        branches={branches}
                        saleNames={uniqueSaleNames}
                        onClose={() => setOpenFilterColumn(null)}
                        onChange={setFilters}
                        align="right"
                      />
                    )}
                  </th>

                  {/* 14. ตัวเลือก */}
                  <th className="p-2 w-12"><span className="sr-only">ตัวเลือก</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {loading ? (
                  <tr>
                    <td colSpan={14} className="p-16 text-center text-slate-400 font-bold">
                      <div className="flex flex-col items-center gap-2">
                        <Loader2 className="w-6 h-6 animate-spin text-blue-500" />
                        <span>กำลังโหลดข้อมูลประวัติใบขาย...</span>
                      </div>
                    </td>
                  </tr>
                ) : filteredSales.length === 0 ? (
                  <tr>
                    <td colSpan={14} className="p-16 text-center text-slate-400 font-bold">
                      {showHidden ? 'ยังไม่มีบิลที่ซ่อนไว้' : 'ไม่พบประวัติใบขายตามเงื่อนไขที่ค้นหา'}
                    </td>
                  </tr>
                ) : (
                  filteredSales.map((order) => {
                    const isExpanded = expandedOrders.includes(order.id)
                    return (
                      <React.Fragment key={order.id}>
                        <tr
                          className={`group transition-all cursor-pointer border-l-4 ${
                            order.status === 'CANCELLED'
                              ? 'bg-red-50/90 text-red-900 border-l-red-500 hover:bg-red-100/60'
                              : order.status === 'PENDING'
                              ? 'bg-amber-50/40 text-slate-800 border-l-amber-400 hover:bg-amber-50/70'
                              : 'hover:bg-slate-50/50 border-l-transparent'
                          }`}
                          onClick={() => toggleExpand(order.id)}
                        >
                          {/* เลขที่ใบขาย & สาขา */}
                          <td className="p-4 font-bold text-slate-800">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                {isExpanded ? (
                                  <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                                ) : (
                                  <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                                )}
                                <span className="text-sm font-black block truncate">{order.orderCode}</span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setQuotationEditTarget(order)
                                  }}
                                  className="text-[10px] text-amber-700 hover:text-amber-800 font-bold flex items-center gap-1 transition-colors px-2 py-0.5 rounded border border-amber-200 bg-amber-50 hover:bg-amber-100 shadow-3xs cursor-pointer"
                                  title="แก้ไขใบเสนอราคา/ข้อมูลเอกสาร"
                                >
                                  <Edit3 className="w-3.5 h-3.5" /> แก้ไขเอกสาร
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setPrintOrderCode(order.orderCode)
                                  }}
                                  className="text-[10px] text-slate-500 hover:text-blue-600 font-bold flex items-center gap-1 transition-colors px-2 py-0.5 rounded border border-slate-200 bg-white shadow-3xs cursor-pointer"
                                  title="พิมพ์ใบเสนอราคา/ใบเสร็จ"
                                >
                                  <Printer className="w-3.5 h-3.5" /> พิมพ์
                                </button>
                              </div>
                            </div>

                            {/* ป้ายชื่อสาขาที่ออกบิล */}
                            <div className="mt-1 flex flex-wrap gap-1">
                              <span className="inline-flex items-center gap-1 text-[10px] bg-blue-50 text-blue-700 font-bold px-2 py-0.5 rounded-md border border-blue-100">
                                <Building2 className="w-3 h-3 text-blue-500" /> {order.branchName || 'ไม่ระบุสาขา'}
                              </span>

                              {order.brand && (
                                <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-md border ${
                                  order.brand === 'TERRA'
                                    ? 'bg-purple-50 text-purple-700 border-purple-200'
                                    : order.brand === 'ZENSLAB'
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : 'bg-stone-50 text-stone-700 border-stone-200'
                                }`}>
                                  {order.brand === 'TERRA' ? '🏺 Terra' : order.brand === 'ZENSLAB' ? '🌲 ZenSlab' : '🛋️ Ember & Ash'}
                                </span>
                              )}

                              {/* ป้ายรูปแบบจัดส่ง */}
                              {order.shippingName ? (
                                <span className="inline-flex items-center gap-1 text-[10px] bg-emerald-50 text-emerald-600 font-bold px-2 py-0.5 rounded-md border border-emerald-100">
                                  <Truck className="w-3 h-3 mr-0.5" /> ส่งบ้าน: {order.shippingName}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[10px] bg-slate-100 text-slate-600 font-bold px-2 py-0.5 rounded-md border border-slate-200">
                                  <User className="w-3 h-3 mr-0.5" /> หิ้วกลับเอง
                                </span>
                              )}
                            </div>
                          </td>

                          {/* วันที่เปิดบิล */}
                          <td className="p-4 text-slate-500 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <div className="font-semibold text-slate-600">
                                {new Date(order.createdAt).toLocaleDateString('th-TH', {
                                  year: 'numeric', month: 'short', day: 'numeric',
                                  hour: '2-digit', minute: '2-digit'
                                })} น.
                              </div>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation()
                                  openEditDateModal(order)
                                }}
                                title="แก้ไขวันที่เปิดบิล"
                                className="p-1 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-md transition-colors"
                              >
                                <Calendar className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>

                          {/* วันที่ขายจริง (ปิดบิล) */}
                          <td className="p-4 whitespace-nowrap bg-emerald-50/20">
                            {order.status === 'COMPLETED' || order.status === 'PROCESSING' ? (() => {
                              const closedAt = getCompletedDate(order)
                              const isCrossDay = closedAt && new Date(closedAt).toDateString() !== new Date(order.createdAt).toDateString()
                              const diffDays = closedAt ? Math.max(1, Math.round((new Date(closedAt).getTime() - new Date(order.createdAt).getTime()) / (1000 * 60 * 60 * 24))) : 0

                              return (
                                <div>
                                  <div className="font-bold text-emerald-700">
                                    {new Date(closedAt || order.createdAt).toLocaleDateString('th-TH', {
                                      year: 'numeric', month: 'short', day: 'numeric',
                                      hour: '2-digit', minute: '2-digit'
                                    })} น.
                                  </div>
                                  {isCrossDay && (
                                    <span className="text-[10px] text-amber-600 font-semibold block">
                                      (เปิดค้างไว้ {diffDays} วัน)
                                    </span>
                                  )}
                                  {order.status === 'PROCESSING' && (
                                    <span className="text-[9px] text-blue-600 font-semibold block mt-0.5">
                                      (รอแพ็คจัดส่ง)
                                    </span>
                                  )}
                                </div>
                              )
                            })() : order.status === 'PENDING' ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                                <Clock className="w-3 h-3 text-amber-600" /> รอคิดเงิน
                              </span>
                            ) : order.status === 'CANCELLED' ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-red-600 bg-red-50 border border-red-200 px-2 py-0.5 rounded-full">
                                <XCircle className="w-3 h-3 text-red-500" /> ยกเลิกแล้ว
                              </span>
                            ) : (
                              <span className="text-slate-400 text-xs">-</span>
                            )}
                          </td>

                          {/* สลิปโอนเงิน */}
                          <td className="p-3 text-center" onClick={event => event.stopPropagation()}>
                            {getOrderDepositMeta(order).isDeposit ? (
                              <div className="flex items-center justify-center gap-1.5">
                                <div className="flex flex-col items-center gap-0.5">
                                  <span className="text-[9px] font-bold text-amber-700">มัดจำ</span>
                                  <PaymentSlipViewer orderId={order.id} orderCode={order.orderCode} slot="deposit" compact />
                                </div>
                                <div className="flex flex-col items-center gap-0.5">
                                  <span className="text-[9px] font-bold text-emerald-700">คงเหลือ</span>
                                  <PaymentSlipViewer orderId={order.id} orderCode={order.orderCode} slot="balance" compact />
                                </div>
                              </div>
                            ) : (
                              <PaymentSlipViewer orderId={order.id} orderCode={order.orderCode} compact />
                            )}
                          </td>

                          {/* ชื่อ Sale */}
                          <td className="p-4 text-slate-700 font-bold whitespace-nowrap">{order.saleName}</td>

                          {/* ยอดก่อนลด */}
                          <td className="p-4 text-right font-medium text-slate-700 text-xs whitespace-nowrap">
                            ฿{order.subtotal.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>

                          {/* ส่วนลด (%) */}
                          <td className="p-4 text-right whitespace-nowrap">
                            {order.discountAmount > 0 ? (
                              <div className="inline-flex flex-col items-end">
                                <span className="inline-flex items-center gap-1 font-bold text-orange-600 bg-orange-50 border border-orange-200 px-1.5 py-0.5 rounded text-[11px]">
                                  -฿{order.discountAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                                <span className="text-[10px] font-bold text-orange-500 mt-0.5">ลด {order.discountPercent}%</span>
                              </div>
                            ) : (
                              <span className="text-slate-300 font-mono text-xs">-</span>
                            )}
                          </td>

                          {/* ยอดรับเงินลูกค้า (รวม VAT) */}
                          <td className="p-4 text-right font-bold text-slate-700 text-xs whitespace-nowrap">
                            <div>฿{order.totalAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                            {(() => {
                              const dep = getOrderDepositMeta(order)
                              if (!dep.isDeposit) return null
                              return (
                                <div className="mt-0.5 space-y-0.5 text-[10px] font-semibold">
                                  <div className="text-amber-700">
                                    มัดจำ ฿{dep.depositAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </div>
                                  {dep.unpaidBalance > 0 && order.status !== 'CANCELLED' ? (
                                    <div className="text-red-600">
                                      ค้าง ฿{dep.unpaidBalance.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </div>
                                  ) : dep.balancePaid && order.status !== 'CANCELLED' ? (
                                    <div className="text-emerald-600">รับคงเหลือครบแล้ว</div>
                                  ) : null}
                                </div>
                              )
                            })()}
                          </td>

                          {/* VAT (7%) */}
                          <td className="p-4 text-right font-medium text-purple-700 text-xs whitespace-nowrap">
                            ฿{order.vatAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>

                          {/* ยอดเงินสาขาออกบิล */}
                          <td className="p-4 text-right font-bold text-slate-800 text-xs whitespace-nowrap">
                            ฿{order.myBranchRevenue.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>

                          {/* ยอดเงินจัดส่งข้ามสาขา (Drop Ship) */}
                          <td className={`p-4 text-right whitespace-nowrap ${order.status === 'CANCELLED' ? '' : 'bg-orange-50/30'}`}>
                            {order.otherBranchRevenue > 0 ? (
                              <>
                                <span className="font-black text-orange-600 text-xs block">
                                  ฿{order.otherBranchRevenue.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                                <div className="space-y-0.5 mt-1">
                                  {order.remoteDetails.map((r, i) => (
                                    <span key={i} className="block text-[9px] text-slate-500 font-medium">
                                      ({r.branch_name} x{r.qty})
                                    </span>
                                  ))}
                                </div>
                              </>
                            ) : (
                              <span className="text-slate-300 font-bold">-</span>
                            )}
                          </td>

                          {/* ยอดก่อน VAT (เงินแท้จริงเข้าร้าน) -> ชิดขวา */}
                          <td className="p-4 text-right font-black text-emerald-600 bg-emerald-50/20 text-xs whitespace-nowrap">
                            ฿{order.netBeforeVat.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>

                          {/* สถานะบิล */}
                          <td className="p-4 text-center">
                            {(() => {
                              const dep = getOrderDepositMeta(order)
                              const isDepositWaitingBalance = order.status === 'PROCESSING' && dep.unpaidBalance > 0
                              const isDepositBalancePaid = order.status === 'PROCESSING' && dep.isDeposit && dep.balancePaid
                              return (
                                <span className={`inline-block px-3 py-1.5 rounded-full text-[10px] font-black shadow-2xs whitespace-nowrap ${
                                  order.status === 'COMPLETED'
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : isDepositWaitingBalance
                                    ? 'bg-amber-50 text-amber-800 border border-amber-300'
                                    : isDepositBalancePaid
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-300'
                                    : order.status === 'PROCESSING'
                                    ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                    : order.status === 'CANCELLED'
                                    ? 'bg-red-50 text-red-600 border border-red-200'
                                    : dep.hasDepositSlip
                                    ? 'bg-teal-50 text-teal-800 border border-teal-300'
                                    : 'bg-amber-50 text-amber-700 border border-amber-300'
                                }`}>
                                  {order.status === 'COMPLETED' ? (
                                    <span className="flex items-center justify-center gap-1"><Check className="w-3 h-3 text-emerald-600" /> สำเร็จแล้ว</span>
                                  ) : isDepositWaitingBalance ? (
                                    <span className="flex items-center justify-center gap-1"><Clock className="w-3 h-3 text-amber-600" /> มัดจำแล้ว (ตัดสต็อก)</span>
                                  ) : isDepositBalancePaid ? (
                                    <span className="flex items-center justify-center gap-1"><Package className="w-3 h-3 text-emerald-600" /> ชำระครบ (รอส่ง)</span>
                                  ) : order.status === 'PROCESSING' ? (
                                    <span className="flex items-center justify-center gap-1"><Package className="w-3 h-3 text-blue-600" /> รอแพ็คจัดส่ง</span>
                                  ) : order.status === 'CANCELLED' ? (
                                    <span className="flex items-center justify-center gap-1"><XCircle className="w-3 h-3 text-red-600" /> ยกเลิกแล้ว</span>
                                  ) : dep.isDeposit && dep.hasDepositSlip ? (
                                    <span className="flex items-center justify-center gap-1"><Clock className="w-3 h-3 text-teal-600" /> แนบสลิปมัดจำแล้ว (รอยืนยัน)</span>
                                  ) : dep.hasDepositSlip ? (
                                    <span className="flex items-center justify-center gap-1"><Clock className="w-3 h-3 text-teal-600" /> แนบสลิปแล้ว (รอยืนยัน)</span>
                                  ) : dep.isDeposit ? (
                                    <span className="flex items-center justify-center gap-1"><Clock className="w-3 h-3 text-amber-600" /> บิลมัดจำ (ยังไม่คิดเงิน)</span>
                                  ) : (
                                    <span className="flex items-center justify-center gap-1"><Clock className="w-3 h-3 text-amber-600" /> ยังไม่คิดเงิน</span>
                                  )}
                                </span>
                              )
                            })()}
                            {order.status === 'CANCELLED' && order.discountSnapshot?.cancel_reason && (
                              <div className="mt-1 text-[10px] font-medium text-red-700 bg-red-100/80 px-2 py-0.5 rounded max-w-[150px] mx-auto truncate" title={`เหตุผล: ${order.discountSnapshot.cancel_reason}`}>
                                โน้ต: {order.discountSnapshot.cancel_reason}
                              </div>
                            )}
                          </td>

                          {/* เมนูซ่อนบิลยกเลิก */}
                          <td className="p-2 text-center relative" onClick={event => event.stopPropagation()}>
                            {order.status === 'CANCELLED' && (
                              <button
                                type="button"
                                onClick={() => handleVisibilityChange(order)}
                                disabled={updatingOrderId === order.id}
                                className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-300 hover:text-slate-600 hover:bg-slate-100 opacity-35 group-hover:opacity-100 focus:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 disabled:opacity-50 transition-all cursor-pointer"
                                aria-label={showHidden ? `นำบิล ${order.orderCode} กลับมาแสดง` : `ซ่อนบิล ${order.orderCode} จากรายการ`}
                                title={showHidden ? 'นำกลับมาแสดง' : 'ซ่อนจากรายการ'}
                              >
                                {updatingOrderId === order.id ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : showHidden ? (
                                  <Eye className="w-4 h-4" />
                                ) : (
                                  <EyeOff className="w-4 h-4" />
                                )}
                              </button>
                            )}
                          </td>
                        </tr>

                        {/* กางดูรายละเอียดสินค้าในบิล */}
                        {isExpanded && (
                          <tr className="bg-slate-50/40">
                            <td colSpan={14} className="p-4 border-t border-slate-100">
                              <div className="space-y-2 pl-4 pr-4 md:pl-6 md:pr-6">
                                {/* แถบสรุปยอดบิลแบบย่อ ชัดเจน (ยอดก่อน VAT + VAT 7% = ยอดสุทธิ) */}
                                <div className="flex flex-wrap items-center gap-4 bg-white p-3 rounded-2xl border border-slate-200 shadow-2xs text-xs mb-3">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-slate-400 font-medium">ยอดก่อนลด:</span>
                                    <span className="font-bold text-slate-700">฿{order.subtotal.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-slate-400 font-medium">ส่วนลด:</span>
                                    <span className="font-bold text-orange-600">
                                      {order.discountAmount > 0 ? `-฿${order.discountAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (ลด ${order.discountPercent}%)` : '฿0.00 (0%)'}
                                    </span>
                                  </div>
                                   <div className="flex items-center gap-1.5 bg-emerald-50/70 px-2 py-0.5 rounded-lg border border-emerald-100">
                                     <span className="text-emerald-700 font-bold">เงินเข้าร้าน (ก่อน VAT):</span>
                                     <span className="font-black text-emerald-700">฿{order.netBeforeVat.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                   </div>
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-slate-400 font-medium">VAT (7%):</span>
                                    <span className="font-bold text-purple-700">฿{order.vatAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-slate-400 font-medium">ยอดสุทธิ (รวม VAT):</span>
                                    <span className="font-black text-blue-600">฿{order.totalAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                  </div>
                                </div>
                                {order.status === 'CANCELLED' && order.discountSnapshot?.cancel_reason && (
                                  <div className="mb-3 p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 flex items-start gap-2">
                                    <XCircle className="w-4 h-4 text-red-500 mt-0.5 shrink-0" />
                                    <div>
                                      <span className="font-bold">เหตุผลการยกเลิก:</span> {order.discountSnapshot.cancel_reason}
                                      {order.discountSnapshot.cancelled_by_name && (
                                        <span className="text-red-500 text-[10px] ml-2 font-normal">(ยกเลิกโดย {order.discountSnapshot.cancelled_by_name})</span>
                                      )}
                                    </div>
                                  </div>
                                )}
                                <div className="flex items-center justify-between mb-2">
                                  <h4 className="font-bold text-xs text-slate-600 uppercase tracking-wider">
                                    รายการสินค้าในบิล ({order.items?.length || 0} รายการ):
                                  </h4>
                                  <span className="text-[11px] text-slate-400 font-medium">
                                    ออกบิลโดยสาขา: <strong className="text-slate-700">{order.branchName}</strong>
                                  </span>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                                  {order.items?.map((item, itemIndex) => (
                                    <div key={item.id || itemIndex} className="flex items-center gap-3 p-3 bg-white rounded-2xl border border-slate-200 shadow-2xs">
                                      <div className="w-12 h-12 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-center shrink-0 overflow-hidden">
                                        {item.imageUrl ? (
                                          <img src={item.imageUrl} alt={item.productName} className="w-full h-full object-contain p-1" />
                                        ) : (
                                          <span className="text-[10px] text-slate-300">ไม่มีรูป</span>
                                        )}
                                      </div>
                                      <div className="flex-1 min-w-0">
                                        <span className="text-xs font-bold text-slate-800 block truncate" title={item.productName}>
                                          {item.productName}
                                        </span>
                                        <span className="text-[10px] text-slate-400 block font-mono truncate">
                                          SKU: {item.productSku || '-'}
                                        </span>
                                        <span className="inline-block text-[9px] font-bold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded mt-0.5">
                                          คลังแพ็คส่ง: {item.fulfillBranchName}
                                        </span>
                                      </div>
                                      <div className="text-right shrink-0">
                                        <span className="text-xs font-black text-slate-800 block">x{item.qty}</span>
                                        <span className="text-[11px] font-bold text-blue-600 block">
                                          {item.priceAtSale.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿
                                        </span>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    )
                  })
                )}
              </tbody>
            </table>
          </DraggableTableWrapper>
        </div>

      </div>

      {/* โมดอลพิมพ์ใบเสนอราคา / ใบเสร็จ */}
      <PrintDispatchModal orderCode={printOrderCode} onClose={() => setPrintOrderCode(null)} />

      {/* โมดอลแก้ไขวันที่เปิดบิล */}
      {dateEditTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 border border-slate-100">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-blue-600" />
                แก้ไขวันที่เปิดบิล
              </h3>
              <button
                type="button"
                onClick={() => setDateEditTarget(null)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-4">
              <div className="text-xs text-slate-500 mb-3 bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                เลขที่ใบงาน: <span className="font-bold text-slate-800">{dateEditTarget.orderCode}</span>
                <span className="mx-2">•</span>
                สาขา: <span className="font-medium text-slate-700">{dateEditTarget.branchName || 'ไม่ระบุ'}</span>
              </div>

              {/* Quick Preset Buttons */}
              <div className="flex gap-2 mb-3">
                <button
                  type="button"
                  onClick={setQuickYesterday}
                  className="text-xs bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold px-2.5 py-1.5 rounded-lg border border-blue-200 transition-colors"
                >
                  ย้อนไป 1 วัน (เมื่อวาน)
                </button>
                <button
                  type="button"
                  onClick={setQuickNow}
                  className="text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold px-2.5 py-1.5 rounded-lg border border-slate-200 transition-colors"
                >
                  ตั้งเป็นเวลาปัจจุบัน
                </button>
              </div>

              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                เลือกวันและเวลาใหม่:
              </label>
              <input
                type="datetime-local"
                value={editDateTime}
                onChange={(e) => setEditDateTime(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-800 font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="flex justify-end gap-2 mt-6 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDateEditTarget(null)}
                className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg font-medium transition-colors"
                disabled={savingDate}
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={handleSaveDate}
                className="px-4 py-2 text-sm bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium shadow-sm flex items-center gap-1.5 transition-colors"
                disabled={savingDate}
              >
                {savingDate ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    กำลังบันทึก...
                  </>
                ) : (
                  'บันทึกวันที่ใหม่'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal แก้ไขใบเสนอราคา/ข้อมูลเอกสาร (ล็อคจำนวนสินค้า) */}
      {quotationEditTarget && (
        <EditQuotationModal
          order={quotationEditTarget}
          onClose={() => setQuotationEditTarget(null)}
          onSuccess={(updated) => {
            setSales(prev => prev.map(s => s.id === updated.id ? {
              ...s,
              orderCode: updated.orderCode || s.orderCode,
              createdAt: updated.createdAt,
              shippingName: updated.shippingName,
              shippingPhone: updated.shippingPhone,
              shippingAddress: updated.shippingAddress,
              companyNameTh: updated.companyNameTh,
              companyNameEn: updated.companyNameEn,
              companyAddress: updated.companyAddress,
              taxId: updated.taxId,
              discountSnapshot: updated.discountSnapshot
            } : s))
            setQuotationEditTarget(null)
          }}
        />
      )}
    </div>
  )
}
