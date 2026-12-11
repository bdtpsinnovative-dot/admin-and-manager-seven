"use client"

import React, { useState, useCallback, useEffect } from "react"
import {
  History, Search, RefreshCcw, ChevronLeft, ChevronRight,
  ArrowUpCircle, ArrowDownCircle, Loader2, AlertCircle, TrendingDown, Package, X
} from "lucide-react"
import { getManagerStockLog, type MovementWithBalance } from "@/actions/stockmovement"

const fmtDT = (d: string) =>
  new Intl.DateTimeFormat("th-TH", {
    day: "2-digit", month: "short", year: "2-digit",
    hour: "2-digit", minute: "2-digit",
  }).format(new Date(d))

const fmtQty = (n: number) => n.toLocaleString("th-TH", { maximumFractionDigits: 0 })

const TYPE_LABEL: Record<string, { label: string; color: string }> = {
  in:           { label: "รับเข้า",   color: "emerald" },
  IN:           { label: "รับเข้า",   color: "emerald" },
  receive:      { label: "รับเข้า",   color: "emerald" },
  out:          { label: "จ่ายออก",   color: "rose" },
  OUT:          { label: "จ่ายออก",   color: "rose" },
  sale:         { label: "ขาย",       color: "rose" },
  SALE:         { label: "ขาย",       color: "rose" },
  adjust:       { label: "ปรับ",      color: "amber" },
  ADJUST:       { label: "ปรับ",      color: "amber" },
  adjust_in:    { label: "ปรับ+",     color: "blue" },
  adjust_out:   { label: "ปรับ-",     color: "amber" },
  transfer_in:  { label: "โอนเข้า",   color: "blue" },
  transfer_out: { label: "โอนออก",    color: "purple" },
}

function TypeBadge({ type, qty }: { type: string | null; qty: number }) {
  const key = type ?? (qty >= 0 ? "in" : "out")
  const info = TYPE_LABEL[key] ?? { label: key || "—", color: qty >= 0 ? "emerald" : "rose" }
  const colors: Record<string, string> = {
    emerald: "bg-emerald-50 text-emerald-700 border-emerald-200",
    rose:    "bg-rose-50 text-rose-700 border-rose-200",
    amber:   "bg-amber-50 text-amber-700 border-amber-200",
    blue:    "bg-blue-50 text-blue-700 border-blue-200",
    purple:  "bg-purple-50 text-purple-700 border-purple-200",
  }
  return (
    <span className={`text-[10px] font-black px-2 py-1 rounded-lg border uppercase tracking-wide ${colors[info.color]}`}>
      {info.label}
    </span>
  )
}

interface Props {
  branchId: number
  branchName: string
}

export default function StockLogClient({ branchId, branchName }: Props) {
  const [movements, setMovements] = useState<MovementWithBalance[]>([])
  const [totalCount, setTotalCount] = useState(0)
  const [totalIn, setTotalIn] = useState(0)
  const [totalOut, setTotalOut] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(false)
  const [fetched, setFetched] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [previewImage, setPreviewImage] = useState<string | null>(null)

  const [search, setSearch] = useState("")
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")

  const pageSize = 60
  const pageAll = Math.max(1, Math.ceil(totalCount / pageSize))

  const fetchData = useCallback(async (
    p = 1,
    currentSearch = search,
    currentFrom = dateFrom,
    currentTo = dateTo
  ) => {
    setLoading(true)
    setError(null)
    const res = await getManagerStockLog({
      branchId,
      productSearch: currentSearch.trim() || undefined,
      dateFrom: currentFrom || undefined,
      dateTo: currentTo || undefined,
      page: p,
    })
    if (res.error) {
      setError(res.error)
    } else {
      setMovements(res.data)
      setTotalCount(res.totalCount)
      setTotalIn(res.totalIn)
      setTotalOut(res.totalOut)
      setFetched(true)
    }
    setLoading(false)
  }, [branchId, search, dateFrom, dateTo])

  // ⚡ ค้นหาแบบ Real-time ทันทีที่พิมพ์ (Debounce 300ms) ไม่ต้องกด Enter
  useEffect(() => {
    const timer = setTimeout(() => {
      setPage(1)
      fetchData(1, search, dateFrom, dateTo)
    }, 300)

    return () => clearTimeout(timer)
  }, [search, dateFrom, dateTo])

  const handleReset = () => {
    setSearch("")
    setDateFrom("")
    setDateTo("")
    setPage(1)
  }

  // group by batch_ref for "รอบ" display
  const batchGroups = movements.reduce<Map<string, MovementWithBalance[]>>((acc, m) => {
    const key = m.batch_ref || `solo-${m.id}`
    if (!acc.has(key)) acc.set(key, [])
    acc.get(key)!.push(m)
    return acc
  }, new Map())

  return (
    <div className="min-h-screen bg-[#F8FAFC] px-4 py-4 sm:px-6 font-sans text-slate-800 pb-12">
      <div className="w-full space-y-4">

        {/* Header */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <History className="w-5 h-5 text-slate-700" />
            <h1 className="text-lg font-bold text-slate-900">ประวัติเคลื่อนไหวสต็อก</h1>
            <span className="text-xs text-slate-500 border-l border-slate-300 pl-2.5">
              สาขา: <span className="font-semibold text-slate-700">{branchName}</span>
              {fetched && <span className="text-slate-400"> · {totalCount.toLocaleString()} รายการ</span>}
            </span>
          </div>
          <button
            onClick={() => fetchData(page, search, dateFrom, dateTo)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
          >
            <RefreshCcw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>รีเฟรช</span>
          </button>
        </div>

        {/* Single-row Filter Bar */}
        <div className="bg-white px-3 py-2 rounded-xl border border-slate-200 flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-3.5 h-3.5" />
            <input
              type="text"
              placeholder="ค้นหาชื่อสินค้า, SKU, Barcode..."
              className="w-full pl-8 pr-7 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs outline-none focus:bg-white focus:border-slate-400 transition-colors"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
            {search && (
              <button
                onClick={() => setSearch("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                title="ล้างคำค้นหา"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <label className="text-[11px] font-medium text-slate-500">จาก</label>
            <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white text-slate-700 outline-none focus:border-slate-400" />
          </div>
          <div className="flex items-center gap-1.5">
            <label className="text-[11px] font-medium text-slate-500">ถึง</label>
            <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white text-slate-700 outline-none focus:border-slate-400" />
          </div>
          {(search || dateFrom || dateTo) && (
            <button onClick={handleReset} className="px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer flex items-center gap-1">
              <X className="w-3.5 h-3.5" /> ล้างตัวกรอง
            </button>
          )}
        </div>

        {error && (
          <div className="flex items-center gap-2 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5 text-rose-700 text-xs font-medium">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Unified KPI Summary Bar */}
        {fetched && (
          <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-3 divide-x divide-slate-200">
            <div className="px-4 py-3">
              <div className="text-[11px] font-medium text-slate-500">รายการทั้งหมด</div>
              <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">{totalCount.toLocaleString()}</div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[11px] font-medium text-slate-500">รับเข้า (หน้านี้)</div>
              <div className="text-lg font-bold text-emerald-700 tabular-nums mt-0.5">+{fmtQty(totalIn)}</div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[11px] font-medium text-slate-500">จ่ายออก (หน้านี้)</div>
              <div className="text-lg font-bold text-rose-600 tabular-nums mt-0.5">{fmtQty(totalOut)}</div>
            </div>
          </div>
        )}

        {/* Empty / loading state */}
        {!fetched && !loading && (
          <div className="bg-white rounded-xl border border-slate-200 py-16 flex flex-col items-center gap-3 text-slate-400">
            <Package className="w-10 h-10 opacity-30" />
            <p className="font-medium text-xs">กรอกตัวกรองแล้วค้นหา หรือกดดูทั้งหมด</p>
            <button onClick={() => fetchData(1)} className="px-4 py-2 bg-slate-900 text-white text-xs font-semibold rounded-lg hover:bg-slate-800 transition cursor-pointer">
              ดูทั้งหมด
            </button>
          </div>
        )}

        {loading && (
          <div className="bg-white rounded-xl border border-slate-200 py-16 flex items-center justify-center gap-2.5 text-slate-400">
            <Loader2 className="w-5 h-5 animate-spin" />
            <span className="font-medium text-xs">กำลังโหลด...</span>
          </div>
        )}

        {/* Table */}
        {fetched && !loading && (
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-left text-[11px] text-slate-500 font-semibold">
                  <tr>
                    <th className="px-3.5 py-2.5 whitespace-nowrap">วันเวลา / รอบ</th>
                    <th className="px-3.5 py-2.5">สินค้า</th>
                    <th className="px-3.5 py-2.5 whitespace-nowrap">ประเภท</th>
                    <th className="px-3.5 py-2.5 text-right whitespace-nowrap">จำนวน</th>
                    <th className="px-3.5 py-2.5 text-right whitespace-nowrap">ยอดสะสม</th>
                    <th className="px-3.5 py-2.5 whitespace-nowrap">บันทึกโดย</th>
                    <th className="px-3.5 py-2.5">หมายเหตุ / อ้างอิง</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {movements.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-16 text-center text-slate-400 font-medium">
                        ไม่พบรายการ
                      </td>
                    </tr>
                  ) : (
                    Array.from(batchGroups.entries()).map(([batchKey, rows]) => {
                      const hasBatch = !batchKey.startsWith("solo-")
                      const batchIn  = rows.filter(x => Number(x.qty) > 0).reduce((s, x) => s + Number(x.qty), 0)
                      const batchOut = rows.filter(x => Number(x.qty) < 0).reduce((s, x) => s + Number(x.qty), 0)
                      const batchDate = rows[0]?.created_at_ts

                      return (
                        <React.Fragment key={batchKey}>
                          {/* ====== Batch header row ====== */}
                          {hasBatch && (
                            <tr className="bg-slate-50/90 border-t border-slate-200">
                              <td colSpan={7} className="px-3.5 py-2">
                                <div className="flex items-center gap-3 flex-wrap text-[11px]">
                                  <span className="font-bold text-slate-700">
                                    รอบ: {rows[0]?.batch_ref}
                                  </span>
                                  <span className="text-slate-400">{batchDate ? fmtDT(batchDate) : ""}</span>
                                  <span className="ml-auto flex items-center gap-2 font-semibold tabular-nums">
                                    <span className="text-slate-500">{rows.length} รายการ</span>
                                    {batchIn  > 0 && <span className="text-emerald-700">+{fmtQty(batchIn)} เข้า</span>}
                                    {batchOut < 0 && <span className="text-rose-600">{fmtQty(batchOut)} ออก</span>}
                                  </span>
                                </div>
                              </td>
                            </tr>
                          )}

                          {/* ====== Movement rows in this batch ====== */}
                          {rows.map(m => {
                            const qty    = Number(m.qty ?? 0)
                            const isIn   = qty > 0
                            const balNeg  = m.balance < 0
                            const balZero = m.balance === 0

                            return (
                              <tr key={m.id} className={`hover:bg-slate-50/80 transition-colors ${balNeg ? "bg-rose-50/30" : "bg-white"}`}>
                                {/* วันเวลา */}
                                <td className="px-3.5 py-2.5 text-xs font-medium text-slate-700 whitespace-nowrap tabular-nums">
                                  {fmtDT(m.created_at_ts)}
                                  {m.batch_ref && (
                                    <div className="text-[10px] font-mono text-slate-400 mt-0.5">{m.batch_ref}</div>
                                  )}
                                </td>
                                {/* สินค้า พร้อมรูปภาพ */}
                                <td className="px-3.5 py-2.5">
                                  <div className="flex items-center gap-2.5">
                                    <div
                                      onClick={() => m.products?.image_url && setPreviewImage(m.products.image_url)}
                                      className={`flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50 ${
                                        m.products?.image_url ? "cursor-pointer hover:border-slate-400 transition-colors" : ""
                                      }`}
                                    >
                                      {m.products?.image_url ? (
                                        <img
                                          src={m.products.image_url}
                                          alt={m.products.name || "Product"}
                                          className="h-full w-full object-contain p-0.5"
                                          loading="lazy"
                                        />
                                      ) : (
                                        <Package className="h-4 w-4 text-slate-300" />
                                      )}
                                    </div>
                                    <div className="min-w-0 max-w-[300px]">
                                      <div className="font-semibold text-slate-800 text-xs line-clamp-1">
                                        {m.products?.name ?? "—"}
                                      </div>
                                      <div className="text-[10.5px] font-mono text-slate-400 mt-0.5">
                                        {m.products?.sku || m.products?.barcode || "-"}
                                      </div>
                                    </div>
                                  </div>
                                </td>
                                {/* ประเภท */}
                                <td className="px-3.5 py-2.5 whitespace-nowrap">
                                  <TypeBadge type={m.type} qty={qty} />
                                </td>
                                {/* จำนวน */}
                                <td className={`px-3.5 py-2.5 text-right font-bold text-sm tabular-nums whitespace-nowrap ${isIn ? "text-emerald-700" : "text-rose-600"}`}>
                                  {isIn ? "+" : ""}{fmtQty(qty)}
                                </td>
                                {/* ยอดสะสม */}
                                <td className="px-3.5 py-2.5 text-right tabular-nums whitespace-nowrap">
                                  <span className={`font-semibold text-xs px-1.5 py-0.5 rounded ${
                                    balNeg  ? "text-rose-700 bg-rose-50"
                                    : balZero ? "text-amber-700 bg-amber-50"
                                    : "text-slate-700"
                                  }`}>
                                    {balNeg && <TrendingDown className="w-3 h-3 inline mr-1" />}
                                    {fmtQty(m.balance)}
                                  </span>
                                </td>
                                {/* บันทึกโดย */}
                                <td className="px-3.5 py-2.5 text-xs text-slate-600 whitespace-nowrap">{m.created_by_name || "—"}</td>
                                {/* หมายเหตุ */}
                                <td className="px-3.5 py-2.5 text-xs text-slate-400 max-w-[220px]">
                                  <span className="line-clamp-2">{[m.note, m.ref_type].filter(Boolean).join(" · ") || "—"}</span>
                                </td>
                              </tr>
                            )
                          })}
                        </React.Fragment>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div className="px-4 py-2.5 bg-slate-50/70 border-t border-slate-200 flex items-center justify-between">
              <div className="text-xs font-medium text-slate-500 tabular-nums">
                หน้า {page} / {pageAll} · {totalCount.toLocaleString()} รายการ
              </div>
              <div className="flex gap-2">
                <button
                  disabled={page <= 1}
                  onClick={() => { const p = page - 1; setPage(p); fetchData(p) }}
                  className="px-3 py-1.5 text-xs font-semibold border border-slate-200 rounded-lg bg-white disabled:opacity-40 hover:bg-slate-50 transition flex items-center gap-1 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> ก่อนหน้า
                </button>
                <button
                  disabled={page >= pageAll}
                  onClick={() => { const p = page + 1; setPage(p); fetchData(p) }}
                  className="px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg disabled:opacity-40 hover:bg-slate-800 transition flex items-center gap-1 cursor-pointer"
                >
                  ถัดไป <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal ดูรูปภาพสินค้าขนาดใหญ่ */}
        {previewImage && (
          <div
            onClick={() => setPreviewImage(null)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-lg w-full bg-white rounded-2xl p-5 shadow-2xl border border-slate-200 flex flex-col items-center"
            >
              <button
                onClick={() => setPreviewImage(null)}
                className="absolute top-3 right-3 p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
              <div className="w-full h-80 flex items-center justify-center bg-slate-50 rounded-xl overflow-hidden mt-2 p-4">
                <img
                  src={previewImage}
                  alt="Product preview"
                  className="max-h-full max-w-full object-contain"
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
