"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { logoutAction } from "../actions/auth";
import {
  LayoutDashboard, Box, PlusCircle, ShoppingCart,
  MapPin, Tag, LogOut, Users, Receipt,
  BarChart3, History, Package, Settings, Frame,
  Layers, ShieldCheck, AlertTriangle, Scale, Activity,
  Images, Ticket, SlidersHorizontal, Trash2, PackagePlus, Truck, ChevronDown
} from "lucide-react";

interface SidebarChildItem {
  name: string;
  href: string;
}

interface SidebarItem {
  name: string;
  href: string;
  icon: any;
  children?: SidebarChildItem[];
}

// 1. เมนูที่ใช้บ่อย (งานประจำวัน)
const primaryItems: SidebarItem[] = [
  { name: "Dashboard",       href: "/dashboard?brand=TERRA",    icon: LayoutDashboard },
  { name: "ประวัติการขายหน้าร้าน", href: "/sales-history", icon: History },
  { name: "มอนิเตอร์ค้างส่ง (Dispatch)", href: "/vanguard-dispatch", icon: Truck },
  { name: "สินค้าทั้งหมด",   href: "/inventory",    icon: Box },
  { name: "รับสินค้าเข้า (Stock In)", href: "/stock-in", icon: PackagePlus },
  {
    name: "Props & ป้ายราคา",
    href: "/propsfina",
    icon: Frame,
    children: [
      { name: "Props / Decor", href: "/propsfina" },
      { name: "ป้าย 8×2.2", href: "/propsfinatest" },
      { name: "ป้าย 4.3×2 (Test 2)", href: "/propsfinatest2" },
      { name: "ป้ายราคา (หน้าที่ 2)", href: "/props2" },
    ],
  },
  { name: "Algorithm",      href: "/algorithm",    icon: Activity },
  { name: "จัดการลอต",       href: "/lots",         icon: Package },
];

// 2. เมนูการจัดการและรายงาน
const secondaryItems: SidebarItem[] = [
  {
    name: "รูปภาพ & แกลเลอรี",
    href: "/web-gallery",
    icon: Images,
    children: [
      { name: "จัดการ แกลเลอลี่หน้าเว็ป", href: "/web-gallery" },
      { name: "รูปภาพต้นฉบับ R2", href: "/gallery" },
    ],
  },
  { name: "ส่วนลด & โปรโมชัน", href: "/discounts", icon: Tag },
  {
    name: "ตรวจสอบ & สต็อก",
    href: "/balance-check",
    icon: Scale,
    children: [
      { name: "ตรวจสอบยอดรวมระบบ", href: "/balance-check" },
      { name: "ตรวจสอบ RFID ยอดเกิน", href: "/rfid-mismatch" },
      { name: "อนุมัติตรวจนับสต็อก", href: "/stock-audit" },
      { name: "ประวัติสินค้าเสียหาย", href: "/manager/damage-history" },
    ],
  },
  {
    name: "ตั้งค่าระบบ & องค์กร",
    href: "/branches",
    icon: Settings,
    children: [
      { name: "จัดการสาขา", href: "/branches" },
      { name: "พนักงาน", href: "/employees" },
      { name: "จัดการ Filters", href: "/filters" },
      { name: "จัดการแอป & เว็บ", href: "/app-management" },
      { name: "Backup & Restore", href: "/backup" },
    ],
  },
];

interface UserData {
  name: string;
  role: string;
  avatar: string;
  allowedPages?: string[];
}

export default function AdminSidebar({ user }: { user?: UserData }) {
  const pathname = usePathname();
  const collapsedWidth = "w-[80px]";
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  const safeUser = user || {
    name: "System User",
    role: "Guest",
    avatar: `https://ui-avatars.com/api/?name=User&background=cbd5e1&color=64748b`
  };

  const isPageAllowed = (href: string) => {
    if (safeUser.role === 'admin') return true;
    if (!safeUser.allowedPages || safeUser.allowedPages.length === 0) return true;
    if (safeUser.allowedPages.includes(href)) return true;
    if (href === '/gallery' && safeUser.allowedPages.includes('/manager/gallery')) return true;
    if (href === '/manager/gallery' && safeUser.allowedPages.includes('/gallery')) return true;
    if (href === '/props2' && (safeUser.allowedPages.includes('/propsfina') || safeUser.allowedPages.includes('/props'))) return true;
    if (href === '/propsfinatest' && (safeUser.allowedPages.includes('/propsfina') || safeUser.allowedPages.includes('/props') || safeUser.allowedPages.includes('/propsfinatest'))) return true;
    if (href === '/propsfinatest2' && (safeUser.allowedPages.includes('/propsfina') || safeUser.allowedPages.includes('/props') || safeUser.allowedPages.includes('/propsfinatest') || safeUser.allowedPages.includes('/propsfinatest2'))) return true;
    return false;
  };

  // กรองเมนูตามสิทธิ์หน้าที่กำหนดรายบุคคล (allowedPages) หรือตามบทบาท (Role-based fallback)
  let visiblePrimary: SidebarItem[] = primaryItems;
  let visibleSecondary: SidebarItem[] = secondaryItems;

  const filterWithAllowed = (items: SidebarItem[], checker: (href: string) => boolean): SidebarItem[] =>
    items
      .map((item) => {
        if (item.children && item.children.length > 0) {
          const allowedChildren = item.children.filter((c) => checker(c.href));
          if (allowedChildren.length === 0) return null;
          return { ...item, children: allowedChildren };
        }
        return checker(item.href) ? item : null;
      })
      .filter((x): x is SidebarItem => x !== null);

  if (safeUser.role === 'admin') {
    visiblePrimary = primaryItems;
    visibleSecondary = secondaryItems;
  } else if (safeUser.allowedPages && safeUser.allowedPages.length > 0) {
    visiblePrimary = filterWithAllowed(primaryItems, isPageAllowed);
    visibleSecondary = filterWithAllowed(secondaryItems, isPageAllowed);
  } else if (safeUser.role === 'data_entry' || safeUser.role === 'warehouse') {
    visiblePrimary = filterWithAllowed(primaryItems, (href) => ['/inventory', '/propsfina', '/propsfinatest', '/propsfinatest2', '/props2', '/stock-in'].includes(href));
    visibleSecondary = [];
  } else if (safeUser.role === 'data_analyst') {
    visiblePrimary = filterWithAllowed(primaryItems, (href) => ['/dashboard', '/sales-history', '/vanguard-dispatch', '/inventory', '/algorithm', '/stock-in'].includes(href));
    visibleSecondary = filterWithAllowed(secondaryItems, (href) => ['/balance-check', '/rfid-mismatch', '/stock-audit', '/manager/damage-history', '/filters'].includes(href));
  }

  const renderItems = (items: SidebarItem[]) => (
    items.map((item) => {
      if (item.children && item.children.length > 0) {
        const hasActiveChild = item.children.some((c) => {
          const cBase = c.href.split("?")[0];
          return pathname === cBase || (cBase !== "/" && pathname.startsWith(`${cBase}/`));
        });
        const isOpen = openGroups[item.name] ?? hasActiveChild;
        return (
          <div key={item.name} className="flex flex-col">
            <button
              type="button"
              onClick={() => setOpenGroups((prev) => ({ ...prev, [item.name]: !isOpen }))}
              className={`relative flex items-center h-12 mx-3 rounded-xl transition-all duration-200 cursor-pointer overflow-hidden ${hasActiveChild ? "bg-[#B8956A]/10 text-[#B8956A] shadow-sm" : "text-slate-400 hover:bg-slate-50 hover:text-slate-600"}`}
            >
              {hasActiveChild && <div className="absolute left-0 top-1/2 -translate-y-1/2 h-6 w-1 bg-[#B8956A] rounded-full" />}
              <div className="min-w-[48px] h-full flex items-center justify-center shrink-0">
                <item.icon className={`h-5 w-5 ${hasActiveChild ? "stroke-[#B8956A] stroke-[2.5px]" : "stroke-current stroke-2"}`} />
              </div>
              <span className={`ml-1 font-medium text-sm whitespace-nowrap opacity-0 group-hover:opacity-100 transition-all duration-300 delay-75 flex-1 text-left ${hasActiveChild ? "text-[#B8956A] font-bold" : ""}`}>
                {item.name}
              </span>
              <ChevronDown
                className={`h-4 w-4 mr-3 shrink-0 opacity-0 group-hover:opacity-100 transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`}
              />
            </button>
            {isOpen && (
              <div className="hidden group-hover:flex flex-col gap-0.5 ml-10 mr-3 mt-1 mb-1 pl-3 border-l border-slate-200">
                {item.children.map((child) => {
                  const childBase = child.href.split("?")[0];
                  const isChildActive = pathname === childBase || (childBase !== "/" && pathname.startsWith(`${childBase}/`));
                  return (
                    <Link
                      key={child.href}
                      href={child.href}
                      className={`py-2 px-2.5 rounded-lg text-xs whitespace-nowrap transition-colors ${isChildActive ? "bg-[#B8956A]/10 text-[#B8956A] font-bold" : "text-slate-500 hover:bg-slate-50 hover:text-slate-800 font-medium"}`}
                    >
                      {child.name}
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        );
      }

      const itemBase = item.href.split("?")[0];
      const isActive = pathname === itemBase || (itemBase !== "/" && pathname.startsWith(`${itemBase}/`));
      return (
        <Link 
          key={item.href} 
          href={item.href} 
          className={`relative flex items-center h-12 mx-3 rounded-xl transition-all duration-200 group/item overflow-hidden ${isActive ? "bg-[#B8956A]/10 text-[#B8956A] shadow-sm" : "text-slate-400 hover:bg-slate-50 hover:text-slate-600"}`}
        >
          {isActive && <div className="absolute left-0 top-1/2 -translate-y-1/2 h-6 w-1 bg-[#B8956A] rounded-full" />}
          <div className="min-w-[48px] h-full flex items-center justify-center">
            <item.icon className={`h-5 w-5 ${isActive ? "stroke-[#B8956A] stroke-[2.5px]" : "stroke-current stroke-2"}`} />
          </div>
          <span className={`ml-1 font-medium text-sm whitespace-nowrap opacity-0 group-hover:opacity-100 transition-all duration-300 delay-75 ${isActive ? "text-[#B8956A] font-bold" : ""}`}>
            {item.name}
          </span>
        </Link>
      );
    })
  );

  return (
    <>
      {/* เพิ่ม Style เพื่อซ่อน Scrollbar */}
      <style jsx global>{`
        .no-scrollbar::-webkit-scrollbar { display: none; }
        .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
      `}</style>

      <aside className={`group fixed left-0 top-0 z-50 h-screen ${collapsedWidth} bg-white border-r border-slate-100 shadow-2xl transition-all duration-300 ease-in-out hover:w-72 overflow-hidden flex flex-col font-sans`}>
        
        {/* --- 1. Logo Section --- */}
        <div className="h-24 flex items-center shrink-0">
          <div className={`${collapsedWidth} shrink-0 flex items-center justify-center`}>
            <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-[#D4C4A8] to-[#B8956A] text-white flex items-center justify-center text-xl font-black shadow-lg shadow-[#B8956A]/20">W</div>
          </div>
          <div className="opacity-0 group-hover:opacity-100 transition-all duration-300 transform translate-x-[-10px] group-hover:translate-x-0 whitespace-nowrap overflow-hidden">
            <h1 className="text-xl font-bold text-slate-800 leading-none">WoodSlab</h1>
            <p className="text-[10px] text-slate-400 font-bold tracking-[0.2em] uppercase mt-1">
              {safeUser.role === 'data_entry' ? 'Data Entry Panel' : (safeUser.role === 'data_analyst' ? 'Analyst Panel' : 'Admin Panel')}
            </p>
          </div>
        </div>

        {/* --- 2. Menu Sections --- */}
        <nav className="flex-1 py-2 overflow-y-auto no-scrollbar flex flex-col">
          <div className="space-y-1">
            {renderItems(visiblePrimary)}
          </div>

          {visibleSecondary.length > 0 && (
            <>
              <div className="mx-6 my-4 border-t border-slate-50 opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
              <div className="px-7 mb-2 opacity-0 group-hover:opacity-100 transition-opacity duration-300">
                 <span className="text-[10px] font-bold text-slate-300 uppercase tracking-widest">Management</span>
              </div>

              <div className="space-y-1 mb-6">
                {renderItems(visibleSecondary)}
              </div>
            </>
          )}
        </nav>

        {/* --- 3. User Section (จัดกลุ่มโปรไฟล์และล็อกเอาท์ใหม่) --- */}
        <div className="p-4 border-t border-slate-100 bg-white shrink-0">
          <div className="flex items-center overflow-hidden relative">
            <div className="min-w-[48px] flex items-center justify-center">
               <div className="h-10 w-10 rounded-full bg-slate-100 border-2 border-white shadow-sm overflow-hidden flex items-center justify-center">
                  <img src={safeUser.avatar} alt="User" className="h-full w-full object-cover" />
               </div>
            </div>
            
            <div className="ml-3 flex-1 flex items-center justify-between opacity-0 group-hover:opacity-100 transition-all duration-300 overflow-hidden whitespace-nowrap">
              <div className="overflow-hidden mr-2">
                  <p className="text-sm font-bold text-slate-800 truncate">{safeUser.name}</p>
                  <p className="text-[10px] text-slate-500 font-medium uppercase tracking-wider truncate">{safeUser.role}</p>
              </div>

              {/* ปุ่มควบคุม: โปรไฟล์ (เฟือง) และ ล็อกเอาท์ */}
              <div className="flex items-center gap-1">
                <Link 
                  href="/profiles" 
                  className="p-2 text-slate-400 hover:text-[#B8956A] hover:bg-[#B8956A]/10 rounded-lg transition-colors"
                  title="โปรไฟล์"
                >
                  <Settings className="h-4 w-4" />
                </Link>
                <button 
                  onClick={() => logoutAction()} 
                  className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                  title="ออกจากระบบ"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
