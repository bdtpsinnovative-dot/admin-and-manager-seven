"use client"

import React, { useState, useEffect, useMemo } from 'react'
import { getSalesHistory, hideCancelledOrder, restoreHiddenOrder } from '@/actions/sales-check'
import { History, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, Printer, EyeOff, Eye, Loader2, ArrowLeft, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import PrintDispatchModal from '@/components/PrintDispatchModal'
import PaymentSlipViewer from '@/components/PaymentSlipViewer'
import {
  SalesFilters,
  initialSalesFilters,
  filterSalesOrder,
  ColumnFilterButton,
  ColumnFilterPopover,
  getTodayThaiString,
  getCurrentThaiMonthString,
  formatThaiMonth,
  formatThaiDateShort,
  prevMonth,
  nextMonth,
  prevDay,
  nextDay,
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
  subtotal: number;
  discountAmount: number;
  discountPercent: number;
  netBeforeVat: number;
  vatAmount: number;
  totalAmount: number;
  status: string;
  shippingName: string | null;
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

export default function SaleSalesHistoryPage() {
  const [sales, setSales] = useState<SaleOrder[]>([])
  const [loading, setLoading] = useState(true)
  const [filters, setFilters] = useState<SalesFilters>(initialSalesFilters)
  const [openFilterColumn, setOpenFilterColumn] = useState<string | null>(null)
  const [expandedOrders, setExpandedOrders] = useState<number[]>([])
  const [printOrderCode, setPrintOrderCode] = useState<string | null>(null)
  const [showHidden, setShowHidden] = useState(false)
  const [hiddenCount, setHiddenCount] = useState(0)
  const [updatingOrderId, setUpdatingOrderId] = useState<number | null>(null)

  const toggleExpand = (orderId: number) => {
    setExpandedOrders(prev =>
      prev.includes(orderId) ? prev.filter(id => id !== orderId) : [...prev, orderId]
    )
  }

  useEffect(() => {
    let isActive = true
    getSalesHistory(showHidden).then(res => {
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
  }, [showHidden])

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

  // รายชื่อ Sale ทั้งหมด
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

  const totalCompleted = baseSalesForTotals.filter(s => s.status === 'COMPLETED' || s.status === 'PROCESSING').reduce((sum, s) => sum + s.totalAmount, 0)
  const totalUnpaidDepositBalance = baseSalesForTotals
    .filter(s => s.status === 'PROCESSING')
    .reduce((sum, s) => sum + getOrderDepositMeta(s).unpaidBalance, 0)
  const totalPending = baseSalesForTotals.filter(s => s.status === 'PENDING').reduce((sum, s) => sum + s.totalAmount, 0)
  const totalDropShip = baseSalesForTotals.filter(s => s.status !== 'CANCELLED').reduce((sum, s) => sum + s.otherBranchRevenue, 0)
  const totalCancelled = baseSalesForTotals.filter(s => s.status === 'CANCELLED').reduce((sum, s) => sum + s.totalAmount, 0)

  const handleResetAllFilters = () => {
    setFilters(initialSalesFilters)
  }

  if (loading) return <div className="p-6 text-center text-sm font-medium text-slate-500 bg-[#F8FAFC] min-h-screen flex items-center justify-center">กำลังดึงประวัติใบขาย...</div>

  const activeDateConfig = filters.activeDateField === 'completedAt' ? filters.completedDate : filters.createdDate
  const updateActiveDate = (patch: Partial<typeof activeDateConfig>) => {
    setFilters(prev => {
      const target = prev.activeDateField === 'completedAt' ? 'completedDate' : 'createdDate'
      return { ...prev, [target]: { ...prev[target], ...patch } }
    })
  }
  const activeDateLabel =
    activeDateConfig.mode === 'MONTH' ? formatThaiMonth(activeDateConfig.month)
    : activeDateConfig.mode === 'DAY' ? formatThaiDateShort(activeDateConfig.day)
    : activeDateConfig.mode === 'TODAY' ? `วันนี้ (${formatThaiDateShort(getTodayThaiString())})`
    : activeDateConfig.mode === 'YESTERDAY' ? `เมื่อวาน (${formatThaiDateShort(prevDay(getTodayThaiString()))})`
    : activeDateConfig.mode === 'LAST_7_DAYS' ? '7 วันล่าสุด'
    : 'ทุกช่วงเวลา'

  const handleDateStep = (dir: -1 | 1) => {
    if (activeDateConfig.mode === 'DAY') {
      updateActiveDate({ day: dir === -1 ? prevDay(activeDateConfig.day) : nextDay(activeDateConfig.day) })
    } else {
      const baseMonth = activeDateConfig.mode === 'MONTH' ? activeDateConfig.month : getCurrentThaiMonthString()
      updateActiveDate({ mode: 'MONTH', month: dir === -1 ? prevMonth(baseMonth) : nextMonth(baseMonth) })
    }
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] px-4 py-4 sm:px-6 font-sans text-slate-800 select-none pb-12">
      <div className="w-full space-y-4">

        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <History className="w-5 h-5 text-slate-700" />
            <h1 className="text-lg font-bold text-slate-900">ประวัติการขายหน้าร้าน</h1>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              placeholder="ค้นหาเลขใบขาย หรือ ชื่อลูกค้า..."
              value={filters.search}
              onChange={(e) => setFilters(p => ({ ...p, search: e.target.value }))}
              className="w-full sm:w-64 px-3 py-1.5 bg-white text-xs text-slate-800 rounded-lg border border-slate-200 outline-none focus:border-slate-400 transition-colors"
            />
            <button
              type="button"
              onClick={() => {
                setLoading(true)
                setShowHidden(current => !current)
                handleResetAllFilters()
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 bg-white border border-slate-200 rounded-lg transition-colors cursor-pointer shrink-0"
            >
              {showHidden ? <><ArrowLeft className="w-3.5 h-3.5" /> กลับ</> : <><EyeOff className="w-3.5 h-3.5" /> ซ่อนไว้{hiddenCount > 0 ? ` (${hiddenCount})` : ''}</>}
            </button>
          </div>
        </div>

        {/* Unified KPI Summary Bar */}
        {!showHidden && (
          <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
            <div className="px-4 py-3">
              <div className="text-[11px] font-medium text-slate-500">ยอดขายสำเร็จ</div>
              <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                {totalCompleted.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿
              </div>
              {totalUnpaidDepositBalance > 0 && (
                <div className="text-[10.5px] font-medium text-amber-700 mt-0.5 tabular-nums">
                  รอเก็บคงเหลือ {totalUnpaidDepositBalance.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿
                </div>
              )}
            </div>
            <div className="px-4 py-3">
              <div className="text-[11px] font-medium text-slate-500">รอชำระ / รอจัดส่ง</div>
              <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                {totalPending.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[11px] font-medium text-slate-500">จัดส่งข้ามสาขา (Drop Ship)</div>
              <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                {totalDropShip.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[11px] font-medium text-slate-500">บิลยกเลิก</div>
              <div className="text-lg font-bold text-rose-600 tabular-nums mt-0.5">
                {totalCancelled.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿
              </div>
            </div>
          </div>
        )}

        {/* Single-Row Clean Filter Toolbar */}
        {!showHidden && (
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              {/* Brand */}
              <div className="inline-flex bg-slate-100 p-0.5 rounded-lg">
                {([
                  { id: 'ALL', label: 'ทั้งหมด' },
                  { id: 'TERRA', label: 'Terra' },
                  { id: 'ZENSLAB', label: 'ZenSlab' },
                  { id: 'EMBER_ASH', label: 'Ember & Ash' },
                ] as const).map(b => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setFilters(p => ({ ...p, brand: b.id }))}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all cursor-pointer ${
                      filters.brand === b.id
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {b.label}
                  </button>
                ))}
              </div>

              <span className="hidden sm:block w-px h-5 bg-slate-200" />

              {/* Date field + stepper + preset */}
              <div className="inline-flex bg-slate-100 p-0.5 rounded-lg">
                <button
                  type="button"
                  onClick={() => setFilters(p => ({ ...p, activeDateField: 'completedAt' }))}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                    filters.activeDateField === 'completedAt' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
                  }`}
                >
                  วันที่ปิดบิล
                </button>
                <button
                  type="button"
                  onClick={() => setFilters(p => ({ ...p, activeDateField: 'createdAt' }))}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                    filters.activeDateField === 'createdAt' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
                  }`}
                >
                  วันที่เปิดบิล
                </button>
              </div>

              <div className="inline-flex items-center border border-slate-200 rounded-lg bg-white">
                <button
                  type="button"
                  onClick={() => handleDateStep(-1)}
                  className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                  title="ย้อนหลัง"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="px-2 text-xs font-semibold text-slate-800 min-w-[100px] text-center">{activeDateLabel}</span>
                <button
                  type="button"
                  onClick={() => handleDateStep(1)}
                  className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                  title="ถัดไป"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <select
                value={activeDateConfig.mode}
                onChange={(e) => {
                  const mode = e.target.value as any
                  if (mode === 'MONTH') updateActiveDate({ mode: 'MONTH', month: getCurrentThaiMonthString() })
                  else if (mode === 'DAY') updateActiveDate({ mode: 'DAY', day: getTodayThaiString() })
                  else updateActiveDate({ mode })
                }}
                className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 outline-none cursor-pointer"
              >
                <option value="MONTH">รายเดือน</option>
                <option value="TODAY">วันนี้</option>
                <option value="YESTERDAY">เมื่อวาน</option>
                <option value="LAST_7_DAYS">7 วันล่าสุด</option>
                <option value="DAY">รายวัน</option>
                <option value="ALL">ทั้งหมด</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={filters.saleName}
                onChange={(e) => setFilters(p => ({ ...p, saleName: e.target.value }))}
                className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 outline-none cursor-pointer"
              >
                <option value="ALL">พนักงานขายทั้งหมด ({uniqueSaleNames.length})</option>
                {uniqueSaleNames.map(n => <option key={n} value={n}>{n}</option>)}
              </select>

              <select
                value={filters.orderCodePrefix}
                onChange={(e) => setFilters(p => ({ ...p, orderCodePrefix: e.target.value }))}
                className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 outline-none cursor-pointer"
              >
                <option value="ALL">รหัสบิลทั้งหมด</option>
                {uniquePrefixes.map(p => <option key={p.prefix} value={p.prefix}>{p.prefix} ({p.count})</option>)}
              </select>

              <button
                type="button"
                onClick={handleResetAllFilters}
                className="px-2 py-1 text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                ล้างตัวกรอง
              </button>
            </div>
          </div>
        )}

        {/* Underline Status Tabs */}
        {!showHidden ? (
          <div className="border-b border-slate-200 flex items-center gap-5 overflow-x-auto text-xs">
            {[
              { id: 'ALL', label: 'ทั้งหมด', count: baseSalesForTotals.length },
              { id: 'COMPLETED', label: 'ขายสำเร็จ', count: baseSalesForTotals.filter(s => s.status === 'COMPLETED' || s.status === 'PROCESSING').length },
              { id: 'DEPOSIT_PAID', label: 'มัดจำแล้ว', count: baseSalesForTotals.filter(s => s.status === 'PROCESSING' && getOrderDepositMeta(s).unpaidBalance > 0).length },
              { id: 'PENDING', label: 'ยังไม่คิดเงิน', count: baseSalesForTotals.filter(s => s.status === 'PENDING').length },
              { id: 'CANCELLED', label: 'ยกเลิกแล้ว', count: baseSalesForTotals.filter(s => s.status === 'CANCELLED').length },
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilters(p => ({ ...p, status: tab.id as any }))}
                className={`pb-2.5 whitespace-nowrap cursor-pointer transition-colors border-b-2 ${
                  filters.status === tab.id
                    ? 'border-slate-900 text-slate-900 font-bold'
                    : 'border-transparent text-slate-500 hover:text-slate-800 font-medium'
                }`}
              >
                {tab.label} <span className="text-slate-400 font-normal">({tab.count})</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-700 pb-1 border-b border-slate-200">
            <EyeOff className="w-4 h-4 text-slate-400" /> รายการที่ซ่อน ({hiddenCount})
          </div>
        )}

        {/* ตารางรายการหลัก */}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-700">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 font-semibold text-[11px] select-none">
                <tr>
                  {/* 1. เลขที่ใบขาย / ลูกค้า */}
                  <th className="px-3.5 py-2.5 whitespace-nowrap">เลขที่ใบขาย / ลูกค้า</th>

                  {/* 2. วันที่ (ปิดบิล / เปิดบิล) */}
                  <th className="px-3.5 py-2.5 whitespace-nowrap">วันที่ปิดบิล / เปิดบิล</th>

                  {/* 3. สลิป */}
                  <th className="px-3.5 py-2.5 text-center whitespace-nowrap">สลิป</th>

                  {/* 4. พนักงานขาย */}
                  <th className="px-3.5 py-2.5 whitespace-nowrap">พนักงานขาย</th>

                  {/* 5. ส่วนลด */}
                  <th className="px-3.5 py-2.5 text-right whitespace-nowrap">ส่วนลด</th>

                  {/* 6. ยอดสุทธิ (รวม VAT) */}
                  <th className="px-3.5 py-2.5 text-right whitespace-nowrap">ยอดสุทธิ (รวม VAT)</th>

                  {/* 7. เงินเข้าร้าน (ก่อน VAT) */}
                  <th className="px-3.5 py-2.5 text-right whitespace-nowrap">เงินเข้าร้าน (ก่อน VAT)</th>

                  {/* 8. สถานะ */}
                  <th className="px-3.5 py-2.5 text-right whitespace-nowrap">สถานะ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {filteredSales.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-12 text-center text-slate-400 font-bold">
                      {showHidden ? 'ยังไม่มีบิลที่ซ่อนไว้' : 'ไม่พบประวัติใบขายตามเงื่อนไขที่ค้นหา'}
                    </td>
                  </tr>
                ) : (
                  filteredSales.map((order) => {
                    const isExpanded = expandedOrders.includes(order.id)
                    return (
                      <React.Fragment key={order.id}>
                        <tr
                          className={`group transition-colors cursor-pointer ${
                            order.status === 'CANCELLED'
                              ? 'bg-rose-50/40 text-slate-500 hover:bg-rose-50/70'
                              : 'bg-white hover:bg-slate-50/80'
                          }`}
                          onClick={() => toggleExpand(order.id)}
                        >
                          {/* เลขที่ใบขาย & รูปแบบขาย */}
                          <td className="px-3 py-2.5 font-bold text-slate-800">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                {isExpanded ? <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                                <span className="text-xs font-black block truncate">{order.orderCode}</span>
                              </div>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setPrintOrderCode(order.orderCode);
                                }}
                                className="text-[10px] text-slate-500 hover:text-slate-900 font-bold flex items-center gap-1 transition-colors px-2 py-0.5 rounded border border-slate-200 bg-white cursor-pointer shrink-0"
                                title="พิมพ์ใบเสนอราคา/ใบเสร็จ"
                              >
                                <Printer className="w-3 h-3" /> พิมพ์
                              </button>
                            </div>
                            <div className="mt-0.5 flex flex-wrap gap-1 text-[10.5px] font-normal text-slate-500">
                              {order.brand && (
                                <span>{order.brand === 'TERRA' ? 'Terra' : order.brand === 'ZENSLAB' ? 'ZenSlab' : 'Ember & Ash'}</span>
                              )}
                              {order.brand && <span>•</span>}
                              <span>{order.shippingName ? order.shippingName : 'รับหน้าร้าน'}</span>
                            </div>
                          </td>

                          {/* 2. วันที่ (ปิดบิล / เปิดบิล) */}
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            {order.status === 'COMPLETED' || order.status === 'PROCESSING' ? (() => {
                              const closedAt = getCompletedDate(order)
                              const isCrossDay = closedAt && new Date(closedAt).toDateString() !== new Date(order.createdAt).toDateString()
                              const diffDays = closedAt ? Math.max(1, Math.round((new Date(closedAt).getTime() - new Date(order.createdAt).getTime()) / (1000 * 60 * 60 * 24))) : 0

                              return (
                                <div>
                                  <div className="font-medium text-slate-800 tabular-nums">
                                    {new Date(closedAt || order.createdAt).toLocaleDateString('th-TH', {
                                      year: '2-digit', month: 'short', day: 'numeric',
                                      hour: '2-digit', minute: '2-digit'
                                    })} น.
                                  </div>
                                  <div className="text-[10.5px] text-slate-400 tabular-nums mt-0.5">
                                    เปิด: {new Date(order.createdAt).toLocaleDateString('th-TH', {
                                      year: '2-digit', month: 'short', day: 'numeric',
                                      hour: '2-digit', minute: '2-digit'
                                    })}
                                    {isCrossDay ? ` (${diffDays} วัน)` : ''}
                                  </div>
                                </div>
                              )
                            })() : (
                              <div className="text-slate-600 tabular-nums">
                                {new Date(order.createdAt).toLocaleDateString('th-TH', {
                                  year: '2-digit', month: 'short', day: 'numeric',
                                  hour: '2-digit', minute: '2-digit'
                                })} น.
                              </div>
                            )}
                          </td>

                          {/* 3. สลิป */}
                          <td className="px-3.5 py-2.5 text-center whitespace-nowrap" onClick={event => event.stopPropagation()}>
                            {getOrderDepositMeta(order).isDeposit ? (
                              <div className="inline-flex items-center justify-center gap-1.5">
                                <PaymentSlipViewer orderId={order.id} orderCode={order.orderCode} slot="deposit" buttonMode label="มัดจำ" />
                                <PaymentSlipViewer orderId={order.id} orderCode={order.orderCode} slot="balance" buttonMode label="คงเหลือ" />
                              </div>
                            ) : (
                              <PaymentSlipViewer orderId={order.id} orderCode={order.orderCode} buttonMode label="ดูสลิป" />
                            )}
                          </td>

                          {/* 4. พนักงานขาย */}
                          <td className="px-3.5 py-2.5 text-slate-700 font-medium whitespace-nowrap">{order.saleName}</td>

                          {/* 5. ส่วนลด */}
                          <td className="px-3.5 py-2.5 text-right whitespace-nowrap tabular-nums">
                            {order.discountAmount > 0 ? (
                              <div>
                                <div className="font-semibold text-rose-600">
                                  -฿{order.discountAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </div>
                                <div className="text-[10px] text-slate-400">
                                  จาก ฿{order.subtotal.toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} (-{order.discountPercent}%)
                                </div>
                              </div>
                            ) : (
                              <span className="text-slate-300">-</span>
                            )}
                          </td>

                          {/* 6. ยอดสุทธิ (รวม VAT) */}
                          <td className="px-3.5 py-2.5 text-right whitespace-nowrap tabular-nums">
                            <div className="font-bold text-slate-900">
                              ฿{order.totalAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </div>
                            {(() => {
                              const dep = getOrderDepositMeta(order)
                              if (dep.isDeposit && order.status !== 'CANCELLED') {
                                return (
                                  <div className="text-[10px] text-slate-500 mt-0.5">
                                    มัดจำ ฿{dep.depositAmount.toLocaleString('th-TH', { maximumFractionDigits: 0 })}
                                    {dep.unpaidBalance > 0 ? ` • ค้าง ฿${dep.unpaidBalance.toLocaleString('th-TH', { maximumFractionDigits: 0 })}` : ' • ครบแล้ว'}
                                  </div>
                                )
                              }
                              if (order.otherBranchRevenue > 0) {
                                return (
                                  <div className="text-[10px] text-slate-500 mt-0.5">
                                    ดึงคลังอื่น ฿{order.otherBranchRevenue.toLocaleString('th-TH', { maximumFractionDigits: 0 })}
                                  </div>
                                )
                              }
                              return null
                            })()}
                          </td>

                          {/* 7. เงินเข้าร้าน (ก่อน VAT) */}
                          <td className="px-3.5 py-2.5 text-right whitespace-nowrap tabular-nums">
                            <div className="font-semibold text-slate-800">
                              ฿{order.netBeforeVat.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              VAT ฿{order.vatAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </div>
                          </td>

                          {/* 8. สถานะ + ซ่อน */}
                          <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-2">
                              {(() => {
                                const dep = getOrderDepositMeta(order)
                                const isDepositWaitingBalance = order.status === 'PROCESSING' && dep.unpaidBalance > 0
                                const isDepositBalancePaid = order.status === 'PROCESSING' && dep.isDeposit && dep.balancePaid
                                return (
                                  <span className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${
                                    order.status === 'COMPLETED' || isDepositBalancePaid
                                      ? 'text-emerald-700'
                                      : order.status === 'CANCELLED'
                                      ? 'text-rose-600'
                                      : isDepositWaitingBalance || order.status === 'PENDING'
                                      ? 'text-amber-700'
                                      : 'text-slate-700'
                                  }`}>
                                    <span className={`w-1.5 h-1.5 rounded-full ${
                                      order.status === 'COMPLETED' || isDepositBalancePaid
                                        ? 'bg-emerald-500'
                                        : order.status === 'CANCELLED'
                                        ? 'bg-rose-500'
                                        : isDepositWaitingBalance || order.status === 'PENDING'
                                        ? 'bg-amber-500'
                                        : 'bg-slate-400'
                                    }`} />
                                    {order.status === 'COMPLETED'
                                      ? 'สำเร็จแล้ว'
                                      : isDepositWaitingBalance
                                      ? 'มัดจำแล้ว'
                                      : isDepositBalancePaid
                                      ? 'ชำระครบ (รอส่ง)'
                                      : order.status === 'PROCESSING'
                                      ? 'รอแพ็คจัดส่ง'
                                      : order.status === 'CANCELLED'
                                      ? 'ยกเลิกแล้ว'
                                      : dep.hasDepositSlip
                                      ? 'แนบสลิปแล้ว'
                                      : 'ยังไม่คิดเงิน'}
                                  </span>
                                )
                              })()}
                              {order.status === 'CANCELLED' && (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    handleVisibilityChange(order)
                                  }}
                                  disabled={updatingOrderId === order.id}
                                  className="inline-flex items-center justify-center w-6 h-6 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                                  title={showHidden ? 'นำกลับมาแสดง' : 'ซ่อนจากรายการ'}
                                >
                                  {updatingOrderId === order.id
                                    ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    : showHidden
                                      ? <Eye className="w-3.5 h-3.5" />
                                      : <EyeOff className="w-3.5 h-3.5" />}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr className="bg-slate-50/40">
                            <td colSpan={8} className="p-4 border-t border-slate-100">
                              <div className="space-y-2 pl-6 pr-6">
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
                                    <span className="font-bold text-slate-700">฿{order.totalAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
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
                                <h4 className="font-bold text-xs text-slate-500 uppercase tracking-wider mb-2">รายการสินค้าในบิล:</h4>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                  {order.items?.map((item, itemIndex) => (
                                    <div key={item.id || itemIndex} className="flex items-center gap-3 p-3 bg-white rounded-xl border border-slate-200 shadow-2xs">
                                      <div className="w-10 h-10 rounded-lg bg-slate-50 border border-slate-100 flex items-center justify-center shrink-0 overflow-hidden">
                                        {item.imageUrl ? (
                                          <img src={item.imageUrl} alt={item.productName} className="w-full h-full object-contain p-1" />
                                        ) : (
                                          <span className="text-[10px] text-slate-300">ไม่มีรูป</span>
                                        )}
                                      </div>
                                      <div className="flex-1 min-w-0">
                                        <span className="text-xs font-bold text-slate-800 block truncate">{item.productName}</span>
                                        <span className="text-[10px] text-slate-400 block font-mono">SKU: {item.productSku || '-'} | คลัง: {item.fulfillBranchName}</span>
                                      </div>
                                      <div className="text-right shrink-0">
                                        <span className="text-xs font-black text-slate-800 block">x{item.qty}</span>
                                        <span className="text-[10px] font-bold text-emerald-600 block">{item.priceAtSale.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿</span>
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
          </div>
        </div>

      </div>
      <PrintDispatchModal orderCode={printOrderCode} onClose={() => setPrintOrderCode(null)} />
    </div>
  )
}
