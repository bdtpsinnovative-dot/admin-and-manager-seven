"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useState, useEffect } from "react"
import {
  LayoutDashboard, Store, Box, History, Truck, LogOut, User, Menu, X, Settings,
  Loader2, Receipt
} from "lucide-react"
import { logoutAction } from "../actions/auth" 

type SaleSidebarProps = {
  userName: string
  branchName: string
  userAvatar: string 
}

type SubMenuItem = {
  name: string
  href: string
  icon: any
}

type MenuItem = {
  name: string
  icon: any
  subMenu: SubMenuItem[]
}

export default function SaleSidebar({ userName, branchName, userAvatar }: SaleSidebarProps) {
  const pathname = usePathname()
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false)
  
  // State สำหรับคุมการแสดงหน้าจอ Loading
  const [isNavigating, setIsNavigating] = useState(false)
  
  const [openMenus, setOpenMenus] = useState<Record<string, boolean>>({
    "งานขายและบริการ": true,
  })

  // เมื่อ pathname เปลี่ยน (แปลว่าโหลดหน้าใหม่เสร็จแล้ว) ให้ปิด Loading
  useEffect(() => {
    setIsNavigating(false)
  }, [pathname])

  useEffect(() => {
    const handleOpenMenu = () => setIsMobileMenuOpen(true)
    window.addEventListener("open-mobile-menu", handleOpenMenu)
    return () => window.removeEventListener("open-mobile-menu", handleOpenMenu)
  }, [])

  const toggleMenu = (menuName: string) => {
    setOpenMenus((prev) => ({
      ...prev,
      [menuName]: !prev[menuName],
    }))
  }

  const checkIsActive = (href: string) => {
    return pathname === href || pathname.startsWith(href + '/')
  }

  // ฟังก์ชันจัดการตอนกดคลิกเมนู
  const handleLinkClick = (href: string) => {
    if (pathname !== href) {
      setIsNavigating(true)
    }
    setIsMobileMenuOpen(false)
  }

  const navItems: { name: string; shortName: string; href: string; icon: any }[] = [
    { name: "แดชบอร์ด (Dashboard)", shortName: "แดชบอร์ด", href: "/sale/dashboard", icon: LayoutDashboard },
    { name: "ขายสินค้า (POS)", shortName: "ขาย POS", href: "/sale/pos", icon: Store },
    { name: "มอนิเตอร์ค้างส่ง", shortName: "ค้างส่ง", href: "/sale/vanguard-dispatch", icon: Truck },
    { name: "สต็อกหน้าร้าน", shortName: "สต็อก", href: "/sale/publicstock", icon: Box },
    { name: "ประวัติเคลื่อนไหวสต็อก", shortName: "สต็อกเข้าออก", href: "/sale/stocklog", icon: History },
    { name: "ประวัติการขายหน้าร้าน", shortName: "ประวัติขาย", href: "/sale/sales-history", icon: Receipt },
  ]

  return (
    <>
      <style jsx global>{`
        .no-scrollbar::-webkit-scrollbar { display: none; }
        .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
      `}</style>

      {/* --- Loading Overlay หมุนติ้วๆ กลางจอ --- */}
      {isNavigating && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-900/20 backdrop-blur-sm transition-all duration-300">
          <div className="bg-white px-6 py-5 rounded-2xl shadow-xl flex flex-col items-center gap-3">
            <Loader2 className="w-10 h-10 text-[#B8956A] animate-spin" />
            <span className="text-sm font-bold text-slate-700 animate-pulse">กำลังโหลดข้อมูล...</span>
          </div>
        </div>
      )}

      {/* --- Desktop Fixed Icon Rail (ไม่ต้องสไลด์) --- */}
      <aside className="hidden md:flex fixed left-0 top-0 z-50 h-screen w-[88px] bg-white border-r border-slate-200 flex-col items-center font-sans">
        <div className="h-12 flex flex-col items-center justify-center shrink-0 border-b border-slate-100 w-full">
          <div className="w-8 h-8 bg-gradient-to-br from-[#D4C4A8] to-[#B8956A] rounded-lg flex items-center justify-center text-white text-sm font-black shadow-xs">S</div>
        </div>

        <nav className="flex-1 py-2 space-y-0.5 overflow-y-auto no-scrollbar w-full px-1.5">
          {navItems.map((item) => {
            const isActive = checkIsActive(item.href)
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => handleLinkClick(item.href)}
                title={item.name}
                className={`w-full flex flex-col items-center justify-center py-1.5 px-1 rounded-xl transition-colors gap-0.5 ${
                  isActive
                    ? "bg-[#B8956A]/15 text-[#8A6B42] font-bold"
                    : "text-slate-500 hover:bg-slate-50 hover:text-slate-900 font-medium"
                }`}
              >
                <item.icon className="w-4 h-4 shrink-0" />
                <span className="text-[9.5px] leading-tight text-center truncate w-full">
                  {item.shortName}
                </span>
              </Link>
            )
          })}
        </nav>

        <div className="py-2 px-2 border-t border-slate-100 bg-slate-50/50 shrink-0 w-full flex flex-col items-center gap-1.5">
          <div className="w-8 h-8 rounded-full bg-white border border-slate-200 flex items-center justify-center text-slate-400 overflow-hidden relative" title={`${userName} • ${branchName}`}>
            <img src={userAvatar} alt="Profile" className="w-full h-full object-cover" onError={(e) => e.currentTarget.style.display = 'none'} />
            <div className="absolute inset-0 flex items-center justify-center -z-10">
              <User className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-center gap-1">
            <Link
              href="/sale/profiles"
              onClick={() => handleLinkClick("/sale/profiles")}
              className="p-1.5 text-slate-400 hover:text-[#B8956A] hover:bg-[#B8956A]/10 rounded-lg transition-colors"
              title="โปรไฟล์/ตั้งค่า"
            >
              <Settings className="w-4 h-4" />
            </Link>
            <form action={logoutAction} onSubmit={() => setIsNavigating(true)}>
              <button className="p-1.5 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors cursor-pointer" title="ออกจากระบบ">
                <LogOut className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      </aside>

      {/* --- Mobile View --- */}
      {!(pathname === "/sale/pos" || pathname === "/manager/pos" || pathname.endsWith("/pos")) && (
        <div className="md:hidden fixed top-0 inset-x-0 z-30 bg-white/90 backdrop-blur-md border-b border-slate-200 h-16 flex items-center justify-between px-4">
            <div className="flex items-center gap-2">
               <div className="w-8 h-8 bg-gradient-to-br from-[#D4C4A8] to-[#B8956A] rounded-lg flex items-center justify-center text-white font-bold text-sm">S</div>
               <span className="font-bold text-slate-800 text-sm">SALE</span>
            </div>
            <button onClick={() => setIsMobileMenuOpen(true)} className="p-2 text-slate-500 hover:bg-slate-100 rounded-lg">
              <Menu className="w-6 h-6"/>
            </button>
        </div>
      )}

      {isMobileMenuOpen && (<div className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-sm md:hidden" onClick={() => setIsMobileMenuOpen(false)} />)}
      <div className={`fixed inset-y-0 left-0 z-50 w-72 bg-white shadow-2xl transform transition-transform duration-300 ease-out md:hidden flex flex-col ${isMobileMenuOpen ? 'translate-x-0' : '-translate-x-full'}`}>
          <div className="h-16 flex items-center justify-between px-6 border-b border-slate-100">
             <span className="font-bold text-slate-800">Menu</span>
             <button onClick={() => setIsMobileMenuOpen(false)}><X className="w-6 h-6 text-slate-400"/></button>
          </div>
          
          <div className="flex-1 py-4 px-4 space-y-1 overflow-y-auto no-scrollbar">
             {navItems.map((sub) => (
               <Link
                 key={sub.href}
                 href={sub.href}
                 onClick={() => handleLinkClick(sub.href)}
                 className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm ${
                   checkIsActive(sub.href)
                     ? "bg-[#B8956A]/10 text-[#B8956A] font-bold"
                     : "text-slate-600 hover:bg-slate-50 font-medium"
                 }`}
               >
                 <sub.icon className="w-4 h-4 shrink-0" />
                 <span className="truncate">{sub.name}</span>
               </Link>
             ))}
          </div>

          <div className="p-4 border-t border-slate-100">
             <div className="flex items-center justify-between mb-4 px-2">
                <div className="flex items-center gap-3">
                   <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center border overflow-hidden shrink-0">
                      <img src={userAvatar} className="w-full h-full object-cover" onError={(e) => e.currentTarget.style.display='none'} />
                      <User className="absolute w-5 h-5 text-slate-300 -z-10" />
                   </div>
                   <div><p className="font-bold text-sm">{userName}</p><p className="text-xs text-slate-500">{branchName}</p></div>
                </div>
                <Link 
                  href="/sale/profiles" 
                  onClick={() => handleLinkClick("/sale/profiles")}
                  className="p-2 text-slate-400 hover:bg-slate-100 rounded-xl transition-colors"
                >
                   <Settings className="w-5 h-5" />
                </Link>
             </div>
             <form action={logoutAction} onSubmit={() => setIsNavigating(true)}>
                <button className="w-full py-2 bg-slate-100 text-slate-600 rounded-xl font-bold text-xs hover:bg-red-50 hover:text-red-500 transition-colors">ออกจากระบบ</button>
             </form>
          </div>
      </div>
    </>
  )
}
