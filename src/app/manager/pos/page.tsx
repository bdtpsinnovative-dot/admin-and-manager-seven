"use client"

import { useState, useEffect, useMemo, useRef } from 'react'
import dynamic from 'next/dynamic'
import { getPosData, getCartAllowOntopMap, getPosProductsPage, processCheckout, CheckoutPayload, getNearbyStock, getOrderForEdit, PosSetBundle, validatePosCoupon, updateProductPrice, getSlabsProducts, getFurnitureProducts } from '@/actions/pos'
import { approveAndCutStock } from '@/actions/dispatch'
import { FolderOpen, Store, Truck, Receipt, MapPin, Save, AlertTriangle, AlertCircle, Info, X, Plus, Minus, FileText, Trash2, Printer, RefreshCw, Clock, Menu, Sparkles, Ticket, SlidersHorizontal, Armchair, Tag, Edit3, Loader2, Layers, Package, Ruler, FileCheck, Calculator, User, Building2, Users, Percent, Check, ChevronRight, Search, Box, Camera, Lock, ShieldAlert, Eye } from 'lucide-react'
import { toast } from 'sonner'
import PrintDispatchDocument from '@/components/PrintDispatchDocument'
import StorefrontFilterDrawer from '@/components/pos/StorefrontFilterDrawer'
import StorefrontFilterBar from '@/components/pos/StorefrontFilterBar'
import ExternalProductModal from '@/components/pos/ExternalProductModal'
import PaymentSlipUploader from '@/components/PaymentSlipUploader'
import {
  ENABLE_SPECIAL_DISCOUNT_TIER_LOCK,
  getMaxSpecialDiscountPercent,
  getMaxSpecialDiscountBaht,
  getNextSpecialDiscountTier,
  QUICK_PERCENT_OPTIONS,
} from '@/lib/specialDiscountTiers'
import {
  matchesStorefrontCategory,
  productColorValues,
  productMaterialValues,
  productMatchesDimensions,
  getPosColorOptions,
  getPosMaterialOptions,
  getPosBrandOptions,
  getStorefrontCategoryOrder,
  DimensionFilter,
  EMPTY_DIMENSION_FILTER,
  hasActiveDimensions
} from '@/lib/propFilterModel'

// โหลด Component แผนที่แบบไม่ทำ SSR
const MapPicker = dynamic(() => import('@/components/MapPicker'), { ssr: false })
// โหลด Component สแกนกล้องแบบไม่ทำ SSR
const CameraScannerModal = dynamic(() => import('@/components/pos/CameraScannerModal'), { ssr: false })

interface Branch { id: number; branch_name: string }
interface BranchDiscountInfo {
  price: number;
  discount_label: string;
  discount_id: number;
  discount_name: string | null;
  allow_ontop: boolean;
}

interface Product {
  id: number; name: string; sku: string; original_price: number; price: number;
  discount_label: string; image_url: string | null; barcode: string | null;
  product_sup: string | null; stocks: { branch_id: number, qty: number }[];
  discount_id?: number | null;
  discount_name?: string | null;
  allow_ontop?: boolean;
  branch_discounts?: Record<number, BranchDiscountInfo>;
  global_discount?: BranchDiscountInfo | null;
  specs?: any;
  category_id?: string;
  isExternal?: boolean;
  isFurniture?: boolean;
  isSlab?: boolean;
  brand?: string;
}

function resolveProductForBranch(product: Product, branchId: number): Product {
  if (!product.branch_discounts && product.global_discount === undefined) {
    return product
  }
  const applied = product.branch_discounts?.[branchId] || product.global_discount || null
  if (!applied) {
    return {
      ...product,
      price: Number(product.original_price) || 0,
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

interface CartItem extends Product {
  cartItemId: string;
  quantity: number;
  fulfill_branch_id: number;
  fulfill_branch_name: string;
  isOutOfStockError?: boolean;
  isExternal?: boolean;
  isFurniture?: boolean;
  isSlab?: boolean;
  brand?: string;
}

interface NestedCategory {
  parent: string;
  hasChildren: boolean;
  children: { fullText: string; subText: string }[];
}

export default function ManagerPOSPage() {
  const [branches, setBranches] = useState<Branch[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [totalCount, setTotalCount] = useState<number>(0)
  const [hasMore, setHasMore] = useState<boolean>(false)
  const [currentPage, setCurrentPage] = useState<number>(1)
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false)
  const [isSearching, setIsSearching] = useState<boolean>(false)
  const observerTargetRef = useRef<HTMLDivElement | null>(null)
  const [serverColorOptions, setServerColorOptions] = useState<any[]>([])
  const [serverMaterialOptions, setServerMaterialOptions] = useState<any[]>([])
  const [serverBrandOptions, setServerBrandOptions] = useState<any[]>([])

  const [sets, setSets] = useState<PosSetBundle[]>([])
  const [loadingDb, setLoadingDb] = useState(true)

  const [nestedCategories, setNestedCategories] = useState<NestedCategory[]>([])
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    'DECORATIVE': true,
    'DOLL': true,
    'WALL ART': true,
  })

  // Catalog Mode: 'PROP' | 'FURNITURE' | 'SLAB'
  const PAGE_SIZE = 100
  const [catalogType, setCatalogType] = useState<'PROP' | 'FURNITURE' | 'SLAB'>('PROP')
  const [slabsList, setSlabsList] = useState<Product[]>([])
  const [slabsPage, setSlabsPage] = useState<number>(1)
  const [slabsHasMore, setSlabsHasMore] = useState<boolean>(false)
  const [slabsTotalCount, setSlabsTotalCount] = useState<number>(0)
  const [slabsCatalogCount, setSlabsCatalogCount] = useState<number>(0)

  const [furnitureList, setFurnitureList] = useState<Product[]>([])
  const [furniturePage, setFurniturePage] = useState<number>(1)
  const [furnitureHasMore, setFurnitureHasMore] = useState<boolean>(false)
  const [furnitureTotalCount, setFurnitureTotalCount] = useState<number>(0)
  const [furnitureCatalogCount, setFurnitureCatalogCount] = useState<number>(0)

  const [loadingCatalog, setLoadingCatalog] = useState<boolean>(false)
  const [slabSubcategories, setSlabSubcategories] = useState<string[]>([])
  const [furnitureSubcategories, setFurnitureSubcategories] = useState<string[]>([])
  const [selectedWoodMaterial, setSelectedWoodMaterial] = useState<string>('ALL')

  // 🛋️ State สำหรับโมดอลเพิ่มสินค้านอก & เฟอร์นิเจอร์
  const [isExternalModalOpen, setIsExternalModalOpen] = useState(false)

  // 🧭 State สำหรับลิ้นชักเมนูเดิม (ห้ามแตะต้อง)
  const [isSidebarOpen, setIsSidebarOpen] = useState(false)

  // 🛍️ State สำหรับฟิลเตอร์หน้าบ้าน (Storefront Filter)
  const [isStorefrontDrawerOpen, setIsStorefrontDrawerOpen] = useState(false)
  const [storefrontDrawerPanel, setStorefrontDrawerPanel] = useState<'category' | 'color' | 'material' | 'size' | 'brand'>('category')
  const [storefrontCategory, setStorefrontCategory] = useState<string>('All')
  const [selectedColors, setSelectedColors] = useState<string[]>([])
  const [selectedMaterials, setSelectedMaterials] = useState<string[]>([])
  const [selectedBrands, setSelectedBrands] = useState<string[]>([])
  const [dimensionFilter, setDimensionFilter] = useState<DimensionFilter>(EMPTY_DIMENSION_FILTER)

  const hasActiveStorefrontFilters = useMemo(() => {
    return (
      (storefrontCategory !== 'All' && storefrontCategory !== 'ALL') ||
      selectedColors.length > 0 ||
      selectedMaterials.length > 0 ||
      selectedBrands.length > 0 ||
      hasActiveDimensions(dimensionFilter)
    )
  }, [storefrontCategory, selectedColors, selectedMaterials, selectedBrands, dimensionFilter])

  const [myBranchId, setMyBranchId] = useState<number>(1)
  const [selectedLocation, setSelectedLocation] = useState<number | 'ALL'>('ALL')
  const [selectedCategory, setSelectedCategory] = useState<string | 'ALL'>('ALL')

  const [searchQuery, setSearchQuery] = useState('')
  const [cart, setCart] = useState<CartItem[]>([])

  // 🎟️ State สำหรับโค้ดคูปอง
  const [couponInput, setCouponInput] = useState('')
  const [appliedCoupon, setAppliedCoupon] = useState<{
    id: any;
    code: string;
    title: string;
    discountType: 'percentage' | 'fixed_amount' | string;
    discountValue: number;
    discountAmount: number;
    isTopUp?: boolean;
    isTiered?: boolean;
    tiers?: Array<{ min_spend: number | string; discount_type: 'percentage' | 'fixed_amount'; discount_value: number | string }>;
    maxDiscountAmount?: number;
    minSpend?: number;
    attribution?: {
      leadSales?: string;
      partnerCompany?: string;
      partnerSales?: string;
      note?: string;
    } | null;
  } | null>(null)
  const [isValidatingCoupon, setIsValidatingCoupon] = useState(false)
  const [couponErrorMsg, setCouponErrorMsg] = useState<string | null>(null)
  const [isCameraScannerOpen, setIsCameraScannerOpen] = useState(false)

  // ตัวเลือกสีและวัสดุจากเซิร์ฟเวอร์เพื่อให้ครอบคลุมสินค้าทั้งหมด 5,000 ชิ้น
  const storefrontColorOptions = useMemo(() => {
    if (serverColorOptions.length > 0) return serverColorOptions
    return getPosColorOptions(products, storefrontCategory)
  }, [serverColorOptions, products, storefrontCategory])

  const storefrontMaterialOptions = useMemo(() => {
    if (serverMaterialOptions.length > 0) return serverMaterialOptions
    return getPosMaterialOptions(products, storefrontCategory)
  }, [serverMaterialOptions, products, storefrontCategory])

  const storefrontBrandOptions = useMemo(() => {
    if (serverBrandOptions.length > 0) return serverBrandOptions
    return getPosBrandOptions(products, storefrontCategory)
  }, [serverBrandOptions, products, storefrontCategory])

  const [submitting, setSubmitting] = useState(false)
  const [isConfirmingClear, setIsConfirmingClear] = useState(false)
  const [isMobileCartOpen, setIsMobileCartOpen] = useState(false)
  const [isPreviewQuoteOpen, setIsPreviewQuoteOpen] = useState(false)

  const [saleMode, setSaleMode] = useState<'TAKE_AWAY' | 'DELIVERY'>('TAKE_AWAY')

  // ✨ State สำหรับฟอร์มลูกค้า
  const [shippingName, setShippingName] = useState('')
  const [shippingPhone, setShippingPhone] = useState('')
  const [shippingAddress, setShippingAddress] = useState('')
  const [customOrderCode, setCustomOrderCode] = useState('')
  const [customerType, setCustomerType] = useState<'INDIVIDUAL' | 'CORPORATE'>('INDIVIDUAL') // 👤 บุคคลธรรมดา หรือ 🏢 นิติบุคคล
  const [branchType, setBranchType] = useState<'HEAD_OFFICE' | 'BRANCH'>('HEAD_OFFICE') // 🏢 สำนักงานใหญ่ หรือ สาขา
  const [branchCode, setBranchCode] = useState('') // 🏢 รหัสสาขา (เช่น 00001)
  const [sameAsCompanyAddress, setSameAsCompanyAddress] = useState(true) // 🚚 ใช้ที่อยู่จัดส่งเดียวกับที่อยู่บริษัท
  const [companyNameTh, setCompanyNameTh] = useState('')
  const [companyNameEn, setCompanyNameEn] = useState('')
  const [companyAddress, setCompanyAddress] = useState('')
  const [taxId, setTaxId] = useState('')
  const [specialDiscountPercent, setSpecialDiscountPercent] = useState<string>('')
  const [specialDiscountBaht, setSpecialDiscountBaht] = useState<string>('')
  const [specialDiscountMode, setSpecialDiscountMode] = useState<'percent' | 'baht'>('percent')
  const [shippingCost, setShippingCost] = useState<string>('') // 🚚 ค่าจัดส่ง / ค่าบริการส่ง
  const [waiveShippingFee, setWaiveShippingFee] = useState<boolean>(true) // 🚚 ยกเว้นค่าส่งเมื่อยอดครบ 20,000฿
  const [isCustomerFormOpen, setIsCustomerFormOpen] = useState(false) // ซ่อนฟอร์มไว้ก่อน ประหยัดที่!
  const [slabDepositPercent, setSlabDepositPercent] = useState<string>('50') // 💰 เปอร์เซ็นต์มัดจำแผ่นไม้ / TERRA (ขั้นต่ำ 50% - 100%)
  const [slabDepositCustomBaht, setSlabDepositCustomBaht] = useState<string>('') // 💰 ยอดเงินมัดจำระบุเอง (บาท)
  const [enableDeposit, setEnableDeposit] = useState<boolean>(false) // 💰 เปิดใช้มัดจำสำหรับบิลทั่วไป / TERRA
  const [depositPaidNow, setDepositPaidNow] = useState<boolean>(false) // 💰 รับเงินมัดจำแล้ว & ตัดสต็อกทันทีตั้งแต่หน้า POS
  const [showCustomDepositInput, setShowCustomDepositInput] = useState<boolean>(false) // 💰 กางช่องปรับ % มัดจำเองสำหรับ TERRA
  const [includeWoodPermitFee, setIncludeWoodPermitFee] = useState<boolean>(true) // 📜 เลือกเก็บค่าใบกำกับไม้หรือไม่ (5,000 บาท)
  
  // ✨ State สำหรับโมดอลส่วนลดและคูปอง
  const [isDiscountModalOpen, setIsDiscountModalOpen] = useState(false)
  
  // ✨ State สำหรับระบบช่วยปัดเศษ
  const [isRoundingModalOpen, setIsRoundingModalOpen] = useState(false)
  const [targetRoundingTotal, setTargetRoundingTotal] = useState<string>('')
  const [calculatedRoundingBaht, setCalculatedRoundingBaht] = useState<number | null>(null)
  
  // ✨ State สำหรับการแก้ไขบิล (Edit Mode)
  const [editOrderId, setEditOrderId] = useState<number | null>(null)
  const [editOrderCode, setEditOrderCode] = useState<string | null>(null)
  const [hasLoadedEdit, setHasLoadedEdit] = useState(false)
  
  // ✨ State สำหรับ Modal ยืนยันและการพิมพ์
  const [isConfirmCheckoutOpen, setIsConfirmCheckoutOpen] = useState(false)
  const [successPrintUrl, setSuccessPrintUrl] = useState<string | null>(null)
  const [successOrderInfo, setSuccessOrderInfo] = useState<{
    orderId: number
    orderCode: string
    isDeposit: boolean
    depositAmount?: number
    remainingBalance?: number
    depositCutDone?: boolean
  } | null>(null)
  const [cuttingDepositInModal, setCuttingDepositInModal] = useState(false)
  
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)

  const handleSaleModeChange = (mode: 'TAKE_AWAY' | 'DELIVERY') => {
    if (mode === 'TAKE_AWAY') {
      const hasCrossBranch = cart.some(item => item.fulfill_branch_id !== myBranchId);
      if (hasCrossBranch) {
        toast.warning("ไม่สามารถเลือก 'รับหน้าร้าน' ได้ เนื่องจากมีสินค้าดึงจากสาขาอื่น ต้องจัดส่งเท่านั้นครับ");
        return;
      }
    }

    setSaleMode(mode)
  }

  // ✨ State สำหรับพิกัดลูกค้า
  const [latitude, setLatitude] = useState<number | null>(null)
  const [longitude, setLongitude] = useState<number | null>(null)
  const [showMap, setShowMap] = useState(false)

  const [nearbyModal, setNearbyModal] = useState<{
    isOpen: boolean;
    product: Product | null;
    nearbyStocks: any[];
    isLoading: boolean;
  }>({ isOpen: false, product: null, nearbyStocks: [], isLoading: false })

  // 🏷️ State สำหรับ Modal กำหนดราคาขายสินค้าลงฐานข้อมูลจริง
  const [priceModal, setPriceModal] = useState<{
    isOpen: boolean;
    product: Product | null;
    initialPrice: string;
    fulfillBranchId?: number;
    customQty?: number;
    cartItemId?: string | null;
  }>({
    isOpen: false,
    product: null,
    initialPrice: '',
    cartItemId: null
  })
  const [modalInputPrice, setModalInputPrice] = useState<string>('')
  const [isSavingPrice, setIsSavingPrice] = useState(false)

  const openSetPriceModal = (product: Product, cartItemId: string | null = null, fulfillBranchId?: number, qty = 1) => {
    const rawPrice = product.price > 0 ? String(product.price) : ''
    setPriceModal({
      isOpen: true,
      product,
      initialPrice: rawPrice,
      fulfillBranchId,
      customQty: qty,
      cartItemId
    })
    setModalInputPrice(rawPrice)
  }

  const handleSaveProductPrice = async () => {
    if (!priceModal.product) return
    const numPrice = Number(modalInputPrice)
    if (isNaN(numPrice) || numPrice <= 0) {
      toast.error('กรุณาระบุราคาขายที่มากกว่า 0 บาทครับ')
      return
    }

    setIsSavingPrice(true)
    try {
      const res = await updateProductPrice(priceModal.product.id, numPrice)
      if (!res.success) {
        toast.error(res.error || 'บันทึกราคาไม่สำเร็จ')
        setIsSavingPrice(false)
        return
      }

      toast.success(res.message || `บันทึกราคา ฿${numPrice.toLocaleString()} สำเร็จ`)

      const targetId = priceModal.product.id
      const updatedProduct = {
        ...priceModal.product,
        price: numPrice,
        original_price: numPrice
      }

      // 1. อัปเดตรายการสินค้าหน้าร้าน (products, slabsList, furnitureList)
      setProducts(prev => prev.map(p => p.id === targetId ? { ...p, price: numPrice, original_price: numPrice } : p))
      setSlabsList(prev => prev.map(p => p.id === targetId ? { ...p, price: numPrice, original_price: numPrice } : p))
      setFurnitureList(prev => prev.map(p => p.id === targetId ? { ...p, price: numPrice, original_price: numPrice } : p))

      // 2. ถ้ามีอยู่ในตะกร้าแล้ว (cartItemId) -> อัปเดตราคาในตะกร้าทันที
      if (priceModal.cartItemId) {
        setCart(prev => prev.map(item => {
          if (item.cartItemId === priceModal.cartItemId || item.id === targetId) {
            return {
              ...item,
              price: numPrice,
              original_price: numPrice
            }
          }
          return item
        }))
      } else {
        // 3. ถ้ายังไม่เคยอยู่ในตะกร้า -> ดึงลงตะกร้าด้วยราคาใหม่ทันที
        await addToCart(updatedProduct, priceModal.customQty || 1, priceModal.fulfillBranchId, false)
      }

      setPriceModal({ isOpen: false, product: null, initialPrice: '', cartItemId: null })
    } catch (err: any) {
      toast.error('เกิดข้อผิดพลาด: ' + (err.message || String(err)))
    } finally {
      setIsSavingPrice(false)
    }
  }

  // อ่านและซิงค์แคตตาล็อกกับ URL (?catalog=SLAB | FURNITURE | PROP) เพื่อให้กด Refresh (F5) แล้วไม่เด้งกลับไปหน้าพรอพ
  const syncUrlParams = (
    type: 'PROP' | 'FURNITURE' | 'SLAB',
    extra?: { wood?: string; cat?: string }
  ) => {
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    if (type === 'PROP') {
      url.searchParams.delete('catalog')
      url.searchParams.delete('wood')
    } else {
      url.searchParams.set('catalog', type)
    }
    if (extra?.wood !== undefined) {
      if (!extra.wood || extra.wood === 'ALL') url.searchParams.delete('wood')
      else url.searchParams.set('wood', extra.wood)
    }
    if (extra?.cat !== undefined) {
      if (!extra.cat || extra.cat === 'ALL') url.searchParams.delete('cat')
      else url.searchParams.set('cat', extra.cat)
    }
    window.history.replaceState(null, '', `${url.pathname}${url.search}`)
  }

  useEffect(() => {
    let initialCatalog: 'PROP' | 'FURNITURE' | 'SLAB' = 'PROP'
    let initialWood = 'ALL'
    let initialCat = 'ALL'
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search)
      const rawCatalog = (params.get('catalog') || params.get('tab') || '').toUpperCase()
      if (rawCatalog === 'SLAB' || rawCatalog === 'SLABS' || rawCatalog === 'ZENSLABS') {
        initialCatalog = 'SLAB'
      } else if (rawCatalog === 'FURNITURE') {
        initialCatalog = 'FURNITURE'
      }
      const rawWood = params.get('wood')
      if (rawWood) initialWood = rawWood
      const rawCat = params.get('cat')
      if (rawCat) initialCat = rawCat

      if (initialCatalog !== 'PROP') setCatalogType(initialCatalog)
      if (initialWood !== 'ALL') setSelectedWoodMaterial(initialWood)
      if (initialCat !== 'ALL') setSelectedCategory(initialCat)
    }
    loadData(true, false, initialCatalog, initialWood, initialCat)
  }, [])

  // ฟังก์ชันโหลดบิลเก่ามาแก้ไข (ดึงข้อมูลสินค้าครบถ้วนจากฐานข้อมูลโดยตรงแม้สินค้าไม่อยู่ใน 100 รายการแรก)
  async function loadOrderForEdit(orderCode: string) {
    const res = await getOrderForEdit(orderCode)
    if (res.success && res.order) {
       const newCart: CartItem[] = []
       let hasSlabItem = false
       let hasFurnitureItem = false

       res.order.order_items.forEach((item: any) => {
          const clientProduct =
            products.find(p => p.id === item.product_id) ||
            slabsList.find(p => p.id === item.product_id) ||
            furnitureList.find(p => p.id === item.product_id)

          const dbProd = item.products
          if (!clientProduct && !dbProd) return

          const rawSpecs = dbProd?.specs || clientProduct?.specs || {}
          let resolvedImg = clientProduct?.image_url || dbProd?.image_url || null
          if (!resolvedImg && Array.isArray(rawSpecs.images) && rawSpecs.images.length > 0) {
            const firstImg = rawSpecs.images[0]
            resolvedImg = typeof firstImg === 'string' ? firstImg : (firstImg?.url || null)
          }

          const skuStr = String(clientProduct?.sku || dbProd?.sku || '').toUpperCase().trim()
          const catStr = String(clientProduct?.category_id || dbProd?.category_id || '').toUpperCase().trim()
          const isSlab = Boolean(
            clientProduct?.isSlab ||
            catStr === 'SLABS' ||
            skuStr.startsWith('ZLB-') ||
            skuStr.startsWith('WOODSLABS') ||
            skuStr.startsWith('LEG-')
          )
          const isFurniture = !isSlab && Boolean(
            clientProduct?.isFurniture ||
            catStr === 'FURNITURE' ||
            skuStr.startsWith('EMBER-')
          )

          if (isSlab) hasSlabItem = true
          if (isFurniture) hasFurnitureItem = true

          const dbStocks = Array.isArray(dbProd?.stock)
            ? dbProd.stock.map((s: any) => ({ branch_id: Number(s.branch_id), qty: Number(s.qty) }))
            : (clientProduct?.stocks || [])

          const salePrice = Number(item.price_at_sale ?? clientProduct?.price ?? dbProd?.price ?? 0)
          const discountPerPiece = Number(item.discount_amount_per_piece || 0)
          const baseOriginalPrice = clientProduct?.original_price
            ? Number(clientProduct.original_price)
            : discountPerPiece > 0
              ? salePrice + discountPerPiece
              : Number(dbProd?.price || salePrice)

          const discountPercent = baseOriginalPrice > salePrice && baseOriginalPrice > 0
            ? Math.round(((baseOriginalPrice - salePrice) / baseOriginalPrice) * 100)
            : 0

          const productObj: Product = clientProduct || {
            id: Number(item.product_id || dbProd.id),
            name: dbProd.name || 'สินค้า',
            sku: dbProd.sku || '',
            original_price: baseOriginalPrice,
            price: salePrice,
            discount_label: discountPercent > 0 ? `ลด ${discountPercent}%` : '',
            image_url: resolvedImg,
            barcode: dbProd.barcode || rawSpecs.barcode || null,
            product_sup: dbProd.collection_groups?.product_sup || rawSpecs.product_sup || rawSpecs.subcategory || null,
            stocks: dbStocks,
            specs: rawSpecs,
            category_id: dbProd.category_id || (isSlab ? 'SLABS' : isFurniture ? 'furniture' : 'prop'),
            isSlab,
            isFurniture,
          }

          newCart.push({
             ...productObj,
             cartItemId: `${productObj.id}-${item.fulfill_branch_id}`,
             quantity: Number(item.qty || 1),
             fulfill_branch_id: Number(item.fulfill_branch_id),
             fulfill_branch_name: item.branches?.branch_name || branches.find(b => b.id === Number(item.fulfill_branch_id))?.branch_name || 'สาขา',
             price: salePrice,
             original_price: baseOriginalPrice,
             discount_id: item.discount_id,
             discount_name: item.discount_name,
             isSlab,
             isFurniture,
          })
       })

       setCart(newCart)
       setEditOrderId(res.order.id)
       setEditOrderCode(res.order.order_code)
       setCustomOrderCode(res.order.order_code)

       // สลับไปแท็บแคตตาล็อกที่ตรงกับสินค้าในบิลอัตโนมัติ
       if (hasSlabItem && catalogType !== 'SLAB') {
         handleSwitchCatalog('SLAB')
       } else if (!hasSlabItem && hasFurnitureItem && catalogType !== 'FURNITURE') {
         handleSwitchCatalog('FURNITURE')
       }
       
       if (res.order.shipping_name) setShippingName(res.order.shipping_name)
       if (res.order.shipping_phone) setShippingPhone(res.order.shipping_phone)
       if (res.order.shipping_address) {
          const isTakeaway = res.order.shipping_address.startsWith('[รับหน้าร้าน]')
          if (isTakeaway) {
             setSaleMode('TAKE_AWAY')
             setShippingAddress(res.order.shipping_address.replace('[รับหน้าร้าน] ', ''))
          } else {
             setSaleMode('DELIVERY')
             setShippingAddress(res.order.shipping_address)
          }
       }
        if (res.order.latitude) setLatitude(res.order.latitude)
        if (res.order.longitude) setLongitude(res.order.longitude)
        if (res.order.company_name_th) setCompanyNameTh(res.order.company_name_th)
        if (res.order.company_name_en) setCompanyNameEn(res.order.company_name_en)
        if (res.order.company_address) setCompanyAddress(res.order.company_address)
        if (res.order.tax_id) setTaxId(res.order.tax_id)
        if (res.order.discount_snapshot?.customer_type === 'CORPORATE' || res.order.company_name_th || res.order.company_name_en || res.order.tax_id) {
          setCustomerType('CORPORATE')
          setBranchType(res.order.discount_snapshot?.branch_type || 'HEAD_OFFICE')
          setBranchCode(res.order.discount_snapshot?.branch_code || '')
        } else {
          setCustomerType('INDIVIDUAL')
        }
        if (res.order.special_discount_percent !== undefined && res.order.special_discount_percent !== null) {
          setSpecialDiscountPercent(res.order.special_discount_percent.toString())
        } else {
          setSpecialDiscountPercent('0')
        }
        if (res.order.special_discount_baht !== undefined && res.order.special_discount_baht !== null) {
          setSpecialDiscountBaht(res.order.special_discount_baht.toString())
          if (Number(res.order.special_discount_baht) > 0) {
            setSpecialDiscountMode('baht')
          }
        } else {
          setSpecialDiscountBaht('0')
        }
        if (res.order.discount_snapshot?.shipping_cost !== undefined && res.order.discount_snapshot?.shipping_cost !== null) {
          setShippingCost(res.order.discount_snapshot.shipping_cost.toString())
          if (res.order.discount_snapshot?.shipping_waived !== undefined) {
            setWaiveShippingFee(Boolean(res.order.discount_snapshot.shipping_waived))
          }
        } else {
          setShippingCost('')
        }
        if (res.order.discount_snapshot?.is_deposit_order && !res.order.discount_snapshot?.is_slab_order) {
          setEnableDeposit(true)
        } else {
          setEnableDeposit(false)
        }
        setDepositPaidNow(false)
        if (res.order.discount_snapshot?.deposit_percent !== undefined && res.order.discount_snapshot?.deposit_percent !== null) {
          setSlabDepositPercent(String(res.order.discount_snapshot.deposit_percent))
        } else {
          setSlabDepositPercent('50')
        }
        if (res.order.discount_snapshot?.deposit_amount !== undefined && res.order.discount_snapshot?.deposit_amount !== null) {
          setSlabDepositCustomBaht(String(res.order.discount_snapshot.deposit_amount))
        } else {
          setSlabDepositCustomBaht('')
        }
        if (res.order.discount_snapshot?.wood_permit_fee !== undefined) {
          setIncludeWoodPermitFee(Number(res.order.discount_snapshot.wood_permit_fee) > 0)
        } else {
          setIncludeWoodPermitFee(true)
        setCustomerType('INDIVIDUAL')
        setBranchType('HEAD_OFFICE')
        setBranchCode('')
        setSameAsCompanyAddress(true)
        }
        if (res.order.discount_snapshot?.coupon?.code) {
          const snapCoupon = res.order.discount_snapshot.coupon
          setCouponInput(snapCoupon.code)
          setAppliedCoupon({
            id: snapCoupon.id || null,
            code: snapCoupon.code,
            title: `คูปอง ${snapCoupon.code}`,
            discountType: 'fixed_amount',
            discountValue: Number(snapCoupon.discount_amount || 0),
            discountAmount: Number(snapCoupon.discount_amount || 0),
            attribution: (snapCoupon.lead_sales || snapCoupon.partner_company || snapCoupon.partner_sales) ? {
              leadSales: snapCoupon.lead_sales || '',
              partnerCompany: snapCoupon.partner_company || '',
              partnerSales: snapCoupon.partner_sales || '',
              note: snapCoupon.note || '',
            } : null,
          })
        }
        
        toast.success(`โหลดข้อมูลบิล ${orderCode} (${newCart.length} รายการ) เพื่อแก้ไขแล้ว`)
    } else {
       toast.error(res.error || "ไม่สามารถโหลดบิลนี้ได้")
    }
  }

  // ✨ เช็ค Edit Param
  useEffect(() => {
    if (products.length > 0 && !hasLoadedEdit && typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search)
      const editCode = urlParams.get('edit')
      if (editCode) {
        setHasLoadedEdit(true)
        loadOrderForEdit(editCode)
      }
    }
  }, [products, hasLoadedEdit])

  useEffect(() => {
    const savedCart = localStorage.getItem('pos_cart')
    if (savedCart) {
      try { setCart(JSON.parse(savedCart)) } catch (e) { console.error("โหลดตะกร้าเก่าไม่สำเร็จ", e) }
    }

  }, [])

  useEffect(() => {
    if (cart.length > 0) {
      localStorage.setItem('pos_cart', JSON.stringify(cart))
    } else {
      localStorage.removeItem('pos_cart')
    }
  }, [cart])

  // ✨ เช็คป้องกันบั๊ก: โหลดใหม่แล้วมีของต่างสาขา แต่ดันค้างโหมดรับหน้าร้าน
  useEffect(() => {
    if (cart.length > 0 && myBranchId) {
      const hasCrossBranch = cart.some(item => item.fulfill_branch_id !== myBranchId)
      if (hasCrossBranch && saleMode === 'TAKE_AWAY') {
        setSaleMode('DELIVERY')
      }
    }
  }, [cart, myBranchId, saleMode])

  async function loadData(
    isInitial = false,
    forceRefresh = false,
    initialCatalog: 'PROP' | 'FURNITURE' | 'SLAB' = catalogType,
    initialWood: string = selectedWoodMaterial,
    initialCat: string = selectedCategory
  ) {
    if (isInitial) setLoadingDb(true)
    const res = await getPosData(forceRefresh)
    let resolvedLocation: number | 'ALL' = selectedLocation
    if (res.success && res.products && res.branches) {
      setProducts(res.products)
      // ซิงค์สถานะ allow_ontop ของสินค้าที่ค้างในตะกร้า (localStorage) จากฐานข้อมูลล่าสุดทุกตัว (ไม่จำกัดเฉพาะหน้าแรก)
      const savedCartRaw = typeof window !== 'undefined' ? localStorage.getItem('pos_cart') : null
      let currentCartIds: number[] = []
      if (savedCartRaw) {
        try {
          const parsed = JSON.parse(savedCartRaw)
          if (Array.isArray(parsed)) {
            currentCartIds = parsed.filter((i: any) => !i.isExternal && i.id).map((i: any) => Number(i.id))
          }
        } catch {}
      }
      if (currentCartIds.length > 0) {
        getCartAllowOntopMap(currentCartIds).then(allowMap => {
          setCart(prev => {
            if (prev.length === 0) return prev
            let changed = false
            const next = prev.map(item => {
              if (item.isExternal) return item
              if (!item.discount_id) {
                if (item.allow_ontop === true) return item
                changed = true
                return { ...item, allow_ontop: true }
              }
              if (allowMap[item.id] === undefined) return item
              if (item.allow_ontop === allowMap[item.id]) return item
              changed = true
              return { ...item, allow_ontop: allowMap[item.id] }
            })
            return changed ? next : prev
          })
        }).catch(() => {})
      }
      setTotalCount(res.totalCount || res.products.length)
      setHasMore(Boolean(res.hasMore))
      setCurrentPage(1)
      setBranches(res.branches)
      if (res.sets) setSets(res.sets)
      if (res.categories) buildNestedMenu(res.categories)
      if (res.colorOptions) setServerColorOptions(res.colorOptions)
      if (res.materialOptions) setServerMaterialOptions(res.materialOptions)
      if (res.brandOptions) setServerBrandOptions(res.brandOptions)
      if (res.branchId) {
        setMyBranchId(res.branchId)
        if (isInitial) {
          setSelectedLocation(res.branchId)
          resolvedLocation = res.branchId
        }
      }
      setLastUpdated(new Date())
    } else {
      toast.error("โหลดข้อมูลล้มเหลว: " + res.error)
    }

    // ถ้าใน URL ระบุแคตตาล็อก SLAB หรือ FURNITURE ตอนเปิดหน้า/กด Refresh ให้ดึงแคตตาล็อกนั้นขึ้นมาทันที
    if (isInitial && initialCatalog === 'SLAB') {
      setLoadingCatalog(true)
      try {
        const slabRes = await getSlabsProducts({
          page: 1,
          pageSize: PAGE_SIZE,
          searchQuery: '',
          selectedWoodMaterial: initialWood,
          selectedLocation: resolvedLocation,
          forceRefresh,
        })
        if (slabRes.success && slabRes.products) {
          setSlabsList(slabRes.products)
          setSlabsPage(1)
          setSlabsHasMore(Boolean(slabRes.hasMore))
          setSlabsTotalCount(slabRes.totalCount || slabRes.products.length)
          setSlabsCatalogCount(slabRes.catalogTotalCount || slabRes.totalCount || slabRes.products.length)
          setSlabSubcategories(slabRes.subcategories || [])
        }
      } finally {
        setLoadingCatalog(false)
      }
    } else if (isInitial && initialCatalog === 'FURNITURE') {
      setLoadingCatalog(true)
      try {
        const furnRes = await getFurnitureProducts({
          page: 1,
          pageSize: PAGE_SIZE,
          searchQuery: '',
          selectedCategory: initialCat,
          selectedLocation: resolvedLocation,
          forceRefresh,
          onlyFurniture: true,
        })
        if (furnRes.success && furnRes.products) {
          setFurnitureList(furnRes.products)
          setFurniturePage(1)
          setFurnitureHasMore(Boolean(furnRes.hasMore))
          setFurnitureTotalCount(furnRes.totalCount || furnRes.products.length)
          setFurnitureCatalogCount(furnRes.catalogTotalCount || furnRes.totalCount || furnRes.products.length)
          setFurnitureSubcategories(furnRes.subcategories || [])
        }
      } finally {
        setLoadingCatalog(false)
      }
    }

    if (isInitial) setLoadingDb(false)
  }

  // ซิงค์ตัวกรองย่อย (ชนิดไม้ / หมวดหมู่) ลง URL อัตโนมัติเมื่อเปลี่ยนค่า
  useEffect(() => {
    if (loadingDb) return
    syncUrlParams(catalogType, {
      wood: catalogType === 'SLAB' ? selectedWoodMaterial : undefined,
      cat: catalogType !== 'SLAB' ? selectedCategory : undefined,
    })
  }, [catalogType, selectedWoodMaterial, selectedCategory, loadingDb])

  // สลับแคตตาล็อก: 'PROP' | 'FURNITURE' | 'SLAB' (ดึงทีละ 100 รายการ เรียงสต็อกสาขาเรา -> สาขาอื่น -> 0)
  const handleSwitchCatalog = async (
    type: 'PROP' | 'FURNITURE' | 'SLAB',
    forceRefresh: boolean = false,
    preserveSearch: boolean = false
  ) => {
    if (type === catalogType && !forceRefresh) return
    const nextSearch = preserveSearch ? searchQuery : ''
    setCatalogType(type)
    if (!preserveSearch) {
      setSearchQuery('')
    }
    setSelectedCategory('ALL')
    setSelectedWoodMaterial('ALL')
    syncUrlParams(type, { wood: 'ALL', cat: 'ALL' })

    if (type === 'SLAB') {
      if (forceRefresh || slabsList.length === 0 || preserveSearch) {
        setLoadingCatalog(true)
        try {
          const res = await getSlabsProducts({
            page: 1,
            pageSize: PAGE_SIZE,
            searchQuery: nextSearch,
            selectedWoodMaterial: 'ALL',
            selectedLocation,
            forceRefresh,
          })
          if (res.success && res.products) {
            setSlabsList(res.products)
            setSlabsPage(1)
            setSlabsHasMore(Boolean(res.hasMore))
            setSlabsTotalCount(res.totalCount || res.products.length)
            setSlabsCatalogCount(res.catalogTotalCount || res.totalCount || res.products.length)
            setSlabSubcategories(res.subcategories || [])
            if (forceRefresh) setLastUpdated(new Date())
          } else {
            toast.error(res.error || 'ไม่สามารถโหลดแคตตาล็อกแผ่นไม้ ZENSLABS ได้')
          }
        } catch (err: any) {
          toast.error('เกิดข้อผิดพลาดในการโหลดแผ่นไม้: ' + (err.message || String(err)))
        } finally {
          setLoadingCatalog(false)
        }
      }
    } else if (type === 'FURNITURE') {
      if (forceRefresh || furnitureList.length === 0 || preserveSearch) {
        setLoadingCatalog(true)
        try {
          const res = await getFurnitureProducts({
            page: 1,
            pageSize: PAGE_SIZE,
            searchQuery: nextSearch,
            selectedCategory: 'ALL',
            selectedLocation,
            forceRefresh,
            onlyFurniture: true,
          })
          if (res.success && res.products) {
            setFurnitureList(res.products)
            setFurniturePage(1)
            setFurnitureHasMore(Boolean(res.hasMore))
            setFurnitureTotalCount(res.totalCount || res.products.length)
            setFurnitureCatalogCount(res.catalogTotalCount || res.totalCount || res.products.length)
            setFurnitureSubcategories(res.subcategories || [])
            if (forceRefresh) setLastUpdated(new Date())
          } else {
            toast.error(res.error || 'ไม่สามารถโหลดแคตตาล็อกเฟอร์นิเจอร์ได้')
          }
        } catch (err: any) {
          toast.error('เกิดข้อผิดพลาดในการโหลดเฟอร์นิเจอร์: ' + (err.message || String(err)))
        } finally {
          setLoadingCatalog(false)
        }
      }
    }
  }

  // รายการสินค้าที่จะแสดงในหน้า POS ตามแคตตาล็อกที่เลือก (แบ่งหน้าจากเซิร์ฟเวอร์แล้ว)
  const activeProducts = useMemo(() => {
    if (catalogType === 'SLAB') return slabsList
    if (catalogType === 'FURNITURE') return furnitureList
    return products
  }, [catalogType, slabsList, furnitureList, products])

  const activeHasMore = useMemo(() => {
    if (catalogType === 'SLAB') return slabsHasMore
    if (catalogType === 'FURNITURE') return furnitureHasMore
    return hasMore
  }, [catalogType, slabsHasMore, furnitureHasMore, hasMore])

  const displayedTotalCount = useMemo(() => {
    if (catalogType === 'SLAB') return slabsTotalCount
    if (catalogType === 'FURNITURE') return furnitureTotalCount
    return totalCount
  }, [catalogType, slabsTotalCount, furnitureTotalCount, totalCount])

  // ฟังก์ชันดึงสินค้าหน้าถัดไปทีละ 100 รายการแบบ Infinite Scroll (รองรับทั้ง PROP, FURNITURE, SLAB)
  const loadMoreProducts = async () => {
    if (isLoadingMore || !activeHasMore || loadingDb || loadingCatalog || selectedCategory === 'SETS') return
    setIsLoadingMore(true)
    try {
      if (catalogType === 'PROP') {
        const nextPage = currentPage + 1
        const res = await getPosProductsPage({
          page: nextPage,
          pageSize: PAGE_SIZE,
          searchQuery,
          selectedCategory,
          storefrontCategory,
          selectedColors,
          selectedMaterials,
          selectedBrands,
          dimensionFilter,
          selectedLocation,
        })
        if (res.success && res.products) {
          setProducts(prev => {
            const existingIds = new Set(prev.map(p => p.id))
            const newOnes = res.products.filter(p => !existingIds.has(p.id))
            return [...prev, ...newOnes]
          })
          setCurrentPage(nextPage)
          setHasMore(Boolean(res.hasMore))
          setTotalCount(res.totalCount)
        }
      } else if (catalogType === 'SLAB') {
        const nextPage = slabsPage + 1
        const res = await getSlabsProducts({
          page: nextPage,
          pageSize: PAGE_SIZE,
          searchQuery,
          selectedWoodMaterial,
          selectedLocation,
        })
        if (res.success && res.products) {
          setSlabsList(prev => {
            const existingIds = new Set(prev.map(p => p.id))
            const newOnes = res.products.filter(p => !existingIds.has(p.id))
            return [...prev, ...newOnes]
          })
          setSlabsPage(nextPage)
          setSlabsHasMore(Boolean(res.hasMore))
          setSlabsTotalCount(res.totalCount ?? slabsTotalCount)
        }
      } else if (catalogType === 'FURNITURE') {
        const nextPage = furniturePage + 1
        const res = await getFurnitureProducts({
          page: nextPage,
          pageSize: PAGE_SIZE,
          searchQuery,
          selectedCategory,
          selectedLocation,
          onlyFurniture: true,
        })
        if (res.success && res.products) {
          setFurnitureList(prev => {
            const existingIds = new Set(prev.map(p => p.id))
            const newOnes = res.products.filter(p => !existingIds.has(p.id))
            return [...prev, ...newOnes]
          })
          setFurniturePage(nextPage)
          setFurnitureHasMore(Boolean(res.hasMore))
          setFurnitureTotalCount(res.totalCount ?? furnitureTotalCount)
        }
      }
    } catch (err) {
      console.error("Failed to load more products:", err)
    } finally {
      setIsLoadingMore(false)
    }
  }

  // ดักจับเมื่อผู้ใช้เลื่อนจอลงมาใกล้ล่างสุด แล้วโหลดเพิ่มอัตโนมัติทีละ 100 รายการ (Infinite Scroll ทุกแคตตาล็อก)
  useEffect(() => {
    if (selectedCategory === 'SETS') return
    const target = observerTargetRef.current
    if (!target) return

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && activeHasMore && !isLoadingMore && !loadingDb && !loadingCatalog) {
          loadMoreProducts()
        }
      },
      { rootMargin: '400px' }
    )

    observer.observe(target)
    return () => observer.disconnect()
  }, [catalogType, activeHasMore, isLoadingMore, loadingDb, loadingCatalog, currentPage, slabsPage, furniturePage, searchQuery, selectedCategory, selectedWoodMaterial, storefrontCategory, selectedColors, selectedMaterials, selectedBrands, dimensionFilter, selectedLocation])

  // ค้นหาและกรองผ่าน Server แบบ Debounced (ดึงเฉพาะหน้าแรก 100 รายการ ประหยัดเซิร์ฟเวอร์สูงสุด)
  useEffect(() => {
    if (loadingDb) return
    if (selectedCategory === 'SETS') return

    const timer = setTimeout(async () => {
      setIsSearching(true)
      try {
        if (catalogType === 'PROP') {
          const res = await getPosProductsPage({
            page: 1,
            pageSize: PAGE_SIZE,
            searchQuery,
            selectedCategory,
            storefrontCategory,
            selectedColors,
            selectedMaterials,
            selectedBrands,
            dimensionFilter,
            selectedLocation,
          })
          if (res.success && res.products) {
            setProducts(res.products)
            setCurrentPage(1)
            setTotalCount(res.totalCount)
            setHasMore(Boolean(res.hasMore))
            if (res.colorOptions) setServerColorOptions(res.colorOptions)
            if (res.materialOptions) setServerMaterialOptions(res.materialOptions)
            if (res.brandOptions) setServerBrandOptions(res.brandOptions)
          }
        } else if (catalogType === 'SLAB') {
          const res = await getSlabsProducts({
            page: 1,
            pageSize: PAGE_SIZE,
            searchQuery,
            selectedWoodMaterial,
            selectedLocation,
          })
          if (res.success && res.products) {
            setSlabsList(res.products)
            setSlabsPage(1)
            setSlabsHasMore(Boolean(res.hasMore))
            setSlabsTotalCount(res.totalCount)
            setSlabsCatalogCount(res.catalogTotalCount)
            if (res.subcategories && res.subcategories.length > 0) setSlabSubcategories(res.subcategories)
          }
        } else if (catalogType === 'FURNITURE') {
          const res = await getFurnitureProducts({
            page: 1,
            pageSize: PAGE_SIZE,
            searchQuery,
            selectedCategory,
            selectedLocation,
            onlyFurniture: true,
          })
          if (res.success && res.products) {
            setFurnitureList(res.products)
            setFurniturePage(1)
            setFurnitureHasMore(Boolean(res.hasMore))
            setFurnitureTotalCount(res.totalCount)
            setFurnitureCatalogCount(res.catalogTotalCount)
            if (res.subcategories && res.subcategories.length > 0) setFurnitureSubcategories(res.subcategories)
          }
        }
      } catch (err) {
        console.error("Search/filter failed:", err)
      } finally {
        setIsSearching(false)
      }
    }, 200)

    return () => clearTimeout(timer)
  }, [catalogType, searchQuery, selectedCategory, selectedWoodMaterial, storefrontCategory, selectedColors, selectedMaterials, selectedBrands, dimensionFilter, selectedLocation])

  const buildNestedMenu = (rawCategories: string[]) => {
    const groups: Record<string, { fullText: string; subText: string }[]> = {}
    const singleItems: NestedCategory[] = []
    const prefixKeywords = ['DECORATIVE', 'DOLL', 'WALL ART']

    rawCategories.forEach(fullText => {
      const upperText = fullText.toUpperCase()
      const matchPrefix = prefixKeywords.find(prefix => upperText.startsWith(prefix))

      if (matchPrefix) {
        const subText = fullText.substring(matchPrefix.length).trim()
        if (!groups[matchPrefix]) groups[matchPrefix] = []
        groups[matchPrefix].push({ fullText, subText })
      } else {
        singleItems.push({ parent: fullText, hasChildren: false, children: [] })
      }
    })

    const nestedMenu: NestedCategory[] = prefixKeywords.map(prefix => ({
      parent: prefix, hasChildren: true, children: groups[prefix] || []
    }))
    setNestedCategories([...singleItems, ...nestedMenu])
  }

  const toggleGroup = (parent: string) => setOpenGroups(prev => ({ ...prev, [parent]: !prev[parent] }))

  const triggerCartAnimation = (productId: number) => {
    const cartEl = document.getElementById('cart-icon-target')
    const imgEl = document.getElementById(`product-img-${productId}`) as HTMLImageElement
    
    if (cartEl && imgEl) {
      const imgRect = imgEl.getBoundingClientRect()
      const cartRect = cartEl.getBoundingClientRect()
      
      const clone = imgEl.cloneNode(true) as HTMLImageElement
      clone.style.position = 'fixed'
      clone.style.left = `${imgRect.left}px`
      clone.style.top = `${imgRect.top}px`
      clone.style.width = `${imgRect.width}px`
      clone.style.height = `${imgRect.height}px`
      clone.style.zIndex = '9999'
      clone.style.transition = 'all 0.6s cubic-bezier(0.25, 0.46, 0.45, 0.94)'
      clone.style.opacity = '0.9'
      clone.style.borderRadius = '50%'
      clone.style.objectFit = 'cover'
      clone.style.boxShadow = '0 10px 15px -3px rgb(0 0 0 / 0.1)'
      clone.id = '' // clear id to avoid duplicates
      
      document.body.appendChild(clone)
      
      void clone.offsetWidth
      
      clone.style.left = `${cartRect.left + cartRect.width/2 - 15}px`
      clone.style.top = `${cartRect.top + cartRect.height/2 - 15}px`
      clone.style.width = '30px'
      clone.style.height = '30px'
      clone.style.opacity = '0.1'
      clone.style.transform = 'scale(0.5) rotate(360deg)'
      
      setTimeout(() => clone.remove(), 600)
    }
  }

  const getDisplayQty = (product: Product) => {
    if (selectedLocation === 'ALL') return product.stocks.reduce((sum, s) => sum + Number(s.qty), 0)
    const branchStock = product.stocks.find(s => s.branch_id === selectedLocation)
    return branchStock ? Number(branchStock.qty) : 0
  }

  const handleProductClick = (product: Product) => {
    addToCart(product)
  }

  const addToCart = async (product: Product, customQty = 1, customFulfillBranchId?: number, forceAdd = false) => {
    let targetBranchId = customFulfillBranchId !== undefined
      ? customFulfillBranchId
      : (selectedLocation === 'ALL' ? myBranchId : selectedLocation)

    const initialBranchStock = product.stocks?.find(s => s.branch_id === targetBranchId)
    const initialAvailableQty = initialBranchStock ? Number(initialBranchStock.qty) : 0
    const initialInCart = cart.find(it => it.cartItemId === `${product.id}-${targetBranchId}`)?.quantity || 0

    // 🧠 ค้นหาสาขาอื่นที่มีสต็อกพร้อมหยิบ (กรณีสาขาเราไม่มีสต็อก หรือหยิบจนครบสต็อกสาขาเราแล้ว)
    const otherBranchesWithStock = (product.stocks || [])
      .filter(s => s.branch_id !== targetBranchId && Number(s.qty) > 0)
      .filter(s => {
        const inOtherCart = cart.find(it => it.cartItemId === `${product.id}-${s.branch_id}`)?.quantity || 0
        return inOtherCart < Number(s.qty)
      })
      .sort((a, b) => Number(b.qty) - Number(a.qty))

    // 🏷️ กฎบังคับ: ถ้าสินค้ามีราคา 0 ฿ หรือยังไม่ได้ตั้งราคา ต้องให้เซลตั้งราคาก่อนเสมอ และบันทึกลงฐานข้อมูลจริง!
    if (!product.price || Number(product.price) <= 0) {
      const effectiveBranchForPrice =
        customFulfillBranchId === undefined && initialAvailableQty <= 0 && otherBranchesWithStock.length === 1
          ? otherBranchesWithStock[0].branch_id
          : targetBranchId
      openSetPriceModal(product, null, effectiveBranchForPrice, customQty)
      return
    }

    // 🏷️ กฎธุรกิจ: พรอพ (Prop) ไม่สามารถรวมกับ เฟอร์นิเจอร์ (Furniture) หรือแผ่นไม้ (Wood Slabs) ได้
    // แต่ เฟอร์นิเจอร์ กับ แผ่นไม้ รวมกันได้!
    const isAddingWoodOrFurn = Boolean(
      product.isFurniture || 
      product.isSlab ||
      product.category_id === 'furniture' || 
      product.category_id === 'SLABS' ||
      product.sku?.toUpperCase().startsWith('WOOD') ||
      product.sku?.toUpperCase().startsWith('EMBER') ||
      product.sku?.toUpperCase().startsWith('ZLB') ||
      product.sku?.toUpperCase().startsWith('LEG')
    )
    const isAddingProp = !isAddingWoodOrFurn

    const cartHasProp = cart.some(item => 
      !item.isFurniture && 
      !item.isSlab &&
      item.category_id !== 'furniture' && 
      item.category_id !== 'SLABS' &&
      !item.sku?.toUpperCase().startsWith('WOOD') &&
      !item.sku?.toUpperCase().startsWith('EMBER') &&
      !item.sku?.toUpperCase().startsWith('ZLB') &&
      !item.sku?.toUpperCase().startsWith('LEG')
    )
    const cartHasWoodOrFurn = cart.some(item => 
      item.isFurniture || 
      item.isSlab ||
      item.category_id === 'furniture' || 
      item.category_id === 'SLABS' ||
      item.sku?.toUpperCase().startsWith('WOOD') ||
      item.sku?.toUpperCase().startsWith('EMBER') ||
      item.sku?.toUpperCase().startsWith('ZLB') ||
      item.sku?.toUpperCase().startsWith('LEG')
    )

    if (isAddingProp && cartHasWoodOrFurn) {
      toast.error('ไม่สามารถรวมสินค้าพรอพ กับเฟอร์นิเจอร์หรือแผ่นไม้ในบิลเดียวกันได้ (กรุณาแยกบิลครับ)')
      return
    }
    if (isAddingWoodOrFurn && cartHasProp) {
      toast.error('บิลนี้มีสินค้าพรอพอยู่แล้ว ไม่สามารถรวมเฟอร์นิเจอร์หรือแผ่นไม้ในบิลเดียวกันได้ (กรุณาแยกบิลครับ)')
      return
    }

    // ถ้าเป็นสินค้านอก, เฟอร์นิเจอร์ หรือแผ่นไม้ ไม่ต้องบล็อกสต็อกหน้าร้านเมื่อสต็อกเป็น 0 ทุกสาขา
    const isExemptStock = Boolean(
      product.isExternal || 
      product.isFurniture || 
      product.isSlab || 
      product.category_id === 'furniture' || 
      product.category_id === 'SLABS' ||
      product.sku?.toUpperCase().startsWith('ZLB') ||
      product.sku?.toUpperCase().startsWith('LEG')
    )

    // 🧠 ระบบดึงสต็อกข้ามสาขาอัจฉริยะ:
    // ถ้าสาขาปัจจุบันไม่มีสต็อก (หรือหยิบครบสต็อกสาขาเราแล้ว) แต่สาขาอื่นมีสต็อก ให้ดึงจากสาขาที่มีของก่อนเสมอ!
    let autoPulledCrossBranch = false
    if (!forceAdd && customFulfillBranchId === undefined && (initialAvailableQty <= 0 || initialInCart >= initialAvailableQty)) {
      if (otherBranchesWithStock.length === 1) {
        // กรณีมีสาขาอื่นที่มีของอยู่ 1 สาขา -> ดึงสต็อกจากสาขานั้นให้อัตโนมัติทันที!
        targetBranchId = otherBranchesWithStock[0].branch_id
        autoPulledCrossBranch = targetBranchId !== myBranchId
      } else if (otherBranchesWithStock.length > 1) {
        // กรณีมีหลายสาขาที่มีของ -> เปิดหน้าต่างให้เลือกสาขาที่จะดึงสต็อก
        setNearbyModal({ isOpen: true, product, nearbyStocks: [], isLoading: true })
        const res = await getNearbyStock(product.id, targetBranchId)
        if (res.success && res.data && res.data.length > 0) {
          setNearbyModal({ isOpen: true, product, nearbyStocks: res.data, isLoading: false })
          return
        }
        // Fallback หากโหลด API ไม่สำเร็จ ให้ดึงจากสาขาที่มีสต็อกมากที่สุดอัตโนมัติ
        targetBranchId = otherBranchesWithStock[0].branch_id
        autoPulledCrossBranch = targetBranchId !== myBranchId
      } else if (!isExemptStock) {
        // สินค้าทั่วไปที่สต็อกเป็น 0 ทุกสาขา
        toast.info('เพิ่มสินค้าลงตะกร้าแล้ว (สต็อก 0 สำหรับออกใบเสนอราคา)')
      }
    }

    const cartItemId = `${product.id}-${targetBranchId}`
    const existing = cart.find((item) => item.cartItemId === cartItemId)

    // 🚀 สต็อกพอ หรือออกใบเสนอราคา ดึงลงตะกร้าปกติ พร้อมเล่นแอนิเมชัน
    triggerCartAnimation(product.id)

    const branchName = branches.find(b => b.id === targetBranchId)?.branch_name || `สาขา #${targetBranchId}`

    if (autoPulledCrossBranch) {
      toast.info(`สาขาเราไม่มีสต็อก ระบบดึงสต็อกจาก "${branchName}" ให้อัตโนมัติครับ`)
      if (saleMode === 'TAKE_AWAY') {
        setSaleMode('DELIVERY')
      }
    }

    const branchProduct = resolveProductForBranch(product, targetBranchId)

    setCart((prevCart) => {
      if (existing) {
        return prevCart.map((item) =>
          item.cartItemId === cartItemId ? { ...item, quantity: item.quantity + customQty } : item
        )
      }
      return [...prevCart, {
        ...branchProduct,
        cartItemId,
        quantity: customQty,
        fulfill_branch_id: targetBranchId,
        fulfill_branch_name: branchName,
        isExternal: Boolean(branchProduct.isExternal),
        isFurniture: Boolean(branchProduct.isFurniture || branchProduct.category_id === 'furniture' || branchProduct.sku?.toUpperCase().startsWith('EMBER')),
        isSlab: Boolean(branchProduct.isSlab || branchProduct.category_id === 'SLABS' || branchProduct.sku?.toUpperCase().startsWith('ZLB') || branchProduct.sku?.toUpperCase().startsWith('LEG') || branchProduct.sku?.toUpperCase().startsWith('WOOD'))
      }]
    })
  }

  const handleSelectNearbyBranch = (stockData: any) => {
    if (!nearbyModal.product) return

    const fulfillBranchId = stockData.branch_id
    const fulfillBranchName = stockData.branch_name || 'สาขาอื่น'
    const maxQty = stockData.available_qty ?? stockData.qty ?? stockData.quantity ?? 0

    const product = nearbyModal.product

    // 🏷️ ตรวจสอบราคา 0 ก่อนดึงข้ามสาขา
    if (!product.price || Number(product.price) <= 0) {
      setNearbyModal({ isOpen: false, product: null, nearbyStocks: [], isLoading: false })
      openSetPriceModal(product, null, fulfillBranchId, 1)
      return
    }
    const cartItemId = `${product.id}-${fulfillBranchId}`

    setCart((prevCart) => {
      const existing = prevCart.find(item => item.cartItemId === cartItemId)

      if (existing && existing.quantity >= maxQty) {
        toast.warning(`สต็อกของ ${fulfillBranchName} ถูกหยิบลงตะกร้าหมดแล้วครับ!`)
        return prevCart
      }

      // 🚀 สต็อกของสาขาอื่นพอ ดึงลงตะกร้า พร้อมเล่นแอนิเมชัน
      triggerCartAnimation(product.id)

      if (existing) {
        return prevCart.map(item => item.cartItemId === cartItemId ? { ...item, quantity: item.quantity + 1 } : item)
      }

      const branchProduct = resolveProductForBranch(product, fulfillBranchId)

      return [...prevCart, {
        ...branchProduct,
        cartItemId,
        quantity: 1,
        fulfill_branch_id: fulfillBranchId,
        fulfill_branch_name: fulfillBranchName
      }]
    })

    setNearbyModal({ isOpen: false, product: null, nearbyStocks: [], isLoading: false })

    // 🚀 บังคับเป็นโหมดจัดส่งทันทีเมื่อมีการดึงข้ามสาขา
    if (saleMode === 'TAKE_AWAY') {
      setSaleMode('DELIVERY')
      toast.info('เปลี่ยนเป็นโหมด "ให้ร้านส่งให้" อัตโนมัติ เนื่องจากมีรายการดึงสต็อกข้ามสาขา')
    }
  }

  const updateQuantity = (cartItemId: string, delta: number) => {
    setCart((prevCart) =>
      prevCart.map((item) => {
        if (item.cartItemId === cartItemId) {
          const newQty = item.quantity + delta
          const isExemptStock = Boolean(item.isExternal || item.isFurniture || item.category_id === 'furniture')
          const branchStock = item.stocks?.find(s => s.branch_id === item.fulfill_branch_id)
          const actualQty = branchStock ? Number(branchStock.qty) : 0
          if (newQty > 0) {
            if (!isExemptStock && actualQty > 0 && newQty > actualQty && delta > 0) {
              toast.info(`มีสต็อกพร้อมส่ง ${actualQty} ชิ้น (จำนวนที่เกินจะออกเป็นใบเสนอราคา)`)
            }
            return { ...item, quantity: newQty }
          }
          return null
        }
        return item
      }).filter(Boolean) as CartItem[]
    )
  }

  const removeFromCart = (cartItemId: string) => setCart((prev) => prev.filter((item) => item.cartItemId !== cartItemId))

  // 📦 ฟังก์ชันหยิบทั้งเซ็ตลงตะกร้าในคลิกเดียว (จัดการ Cross-Branch อัตโนมัติ ไม่เด้ง Modal ขัดจังหวะ)
  const addSetToCart = (bundle: PosSetBundle) => {
    if (!bundle.items || bundle.items.length === 0) {
      toast.warning("เซ็ตนี้ไม่มีรายการสินค้า")
      return
    }

    let addedCount = 0
    let hasCrossBranch = false
    const outOfStockNames: string[] = []

    setCart((prevCart) => {
      let nextCart = [...prevCart]

      for (const product of bundle.items) {
        // ข้ามสินค้าที่ราคา <= 0 (ยังไม่ระบุราคา หรือไม่ใช่สินค้าพร้อมขาย)
        if (Number(product.price) <= 0 && Number(product.original_price) <= 0) {
          outOfStockNames.push(product.name || product.sku)
          continue
        }

        const myStock = product.stocks?.find((s: any) => s.branch_id === myBranchId)
        const myQty = myStock ? Number(myStock.qty) : 0

        let targetBranchId = myBranchId
        let targetBranchName = branches.find(b => b.id === myBranchId)?.branch_name || 'สาขาเรา'

        const myCartItemId = `${product.id}-${myBranchId}`
        const inMyCart = nextCart.find(it => it.cartItemId === myCartItemId)?.quantity || 0

        // ถ้าสาขาเราไม่มีของ (0) หรือของในตะกร้าถึงยอดสต็อกสาขาเราแล้ว -> หาสาขาอื่นที่มีสต็อก
        if (myQty <= 0 || inMyCart >= myQty) {
          const otherStocks = (product.stocks || [])
            .filter((s: any) => s.branch_id !== myBranchId && Number(s.qty) > 0)
            .sort((a: any, b: any) => Number(b.qty) - Number(a.qty))

          let foundBranch = false
          for (const os of otherStocks) {
            const osCartItemId = `${product.id}-${os.branch_id}`
            const inOsCart = nextCart.find(it => it.cartItemId === osCartItemId)?.quantity || 0
            if (inOsCart < Number(os.qty)) {
              targetBranchId = os.branch_id
              targetBranchName = branches.find(b => b.id === os.branch_id)?.branch_name || `สาขา #${os.branch_id}`
              hasCrossBranch = true
              foundBranch = true
              break
            }
          }

          if (!foundBranch) {
            // หมดสต็อกทุกสาขาทั่วประเทศ
            outOfStockNames.push(product.name || product.sku)
            continue
          }
        }

        const cartItemId = `${product.id}-${targetBranchId}`
        const existingIdx = nextCart.findIndex(it => it.cartItemId === cartItemId)

        if (existingIdx >= 0) {
          nextCart[existingIdx] = {
            ...nextCart[existingIdx],
            quantity: nextCart[existingIdx].quantity + 1
          }
        } else {
          nextCart.push({
            ...product,
            cartItemId,
            quantity: 1,
            fulfill_branch_id: targetBranchId,
            fulfill_branch_name: targetBranchName
          })
        }
        addedCount++
      }

      return nextCart
    })

    if (hasCrossBranch) {
      setSaleMode('DELIVERY')
    }

    if (addedCount > 0) {
      if (outOfStockNames.length > 0) {
        toast.warning(`หยิบเซ็ต "${bundle.name}" สำเร็จ ${addedCount} ชิ้น (ข้าม ${outOfStockNames.length} ชิ้นที่หมดสต็อกหรือยังไม่ระบุราคา)`)
      } else {
        toast.success(`เพิ่มเซ็ต "${bundle.name}" (${addedCount} ชิ้น) ลงในบิลแล้ว`)
      }
      if (hasCrossBranch) {
        toast.info('มีการดึงสต็อกข้ามสาขา จึงเปลี่ยนเป็นโหมด "ให้ร้านส่งให้" อัตโนมัติ')
      }
    } else {
      toast.error('สินค้าในเซ็ตนี้หมดสต็อกทุกสาขา ไม่สามารถเพิ่มได้ครับ!')
    }
  }

  // ✨ คำนวณเซ็ตโปรโมชั่นที่ครบในตะกร้าอัตโนมัติ (เฉพาะสินค้าพร้อมขายในเซ็ต)
  const completedSetPromotions = useMemo(() => {
    if (cart.length === 0 || sets.length === 0) return []

    const cartQtyMap = new Map<number, number>()
    cart.forEach(item => {
      cartQtyMap.set(item.id, (cartQtyMap.get(item.id) || 0) + item.quantity)
    })

    const results: {
      set: PosSetBundle;
      completedSetsCount: number;
      eligibleTotal: number;
      discountAmount: number;
    }[] = []

    for (const s of sets) {
      if (!s.items || s.items.length === 0) continue

      // ตรวจสอบเฉพาะสินค้าที่มีราคา > 0 (สินค้าพร้อมขายจริง)
      const sellableItems = s.items.filter((it: any) => Number(it.price) > 0)
      if (sellableItems.length === 0) continue

      let possibleSets = Infinity
      let eligibleItemPriceSum = 0

      for (const reqItem of sellableItems) {
        const inCartQty = cartQtyMap.get(reqItem.id) || 0
        possibleSets = Math.min(possibleSets, inCartQty)
        eligibleItemPriceSum += Number(reqItem.price || reqItem.original_price || 0)
      }

      if (possibleSets > 0 && possibleSets !== Infinity) {
        const percent = s.discountPercent || 0
        let discount = 0

        if (percent > 0) {
          discount = Math.round((eligibleItemPriceSum * possibleSets * percent) / 100)
        } else if (s.discountAmount > 0) {
          discount = s.discountAmount * possibleSets
        }

        results.push({
          set: s,
          completedSetsCount: possibleSets,
          eligibleTotal: eligibleItemPriceSum * possibleSets,
          discountAmount: discount
        })
      }
    }

    return results
  }, [cart, sets])

  const totalSetDiscountAmount = useMemo(() => {
    return completedSetPromotions.reduce((sum, sp) => sum + sp.discountAmount, 0)
  }, [completedSetPromotions])

  const totalOriginalPrice = cart.reduce((sum, item) => sum + item.original_price * item.quantity, 0)
  const totalFinalPriceBeforeSpecial = cart.reduce((sum, item) => sum + item.price * item.quantity, 0)
  const promotionDiscountAmount = totalOriginalPrice - totalFinalPriceBeforeSpecial

  // 🏷️ ฐานคำนวณคูปองแบบลด 2 ชั้น (On-top 2-Tier Compound Discount):
  // แยกสินค้าที่ "ห้าม On-top (allow_ontop === false)" ออกเป็นยอด Net Price ที่ไม่ถูกนำไปลดเพิ่ม
  const nonOntopSubtotal = useMemo(() => {
    return cart.reduce((sum, item) => (item.allow_ontop === false ? sum + item.price * item.quantity : sum), 0)
  }, [cart])

  const eligibleForCouponSubtotal = useMemo(() => {
    const ontopItemsTotal = cart.reduce((sum, item) => (item.allow_ontop !== false ? sum + item.price * item.quantity : sum), 0)
    return Math.max(0, ontopItemsTotal - totalSetDiscountAmount)
  }, [cart, totalSetDiscountAmount])

  // 🎟️ ฟังก์ชันตรวจสอบและใช้โค้ดคูปอง (รองรับทั้งการพิมพ์และสแกนผ่านกล้อง)
  const handleApplyCoupon = async (codeOverride?: string) => {
    setCouponErrorMsg(null)
    const codeToValidate = (typeof codeOverride === 'string' ? codeOverride : couponInput).trim()
    if (!codeToValidate) {
      setCouponErrorMsg("กรุณากรอกหรือสแกนรหัสคูปอง")
      toast.warning("กรุณากรอกหรือสแกนรหัสคูปอง")
      return
    }

    if (cart.length === 0) {
      setCouponErrorMsg("ยังไม่มีสินค้าในบิล กรุณาเลือกสินค้าก่อนใช้คูปอง")
      toast.warning("ยังไม่มีสินค้าในบิล")
      return
    }

    const currentSubtotal = eligibleForCouponSubtotal
    if (currentSubtotal <= 0) {
      setCouponErrorMsg(nonOntopSubtotal > 0 ? "สินค้าในบิลเป็นราคาเน็ต (ห้ามลด On-top เพิ่ม)" : "ยังไม่มียอดสินค้าในบิล กรุณาเลือกสินค้าก่อนใช้คูปอง")
      toast.warning(nonOntopSubtotal > 0 ? "สินค้าในบิลเป็นราคาเน็ต (ห้ามลด On-top เพิ่ม)" : "ยังไม่มียอดสินค้าในบิล")
      return
    }

    setIsValidatingCoupon(true)
    const res = await validatePosCoupon(codeToValidate, currentSubtotal, eligibleForCouponSubtotal)
    setIsValidatingCoupon(false)

    if (res.success && res.coupon) {
      setAppliedCoupon(res.coupon)
      setCouponInput('')
      setCouponErrorMsg(null)
      const topUpTag = res.coupon.isTopUp ? ' [Top-up ลดเพิ่ม]' : ''
      const attrInfo = res.coupon.attribution?.partnerCompany
        ? ` (${res.coupon.attribution.partnerCompany} • เซลล์: ${res.coupon.attribution.leadSales || '-'})`
        : ''
      toast.success(`ใช้คูปอง [${res.coupon.code}] สำเร็จ${topUpTag} ลดทันที ฿${res.coupon.discountAmount.toLocaleString()}${attrInfo}`)
    } else {
      const errMsg = res.error || "รหัสคูปองไม่ถูกต้อง"
      setCouponErrorMsg(errMsg)
      toast.error(errMsg)
    }
  }

  const handleRemoveCoupon = () => {
    setAppliedCoupon(null)
    setCouponErrorMsg(null)
    toast.info("ยกเลิกการใช้คูปองแล้ว")
  }

  // อัปเดตมูลค่าคูปองอัตโนมัติหากสินค้าในตะกร้าเปลี่ยน (คิดเฉพาะสินค้าที่ไม่ลดรายชิ้น หรือคิดทั้งบิลกรณีเป็น Top-up)
  useEffect(() => {
    if (appliedCoupon) {
      const isTopUp = Boolean(appliedCoupon.isTopUp || (appliedCoupon.attribution as any)?.isTopUp)
      
      // ยกเลิกคูปองอัตโนมัติหากไม่มียอดสินค้าที่ร่วมลด On-top ได้เหลืออยู่
      if (eligibleForCouponSubtotal <= 0) {
        setAppliedCoupon(null)
        toast.warning("ยกเลิกคูปองอัตโนมัติ เนื่องจากสินค้าในบิลไม่สามารถลด On-top เพิ่มได้")
        return
      }

      const calcBase = eligibleForCouponSubtotal

      if (calcBase <= 0) {
        setAppliedCoupon(null)
        return
      }

      // 🏷️ กฎเหล็ก: คำนวณขั้นบันไดและสิทธิ์คูปองจากยอดสินค้าที่ร่วมรายการ
      const tierCheckSubtotal = calcBase
      const isTiered = Boolean(appliedCoupon.isTiered || (appliedCoupon.attribution as any)?.isTiered)
      const rawTiers = appliedCoupon.tiers || (appliedCoupon.attribution as any)?.tiers

      // กรณีเป็นคูปองขั้นบันได (Tiered Step Discount)
      if (isTiered && Array.isArray(rawTiers) && rawTiers.length > 0) {
        const sortedTiers = [...rawTiers].sort((a, b) => Number(b.min_spend) - Number(a.min_spend))
        const lowestMinSpend = Number(sortedTiers[sortedTiers.length - 1].min_spend || 0)

        // ถ้ายอดสินค้าที่ร่วมรายการยังไม่ถึงขั้นต่ำสุด
        if (tierCheckSubtotal < lowestMinSpend) {
          setAppliedCoupon(prev => {
            if (!prev || prev.discountAmount === 0) return prev
            return { ...prev, discountAmount: 0 }
          })
          return
        }

        const matchedTier = sortedTiers.find(t => tierCheckSubtotal >= Number(t.min_spend)) || sortedTiers[sortedTiers.length - 1]
        const tierType = matchedTier.discount_type || 'percentage'
        const tierValue = Number(matchedTier.discount_value)

        let newDiscount = 0
        if (tierType === 'percentage') {
          newDiscount = Math.round((calcBase * tierValue) / 100)
          if (appliedCoupon.maxDiscountAmount && newDiscount > appliedCoupon.maxDiscountAmount) {
            newDiscount = appliedCoupon.maxDiscountAmount
          }
        } else {
          newDiscount = Math.min(calcBase, tierValue)
        }

        setAppliedCoupon(prev => {
          if (!prev) return null
          if (prev.discountAmount === newDiscount && prev.discountValue === tierValue && prev.discountType === tierType) {
            return prev
          }
          return {
            ...prev,
            discountType: tierType,
            discountValue: tierValue,
            discountAmount: newDiscount,
          }
        })
      } else {
        // กรณีเป็นคูปองปกติ (Flat Discount)
        const minSpend = appliedCoupon.minSpend || 0
        if (minSpend > 0 && tierCheckSubtotal < minSpend) {
          setAppliedCoupon(prev => {
            if (!prev || prev.discountAmount === 0) return prev
            return { ...prev, discountAmount: 0 }
          })
          return
        }

        if (appliedCoupon.discountType === 'percentage') {
          let newDiscount = Math.round((calcBase * appliedCoupon.discountValue) / 100)
          if (appliedCoupon.maxDiscountAmount && newDiscount > appliedCoupon.maxDiscountAmount) {
            newDiscount = appliedCoupon.maxDiscountAmount
          }
          setAppliedCoupon(prev => {
            if (!prev || prev.discountAmount === newDiscount) return prev
            return { ...prev, discountAmount: newDiscount }
          })
        } else {
          const newDiscount = Math.min(calcBase, appliedCoupon.discountValue)
          setAppliedCoupon(prev => {
            if (!prev || prev.discountAmount === newDiscount) return prev
            return { ...prev, discountAmount: newDiscount }
          })
        }
      }
    }
  }, [eligibleForCouponSubtotal, totalFinalPriceBeforeSpecial, totalSetDiscountAmount, appliedCoupon])

  const couponDiscountAmount = appliedCoupon ? appliedCoupon.discountAmount : 0

  // หักโปรโมชั่นเซ็ต, สินค้าที่ห้าม On-top และคูปอง ก่อนคำนวณส่วนลดพิเศษท้ายบิล
  const priceAfterPromos = Math.max(0, eligibleForCouponSubtotal - couponDiscountAmount)

  // 🏷️ คำนวณเพดานส่วนลดพิเศษท้ายบิลตามขั้นบันไดยอดซื้อ (Special Discount Tiers)
  const maxAllowedSpecialPercent = useMemo(() => {
    return getMaxSpecialDiscountPercent(priceAfterPromos)
  }, [priceAfterPromos])

  const maxAllowedSpecialBaht = useMemo(() => {
    return getMaxSpecialDiscountBaht(priceAfterPromos)
  }, [priceAfterPromos])

  const nextSpecialTierInfo = useMemo(() => {
    return getNextSpecialDiscountTier(priceAfterPromos)
  }, [priceAfterPromos])

  // ป้องกันค้างส่วนลดเดิมที่เกินสิทธิ์เมื่อมีการลดจำนวนสินค้าในตะกร้า
  useEffect(() => {
    if (cart.length === 0) return

    const currentP = Number(specialDiscountPercent || 0)
    if (currentP > maxAllowedSpecialPercent) {
      setSpecialDiscountPercent(maxAllowedSpecialPercent.toString())
    }

    const currentB = Number(specialDiscountBaht || 0)
    if (currentB > maxAllowedSpecialBaht && maxAllowedSpecialBaht > 0) {
      setSpecialDiscountBaht(maxAllowedSpecialBaht.toString())
    }
  }, [maxAllowedSpecialPercent, maxAllowedSpecialBaht, cart.length, specialDiscountPercent, specialDiscountBaht])

  const handleSpecialPercentChange = (val: string) => {
    if (val === '') {
      setSpecialDiscountPercent('')
      return
    }
    const num = Number(val)
    if (isNaN(num) || num < 0) return
    if (num > maxAllowedSpecialPercent) {
      toast.warning(
        ENABLE_SPECIAL_DISCOUNT_TIER_LOCK
          ? `ยอดซื้อ ฿${priceAfterPromos.toLocaleString()} ได้รับสิทธิ์ลดพิเศษสูงสุด ${maxAllowedSpecialPercent}% ครับ`
          : `ส่วนลดเปอร์เซ็นต์ต้องไม่เกิน ${maxAllowedSpecialPercent}% ครับ`
      )
      setSpecialDiscountPercent(maxAllowedSpecialPercent.toString())
    } else {
      const cleanVal = val.length > 1 && val.startsWith('0') && !val.includes('.') ? val.replace(/^0+/, '') : val
      setSpecialDiscountPercent(cleanVal || '0')
    }
  }

  const handleSpecialBahtChange = (val: string) => {
    if (val === '') {
      setSpecialDiscountBaht('')
      return
    }
    const num = Number(val)
    if (isNaN(num) || num < 0) return
    if (num > maxAllowedSpecialBaht) {
      toast.warning(
        ENABLE_SPECIAL_DISCOUNT_TIER_LOCK
          ? `ยอดซื้อ ฿${priceAfterPromos.toLocaleString()} ลดพิเศษได้สูงสุด ฿${maxAllowedSpecialBaht.toLocaleString()} (${maxAllowedSpecialPercent}%) ครับ`
          : `ส่วนลดต้องไม่เกินยอดซื้อ ฿${maxAllowedSpecialBaht.toLocaleString()} ครับ`
      )
      setSpecialDiscountBaht(maxAllowedSpecialBaht.toString())
    } else {
      const cleanVal = val.length > 1 && val.startsWith('0') && !val.includes('.') ? val.replace(/^0+/, '') : val
      setSpecialDiscountBaht(cleanVal || '0')
    }
  }

  const discountBaht = Number(specialDiscountBaht || 0)
  const discountPercent = Number(specialDiscountPercent || 0)
  const afterBaht = Math.max(0, priceAfterPromos - discountBaht)
  const discountPercentAmount = afterBaht * (discountPercent / 100)
  const totalSpecialDiscountAmount = discountBaht + discountPercentAmount

  const totalFinalPrice = Math.max(0, Math.round(nonOntopSubtotal + (afterBaht - discountPercentAmount)))
  const totalDiscountAmount = promotionDiscountAmount + totalSetDiscountAmount + couponDiscountAmount + totalSpecialDiscountAmount
  const isOrderOver20k = totalFinalPrice >= 20000
  const isShippingWaived = isOrderOver20k && waiveShippingFee
  const deliveryFee = Number(shippingCost) || 0
  const deliveryFeeCharged = isShippingWaived ? 0 : deliveryFee

  // 🪵 ตรวจสอบว่าในตะกร้ามีแผ่นไม้ ZENSLABS หรือไม่
  const hasSlabInCart = cart.some(item => 
    item.isSlab || 
    item.category_id === 'SLABS' || 
    (typeof item.sku === 'string' && (item.sku.startsWith('ZLB-') || item.sku.startsWith('LEG-') || item.sku.startsWith('WOOD-')))
  )

  // 📜 ค่าใบกำกับไม้ (Wood Permit Fee) 5,000.00 บาทสำหรับสินค้าแผ่นไม้สแลป (สามารถติ๊กเลือกเองได้ว่าจะเอาหรือไม่เอา)
  const woodPermitFee = (hasSlabInCart && includeWoodPermitFee) ? 5000 : 0
  const grandTotal = totalFinalPrice + deliveryFeeCharged + woodPermitFee

  // 💰 ยอดมัดจำแผ่นไม้ ZENSLABS (ขั้นต่ำ 50% สูงสุด 100% — เลือกได้ทั้ง % และระบุยอดบาท)
  const minDeposit50Baht = Math.round(grandTotal * 0.5 * 100) / 100
  const rawDepPercent = Number(slabDepositPercent)
  const effectiveDepositPercent = !isNaN(rawDepPercent)
    ? Math.min(100, Math.max(0, rawDepPercent))
    : 50
  const hasCustomDepositBaht = slabDepositCustomBaht.trim() !== '' && !isNaN(Number(slabDepositCustomBaht))
  const rawCustomDepositBaht = hasCustomDepositBaht ? Number(slabDepositCustomBaht) : 0
  const isDepositActive = hasSlabInCart || enableDeposit
  const isDepositUnderMinimum = isDepositActive && (
    (hasCustomDepositBaht && rawCustomDepositBaht < minDeposit50Baht) ||
    (!hasCustomDepositBaht && !isNaN(rawDepPercent) && rawDepPercent < 50)
  )
  const slabDepositAmount = hasCustomDepositBaht
    ? Math.min(grandTotal, Math.max(0, Math.round(rawCustomDepositBaht * 100) / 100))
    : Math.round(grandTotal * (effectiveDepositPercent / 100) * 100) / 100
  const slabDisplayPercent = grandTotal > 0
    ? Math.round((slabDepositAmount / grandTotal) * 10000) / 100
    : effectiveDepositPercent
  const deposit50Percent = slabDepositAmount
  const remaining50Percent = Math.max(0, Math.round((grandTotal - slabDepositAmount) * 100) / 100)

  const handlePreCheckout = () => {
    if (cart.length === 0) return

    // 🏷️ กฎเหล็ก: บล็อกการสร้างใบเสนอราคาหากมีสินค้าที่ราคาเป็น 0 ฿
    const zeroPriceItem = cart.find(item => !item.price || Number(item.price) <= 0)
    if (zeroPriceItem) {
      toast.error(`ไม่สามารถสร้างใบเสนอราคาได้: สินค้า "${zeroPriceItem.name}" มีราคาเป็น 0 ฿ กรุณาตั้งราคาก่อนครับ`)
      openSetPriceModal(zeroPriceItem, zeroPriceItem.cartItemId, zeroPriceItem.fulfill_branch_id, zeroPriceItem.quantity)
      return
    }

    if (grandTotal <= 0) {
      toast.error("ไม่สามารถสร้างใบเสนอราคาได้: ยอดสุทธิของใบเสนอราคาต้องมากกว่า 0 บาทครับ")
      return
    }

    if (isDepositActive && slabDepositAmount > grandTotal) {
      toast.error("ยอดมัดจำต้องไม่เกินยอดรวมทั้งสิ้นครับ")
      return
    }

    // 🛡️ ตรวจสอบเพดานส่วนลดพิเศษท้ายบิลตามขั้นบันไดยอดซื้อ
    if (discountPercent > maxAllowedSpecialPercent) {
      toast.error(`ส่วนลดพิเศษ (${discountPercent}%) เกินสิทธิ์ขั้นบันไดสูงสุด ${maxAllowedSpecialPercent}% สำหรับยอดซื้อนี้ครับ`)
      setIsDiscountModalOpen(true)
      return
    }
    if (discountBaht > maxAllowedSpecialBaht && maxAllowedSpecialBaht > 0) {
      toast.error(`ส่วนลดพิเศษ (฿${discountBaht.toLocaleString()}) เกินสิทธิ์ขั้นบันไดสูงสุด ฿${maxAllowedSpecialBaht.toLocaleString()} สำหรับยอดซื้อนี้ครับ`)
      setIsDiscountModalOpen(true)
      return
    }

    let finalName = shippingName.trim()
    let finalPhone = shippingPhone.trim()
    let finalAddressText = shippingAddress.trim()

    if (customerType === 'CORPORATE') {
      const finalCompanyName = companyNameTh.trim() || companyNameEn.trim()
      if (!finalCompanyName) {
        toast.warning("รบกวนระบุชื่อบริษัทหรือนิติบุคคลครับ")
        setIsCustomerFormOpen(true)
        return
      }
      if (!companyAddress.trim()) {
        toast.warning("รบกวนระบุที่อยู่บริษัทสำหรับออกเอกสารครับ")
        setIsCustomerFormOpen(true)
        return
      }
      if (!finalPhone) {
        toast.warning("รบกวนระบุเบอร์โทรศัพท์ติดต่อครับ")
        setIsCustomerFormOpen(true)
        return
      }
      if (taxId.trim() !== '' && taxId.trim().length !== 13) {
        toast.error("เลขประจำตัวผู้เสียภาษี หากระบุ ต้องมี 13 หลักถ้วนครับ")
        setIsCustomerFormOpen(true)
        return
      }
      if (branchType === 'BRANCH' && !branchCode.trim()) {
        toast.warning("กรุณาระบุรหัสสาขาของบริษัท (เช่น 00001) ครับ")
        setIsCustomerFormOpen(true)
        return
      }
      if (!finalName) {
        finalName = finalCompanyName
      }
      if (sameAsCompanyAddress || !finalAddressText) {
        finalAddressText = companyAddress.trim()
      }
    } else {
      if (!finalName || !finalPhone || !finalAddressText) {
        toast.warning("รบกวนกรอก ชื่อ เบอร์โทร และที่อยู่ลูกค้า ให้ครบถ้วนครับ")
        setIsCustomerFormOpen(true)
        return
      }
      if (companyNameTh.trim() !== '' || companyNameEn.trim() !== '') {
        if (companyAddress.trim() === '') {
          toast.error("หากต้องการออกใบกำกับภาษี กรุณากรอกที่อยู่บริษัทให้ครบถ้วนครับ")
          setIsCustomerFormOpen(true)
          return
        }
      }
      if (taxId.trim() !== '' && taxId.trim().length !== 13) {
        toast.error("เลขประจำตัวผู้เสียภาษี หากระบุ ต้องมี 13 หลักถ้วนครับ")
        setIsCustomerFormOpen(true)
        return
      }
    }

    if (!editOrderId && !customOrderCode) {
      setCustomOrderCode(`INV${Date.now()}`)
    }
    setIsConfirmCheckoutOpen(true)
  }

  const handleCheckout = async () => {
    if (cart.length === 0) return

    // 🏷️ กฎเหล็ก: ตรวจสอบซ้ำตอนกดยืนยันชำระ/ออกบิล
    const zeroPriceItem = cart.find(item => !item.price || Number(item.price) <= 0)
    if (zeroPriceItem) {
      toast.error(`ไม่สามารถสร้างใบเสนอราคาได้: สินค้า "${zeroPriceItem.name}" มีราคาเป็น 0 ฿ กรุณาตั้งราคาก่อนครับ`)
      openSetPriceModal(zeroPriceItem, zeroPriceItem.cartItemId, zeroPriceItem.fulfill_branch_id, zeroPriceItem.quantity)
      return
    }

    if (grandTotal <= 0) {
      toast.error("ไม่สามารถสร้างใบเสนอราคาได้: ยอดสุทธิของใบเสนอราคาต้องมากกว่า 0 บาทครับ")
      return
    }

    const finalName = shippingName.trim()
    const finalPhone = shippingPhone.trim()
    const finalAddressText = shippingAddress.trim()

    setIsConfirmCheckoutOpen(false)

    setSubmitting(true)
    try {
      const checkoutBranchId = myBranchId

      const finalAddress = saleMode === 'TAKE_AWAY'
        ? `[รับหน้าร้าน] ${finalAddressText}`
        : finalAddressText;

      const vatAmount = grandTotal - (grandTotal / 1.07);

      const payload: any = {
        orderId: editOrderId,
        orderCode: editOrderCode,
        customOrderCode: customOrderCode.trim() || undefined,
        branchId: checkoutBranchId,
        subtotal: totalOriginalPrice,
        discountAmount: totalDiscountAmount,
        totalAmount: grandTotal,
        shippingCost: deliveryFee,
        shippingWaived: isShippingWaived,
        specialDiscountPercent: Number(specialDiscountPercent || 0),
        specialDiscountBaht: Number(specialDiscountBaht || 0),
        couponId: appliedCoupon?.id || null,
        couponCode: appliedCoupon?.code || null,
        couponDiscountAmount: couponDiscountAmount,
        couponAttribution: appliedCoupon?.attribution || null,
        setDiscountAmount: totalSetDiscountAmount,
        appliedSetPromos: completedSetPromotions.map(sp => ({
          setId: sp.set.id,
          setName: sp.set.name,
          completedCount: sp.completedSetsCount,
          discountAmount: sp.discountAmount,
          promoTitle: sp.set.promoTitle
        })),
        saleMode,
        shippingName: finalName,
        shippingPhone: finalPhone,
        shippingAddress: finalAddress,
        latitude: latitude,
        longitude: longitude,
        companyNameTh: companyNameTh.trim() || null,
        companyNameEn: companyNameEn.trim() || null,
        companyAddress: companyAddress.trim() || null,
        taxId: taxId.trim() || null,
        customerType: customerType,
        branchType: customerType === 'CORPORATE' ? branchType : undefined,
        branchCode: (customerType === 'CORPORATE' && branchType === 'BRANCH') ? branchCode.trim() : undefined,
        isSlabOrder: hasSlabInCart,
        isDepositOrder: isDepositActive,
        woodPermitFee: woodPermitFee,
        depositPercent: isDepositActive ? slabDisplayPercent : undefined,
        depositAmount: isDepositActive ? slabDepositAmount : undefined,
        items: cart.map(item => ({
          productId: item.id,
          qty: item.quantity,
          priceAtSale: item.price,
          originalPrice: item.original_price,
          fulfillBranchId: item.fulfill_branch_id,
          discountId: item.discount_id || null,
          discountName: item.discount_name || null,
          discountAmountPerPiece: item.original_price - item.price,
          isExternal: Boolean(item.isExternal),
          isFurniture: Boolean(item.isFurniture || item.category_id === 'furniture' || item.sku?.startsWith('EMBER-')),
          isSlab: Boolean(item.isSlab || item.category_id === 'SLABS' || item.sku?.startsWith('ZLB-') || item.sku?.startsWith('LEG-') || item.sku?.startsWith('WOOD-')),
          category_id: item.category_id || (item.isSlab ? 'SLABS' : item.isFurniture ? 'furniture' : 'prop')
        }))
      }

      const result = await processCheckout(payload)
      if (result.success) {
        const isSaleRole = window.location.pathname.startsWith('/sale')
        const printUrl = isSaleRole
          ? `/sale/print/dispatch/${result.orderCode}?embed=true`
          : `/manager/print/dispatch/${result.orderCode}?embed=true`

        let depositCutDone = false
        if (isDepositActive && depositPaidNow && result.orderId && result.orderCode) {
          const cutRes = await approveAndCutStock(result.orderId, result.orderCode, [])
          if (cutRes.success) {
            depositCutDone = true
            toast.success(`รับมัดจำ & ตัดสต็อกสำเร็จ! รหัสบิล: ${result.orderCode}`)
          } else {
            toast.warning(`สร้างบิล ${result.orderCode} แล้ว แต่ยังไม่ได้ตัดสต็อก: ${cutRes.error || 'กรุณาตรวจสอบในหน้าจัดส่ง'}`)
          }
        } else {
          toast.success(`ออกใบขายสำเร็จ! รหัสบิล: ${result.orderCode}`)
        }
        
        // เด้ง Modal พิมพ์บิลแทนการเปิดแท็บใหม่ + แนบสลิปได้ทันที (ไม่บังคับ)
        setSuccessPrintUrl(printUrl)
        if (result.orderId && result.orderCode) {
          setSuccessOrderInfo({
            orderId: result.orderId,
            orderCode: result.orderCode,
            isDeposit: isDepositActive,
            depositAmount: slabDepositAmount,
            remainingBalance: remaining50Percent,
            depositCutDone,
          })
        } else {
          setSuccessOrderInfo(null)
        }
        setCart([])
        setAppliedCoupon(null)
        setCouponInput('')
        setIsConfirmingClear(false)
        setShippingName('')
        setShippingPhone('')
        setShippingAddress('')
        setShippingCost('')
        setCompanyNameTh('')
        setCompanyNameEn('')
        setCompanyAddress('')
        setTaxId('')
        setSpecialDiscountPercent('0')
        setSpecialDiscountBaht('0')
        setSlabDepositPercent('50')
        setSlabDepositCustomBaht('')
        setEnableDeposit(false)
        setDepositPaidNow(false)
        setIncludeWoodPermitFee(true)
        setCustomerType('INDIVIDUAL')
        setBranchType('HEAD_OFFICE')
        setBranchCode('')
        setSameAsCompanyAddress(true)
        setCustomOrderCode('')
        setLatitude(null)
        setLongitude(null)
        setSaleMode('TAKE_AWAY')
        setIsCustomerFormOpen(false) // หดฟอร์มกลับ
        setIsMobileCartOpen(false) // ปิดตะกร้ามุมมองมือถือ
        
        setEditOrderId(null)
        setEditOrderCode(null)
        setCustomOrderCode('')
        if (typeof window !== 'undefined') {
          const url = new URL(window.location.href)
          url.searchParams.delete('edit')
          window.history.replaceState({}, '', url.toString())
        }
        loadData()
      } else {
        toast.error(`เกิดข้อผิดพลาด: ${result.error}`)
        if (result.outOfStockProductIds && result.outOfStockProductIds.length > 0) {
          const outOfStockIds = result.outOfStockProductIds
          loadData() // Re-fetch products to reflect actual stock
          setCart(prev => prev.map(item => ({
            ...item,
            isOutOfStockError: outOfStockIds.includes(item.id.toString())
          })))
        }
      }
    } finally {
      setSubmitting(false)
    }
  }

  // ⚡ ผลิตภัณฑ์ได้รับการกรองและจัดเรียงมาจาก Server Action แล้ว (Pagination & Server-side Filter)
  const filteredProducts = products

  if (loadingDb) return <div className="min-h-screen flex items-center justify-center font-bold text-slate-500 bg-[#F4F7F9]">กำลังโหลดข้อมูลคลังสินค้า...</div>

  return (
    <div className="min-h-screen bg-[#F4F7F9] p-0 md:p-6 mt-[-80px] md:mt-0 font-sans relative select-none">

      {/* 🧭 ลิ้นชักเมนูด้านซ้าย */}
      <div className={`fixed inset-y-0 left-0 z-50 w-64 bg-white shadow-2xl flex flex-col overflow-hidden transition-transform duration-300 ease-in-out ${isSidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="p-5 pb-2 flex items-center justify-between border-b border-slate-100">
          <span className="text-xs font-bold text-slate-400 uppercase tracking-widest">Categories</span>
          <button onClick={() => setIsSidebarOpen(false)} className="text-slate-400 hover:text-slate-700 text-sm flex items-center gap-1">
            <X className="w-4 h-4" /> ปิดเมนู
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-3 py-4">
          <button
            onClick={() => { setSelectedCategory('ALL'); setIsSidebarOpen(false); }}
            className={`w-full text-left px-4 py-3 rounded-2xl font-bold text-sm transition-all mb-2 ${selectedCategory === 'ALL' ? 'bg-[#1E293B] text-white' : 'text-slate-600 hover:bg-slate-50'}`}
          >
            ALL
          </button>
          {sets.length > 0 && (
            <button
              onClick={() => { setSelectedCategory('SETS'); setIsSidebarOpen(false); }}
              className={`w-full text-left px-4 py-3 rounded-2xl font-bold text-sm transition-all mb-2 flex items-center justify-between ${
                selectedCategory === 'SETS'
                  ? 'bg-[#1E293B] text-white shadow-xs'
                  : 'bg-slate-50 text-slate-700 hover:bg-slate-100 border border-slate-200'
              }`}
            >
              <span className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-slate-400" />
                สินค้าจัดเซ็ต (Sets)
              </span>
              <span className={`text-[10px] px-2 py-0.5 rounded-full font-black ${selectedCategory === 'SETS' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'}`}>
                {sets.length}
              </span>
            </button>
          )}
          {nestedCategories.map((menu) => {
            if (!menu.hasChildren) {
              return (
                <button
                  key={menu.parent}
                  onClick={() => { setSelectedCategory(menu.parent); setIsSidebarOpen(false); }}
                  className={`w-full text-left px-4 py-3 rounded-2xl font-bold text-sm transition-all uppercase mb-1 ${selectedCategory === menu.parent ? 'bg-[#1E293B] text-white' : 'text-slate-600 hover:bg-slate-50'}`}
                >
                  {menu.parent}
                </button>
              )
            }
            const isGroupOpen = openGroups[menu.parent]
            return (
              <div key={menu.parent} className="flex flex-col mb-1">
                <div
                  onClick={() => toggleGroup(menu.parent)}
                  className="w-full flex justify-between items-center px-4 py-3 text-slate-500 font-bold text-xs uppercase tracking-widest cursor-pointer hover:bg-slate-50 rounded-2xl"
                >
                  <span>{menu.parent}</span>
                  <span className="text-xs text-slate-400">{isGroupOpen ? '−' : '＋'}</span>
                </div>
                {isGroupOpen && (
                  <div className="pl-4 ml-2 border-l-2 border-slate-100 flex flex-col mt-1 mb-2">
                    {menu.children.map((child) => (
                      <button
                        key={child.fullText}
                        onClick={() => { setSelectedCategory(child.fullText); setIsSidebarOpen(false); }}
                        className={`w-full text-left px-4 py-2 text-xs font-bold uppercase transition-all relative ${selectedCategory === child.fullText ? 'text-slate-900' : 'text-slate-500 hover:text-slate-800'}`}
                      >
                        {selectedCategory === child.fullText && (
                          <span className="absolute left-[-5px] top-1/2 -translate-y-1/2 w-1.5 h-1.5 bg-slate-900 rounded-full"></span>
                        )}
                        {child.subText}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {isSidebarOpen && <div onClick={() => setIsSidebarOpen(false)} className="fixed inset-0 z-40 bg-black/10 backdrop-blur-xs transition-opacity" />}

      {/* ลิ้นชักฟิลเตอร์หน้าบ้าน (Storefront Filter Drawer) สไตล์หน้าร้าน */}
      <StorefrontFilterDrawer
        open={isStorefrontDrawerOpen}
        initialPanel={storefrontDrawerPanel}
        activeCategory={storefrontCategory}
        selectedColors={selectedColors}
        selectedMaterials={selectedMaterials}
        selectedBrands={selectedBrands}
        dimensionFilter={dimensionFilter}
        colorOptions={storefrontColorOptions}
        materialOptions={storefrontMaterialOptions}
        brandOptions={storefrontBrandOptions}
        onClose={() => setIsStorefrontDrawerOpen(false)}
        onCategoryChange={(cat) => setStorefrontCategory(cat)}
        onColorsChange={(colors) => setSelectedColors(colors)}
        onMaterialsChange={(mats) => setSelectedMaterials(mats)}
        onBrandsChange={(b) => setSelectedBrands(b)}
        onDimensionFilterChange={(dims) => setDimensionFilter(dims)}
        onResetAll={() => {
          setStorefrontCategory('All')
          setSelectedColors([])
          setSelectedMaterials([])
          setSelectedBrands([])
          setDimensionFilter(EMPTY_DIMENSION_FILTER)
        }}
      />

      {/* โครงสร้างเนื้อหาหลัก */}
      <div className="max-w-[1600px] w-full mx-auto flex flex-col xl:flex-row gap-4 xl:gap-6 items-start min-w-0">

        <div className="flex-1 min-w-0 w-full flex flex-col gap-3 sm:gap-4">
          <div className="bg-white p-3 sm:p-4 rounded-2xl sm:rounded-3xl shadow-xs border border-slate-100 flex flex-col gap-2.5 w-full sticky top-0 md:top-3 z-20">
            {/* Row 0: แถบเลือกแคตตาล็อกหลัก (PROPS vs FURNITURE vs ZENSLABS) + ปุ่มตะกร้าด่วนสำหรับ iPad/Tablet */}
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
              <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => handleSwitchCatalog('PROP')}
                  className={`px-3 sm:px-4 py-2 rounded-xl sm:rounded-2xl text-xs font-bold transition-all flex items-center gap-1.5 sm:gap-2 cursor-pointer shrink-0 ${
                    catalogType === 'PROP'
                      ? 'bg-[#1E293B] text-white shadow-xs'
                      : 'bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200/80'
                  }`}
                >
                  <Package className="w-3.5 h-3.5" />
                  <span>พรอพ (PROPS)</span>
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                    catalogType === 'PROP' ? 'bg-white/15 text-white' : 'bg-slate-200/80 text-slate-600'
                  }`}>
                    {totalCount.toLocaleString()}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleSwitchCatalog('FURNITURE')}
                  className={`px-3 sm:px-4 py-2 rounded-xl sm:rounded-2xl text-xs font-bold transition-all flex items-center gap-1.5 sm:gap-2 cursor-pointer shrink-0 ${
                    catalogType === 'FURNITURE'
                      ? 'bg-[#1E293B] text-white shadow-xs'
                      : 'bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200/80'
                  }`}
                >
                  <Armchair className="w-3.5 h-3.5" />
                  <span>เฟอร์นิเจอร์ (EMBER & ASH)</span>
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                    catalogType === 'FURNITURE' ? 'bg-white/15 text-white' : 'bg-slate-200/80 text-slate-600'
                  }`}>
                    {furnitureCatalogCount > 0 ? furnitureCatalogCount.toLocaleString() : '833'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleSwitchCatalog('SLAB')}
                  className={`px-3 sm:px-4 py-2 rounded-xl sm:rounded-2xl text-xs font-bold transition-all flex items-center gap-1.5 sm:gap-2 cursor-pointer shrink-0 ${
                    catalogType === 'SLAB'
                      ? 'bg-[#1E293B] text-white shadow-xs'
                      : 'bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200/80'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>แผ่นไม้ / สแลป (ZENSLABS)</span>
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                    catalogType === 'SLAB' ? 'bg-white/15 text-white' : 'bg-slate-200/80 text-slate-600'
                  }`}>
                    {slabsCatalogCount > 0 ? slabsCatalogCount.toLocaleString() : '1,032'}
                  </span>
                </button>

                {loadingCatalog && (
                  <div className="flex items-center gap-1.5 text-xs text-slate-600 bg-slate-100 px-3 py-1.5 rounded-full border border-slate-200 font-bold shrink-0">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-500" />
                    <span className="hidden sm:inline">กำลังดึงแคตตาล็อก...</span>
                  </div>
                )}
              </div>

              {/* ปุ่มเปิดตะกร้าด่วนบนแถบหัวเว็บสำหรับ iPad / Tablet (< xl) */}
              <button
                type="button"
                onClick={() => setIsMobileCartOpen(true)}
                className="xl:hidden flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#1E293B] hover:bg-slate-800 text-white text-xs font-bold shadow-xs shrink-0 cursor-pointer active:scale-95 transition-all"
              >
                <Receipt className="w-3.5 h-3.5 text-slate-300" />
                <span className="hidden sm:inline">สรุปบิล</span>
                <span className="bg-white/20 text-white px-1.5 py-0.5 rounded-full text-[10px] font-black">
                  {cart.length}
                </span>
                {cart.length > 0 && (
                  <span className="hidden md:inline font-mono text-[11px] text-slate-200 border-l border-white/20 pl-2">
                    ฿{grandTotal.toLocaleString()}
                  </span>
                )}
              </button>
            </div>

            {/* Row 1: เครื่องมือหลัก, ปุ่มหมวดหมู่, สินค้านอก, ค้นหา, รีเฟรช — จัดเรียงบรรทัดเดียวบน iPad และ Desktop */}
            <div className="flex flex-wrap md:flex-nowrap gap-2 items-center justify-between w-full">
              <div className="flex items-center gap-2 shrink-0">
                {/* ปุ่ม Hamburger สำหรับมือถือ */}
                <button
                  type="button"
                  onClick={() => {
                    window.dispatchEvent(new Event("open-mobile-menu"));
                  }}
                  className="flex md:hidden p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-full transition-all cursor-pointer shadow-xs shrink-0"
                  title="เปิดเมนูหลัก"
                >
                  <Menu className="w-4 h-4" />
                </button>

                {/* ปุ่มหมวดหมู่ */}
                <button
                  onClick={() => setIsSidebarOpen(true)}
                  className="bg-slate-100 text-slate-700 font-bold text-xs px-3.5 py-2 rounded-full hover:bg-slate-200 transition-all flex items-center justify-center gap-1.5 shadow-2xs max-w-[180px] sm:max-w-[220px] truncate cursor-pointer shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                  <span className="truncate">
                    {catalogType === 'SLAB'
                      ? `เนื้อไม้ (${selectedWoodMaterial === 'ALL' ? 'ทั้งหมด' : selectedWoodMaterial})`
                      : catalogType === 'FURNITURE'
                        ? `หมวด (${selectedCategory === 'ALL' ? 'ทั้งหมด' : selectedCategory})`
                        : `หมวดหมู่ ${selectedCategory !== 'ALL' ? `(${selectedCategory.split(' ').pop()})` : ''}`}
                  </span>
                </button>

                {/* ปุ่มเพิ่มสินค้านอก & เฟอร์นิเจอร์ */}
                <button
                  type="button"
                  onClick={() => setIsExternalModalOpen(true)}
                  className="px-3.5 py-2 rounded-full text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shrink-0 bg-[#1E293B] hover:bg-slate-800 text-white shadow-xs active:scale-95"
                  title="เพิ่มสินค้านอกแคตตาล็อก หรือเลือกสินค้าเฟอร์นิเจอร์"
                >
                  <Armchair className="w-3.5 h-3.5 text-slate-300" />
                  <span>+ สินค้านอก / เฟอร์</span>
                </button>

                {catalogType === 'PROP' && sets.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedCategory(prev => prev === 'SETS' ? 'ALL' : 'SETS')}
                    className={`px-3.5 py-2 rounded-full text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shrink-0 shadow-2xs ${
                      selectedCategory === 'SETS'
                        ? 'bg-[#1E293B] text-white shadow-xs'
                        : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">สินค้าจัดเซ็ต</span>
                    <span>({sets.length})</span>
                  </button>
                )}
              </div>

              {/* ช่องค้นหา + ปุ่มรีโหลดข้อมูล */}
              <div className="flex items-center gap-2 flex-1 min-w-[200px] w-full md:w-auto justify-end">
                <div className="flex-1 md:max-w-md relative min-w-0">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    placeholder={
                      catalogType === 'SLAB'
                        ? "ค้นหาแผ่นไม้ (SKU, Barcode, ZLB, ขนาด, ไม้วอลนัท...)"
                        : catalogType === 'FURNITURE'
                          ? "ค้นหาเฟอร์นิเจอร์ (SKU, Barcode, เก้าอี้, โต๊ะ...)"
                          : (selectedCategory === 'SETS' ? "ค้นหาชื่อเซ็ต หรือหมวด..." : "ค้นหาชื่อสินค้า, SKU หรือ Barcode...")
                    }
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && searchQuery.trim()) {
                        const q = searchQuery.trim().toLowerCase()
                        const qCompact = q.replace(/[-_\s/×x*]/g, '')
                        const exactMatch = activeProducts.find(p => {
                          const sku = (p.sku || '').toLowerCase()
                          const bc = (p.barcode || '').toLowerCase()
                          return (
                            sku === q ||
                            bc === q ||
                            (qCompact.length >= 2 &&
                              (sku.replace(/[-_\s/×x*]/g, '') === qCompact ||
                                bc.replace(/[-_\s/×x*]/g, '') === qCompact))
                          )
                        })
                        if (exactMatch) {
                          e.preventDefault()
                          handleProductClick(exactMatch)
                        }
                      }
                    }}
                    className="w-full pl-9 pr-9 py-2 bg-slate-50 border border-slate-200/80 rounded-full text-xs text-slate-800 outline-none focus:bg-white focus:border-slate-400 focus:ring-2 focus:ring-slate-200 transition-all"
                  />
                  {searchQuery && !isSearching && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      title="ล้างคำค้นหา"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                  {isSearching && (
                    <div className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none">
                      <Loader2 className="w-4 h-4 animate-spin" />
                    </div>
                  )}
                </div>

                {/* ปุ่มรีโหลดข้อมูลและเวลาอัปเดต */}
                <button
                  onClick={() => {
                    if (catalogType === 'SLAB') {
                      handleSwitchCatalog('SLAB', true, true)
                    } else if (catalogType === 'FURNITURE') {
                      handleSwitchCatalog('FURNITURE', true, true)
                    } else {
                      loadData(false, true)
                    }
                  }}
                  disabled={loadingDb || loadingCatalog}
                  className="flex items-center gap-1.5 px-2.5 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-600 rounded-full disabled:opacity-50 transition-all cursor-pointer shadow-2xs shrink-0"
                  title={lastUpdated ? `อัปเดตล่าสุด: ${lastUpdated.toLocaleString('th-TH')}` : 'รีโหลดข้อมูลสินค้าและสต็อกสดจากคลัง'}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${(loadingDb || loadingCatalog) ? 'animate-spin text-slate-400' : ''}`} />
                  <span className="hidden 2xl:inline text-[10px] font-bold text-slate-600">
                    {lastUpdated ? lastUpdated.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) : 'รีเฟรช'}
                  </span>
                </button>
              </div>
            </div>

            {/* Row 2: ตัวกรองตามแคตตาล็อก */}
            {catalogType === 'SLAB' ? (
              <div className="w-full pt-2 border-t border-slate-100 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 flex-1 min-w-0">
                    <button
                      type="button"
                      onClick={() => setSelectedWoodMaterial('ALL')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${
                        selectedWoodMaterial === 'ALL'
                          ? 'bg-[#1E293B] text-white shadow-2xs'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                      }`}
                    >
                      ทั้งหมด ({slabsCatalogCount || slabsTotalCount})
                    </button>
                    {slabSubcategories.slice(0, 8).map(mat => (
                      <button
                        key={mat}
                        type="button"
                        onClick={() => setSelectedWoodMaterial(prev => prev === mat ? 'ALL' : mat)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${
                          selectedWoodMaterial === mat
                            ? 'bg-[#1E293B] text-white shadow-2xs'
                            : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                        }`}
                      >
                        {mat}
                      </button>
                    ))}
                    {slabSubcategories.length > 8 && (
                      <select
                        value={selectedWoodMaterial}
                        onChange={e => setSelectedWoodMaterial(e.target.value)}
                        className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none cursor-pointer shrink-0"
                      >
                        <option value="ALL">ไม้ชนิดอื่นๆ ({slabSubcategories.length - 8} ชนิด)...</option>
                        {slabSubcategories.slice(8).map(mat => (
                          <option key={mat} value={mat}>{mat}</option>
                        ))}
                      </select>
                    )}
                  </div>

                  <div className="text-[11px] font-semibold text-slate-600 bg-slate-50 px-2.5 py-1 rounded-lg border border-slate-200 shrink-0 hidden sm:flex items-center gap-1.5">
                    <FileCheck className="w-3.5 h-3.5 text-slate-500" />
                    <span>ค่าใบกำกับไม้ ฿5,000 (เลือกได้ในตะกร้า)</span>
                  </div>
                </div>
              </div>
            ) : catalogType === 'FURNITURE' ? (
              <div className="w-full pt-2 border-t border-slate-100 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                <button
                  type="button"
                  onClick={() => setSelectedCategory('ALL')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${
                    selectedCategory === 'ALL'
                      ? 'bg-[#1E293B] text-white shadow-2xs'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                  }`}
                >
                  ทั้งหมด ({furnitureCatalogCount || furnitureTotalCount})
                </button>
                {furnitureSubcategories.map(cat => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(prev => prev === cat ? 'ALL' : cat)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${
                      selectedCategory === cat
                        ? 'bg-[#1E293B] text-white shadow-2xs'
                        : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            ) : (
              <div className="w-full pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <StorefrontFilterBar
                  onOpenFilter={() => {
                    setStorefrontDrawerPanel('category')
                    setIsStorefrontDrawerOpen(true)
                  }}
                  onOpenColor={() => {
                    setStorefrontDrawerPanel('color')
                    setIsStorefrontDrawerOpen(true)
                  }}
                  onOpenMaterial={() => {
                    setStorefrontDrawerPanel('material')
                    setIsStorefrontDrawerOpen(true)
                  }}
                  onOpenSize={() => {
                    setStorefrontDrawerPanel('size')
                    setIsStorefrontDrawerOpen(true)
                  }}
                  onOpenBrand={() => {
                    setStorefrontDrawerPanel('brand')
                    setIsStorefrontDrawerOpen(true)
                  }}
                  onClearFilters={() => {
                    setStorefrontCategory('All')
                    setSelectedColors([])
                    setSelectedMaterials([])
                    setSelectedBrands([])
                    setDimensionFilter(EMPTY_DIMENSION_FILTER)
                  }}
                  hasActiveFilters={hasActiveStorefrontFilters}
                  isFilterOpen={isStorefrontDrawerOpen}
                  selectedCategory={storefrontCategory}
                  selectedColorsCount={selectedColors.length}
                  selectedMaterialsCount={selectedMaterials.length}
                  selectedBrandsCount={selectedBrands.length}
                  hasActiveDimensions={hasActiveDimensions(dimensionFilter)}
                  branches={branches}
                  selectedLocation={selectedLocation}
                  onSelectLocation={(loc) => {
                    setSelectedLocation(loc)
                    const bName = loc === 'ALL' ? 'ทุกสาขาทั่วประเทศ' : branches.find(b => b.id === loc)?.branch_name || 'สาขาที่เลือก'
                    toast.info(`แสดงสต็อก: ${bName}`)
                  }}
                />

                {/* Active Filter Badges */}
                {hasActiveStorefrontFilters && (
                  <div className="flex items-center gap-1.5 shrink-0 overflow-x-auto [scrollbar-width:none] py-0.5">
                    {storefrontCategory !== 'All' && storefrontCategory !== 'ALL' && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-bold rounded-full whitespace-nowrap">
                        หมวด: {storefrontCategory}
                      </span>
                    )}
                    {selectedBrands.length > 0 && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-bold rounded-full whitespace-nowrap">
                        แบรนด์ ({selectedBrands.length})
                      </span>
                    )}
                    {selectedColors.length > 0 && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-bold rounded-full whitespace-nowrap">
                        สี ({selectedColors.length})
                      </span>
                    )}
                    {selectedMaterials.length > 0 && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-bold rounded-full whitespace-nowrap">
                        วัสดุ ({selectedMaterials.length})
                      </span>
                    )}
                    {hasActiveDimensions(dimensionFilter) && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-bold rounded-full whitespace-nowrap">
                        ขนาด
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {selectedCategory === 'SETS' ? (
            /* ตารางแสดงสินค้าจัดเซ็ต (Sets Grid) */
            <div className="w-full">
              <div className="flex items-center justify-between mb-3 px-1">
                <div>
                  <h2 className="text-sm font-black text-slate-800 flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-slate-700" />
                    รายการสินค้าจัดเซ็ต (Sets Promotion)
                  </h2>
                  <p className="text-[11px] text-slate-400">คลิก &quot;หยิบทั้งเซ็ตลงบิล&quot; เพื่อเพิ่มสินค้าครบชุดลงตะกร้าพร้อมรับส่วนลดทันที</p>
                </div>
                <button
                  onClick={() => setSelectedCategory('ALL')}
                  className="text-xs text-slate-500 hover:text-slate-800 font-bold px-3 py-1 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
                >
                  กลับไปสินค้าเดี่ยว
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 sm:gap-4 w-full">
                {sets
                  .filter(s => {
                    if (!searchQuery.trim()) return true
                    const q = searchQuery.toLowerCase()
                    return s.name.toLowerCase().includes(q) || s.categoryName.toLowerCase().includes(q)
                  })
                  .map((bundle) => {
                    const isCompletedInCart = completedSetPromotions.some(sp => sp.set.id === bundle.id)
                    return (
                      <div
                        key={bundle.id}
                        className={`bg-white rounded-3xl p-3.5 border transition-all duration-300 flex flex-col justify-between shadow-xs hover:shadow-md hover:-translate-y-0.5 ${
                          isCompletedInCart ? 'border-slate-800 ring-1 ring-slate-800/20 bg-slate-50/40' : 'border-slate-200 hover:border-slate-400'
                        }`}
                      >
                        <div>
                          {/* รูปปกเซ็ต */}
                          <div className="relative w-full aspect-video sm:aspect-square bg-slate-50 rounded-2xl overflow-hidden mb-2.5 flex items-center justify-center">
                            {bundle.imageUrl ? (
                              <img src={bundle.imageUrl} alt={bundle.name} className="object-cover w-full h-full" />
                            ) : (
                              <span className="text-xs text-slate-300 font-medium">ไม่มีรูปเซ็ต</span>
                            )}
                            <div className="absolute top-2.5 left-2.5 bg-slate-900/85 text-white text-[10px] font-bold px-2 py-0.5 rounded-lg backdrop-blur-xs flex items-center gap-1 shadow-xs">
                              <Layers className="w-3 h-3 text-slate-300" />
                              เซ็ต {bundle.items.length} ชิ้น
                            </div>
                            {bundle.discountPercent > 0 && (
                              <div className="absolute top-2.5 right-2.5 bg-emerald-700 text-white text-[10px] font-bold px-2 py-0.5 rounded-lg shadow-xs">
                                ลดทันที {bundle.discountPercent}%
                              </div>
                            )}
                            {isCompletedInCart && (
                              <div className="absolute bottom-2.5 right-2.5 bg-slate-900 text-white text-[9px] font-bold px-2 py-0.5 rounded-md shadow-xs flex items-center gap-1">
                                <Check className="w-2.5 h-2.5" /> ในบิลครบเซ็ตแล้ว
                              </div>
                            )}
                          </div>

                          {/* ชื่อเซ็ตและหมวด */}
                          <div className="px-0.5">
                            <span className="text-[10px] text-slate-600 font-bold uppercase tracking-wider bg-slate-100 px-2 py-0.5 rounded-md border border-slate-200 inline-block mb-1">
                              {bundle.categoryName}
                            </span>
                            <h3 className="font-extrabold text-slate-800 text-xs sm:text-sm leading-snug line-clamp-2">
                              {bundle.name}
                            </h3>
                            {bundle.promoTitle && (
                              <p className="text-[11px] text-slate-600 font-semibold mt-0.5 flex items-center gap-1">
                                <Tag className="w-3 h-3 text-slate-500 shrink-0" />
                                <span>{bundle.promoTitle}</span>
                              </p>
                            )}
                          </div>

                          {/* สินค้าในเซ็ต */}
                          <div className="mt-2.5 p-2 bg-slate-50/80 rounded-xl border border-slate-100 space-y-1.5 max-h-36 overflow-y-auto">
                            {bundle.items.map((it: any) => {
                              const itTotalStock = (it.stocks || []).reduce((sum: number, s: any) => sum + Number(s.qty || 0), 0)
                              const itMyBranchQty = (it.stocks || []).find((s: any) => s.branch_id === myBranchId)?.qty || 0
                              const isUnpricedOrOutOfStock = Number(it.price) <= 0 || itTotalStock <= 0

                              return (
                                <div key={it.id} className="flex items-center justify-between gap-2 text-xs">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <div className="w-5 h-5 bg-white rounded-md overflow-hidden border border-slate-200 shrink-0 flex items-center justify-center">
                                      {it.image_url ? (
                                        <img src={it.image_url} alt={it.name} className="w-full h-full object-cover" />
                                      ) : (
                                        <span className="text-[6px] text-slate-300">-</span>
                                      )}
                                    </div>
                                    <span className={`text-[10px] font-medium truncate ${isUnpricedOrOutOfStock ? 'text-slate-400 line-through' : 'text-slate-700'}`} title={it.name}>
                                      {it.name}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    {isUnpricedOrOutOfStock ? (
                                      <span className="text-[8px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 font-bold border border-slate-200">
                                        หมดสต็อก
                                      </span>
                                    ) : itMyBranchQty > 0 ? (
                                      <span className="text-[10px] text-slate-600 font-mono font-bold">
                                        ฿{Number(it.price).toLocaleString()}
                                      </span>
                                    ) : (
                                      <span className="text-[8px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-bold border border-slate-200 flex items-center gap-0.5">
                                        <MapPin className="w-2 h-2" /> ดึงสาขา
                                      </span>
                                    )}
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                        </div>

                        {/* ราคาและปุ่มสั่งทั้งเซ็ต */}
                        <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                          <div className="flex flex-col">
                            {bundle.discountPercent > 0 && (
                              <span className="text-[10px] text-slate-400 line-through">
                                ฿{bundle.totalOriginalPrice.toLocaleString()}
                              </span>
                            )}
                            <div className="text-sm sm:text-base font-black text-slate-900 font-mono">
                              ฿{bundle.totalPrice.toLocaleString()}
                            </div>
                          </div>

                          {(() => {
                            const readyItemsCount = bundle.items.filter((it: any) => {
                              const itTotalStock = (it.stocks || []).reduce((sum: number, s: any) => sum + Number(s.qty || 0), 0)
                              return Number(it.price) > 0 && itTotalStock > 0
                            }).length

                            if (readyItemsCount === 0) {
                              return (
                                <button
                                  type="button"
                                  disabled
                                  className="px-3.5 py-2 bg-slate-100 text-slate-400 font-bold text-xs rounded-xl cursor-not-allowed shrink-0"
                                >
                                  สินค้าหมดสต็อก
                                </button>
                              )
                            }

                            return (
                              <button
                                type="button"
                                onClick={() => addSetToCart(bundle)}
                                className="px-3.5 py-2 bg-[#1E293B] hover:bg-slate-800 text-white font-bold text-xs rounded-xl shadow-xs cursor-pointer transition-all active:scale-95 flex items-center gap-1 shrink-0"
                              >
                                <Plus className="w-3.5 h-3.5 stroke-[3]" />
                                {readyItemsCount < bundle.items.length 
                                  ? `หยิบ ${readyItemsCount} ชิ้นพร้อมส่ง`
                                  : 'หยิบทั้งเซ็ตลงบิล'}
                              </button>
                            )
                          })()}
                        </div>
                      </div>
                    )
                  })}
              </div>
            </div>
          ) : (
            /* ตารางแสดงสินค้าเดี่ยวปกติ */
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 2xl:grid-cols-5 gap-2.5 sm:gap-3.5 w-full">
                {activeProducts.length === 0 && !loadingDb && !loadingCatalog ? (
                  <div className="col-span-full py-16 flex flex-col items-center justify-center text-center">
                    <div className="w-14 h-14 bg-slate-100 rounded-full flex items-center justify-center text-slate-400 mb-3">
                      <FolderOpen className="w-7 h-7" />
                    </div>
                    <p className="text-sm font-bold text-slate-600">
                      {catalogType === 'SLAB' 
                        ? 'ไม่พบสินค้าแผ่นไม้ ZENSLABS ที่ตรงกับเงื่อนไข' 
                        : catalogType === 'FURNITURE'
                          ? 'ไม่พบสินค้าเฟอร์นิเจอร์ที่ตรงกับเงื่อนไข'
                          : 'ไม่พบสินค้าที่ตรงกับเงื่อนไขการค้นหา'}
                    </p>
                    <p className="text-xs text-slate-400 mt-1">ลองเปลี่ยนคำค้นหา หรือรีเซ็ตตัวกรอง</p>
                    {searchQuery.trim() && (
                      <div className="flex flex-wrap items-center justify-center gap-2 mt-3">
                        {catalogType !== 'SLAB' && (
                          <button
                            type="button"
                            onClick={() => handleSwitchCatalog('SLAB', false, true)}
                            className="px-3.5 py-2 rounded-xl bg-[#1E293B] hover:bg-slate-800 text-white text-xs font-bold cursor-pointer transition-all shadow-xs flex items-center gap-1.5"
                          >
                            <Layers className="w-3.5 h-3.5" />
                            <span>ค้นหา &quot;{searchQuery.trim()}&quot; ในหมวดแผ่นไม้ (ZENSLABS)</span>
                          </button>
                        )}
                        {catalogType !== 'FURNITURE' && (
                          <button
                            type="button"
                            onClick={() => handleSwitchCatalog('FURNITURE', false, true)}
                            className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer transition-all shadow-xs flex items-center gap-1.5"
                          >
                            <Armchair className="w-3.5 h-3.5" />
                            <span>ค้นหาในหมวดเฟอร์นิเจอร์</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  activeProducts.map((product) => {
                    const targetBranch = selectedLocation === 'ALL' ? myBranchId : selectedLocation
                    const branchStock = product.stocks?.find(s => s.branch_id === targetBranch)
                    const currentBranchQty = branchStock ? Number(branchStock.qty) : 0
                    const totalStock = product.stocks ? product.stocks.reduce((sum, s) => sum + Number(s.qty), 0) : 0
                    const isSlabProduct = Boolean(product.isSlab || product.category_id === 'SLABS' || (product.sku && (product.sku.startsWith('ZLB-') || product.sku.startsWith('WOODSLABS') || product.sku.startsWith('LEG-'))))
                    const otherStockBranches = (product.stocks || []).filter(s => s.branch_id !== targetBranch && Number(s.qty) > 0)
                    const primaryOtherBranchName = otherStockBranches.length === 1
                      ? branches.find(b => b.id === otherStockBranches[0].branch_id)?.branch_name
                      : undefined

                    return (
                      <div
                        key={product.id}
                        onClick={() => handleProductClick(product)}
                        className="bg-white rounded-[20px] p-2 flex flex-col shadow-xs cursor-pointer border border-slate-200/70 hover:border-slate-400 hover:shadow-md hover:-translate-y-0.5 transition-all duration-200 group relative"
                      >
                        <div className="relative w-full aspect-square bg-slate-50 rounded-2xl overflow-hidden mb-2 flex items-center justify-center">
                          {product.image_url ? (
                            <img id={`product-img-${product.id}`} loading="lazy" src={product.image_url} alt={product.name} className="object-cover w-full h-full transition-transform duration-500 group-hover:scale-105" />
                          ) : (
                            <span className="text-xs text-slate-300 font-medium">ไม่มีรูป</span>
                          )}
                          {currentBranchQty > 0 ? (
                            <div className="absolute top-2 right-2 max-w-[calc(100%-16px)] bg-slate-900/85 text-white text-[9px] px-2 py-0.5 rounded-md backdrop-blur-xs font-bold shadow-xs truncate">
                              เหลือ {currentBranchQty}
                            </div>
                          ) : totalStock > 0 ? (
                            <div
                              className="absolute top-2 right-2 max-w-[calc(100%-16px)] bg-stone-800/90 text-white text-[9px] px-2 py-0.5 rounded-md backdrop-blur-xs font-bold shadow-xs flex items-center gap-1"
                              title={primaryOtherBranchName ? `มีของที่ ${primaryOtherBranchName} (${totalStock} ชิ้น)` : `ดึงจากสาขาอื่น (${totalStock} ชิ้น)`}
                            >
                              <MapPin className="w-2.5 h-2.5 shrink-0 text-stone-300" />
                              <span className="truncate">
                                {primaryOtherBranchName ? `${primaryOtherBranchName} (${totalStock})` : `ดึงสาขา (${totalStock})`}
                              </span>
                            </div>
                          ) : isSlabProduct ? (
                            <div className="absolute top-2 right-2 max-w-[calc(100%-16px)] bg-white/95 text-slate-800 text-[9px] px-2 py-0.5 rounded-md backdrop-blur-xs font-bold shadow-xs border border-slate-200/90 truncate">
                              พร้อมส่ง / Pre-order
                            </div>
                          ) : (
                            <div className="absolute top-2 right-2 max-w-[calc(100%-16px)] bg-slate-700/80 text-white text-[9px] px-2 py-0.5 rounded-md backdrop-blur-xs font-bold shadow-xs truncate">
                              เสนอราคา (0)
                            </div>
                          )}
                        </div>
                        <div className="flex flex-col shrink-0 px-1 pb-1">
                          <h3 className="font-bold text-slate-800 text-[10px] sm:text-xs truncate w-full" title={product.name}>
                            {product.name}
                          </h3>
                          {(product.sku || product.barcode) && (
                            <div className="text-[9px] text-slate-500 font-mono truncate mt-0.5" title={`SKU: ${product.sku || '-'}${product.barcode ? ` | Barcode: ${product.barcode}` : ''}`}>
                              {product.sku || product.barcode}
                              {product.barcode && product.sku && product.barcode !== product.sku ? ` • ${product.barcode}` : ''}
                            </div>
                          )}
                          {product.specs?.dimensions && (
                            <div className="text-[9px] text-slate-700 font-mono font-semibold bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200/70 w-fit mt-0.5 truncate max-w-full flex items-center gap-1">
                              <Ruler className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                              <span className="truncate">{product.specs.dimensions}</span>
                            </div>
                          )}
                          {(product.specs?.material || product.product_sup) && (
                            <span className="text-[8px] text-slate-400 font-medium uppercase tracking-wider block mt-0.5 leading-none truncate">
                              {product.specs?.material || product.product_sup}
                            </span>
                          )}
                          <div className="flex items-end justify-between mt-1">
                            <div className="flex flex-col">
                              {product.discount_label && (
                                <div className="flex items-center gap-1 mb-0.5">
                                  <span className="text-[9px] text-slate-400 line-through">฿{product.original_price.toLocaleString()}</span>
                                  <span className="text-[8px] bg-slate-100 text-slate-700 border border-slate-200 px-1 rounded font-bold">{product.discount_label}</span>
                                </div>
                              )}
                              {Number(product.price) <= 0 ? (
                                <div className="text-slate-600 font-bold text-[10px] bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200 w-fit">
                                  ยังไม่ตั้งราคา (0 ฿)
                                </div>
                              ) : (
                                <div className="text-slate-900 font-black text-xs sm:text-sm">฿{product.price.toLocaleString()}</div>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    )
                  })
                )}
              </div>

              {/* Sentinel element for Infinite Scroll (รองรับทุกแคตตาล็อก: พรอพ, เฟอร์นิเจอร์, แผ่นไม้สแลป) */}
              <div ref={observerTargetRef} className="h-6 w-full flex items-center justify-center my-3 pointer-events-none">
                {isLoadingMore && (
                  <div className="flex items-center gap-2 text-xs text-slate-600 font-bold py-2 bg-slate-100 px-4 rounded-full border border-slate-200 shadow-2xs">
                    <Loader2 className="w-4 h-4 animate-spin text-slate-500" />
                    กำลังโหลดสินค้าเพิ่มเติม...
                  </div>
                )}
              </div>

              {/* แถบสถานะการโหลดและปุ่มโหลดเพิ่มเติม */}
              <div className="w-full flex flex-col sm:flex-row items-center justify-between gap-3 p-4 bg-white rounded-2xl border border-slate-100 shadow-2xs mt-1 mb-24 lg:mb-4">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-600 font-bold">
                    แสดง {activeProducts.length.toLocaleString()} จาก {displayedTotalCount.toLocaleString()} รายการ ({selectedLocation === 'ALL' ? 'พร้อมส่งทุกสาขา' : branches.find(b => b.id === selectedLocation)?.branch_name || 'สาขาที่เลือก'})
                  </span>
                </div>
                {activeHasMore && (
                  <button
                    type="button"
                    disabled={isLoadingMore}
                    onClick={loadMoreProducts}
                    className="px-6 py-2.5 bg-[#1E293B] hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl font-bold text-xs shadow-xs cursor-pointer transition-all flex items-center gap-1.5 active:scale-95"
                  >
                    {isLoadingMore ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-300" />
                        <span>กำลังโหลด...</span>
                      </>
                    ) : (
                      <>
                        <Package className="w-3.5 h-3.5 text-slate-300" />
                        <span>โหลดสินค้าเพิ่มอีก (เหลืออีก {Math.max(0, displayedTotalCount - activeProducts.length).toLocaleString()} รายการ)</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        {/* ฝั่งขวา: ตะกร้าสรุปบิล (จอใหญ่ xl แสดงข้างกันตลอดเวลา, จอ iPad/มือถือ เปิดเป็นลิ้นชักด้านขวา/ด้านล่าง) */}
        <div 
          className={`
            ${isMobileCartOpen ? 'fixed inset-0 z-50 flex items-end sm:items-stretch justify-end bg-black/40 backdrop-blur-xs xl:relative xl:bg-transparent xl:inset-auto xl:z-10 xl:flex-none xl:justify-start' : 'hidden xl:flex'}
            w-full xl:w-[370px] shrink-0 xl:sticky xl:top-3 xl:h-[calc(100vh-28px)]
          `}
          onClick={() => setIsMobileCartOpen(false)}
        >
          <div 
            id="mobile-cart-section" 
            className="w-full sm:w-[410px] xl:w-full h-[88vh] sm:h-full bg-white rounded-t-3xl sm:rounded-none sm:rounded-l-3xl xl:rounded-3xl shadow-2xl xl:shadow-xs border border-slate-100 flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
          
          <div className="p-3 bg-slate-50 border-b border-slate-100 grid grid-cols-2 gap-2 relative rounded-t-3xl">
            <button 
              onClick={() => handleSaleModeChange('TAKE_AWAY')} 
              className={`py-2 text-xs font-black rounded-xl transition-all flex items-center justify-center gap-1.5 ${saleMode === 'TAKE_AWAY' ? 'bg-[#1E293B] text-white shadow-xs' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'}`}
            >
              <Store className="w-4 h-4" /> รับหน้าร้าน
            </button>
            <button
              onClick={() => handleSaleModeChange('DELIVERY')}
              className={`py-2 text-xs font-black rounded-xl transition-all flex items-center justify-center gap-1.5 ${saleMode === 'DELIVERY' ? 'bg-[#1E293B] text-white shadow-xs' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'}`}
            >
              <Truck className="w-4 h-4" /> ให้ร้านส่งให้
            </button>
          </div>

          <div className="p-4 pb-3 border-b border-slate-100 flex justify-between items-center">
            <h2 id="cart-icon-target" className="text-sm font-bold text-slate-800 flex items-center gap-1.5 transition-transform">
              <Receipt className="w-4 h-4 text-slate-700" /> รายการใบสรุปขาย
              <span className="bg-slate-100 text-slate-700 border border-slate-200 font-bold text-[10px] px-2 py-0.5 rounded-full">{cart.length} รายการ</span>
            </h2>
            <div className="flex items-center gap-2">
              {cart.length > 0 && (
                <div className="flex items-center gap-1">
                  {!isConfirmingClear ? (
                    <button
                      onClick={() => setIsConfirmingClear(true)}
                      className="text-[11px] text-slate-500 hover:text-red-600 font-bold flex items-center gap-1 transition-colors px-2 py-1 rounded-lg hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> ลบทั้งหมด
                    </button>
                  ) : (
                    <div className="flex items-center gap-1 bg-red-50 p-1 rounded-lg border border-red-100 animate-fade-in">
                      <span className="text-[9px] text-red-700 font-bold px-1">ลบทั้งหมด?</span>
                      <button
                        onClick={() => {
                          setCart([])
                          setAppliedCoupon(null)
                          setCouponInput('')
                          setIsConfirmingClear(false)
                          setSpecialDiscountPercent('0')
                          setSpecialDiscountBaht('0')
                          setShippingName('')
                          setShippingPhone('')
                          setShippingAddress('')
                          setShippingCost('')
                          setCompanyNameTh('')
                          setCompanyNameEn('')
                          setCompanyAddress('')
                          setTaxId('')
                          setLatitude(null)
                          setLongitude(null)
                          setSaleMode('TAKE_AWAY')
                          localStorage.removeItem('pos_customer_info')
                          toast.success('ล้างข้อมูลและสินค้าทั้งหมดแล้ว')
                        }}
                        className="text-[9px] bg-red-600 hover:bg-red-700 text-white font-bold px-1.5 py-0.5 rounded transition-colors cursor-pointer"
                      >
                        ใช่
                      </button>
                      <button
                        onClick={() => setIsConfirmingClear(false)}
                        className="text-[9px] bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 font-bold px-1.5 py-0.5 rounded transition-colors cursor-pointer"
                      >
                        ไม่
                      </button>
                    </div>
                  )}
                </div>
              )}
              {/* ปุ่มปิดโมดอลสำหรับมือถือและ iPad */}
              <button
                onClick={() => setIsMobileCartOpen(false)}
                className="xl:hidden p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-500 rounded-full transition-colors cursor-pointer"
                title="ปิดตะกร้า"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-4 py-2 min-h-0 flex flex-col">
            {cart.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center py-16 text-slate-400 text-xs font-medium text-center">
                ยังไม่มีรายการสินค้าในใบขาย
              </div>
            ) : (
              <div className="flex flex-col gap-2 py-1">
                {/* แถบแจ้งเตือนเมื่อซื้อครบเซ็ตโปรโมชั่น */}
                {completedSetPromotions.length > 0 && (
                  <div className="space-y-1.5 mb-1">
                    {completedSetPromotions.map((sp, idx) => (
                      <div key={idx} className="p-2 bg-slate-100 border border-slate-200 rounded-xl text-xs flex items-center justify-between text-slate-800 font-bold shadow-2xs">
                        <span className="flex items-center gap-1.5 min-w-0 truncate">
                          <Layers className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                          <span className="truncate">ครบเซ็ต: {sp.set.name}</span>
                        </span>
                        <span className="text-emerald-700 font-black shrink-0 ml-1.5 bg-white px-2 py-0.5 rounded-md border border-slate-200">
                          {sp.discountAmount > 0 ? `-฿${sp.discountAmount.toLocaleString()}` : 'ครบชุด'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {cart.map((item, index) => (
                  <div
                    key={`${item.cartItemId}-${index}`}
                    className={`flex gap-2 p-2 border rounded-2xl transition-colors relative items-center ${
                      item.isOutOfStockError ? 'bg-red-50/70 border-red-200 shadow-sm' : 'bg-slate-50/70 border-slate-100 hover:bg-slate-50'
                    }`}
                  >
                    {item.isOutOfStockError && (
                       <span className="absolute -top-2 -right-1 bg-red-600 text-white text-[9px] px-2 py-0.5 rounded-full font-bold shadow-md z-10 animate-bounce">
                         สต็อกหมด (โดนซื้อตัดหน้า)
                       </span>
                    )}
                    {item.fulfill_branch_id !== myBranchId && (
                       <span className="absolute -top-2 -left-1 bg-slate-800 text-white text-[8px] px-1.5 py-0.5 rounded-md font-bold shadow-2xs z-10 flex items-center gap-0.5">
                         <MapPin className="w-2 h-2 text-slate-300" />
                         <span>ดึง: {item.fulfill_branch_name}</span>
                       </span>
                    )}
                    <div className="w-12 h-12 bg-white rounded-xl overflow-hidden border border-slate-100 shrink-0 flex items-center justify-center">
                      {item.image_url ? (
                        <img src={item.image_url} alt={item.name} className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-[8px] text-slate-300 font-medium">ไม่มีรูป</span>
                      )}
                    </div>
                    
                    <div className="flex-1 flex flex-col min-w-0">
                      <div className="flex justify-between items-start gap-1">
                        <p className="text-[11px] font-bold text-slate-700 truncate leading-tight" title={item.name}>{item.name}</p>
                        <button onClick={() => removeFromCart(item.cartItemId)} className="text-slate-300 hover:text-red-500 transition-colors shrink-0 p-0.5" title="ลบรายการนี้">
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-1 mt-0.5">
                        {item.isExternal && (
                          <span className="text-[8px] bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded-md font-bold border border-slate-200 flex items-center gap-0.5">
                            <Tag className="w-2 h-2 text-slate-500" /> สินค้านอก
                          </span>
                        )}
                        {(item.isFurniture || item.category_id === 'furniture') && !item.isExternal && !item.isSlab && (
                          <span className="text-[8px] bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded-md font-bold border border-slate-200 flex items-center gap-0.5">
                            <Armchair className="w-2 h-2 text-slate-500" /> เฟอร์นิเจอร์
                          </span>
                        )}
                        {(item.isSlab || item.category_id === 'SLABS' || (item.sku && (item.sku.startsWith('ZLB-') || item.sku.startsWith('LEG-')))) && (
                          <span className="text-[8px] bg-slate-900 text-white px-1.5 py-0.5 rounded-md font-bold flex items-center gap-0.5">
                            <Layers className="w-2 h-2 text-slate-300" /> ZENSLABS
                          </span>
                        )}
                        {item.specs?.dimensions && (
                          <span className="text-[8px] text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded font-mono font-semibold border border-slate-200/80">
                            {item.specs.dimensions}
                          </span>
                        )}
                        {(() => {
                          const branchStock = item.stocks?.find(s => s.branch_id === item.fulfill_branch_id)
                          const actualQty = branchStock ? Number(branchStock.qty) : 0
                          if (!item.isExternal && !item.isFurniture && !item.isSlab && item.category_id !== 'furniture' && item.category_id !== 'SLABS' && actualQty <= 0) {
                            return (
                              <span className="text-[8px] bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded-md font-bold border border-slate-200 flex items-center gap-0.5">
                                <FileText className="w-2 h-2 text-slate-500" /> เสนอราคา (สต็อก 0)
                              </span>
                            )
                          }
                          return null
                        })()}
                        {(Boolean(item.discount_id) || Boolean(item.discount_label) || item.price < item.original_price) && (
                          <span className={`text-[8px] px-1.5 py-0.5 rounded-md font-bold border ${
                            item.allow_ontop === false
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                          }`}>
                            {item.discount_label || 'ลดรายชิ้น'} {item.allow_ontop === false ? '• ห้าม On-top (Net)' : '(ลด On-top ได้)'}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between mt-1">
                        {Number(item.price) <= 0 ? (
                          <button
                            type="button"
                            onClick={() => openSetPriceModal(item, item.cartItemId, item.fulfill_branch_id, item.quantity)}
                            className="px-2 py-0.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold text-[10px] flex items-center gap-1 shadow-xs cursor-pointer"
                            title="สินค้านี้ยังไม่มีราคา คลิกเพื่อตั้งราคาขายและบันทึกลงฐานข้อมูล"
                          >
                            <Tag className="w-2.5 h-2.5" /> ตั้งราคาขาย (0 ฿)
                          </button>
                        ) : (
                          <div className="flex items-center gap-1">
                            <p className="text-[11px] text-slate-900 font-extrabold">{(item.price * item.quantity).toLocaleString()} ฿</p>
                            <button
                              type="button"
                              onClick={() => openSetPriceModal(item, item.cartItemId, item.fulfill_branch_id, item.quantity)}
                              className="text-slate-400 hover:text-slate-700 transition-colors p-0.5 cursor-pointer"
                              title="แก้ไขราคาขายสินค้าและบันทึกลงฐานข้อมูล"
                            >
                              <Edit3 className="w-2.5 h-2.5" />
                            </button>
                          </div>
                        )}
                        <div className="flex items-center bg-white border border-slate-200 rounded-lg shadow-2xs overflow-hidden h-6">
                          <button onClick={() => updateQuantity(item.cartItemId, -1)} className="w-6 h-full flex items-center justify-center text-slate-500 font-bold hover:bg-slate-50 text-xs">-</button>
                          <span className="px-1 text-[11px] font-bold text-slate-800 min-w-[16px] text-center">{item.quantity}</span>
                          <button onClick={() => updateQuantity(item.cartItemId, 1)} className="w-6 h-full flex items-center justify-center text-slate-500 font-bold hover:bg-slate-50 text-xs">+</button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

          <div className="mt-2 pt-2 border-t border-slate-100 flex flex-col">
            
            {/* ข้อมูลลูกค้าแบบย่อ (ดีไซน์มินิมอล) */}
            <div className="flex items-center justify-between py-2 border-b border-slate-200/60 text-xs">
              <div className="flex flex-col min-w-0">
                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider flex items-center gap-1.5 flex-wrap">
                  {customerType === 'CORPORATE' ? (
                    <span className="inline-flex items-center gap-1 text-blue-700 bg-blue-50 px-1.5 py-0.2 rounded font-black border border-blue-200 text-[9.5px]">
                      <Building2 className="w-2.5 h-2.5" /> นิติบุคคล
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-slate-600 bg-slate-100 px-1.5 py-0.2 rounded font-black border border-slate-200 text-[9.5px]">
                      <User className="w-2.5 h-2.5" /> บุคคลธรรมดา
                    </span>
                  )}
                  <span>•</span>
                  <span>{saleMode === 'DELIVERY' ? 'จัดส่งสินค้า' : 'รับหน้าร้าน'}</span>
                </span>

                {customerType === 'CORPORATE' ? (
                  <div className="mt-0.5 min-w-0">
                    <p className="text-slate-800 font-bold truncate text-[11.5px]">
                      {companyNameTh || companyNameEn || 'ยังไม่ได้ระบุชื่อบริษัท'}
                      {branchType === 'HEAD_OFFICE' ? ' (สนญ.)' : branchCode ? ` (สาขา ${branchCode})` : ' (สาขา)'}
                    </p>
                    <p className="text-slate-500 text-[10px] truncate">
                      {taxId ? `Tax ID: ${taxId}` : 'ยังไม่ระบุ Tax ID'}
                      {shippingName ? ` • ผู้ติดต่อ: ${shippingName}` : ''}
                      {shippingPhone ? ` (${shippingPhone})` : ''}
                    </p>
                  </div>
                ) : (
                  <span className="text-slate-700 font-semibold truncate text-[11px] mt-0.5 flex items-center gap-1.5 flex-wrap">
                    <span>{shippingName ? `${shippingName} (${shippingPhone})` : 'ยังไม่ได้ระบุลูกค้า'}</span>
                  </span>
                )}
                {shippingAddress && saleMode === 'DELIVERY' && (
                  <span className="text-[10px] text-slate-500 truncate">{shippingAddress}</span>
                )}
                {deliveryFee > 0 && (
                  <span className="mt-0.5 inline-flex items-center px-1.5 py-0.2 rounded bg-slate-100 text-slate-700 text-[9px] font-bold border border-slate-200 w-fit">
                    {isShippingWaived ? `ค่าส่ง 0 ฿ (ต้นทุน ฿${deliveryFee.toLocaleString()})` : `ค่าส่ง ฿${deliveryFee.toLocaleString()}`}
                  </span>
                )}
              </div>
              <button 
                onClick={() => setIsCustomerFormOpen(true)}
                className="text-[10px] text-slate-700 hover:text-slate-900 font-bold px-2.5 py-1 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer shrink-0 ml-2"
              >
                {(shippingName || companyNameTh || companyNameEn) ? 'แก้ไข' : 'ระบุลูกค้า'}
              </button>
            </div>

            {/* รูปแบบการชำระเงิน & โค้ดลด (สำหรับ TERRA / บิลทั่วไป) */}
            {!hasSlabInCart && cart.length > 0 && (
              <div className="my-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-2 space-y-2">
                <div className="grid grid-cols-2 gap-1 bg-slate-200/70 p-1 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setEnableDeposit(false)
                      setShowCustomDepositInput(false)
                    }}
                    className={`py-1.5 px-2 rounded-md text-[11px] font-bold transition-all cursor-pointer ${
                      !enableDeposit
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    จ่ายเต็ม 100%
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEnableDeposit(true)
                      if (!slabDepositPercent) setSlabDepositPercent('50')
                    }}
                    className={`py-1.5 px-2 rounded-md text-[11px] font-bold transition-all cursor-pointer ${
                      enableDeposit
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-800'
                    }`}
                  >
                    มัดจำ 50%
                  </button>
                </div>

                {/* ช่องกรอกโค้ดลด & ส่วนลดพิเศษ (ใช้ได้ทั้งจ่ายเต็ม 100% และมัดจำ 50%) */}
                <div className="space-y-2 pt-0.5">
                  {appliedCoupon ? (
                    <div className="flex items-center justify-between bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5 text-xs">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Ticket className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                        <span className="font-mono font-bold text-slate-800 bg-white px-1.5 py-0.5 rounded border border-emerald-200 text-[10px]">
                          {appliedCoupon.code}
                        </span>
                        <span className="font-bold text-emerald-700 truncate">
                          -฿{couponDiscountAmount.toLocaleString()}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAppliedCoupon(null)
                          setCouponInput('')
                        }}
                        className="p-0.5 text-slate-400 hover:text-red-500 cursor-pointer"
                        title="เอาโค้ดลดออก"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <div className="flex-1 flex items-center bg-white border border-slate-200 focus-within:border-slate-800 rounded-lg px-2.5 py-1.5">
                        <Ticket className="w-3.5 h-3.5 text-slate-400 mr-1.5 shrink-0" />
                        <input
                          type="text"
                          value={couponInput}
                          onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              handleApplyCoupon()
                            }
                          }}
                          placeholder="กรอกโค้ดลด..."
                          className="w-full text-xs font-bold text-slate-800 placeholder:font-normal placeholder:text-slate-400 outline-none bg-transparent"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => handleApplyCoupon()}
                        disabled={isValidatingCoupon || !couponInput.trim()}
                        className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white rounded-lg text-[11px] font-bold transition-colors cursor-pointer shrink-0"
                      >
                        {isValidatingCoupon ? '...' : 'ใช้โค้ด'}
                      </button>
                    </div>
                  )}

                  <div className="flex items-center justify-between text-[10px] px-0.5">
                    <button
                      type="button"
                      onClick={() => setIsDiscountModalOpen(true)}
                      className="text-slate-500 hover:text-slate-800 font-semibold underline cursor-pointer"
                    >
                      {totalSpecialDiscountAmount !== 0
                        ? `ส่วนลดพิเศษ: -฿${totalSpecialDiscountAmount.toLocaleString()} (แก้ไข)`
                        : 'ส่วนลดพิเศษท้ายบิล'}
                    </button>
                    {enableDeposit && (
                      <button
                        type="button"
                        onClick={() => setShowCustomDepositInput(prev => !prev)}
                        className="text-slate-500 hover:text-slate-800 font-semibold underline cursor-pointer"
                      >
                        {showCustomDepositInput ? 'ซ่อนตัวเลือก %' : `ปรับ % มัดจำ (${slabDisplayPercent}%)`}
                      </button>
                    )}
                  </div>
                </div>

                {enableDeposit && (
                  <div className="space-y-2 pt-0.5">
                    {showCustomDepositInput && (
                      <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-slate-200/80">
                        <div className="flex items-center bg-white border border-slate-200 rounded-lg px-2 py-1">
                          <input
                            type="number"
                            min={1}
                            max={100}
                            step="any"
                            value={hasCustomDepositBaht ? slabDisplayPercent : slabDepositPercent}
                            onChange={(e) => {
                              setSlabDepositCustomBaht('')
                              setSlabDepositPercent(e.target.value)
                            }}
                            onBlur={() => {
                              const val = Number(slabDepositPercent)
                              if (isNaN(val) || val <= 0) setSlabDepositPercent('50')
                              else if (val > 100) setSlabDepositPercent('100')
                            }}
                            className="w-full text-[11px] font-bold text-slate-800 outline-none bg-transparent"
                          />
                          <span className="text-[10px] text-slate-400 font-bold ml-1">%</span>
                        </div>
                        <div className="flex items-center bg-white border border-slate-200 rounded-lg px-2 py-1">
                          <span className="text-[10px] text-slate-400 font-bold mr-1">฿</span>
                          <input
                            type="number"
                            min={0}
                            max={grandTotal}
                            step="any"
                            placeholder={minDeposit50Baht.toFixed(0)}
                            value={slabDepositCustomBaht}
                            onChange={(e) => setSlabDepositCustomBaht(e.target.value)}
                            className="w-full text-[11px] font-bold text-slate-800 outline-none bg-transparent placeholder:text-slate-300"
                          />
                        </div>
                      </div>
                    )}

                    <div className="pt-1.5 border-t border-slate-200/80 space-y-0.5 text-[11px]">
                      <div className="flex justify-between font-bold text-slate-900">
                        <span>มัดจำที่ต้องชำระ ({slabDisplayPercent}%)</span>
                        <span>{deposit50Percent.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿</span>
                      </div>
                      <div className="flex justify-between text-slate-500 font-semibold">
                        <span>คงเหลือจ่ายวันส่งมอบ</span>
                        <span>{remaining50Percent.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* แถบปุ่มส่วนลด & คูปอง (สำหรับงานไม้ ZENSLABS) */}
            {hasSlabInCart && (Boolean(appliedCoupon) || totalSpecialDiscountAmount !== 0 ? (
              <div 
                onClick={() => setIsDiscountModalOpen(true)}
                className="p-2.5 bg-slate-100 hover:bg-slate-200/70 border border-slate-200 rounded-xl flex items-center justify-between cursor-pointer transition-colors my-2 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Ticket className="w-4 h-4 text-slate-700 shrink-0" />
                  <div className="flex items-center gap-1.5 truncate">
                    {appliedCoupon && (
                      <span className="font-bold text-slate-800 font-mono text-[10px] bg-white px-1.5 py-0.5 rounded border border-slate-200">
                        {appliedCoupon.code}
                      </span>
                    )}
                    <span className="font-black text-emerald-700">
                      ส่วนลด -฿{(couponDiscountAmount + (totalSpecialDiscountAmount > 0 ? totalSpecialDiscountAmount : 0)).toLocaleString()}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      setAppliedCoupon(null)
                      setCouponInput('')
                      setSpecialDiscountBaht('0')
                      setSpecialDiscountPercent('0')
                      toast.success('ล้างส่วนลดทั้งหมดแล้ว')
                    }}
                    className="p-1 hover:bg-slate-200 rounded-lg text-slate-400 hover:text-red-500 transition-colors"
                    title="ล้างส่วนลดทั้งหมด"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ) : (
              <div 
                onClick={() => setIsDiscountModalOpen(true)}
                className="p-2.5 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between cursor-pointer transition-colors my-2 text-xs"
              >
                <div className="flex items-center gap-2 text-slate-600 font-bold">
                  <Ticket className="w-4 h-4 text-slate-400" />
                  <span>ใส่คูปอง / ส่วนลดพิเศษท้ายบิล</span>
                </div>
                <div className="flex items-center gap-1 text-slate-700 font-bold text-[11px]">
                  <span>เพิ่มส่วนลด</span>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                </div>
              </div>
            ))}

            <div className="space-y-1.5 text-xs font-semibold text-slate-500 mb-4">
              <div className="flex justify-between"><span>ยอดรวมสินค้า</span><span>{totalOriginalPrice.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿</span></div>
              {promotionDiscountAmount > 0 && <div className="flex justify-between text-slate-700"><span>ส่วนลดสินค้า</span><span>- {promotionDiscountAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿</span></div>}
              {totalSetDiscountAmount > 0 && <div className="flex justify-between text-emerald-700 font-bold"><span>ส่วนลดเซ็ตโปรโมชั่น</span><span>- {totalSetDiscountAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿</span></div>}
              {couponDiscountAmount > 0 && (
                <div className="flex justify-between text-emerald-700 font-bold">
                  <span className="flex items-center gap-1.5">
                    {appliedCoupon?.isTopUp && (
                      <span className="bg-slate-200 text-slate-800 text-[9px] px-1.5 py-0.5 rounded font-black tracking-wide">
                        TOP-UP
                      </span>
                    )}
                    <span>ส่วนลดคูปอง ({appliedCoupon?.code})</span>
                  </span>
                  <span>- {couponDiscountAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿</span>
                </div>
              )}
              {totalSpecialDiscountAmount !== 0 && (
                <div className={`flex justify-between ${totalSpecialDiscountAmount > 0 ? 'text-slate-700' : 'text-emerald-700'}`}>
                  <span>{totalSpecialDiscountAmount > 0 ? 'ส่วนลดพิเศษ' : 'ปัดเศษเพิ่ม'}</span>
                  <span>{totalSpecialDiscountAmount > 0 ? '-' : '+'} {Math.abs(totalSpecialDiscountAmount).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿</span>
                </div>
              )}
              {deliveryFee > 0 && (
                <>
                  <div className="flex justify-between text-slate-700 font-bold">
                    <span className="flex items-center gap-1"><Truck className="w-3.5 h-3.5 text-slate-500" /> ค่าจัดส่ง</span>
                    <span>+ {deliveryFee.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿</span>
                  </div>
                  {isShippingWaived && (
                    <div className="flex justify-between text-emerald-700 font-bold">
                      <span className="flex items-center gap-1">ส่วนลดค่าจัดส่ง (ยอดสินค้าหลังลดครบ 20,000฿)</span>
                      <span>- {deliveryFee.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿</span>
                    </div>
                  )}
                </>
              )}
              {hasSlabInCart && (
                <div 
                  onClick={() => setIncludeWoodPermitFee(!includeWoodPermitFee)}
                  className={`flex justify-between items-center px-3 py-2 rounded-xl border transition-all cursor-pointer select-none ${
                    includeWoodPermitFee 
                      ? 'bg-amber-50/80 border-amber-300 text-amber-950 shadow-2xs' 
                      : 'bg-slate-50 border-slate-200 text-slate-400 hover:border-slate-300'
                  }`}
                >
                  <label className="flex items-center gap-2 cursor-pointer pointer-events-none">
                    <input 
                      type="checkbox"
                      checked={includeWoodPermitFee}
                      onChange={() => {}}
                      className="w-4 h-4 rounded text-amber-600 focus:ring-amber-500 border-slate-300 cursor-pointer pointer-events-auto"
                    />
                    <div className="flex flex-col">
                      <span className={`text-[11px] font-bold ${includeWoodPermitFee ? 'text-amber-900' : 'text-slate-500'}`}>
                        ค่าใบกำกับไม้ (Slab Permit Fee)
                      </span>
                      <span className="text-[9px] text-slate-400">
                        {includeWoodPermitFee ? 'คิดค่าใบกำกับไม้ (+฿5,000)' : 'ไม่คิดค่าใบกำกับไม้ (0 ฿)'}
                      </span>
                    </div>
                  </label>
                  <span className={`font-black text-xs ${includeWoodPermitFee ? 'text-amber-800' : 'text-slate-400 line-through'}`}>
                    {includeWoodPermitFee ? '+ 5,000.00 ฿' : '0.00 ฿'}
                  </span>
                </div>
              )}
              <div className="flex justify-between pt-1 border-t border-dashed border-slate-200"><span>ยอดก่อนภาษี (Subtotal)</span><span>{(grandTotal / 1.07).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿</span></div>
              <div className="flex justify-between"><span>ภาษีมูลค่าเพิ่ม (VAT 7%)</span><span>{(grandTotal - (grandTotal / 1.07)).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿</span></div>
            </div>
          </div>
          </div>

          <div className="p-4 pt-3 bg-white border-t border-slate-100 shrink-0">
            <div className="space-y-1.5 text-xs font-semibold text-slate-500 mb-3">
              <div className="flex justify-between text-xs font-bold text-slate-800">
                <span>ยอดสุทธิใบขาย (Grand Total)</span><span className="text-base text-slate-900 font-black">{grandTotal.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿</span>
              </div>
              {!hasSlabInCart && enableDeposit && cart.length > 0 && (
                <div className="flex justify-between text-[11px] font-bold text-amber-800 bg-amber-50/80 border border-amber-200/80 rounded-lg px-2.5 py-1">
                  <span>มัดจำ {slabDisplayPercent}%</span>
                  <span>{deposit50Percent.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿ (คงเหลือ {remaining50Percent.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿)</span>
                </div>
              )}
              {hasSlabInCart && (
                <div className="mt-3 p-3 bg-slate-100/80 border border-slate-200/90 rounded-2xl space-y-2">
                  <div className="flex items-center justify-between pb-1.5 border-b border-slate-200">
                    <span className="text-[11px] font-black text-slate-800 flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-slate-600" />
                      <span>{hasSlabInCart ? 'เงื่อนไขมัดจำงานไม้ ZENSLABS' : 'เงื่อนไขมัดจำ (TERRA)'}</span>
                    </span>
                    <span className="text-[10px] bg-slate-800 text-white font-bold px-2 py-0.5 rounded-md">
                      มัดจำ {slabDisplayPercent}%
                    </span>
                  </div>

                  {/* ปุ่มลัดเลือก % มัดจำ (50% - 100%) */}
                  <div className="flex items-center gap-1 pt-0.5">
                    {[50, 60, 70, 80, 100].map((pct) => {
                      const isActive = !hasCustomDepositBaht && Number(slabDepositPercent) === pct
                      return (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => {
                            setSlabDepositPercent(String(pct))
                            setSlabDepositCustomBaht('')
                          }}
                          className={`flex-1 py-1 rounded-lg text-[10px] font-bold transition-all cursor-pointer border ${
                            isActive
                              ? 'bg-[#1E293B] text-white border-[#1E293B] shadow-2xs'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {pct === 100 ? '100% (เต็ม)' : `${pct}%`}
                        </button>
                      )
                    })}
                  </div>

                  {/* ช่องกรอกปรับมัดจำเอง: ระบุเป็น % หรือ ระบุเป็นจำนวนเงินบาท */}
                  <div className="grid grid-cols-2 gap-1.5">
                    <div>
                      <label className="text-[9px] text-slate-500 font-bold block mb-0.5">ระบุ % มัดจำ (มาตรฐาน 50%)</label>
                      <div className="flex items-center bg-white border border-slate-200 focus-within:border-slate-800 rounded-lg px-2 py-1">
                        <input
                          type="number"
                          min={1}
                          max={100}
                          step="any"
                          value={hasCustomDepositBaht ? slabDisplayPercent : slabDepositPercent}
                          onChange={(e) => {
                            setSlabDepositCustomBaht('')
                            setSlabDepositPercent(e.target.value)
                          }}
                          onBlur={() => {
                            const val = Number(slabDepositPercent)
                            if (isNaN(val) || val <= 0) setSlabDepositPercent('50')
                            else if (val > 100) setSlabDepositPercent('100')
                          }}
                          className="w-full text-[11px] font-bold text-slate-800 outline-none bg-transparent"
                        />
                        <span className="text-[10px] text-slate-400 font-bold ml-1">%</span>
                      </div>
                    </div>
                    <div>
                      <label className="text-[9px] text-slate-500 font-bold block mb-0.5">หรือระบุยอดมัดจำ (฿)</label>
                      <div className="flex items-center bg-white border border-slate-200 focus-within:border-slate-800 rounded-lg px-2 py-1">
                        <span className="text-[10px] text-slate-400 font-bold mr-1">฿</span>
                        <input
                          type="number"
                          min={0}
                          max={grandTotal}
                          step="any"
                          placeholder={minDeposit50Baht.toFixed(0)}
                          value={slabDepositCustomBaht}
                          onChange={(e) => setSlabDepositCustomBaht(e.target.value)}
                          className="w-full text-[11px] font-bold text-slate-800 outline-none bg-transparent placeholder:font-normal placeholder:text-slate-300"
                        />
                      </div>
                    </div>
                  </div>

                  {isDepositUnderMinimum && (
                    <div className="text-[10px] text-amber-700 font-medium bg-amber-50 border border-amber-200 px-2 py-1 rounded-lg flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3 shrink-0" />
                      <span>ยอดมัดจำตามตกลง (มาตรฐาน 50% คือ ฿{minDeposit50Baht.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})</span>
                    </div>
                  )}

                  <div className="flex justify-between items-center text-xs pt-1 border-t border-slate-200/80">
                    <span className="font-bold text-slate-700">ยอดมัดจำ ({slabDisplayPercent}%):</span>
                    <span className="font-black text-sm text-slate-900">
                      {deposit50Percent.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-[11px] text-slate-600">
                    <span>คงเหลือชำระวันส่งมอบ:</span>
                    <span className="font-bold text-slate-700">
                      {remaining50Percent.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿
                    </span>
                  </div>
                  <p className="text-[9px] text-slate-500 mt-0.5 font-medium leading-tight">
                    * {hasSlabInCart ? (includeWoodPermitFee ? 'รวมค่าใบกำกับไม้ ฿5,000.00 แล้ว ' : 'ไม่คิดค่าใบกำกับไม้ ') : ''}(ค่าเริ่มต้นมาตรฐาน 50% หรือปรับยอดมัดจำตามที่ตกลงกับลูกค้า)
                  </p>
                </div>
              )}

              {/* 💰 ตัวเลือกสถานะรับเงินมัดจำ & เตือนตัดสต็อกทันที */}
              {isDepositActive && cart.length > 0 && (
                <div className="mt-2.5 p-2.5 bg-white border border-slate-200 rounded-xl space-y-2">
                  <div className="text-[10px] font-black text-slate-700 flex items-center justify-between">
                    <span>สถานะการรับเงินมัดจำ</span>
                    <span className="text-[9px] font-semibold text-slate-400">ตัดได้ทั้งหน้านี้และหน้าจัดส่ง</span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setDepositPaidNow(false)}
                      className={`py-1.5 px-2 rounded-lg text-[10px] font-bold border transition-all cursor-pointer text-center ${
                        !depositPaidNow
                          ? 'bg-amber-50 text-amber-800 border-amber-300 shadow-2xs'
                          : 'bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      ⏳ ยังไม่รับมัดจำ
                    </button>
                    <button
                      type="button"
                      onClick={() => setDepositPaidNow(true)}
                      className={`py-1.5 px-2 rounded-lg text-[10px] font-bold border transition-all cursor-pointer text-center ${
                        depositPaidNow
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-emerald-50 hover:text-emerald-700'
                      }`}
                    >
                      ✅ รับมัดจำแล้ว (ตัดสต็อก)
                    </button>
                  </div>
                  {depositPaidNow && (
                    <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-[10px] text-emerald-900 font-semibold flex items-start gap-1.5 leading-snug">
                      <AlertTriangle className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                      <span>
                        ระบบจะบันทึกว่ารับเงินมัดจำ ฿{deposit50Percent.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} แล้ว และ<strong>ตัดสต็อกสินค้าทันที</strong>ที่กดสร้างบิล (ยอดค้างรับ ฿{remaining50Percent.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* ปุ่มสร้างใบเสนอราคา */}
            <div className="flex flex-col gap-2">
              {cart.some(item => !item.price || Number(item.price) <= 0) && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-[11px] font-bold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                  <span>ไม่สามารถสร้างใบเสนอราคาได้: มีสินค้าที่ยังไม่ได้ตั้งราคา (0 ฿) กรุณาตั้งราคาก่อน</span>
                </div>
              )}
              {cart.length > 0 && !cart.some(item => !item.price || Number(item.price) <= 0) && grandTotal <= 0 && (
                <div className="p-2.5 bg-slate-100 border border-slate-200 rounded-xl text-slate-700 text-[11px] font-bold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-slate-600" />
                  <span>ยอดสุทธิของใบเสนอราคาต้องมากกว่า 0 บาท</span>
                </div>
              )}
              <button
                type="button"
                onClick={() => setIsPreviewQuoteOpen(true)}
                disabled={submitting || cart.length === 0}
                className="w-full py-2.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 rounded-xl font-bold text-xs transition-all disabled:opacity-40 cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Eye className="w-4 h-4 text-slate-500" /> ดูตัวอย่างใบเสนอราคา
              </button>
              <button
                onClick={handlePreCheckout}
                disabled={submitting || cart.length === 0}
                className="w-full py-3.5 bg-[#1E293B] hover:bg-slate-800 text-white rounded-xl font-bold text-xs transition-all shadow-md shadow-slate-200 disabled:opacity-40 disabled:shadow-none cursor-pointer flex items-center justify-center gap-1.5"
              >
                {submitting ? 'กำลังบันทึกข้อมูลออเดอร์...' : (
                  cart.some(item => !item.price || Number(item.price) <= 0) ? (
                    <><AlertTriangle className="w-4 h-4" /> มีสินค้า 0 ฿ (ต้องตั้งราคาก่อนสร้างใบเสนอราคา)</>
                  ) : editOrderId ? (
                    <><Save className="w-4 h-4" /> บันทึกการแก้ไขบิล</>
                  ) : (
                    <><Save className="w-4 h-4" /> สร้างใบเสนอราคา</>
                  )
                )}
              </button>
            </div>

          </div>
        </div>
      </div>
    </div>

      {/* Modal ข้อมูลลูกค้า */}
      {isCustomerFormOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm px-4">
          <div className="bg-white w-full max-w-2xl rounded-3xl shadow-2xl flex flex-col max-h-[92vh] overflow-hidden animate-in fade-in zoom-in-95 duration-200">
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-slate-100 bg-slate-50 flex justify-between items-center">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-slate-200/80 text-slate-700 flex items-center justify-center">
                  {saleMode === 'DELIVERY' ? <Truck className="w-5 h-5" /> : <Store className="w-5 h-5" />}
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-800">
                    {saleMode === 'DELIVERY' ? 'ระบุข้อมูลสำหรับจัดส่งสินค้า' : 'ระบุข้อมูลลูกค้ารับหน้าร้าน'}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    {saleMode === 'DELIVERY' ? 'กรอกที่อยู่ปลายทาง พร้อมค่าจัดส่งและพิกัดแผนที่' : 'บันทึกชื่อลูกค้าและค่าบริการ (ถ้ามี)'}
                  </p>
                </div>
              </div>
              <button 
                onClick={() => setIsCustomerFormOpen(false)} 
                className="text-slate-400 hover:text-slate-700 p-1.5 bg-white rounded-xl shadow-xs border border-slate-200 hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            
            {/* Modal Body */}
            <div className="p-6 overflow-y-auto space-y-4">
              {/* แถบสลับประเภทลูกค้า: บุคคลธรรมดา / นิติบุคคล */}
              <div className="flex bg-slate-100 p-1.5 rounded-2xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setCustomerType('INDIVIDUAL')}
                  className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer ${
                    customerType === 'INDIVIDUAL'
                      ? 'bg-white text-slate-900 shadow-sm border border-slate-200/80'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <User className="w-4 h-4" />
                  <span>บุคคลธรรมดา</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCustomerType('CORPORATE')
                    if (!companyAddress.trim() && shippingAddress.trim() && shippingAddress !== '-') {
                      setCompanyAddress(shippingAddress.trim())
                    }
                  }}
                  className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer ${
                    customerType === 'CORPORATE'
                      ? 'bg-[#1E293B] text-white shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <Building2 className="w-4 h-4" />
                  <span>นิติบุคคล (บริษัท / หจก.)</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* 1. เลข Invoice / รหัสออเดอร์ */}
                <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 flex flex-col justify-between">
                  <label className="mb-1.5 flex items-center justify-between text-[11px] font-bold text-slate-700">
                    <span className="flex items-center gap-1"><FileText className="w-3.5 h-3.5 text-slate-500" /> เลข Invoice / รหัสบิล</span>
                    <span className="text-[9px] font-semibold text-slate-600 bg-slate-200/70 px-1.5 py-0.5 rounded">ระบุเองได้</span>
                  </label>
                  <input
                    type="text"
                    placeholder="เว้นว่างเพื่อให้ระบบสร้างเลข INV อัตโนมัติ"
                    value={customOrderCode}
                    onChange={e => setCustomOrderCode(e.target.value.toUpperCase().replace(/\s/g, ''))}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs uppercase outline-none transition-colors focus:border-slate-400 font-bold"
                  />
                  <p className="mt-1.5 text-[9px] leading-tight text-slate-400">
                    {editOrderId ? 'แก้เลขได้ขณะที่บิลยังรอชำระเงิน' : 'เลขต้องไม่ซ้ำ หากเว้นว่างระบบจะสร้างให้อัตโนมัติ'}
                  </p>
                </div>

                {/* 2. ค่าจัดส่ง / ค่าบริการส่ง (บาท) */}
                <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 flex flex-col justify-between">
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                      <Truck className="w-4 h-4 text-slate-500" />
                      <span>ค่าจัดส่ง / ค่าบริการส่ง (บาท)</span>
                    </label>
                    <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-slate-200/70 text-slate-700">
                      {isShippingWaived && deliveryFee > 0
                        ? `฿${deliveryFee.toLocaleString()} (ไม่คิดค่าส่งลูกค้า)`
                        : deliveryFee > 0
                          ? `฿${deliveryFee.toLocaleString()}`
                          : '0 ฿'}
                    </span>
                  </div>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-bold text-xs">฿</span>
                    <input
                      type="number"
                      min="0"
                      placeholder="0"
                      value={shippingCost}
                      onChange={e => {
                        const val = e.target.value;
                        if (val === '') {
                          setShippingCost('');
                        } else {
                          const cleanVal = val.length > 1 && val.startsWith('0') && !val.includes('.') ? val.replace(/^0+/, '') : val;
                          setShippingCost(cleanVal || '0');
                        }
                      }}
                      className="w-full rounded-xl border border-slate-200 bg-white pl-7 pr-3 py-2 text-xs font-black text-slate-800 outline-none transition-colors focus:border-slate-400"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                    {[0, 50, 100, 150, 200, 300, 500].map(amt => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setShippingCost(amt === 0 ? '0' : amt.toString())}
                        className={`px-2 py-0.5 rounded-lg text-[9px] font-bold transition-all cursor-pointer ${
                          deliveryFee === amt
                            ? 'bg-[#1E293B] text-white shadow-xs'
                            : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 hover:border-slate-300'
                        }`}
                      >
                        {amt === 0 ? '0฿' : `${amt}฿`}
                      </button>
                    ))}
                  </div>

                  {isOrderOver20k && (
                    <div className="mt-2.5 p-2 rounded-xl bg-white border border-slate-200 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Info className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        <span className="text-[10px] font-semibold text-slate-700 leading-tight">
                          ยอดสินค้าสุทธิหลังหักส่วนลดครบ 20,000 ฿ ขึ้นไป ไม่คิดค่าส่งกับลูกค้า (บันทึกเฉพาะข้อมูลต้นทุน)
                        </span>
                      </div>
                      <label className="flex items-center gap-1.5 cursor-pointer shrink-0">
                        <input
                          type="checkbox"
                          checked={waiveShippingFee}
                          onChange={e => setWaiveShippingFee(e.target.checked)}
                          className="rounded text-slate-800 focus:ring-slate-500 w-3.5 h-3.5 cursor-pointer"
                        />
                        <span className="text-[10px] font-bold text-slate-800">ยกเว้นเก็บลูกค้า</span>
                      </label>
                    </div>
                  )}
                </div>
              </div>

              {customerType === 'CORPORATE' ? (
                /* ================= ข้อมูลนิติบุคคล (บริษัท / หจก.) ================= */
                <div className="rounded-2xl border border-blue-200 bg-blue-50/40 p-4 space-y-4">
                  <div className="flex items-center justify-between pb-2 border-b border-blue-200/60">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 bg-blue-600 text-white rounded-lg">
                        <Building2 className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="text-xs font-bold text-slate-900">ข้อมูลนิติบุคคล (ออกใบเสนอราคา / ใบกำกับภาษี)</h4>
                        <p className="text-[10px] text-slate-500">ข้อมูลจะถูกนำไปพิมพ์ลงในเอกสารอย่างเป็นทางการ</p>
                      </div>
                    </div>
                    <span className="text-[9.5px] font-bold bg-blue-100 text-blue-800 px-2 py-0.5 rounded-md border border-blue-200">
                      นิติบุคคล
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {/* ชื่อนิติบุคคล (ไทย) */}
                    <div>
                      <label className="text-[11px] font-bold text-slate-800 mb-1 block">
                        ชื่อนิติบุคคล / บริษัท (ภาษาไทย) <span className="text-red-500">*</span>
                      </label>
                      <input 
                        type="text" 
                        placeholder="เช่น บริษัท เอบีซี ดีไซน์ จำกัด" 
                        value={companyNameTh} 
                        onChange={e => setCompanyNameTh(e.target.value)} 
                        className="w-full text-xs p-2.5 bg-white rounded-xl border border-slate-200 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-100 font-semibold text-slate-900" 
                      />
                    </div>

                    {/* ชื่อนิติบุคคล (อังกฤษ) */}
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 mb-1 block">
                        ชื่อนิติบุคคล / บริษัท (ภาษาอังกฤษ) <span className="text-[10px] font-normal text-slate-400">(ไม่บังคับ)</span>
                      </label>
                      <input 
                        type="text" 
                        placeholder="เช่น ABC DESIGN CO., LTD." 
                        value={companyNameEn} 
                        onChange={e => setCompanyNameEn(e.target.value)} 
                        className="w-full text-xs p-2.5 bg-white rounded-xl border border-slate-200 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-100" 
                      />
                    </div>

                    {/* เลขประจำตัวผู้เสียภาษี 13 หลัก */}
                    <div>
                      <div className="flex justify-between items-end mb-1">
                        <label className="text-[11px] font-bold text-slate-800 block">
                          เลขประจำตัวผู้เสียภาษี (Tax ID 13 หลัก)
                        </label>
                        <span className={`text-[10px] font-bold font-mono ${taxId.length === 13 ? 'text-emerald-600' : 'text-slate-400'}`}>
                          {taxId.length}/13
                        </span>
                      </div>
                      <input 
                        type="text" 
                        placeholder="เลข 13 หลัก..." 
                        value={taxId} 
                        onChange={e => setTaxId(e.target.value.replace(/\D/g, ''))} 
                        maxLength={13} 
                        className="w-full text-xs p-2.5 bg-white rounded-xl border border-slate-200 font-mono tracking-wider font-bold outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-100" 
                      />
                    </div>

                    {/* สำนักงานใหญ่ / สาขา */}
                    <div>
                      <label className="text-[11px] font-bold text-slate-800 mb-1 block">
                        สำนักงานใหญ่ / สาขา
                      </label>
                      <div className="flex items-center gap-2">
                        <div className="flex bg-white p-0.5 rounded-xl border border-slate-200 shrink-0">
                          <button
                            type="button"
                            onClick={() => setBranchType('HEAD_OFFICE')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                              branchType === 'HEAD_OFFICE'
                                ? 'bg-[#1E293B] text-white shadow-2xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            สำนักงานใหญ่
                          </button>
                          <button
                            type="button"
                            onClick={() => setBranchType('BRANCH')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                              branchType === 'BRANCH'
                                ? 'bg-[#1E293B] text-white shadow-2xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            สาขา
                          </button>
                        </div>
                        {branchType === 'BRANCH' && (
                          <input
                            type="text"
                            placeholder="รหัสสาขา 5 หลัก (00001)..."
                            value={branchCode}
                            onChange={e => setBranchCode(e.target.value.replace(/\D/g, ''))}
                            maxLength={5}
                            className="w-full text-xs p-2 bg-white rounded-xl border border-slate-200 font-mono outline-none focus:border-blue-500"
                          />
                        )}
                      </div>
                    </div>

                    {/* ที่อยู่บริษัทตาม ภ.พ.20 */}
                    <div className="sm:col-span-2">
                      <label className="text-[11px] font-bold text-slate-800 mb-1 block">
                        ที่อยู่บริษัท (ตาม ภ.พ.20 สำหรับออกใบกำกับภาษี) <span className="text-red-500">*</span>
                      </label>
                      <textarea 
                        placeholder="ระบุที่อยู่บริษัท เลขที่ตั้ง ซอย ถนน ตำบล อำเภอ จังหวัด รหัสไปรษณีย์..." 
                        value={companyAddress} 
                        onChange={e => {
                          setCompanyAddress(e.target.value)
                          if (sameAsCompanyAddress) {
                            setShippingAddress(e.target.value)
                          }
                        }} 
                        rows={2} 
                        className="w-full text-xs p-2.5 bg-white rounded-xl border border-slate-200 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-100 resize-none font-medium text-slate-800" 
                      />
                    </div>

                    {/* ชื่อผู้ติดต่อ / ฝ่ายจัดซื้อ */}
                    <div>
                      <label className="text-[11px] font-bold text-slate-800 mb-1 block">
                        ชื่อผู้ติดต่อ / ฝ่ายจัดซื้อ (Contact Person)
                      </label>
                      <input 
                        type="text" 
                        placeholder="เช่น คุณสมชาย (ฝ่ายจัดซื้อ)..." 
                        value={shippingName} 
                        onChange={e => setShippingName(e.target.value)} 
                        className="w-full text-xs p-2.5 bg-white rounded-xl border border-slate-200 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-100" 
                      />
                    </div>

                    {/* เบอร์โทรติดต่อ */}
                    <div>
                      <label className="text-[11px] font-bold text-slate-800 mb-1 block">
                        เบอร์โทรศัพท์ติดต่อ <span className="text-red-500">*</span>
                      </label>
                      <input 
                        type="text" 
                        placeholder="เบอร์โทรผู้ติดต่อหรือเบอร์บริษัท..." 
                        value={shippingPhone} 
                        onChange={e => setShippingPhone(e.target.value)} 
                        className="w-full text-xs p-2.5 bg-white rounded-xl border border-slate-200 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-100" 
                      />
                    </div>

                    {/* สถานที่จัดส่งสินค้า */}
                    <div className="sm:col-span-2 pt-2 border-t border-blue-200/60">
                      <label className="flex items-center gap-2 cursor-pointer mb-2 select-none">
                        <input 
                          type="checkbox"
                          checked={sameAsCompanyAddress}
                          onChange={e => {
                            setSameAsCompanyAddress(e.target.checked)
                            if (e.target.checked) {
                              setShippingAddress(companyAddress)
                            }
                          }}
                          className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 border-slate-300 cursor-pointer"
                        />
                        <span className="text-xs font-bold text-slate-800">
                          สถานที่จัดส่งคือที่อยู่เดียวกับที่อยู่บริษัท
                        </span>
                      </label>
                      
                      {!sameAsCompanyAddress && (
                        <div>
                          <label className="text-[11px] font-bold text-slate-700 mb-1 block">
                            ที่อยู่สำหรับจัดส่งหน้างาน / ไซต์งาน / โครงการ <span className="text-red-500">*</span>
                          </label>
                          <textarea 
                            placeholder="ระบุสถานที่จัดส่งปลายทาง หรือไซต์งาน..." 
                            value={shippingAddress} 
                            onChange={e => setShippingAddress(e.target.value)} 
                            rows={2} 
                            className="w-full text-xs p-2.5 bg-white rounded-xl border border-slate-200 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-100 resize-none text-slate-800" 
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                /* ================= ข้อมูลบุคคลธรรมดา ================= */
                <div className="space-y-4">
                  <button
                    type="button"
                    onClick={() => {
                      setShippingPhone('-')
                      setShippingAddress('-')
                      if (!shippingName.trim()) {
                        setShippingName('ลูกค้าทั่วไป')
                      }
                    }}
                    className="w-full text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 py-2.5 px-4 rounded-xl font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <User className="w-3.5 h-3.5 text-slate-500" />
                    <span>ลูกค้าทั่วไป ไม่ระบุเบอร์โทร/ที่อยู่ (ใส่ &quot;-&quot;)</span>
                  </button>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {/* ชื่อลูกค้า/ผู้รับ */}
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 mb-1 block">
                        ชื่อลูกค้า/ผู้รับ <span className="text-red-500">*</span>
                      </label>
                      <input 
                        type="text" 
                        placeholder="ระบุชื่อลูกค้า..." 
                        value={shippingName} 
                        onChange={e => setShippingName(e.target.value)} 
                        className="w-full text-xs p-3 bg-slate-50 rounded-xl border border-slate-200 outline-none focus:border-slate-400 focus:bg-white transition-colors" 
                      />
                    </div>

                    {/* เบอร์โทรศัพท์ติดต่อ */}
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 mb-1 block">
                        เบอร์โทรศัพท์ติดต่อ <span className="text-red-500">*</span>
                      </label>
                      <input 
                        type="text" 
                        placeholder="ระบุเบอร์โทร..." 
                        value={shippingPhone} 
                        onChange={e => setShippingPhone(e.target.value)} 
                        className="w-full text-xs p-3 bg-slate-50 rounded-xl border border-slate-200 outline-none focus:border-slate-400 focus:bg-white transition-colors" 
                      />
                    </div>

                    {/* ที่อยู่จัดส่ง/ที่อยู่ลูกค้า */}
                    <div className="sm:col-span-2">
                      <label className="text-[11px] font-bold text-slate-700 mb-1 block">
                        ที่อยู่จัดส่ง / ที่อยู่ลูกค้า <span className="text-red-500">*</span>
                      </label>
                      <textarea 
                        placeholder="บ้านเลขที่, ซอย, ถนน, ตำบล, อำเภอ, จังหวัด, รหัสไปรษณีย์..." 
                        value={shippingAddress} 
                        onChange={e => setShippingAddress(e.target.value)} 
                        rows={3} 
                        className="w-full text-xs p-3 bg-slate-50 rounded-xl border border-slate-200 outline-none focus:border-slate-400 focus:bg-white transition-colors resize-none" 
                      />
                    </div>
                  </div>
                </div>
              )}
              
              {/* 7. ส่วนปักหมุดแผนที่ (เฉพาะจัดส่ง) */}
              {saleMode === 'DELIVERY' && (
                <div className="pt-4 border-t border-slate-100 space-y-3">
                  <label className="text-xs font-bold text-slate-700 block">ปักหมุดแผนที่สำหรับไรเดอร์ / ขนส่ง</label>
                  {latitude && longitude ? (
                    <div className="w-full h-36 bg-slate-100 rounded-2xl overflow-hidden border border-slate-200 relative shadow-inner">
                      <iframe
                        title="Mini Map Preview"
                        width="100%"
                        height="100%"
                        frameBorder="0"
                        scrolling="no"
                        src={`https://www.openstreetmap.org/export/embed.html?bbox=${longitude-0.002},${latitude-0.002},${longitude+0.002},${latitude+0.002}&layer=mapnik&marker=${latitude},${longitude}`}
                        className="pointer-events-none" 
                      />
                      <div className="absolute bottom-2 right-2 bg-white/90 backdrop-blur-sm px-2 py-1 rounded-md text-[9px] font-bold text-slate-700 shadow-sm border border-slate-200">
                        พิกัดถูกบันทึกแล้ว
                      </div>
                    </div>
                  ) : (
                    <div className="w-full h-24 bg-slate-50 rounded-2xl border border-dashed border-slate-300 flex flex-col items-center justify-center text-slate-400 gap-2">
                      <MapPin className="w-5 h-5 text-slate-300" />
                      <span className="text-[11px] font-medium">ยังไม่ได้ปักหมุดแผนที่บน Google Maps</span>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowMap(true)}
                    className={`w-full flex items-center justify-center gap-1.5 p-3 text-xs font-bold rounded-xl border transition-all cursor-pointer ${
                      latitude && longitude 
                        ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50' 
                        : 'bg-slate-100 border-slate-200 text-slate-800 hover:bg-slate-200 shadow-2xs'
                    }`}
                  >
                    <MapPin className="w-4 h-4" />
                    {latitude && longitude ? 'แก้ไขจุดปักหมุดแผนที่' : 'เปิดแผนที่เพื่อปักหมุดลูกค้าตอนนี้'}
                  </button>
                </div>
              )}
            </div>
            
            {/* Modal Footer */}
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-slate-500 flex-wrap">
                <span>สินค้า: <strong className="text-slate-700">฿{totalFinalPrice.toLocaleString()}</strong></span>
                <span>·</span>
                <span>ค่าส่ง: <strong className="text-slate-700">
                  {isShippingWaived && deliveryFee > 0 
                    ? `0 ฿ (ต้นทุน ฿${deliveryFee.toLocaleString()})` 
                    : deliveryFee > 0 
                      ? `฿${deliveryFee.toLocaleString()}` 
                      : '0 ฿'}
                </strong></span>
                <span>·</span>
                <span>สุทธิ: <strong className="text-slate-900 font-black text-sm">฿{grandTotal.toLocaleString()}</strong></span>
              </div>
              <button 
                onClick={() => {
                  setIsCustomerFormOpen(false)
                  setTimeout(() => handlePreCheckout(), 100)
                }} 
                className="w-full sm:w-auto px-6 py-2.5 bg-[#1E293B] hover:bg-slate-800 text-white rounded-xl font-bold text-xs transition-colors shadow-sm cursor-pointer"
              >
                บันทึกข้อมูลและดำเนินการต่อ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal แจ้งเตือนสต็อกสาขาอื่น */}
      {nearbyModal.isOpen && nearbyModal.product && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm px-4">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden flex flex-col border border-slate-200">
            <div className="p-4 px-5 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <h3 className="font-bold text-slate-800 text-sm flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-slate-600" /> สินค้าสาขาเราหมดแล้ว
              </h3>
              <button onClick={() => setNearbyModal({ isOpen: false, product: null, nearbyStocks: [], isLoading: false })} className="text-slate-400 hover:text-slate-700 font-bold">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5">
              <p className="text-sm font-bold text-slate-800 mb-1">{nearbyModal.product.name}</p>
              <p className="text-xs text-slate-500 mb-4 font-mono">รหัส: {nearbyModal.product.sku}</p>
              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-slate-500" /> พบสินค้าในสาขาอื่น (คลิกเพื่อดึงของมาส่งบ้านลูกค้า):
                </p>
                {nearbyModal.isLoading ? (
                  <div className="flex items-center justify-center py-8 gap-2 text-slate-400 font-bold text-xs">
                    <span className="animate-spin rounded-full h-4 w-4 border-2 border-slate-300 border-t-slate-800" />
                    กำลังตรวจสอบสต็อกสาขาอื่น...
                  </div>
                ) : nearbyModal.nearbyStocks.length === 0 ? (
                  <div className="text-center py-8 text-slate-500 font-semibold text-xs border border-dashed border-slate-200 rounded-xl bg-slate-50/50 flex flex-col items-center justify-center gap-1.5">
                    <AlertTriangle className="w-5 h-5 text-slate-400" />
                    ไม่พบสินค้านี้ในคลังของสาขาอื่นเลยครับ
                  </div>
                ) : (
                  nearbyModal.nearbyStocks.map((stock: any) => {
                    const displayAmount = stock.available_qty ?? stock.qty ?? stock.quantity ?? '?'
                    return (
                      <button
                        key={stock.branch_id || stock.id || Math.random()}
                        onClick={() => handleSelectNearbyBranch(stock)}
                        className="w-full flex justify-between items-center bg-white border border-slate-200 hover:border-slate-900 hover:bg-slate-50 p-3 rounded-xl transition-all cursor-pointer group shadow-2xs"
                      >
                        <span className="text-xs font-bold text-slate-700 group-hover:text-slate-900">
                          {stock.branch_name || 'ไม่ทราบชื่อสาขา'}
                        </span>
                        <span className="text-xs font-black text-slate-800 bg-slate-100 group-hover:bg-slate-900 group-hover:text-white px-2.5 py-1 rounded-md border border-slate-200 transition-colors">
                          มี {displayAmount} ชิ้น
                        </span>
                      </button>
                    )
                  })
                )}
              </div>
            </div>
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex flex-col gap-2">
              <button
                onClick={() => {
                  if (nearbyModal.product) {
                    addToCart(nearbyModal.product, 1, undefined, true)
                    setNearbyModal({ isOpen: false, product: null, nearbyStocks: [], isLoading: false })
                  }
                }}
                className="w-full py-2.5 bg-[#1E293B] hover:bg-slate-800 text-white rounded-xl font-bold text-xs transition-all cursor-pointer shadow-xs flex items-center justify-center gap-1.5"
              >
                <FileText className="w-3.5 h-3.5" /> เพิ่มลงตะกร้าสาขาเรา (สต็อก 0 เพื่อออกใบเสนอราคา)
              </button>
              <button onClick={() => setNearbyModal({ isOpen: false, product: null, nearbyStocks: [], isLoading: false })} className="w-full py-2 bg-white border border-slate-200 text-slate-600 rounded-xl font-bold text-xs hover:bg-slate-100 transition-all cursor-pointer">
                ยกเลิก / ปิดหน้าต่าง
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal ตัวอย่างใบเสนอราคา (ยังไม่บันทึกเข้าระบบ) */}
      {isPreviewQuoteOpen && cart.length > 0 && (() => {
        const previewQuoteData = {
          order_code: 'PREVIEW-DRAFT',
          status: 'PENDING',
          created_at: new Date().toISOString(),
          branch_id: myBranchId,
          branches: branches.find(b => b.id === myBranchId) || null,
          sale_mode: saleMode,
          customer_type: customerType,
          shipping_name: shippingName.trim() || 'ลูกค้าทั่วไป (ตัวอย่าง)',
          shipping_phone: shippingPhone.trim() || '-',
          shipping_address: saleMode === 'TAKE_AWAY'
            ? `[รับหน้าร้าน] ${shippingAddress.trim() || '-'}`
            : (shippingAddress.trim() || '-'),
          company_name_th: companyNameTh.trim() || null,
          company_name_en: companyNameEn.trim() || null,
          company_address: companyAddress.trim() || null,
          tax_id: taxId.trim() || null,
          branch_type: customerType === 'CORPORATE' ? branchType : undefined,
          branch_code: (customerType === 'CORPORATE' && branchType === 'BRANCH') ? branchCode.trim() : undefined,
          subtotal: totalOriginalPrice,
          discount_amount: totalDiscountAmount,
          special_discount_percent: Number(specialDiscountPercent || 0),
          special_discount_baht: Number(specialDiscountBaht || 0),
          total_amount: grandTotal,
          vat_amount: grandTotal - (grandTotal / 1.07),
          is_deposit_order: isDepositActive,
          deposit_percent: isDepositActive ? slabDisplayPercent : undefined,
          deposit_amount: isDepositActive ? slabDepositAmount : undefined,
          wood_permit_fee: woodPermitFee,
          discount_snapshot: {
            shipping_cost: deliveryFee,
            shipping_waived: isShippingWaived,
            special_discount: {
              percent: Number(specialDiscountPercent || 0),
              baht: Number(specialDiscountBaht || 0),
            },
            coupon: appliedCoupon
              ? { code: appliedCoupon.code, discount_amount: couponDiscountAmount }
              : null,
            set_discount_amount: totalSetDiscountAmount,
            is_slab_order: hasSlabInCart,
            is_deposit_order: isDepositActive,
            wood_permit_fee: woodPermitFee,
            deposit_percent: isDepositActive ? slabDisplayPercent : undefined,
            deposit_amount: isDepositActive ? slabDepositAmount : undefined,
            item_discounts: cart
              .filter(i => i.original_price > i.price)
              .map(i => ({
                product_id: i.id,
                fulfill_branch_id: i.fulfill_branch_id,
                qty: i.quantity,
                original_price: i.original_price,
                price: i.price,
                discount_amount_per_piece: i.original_price - i.price,
              })),
          },
          order_items: cart.map(item => ({
            product_id: item.id,
            qty: item.quantity,
            price_at_sale: item.price,
            original_price: item.original_price,
            discount_amount_per_piece: Math.max(0, item.original_price - item.price),
            fulfill_branch_id: item.fulfill_branch_id,
            fulfill_branch: {
              id: item.fulfill_branch_id,
              branch_name: item.fulfill_branch_name,
            },
            products: {
              id: item.id,
              name: item.name,
              sku: item.sku,
              price: item.original_price,
              image_url: item.image_url,
              specs: item.specs,
              collection_groups: item.product_sup ? { product_sup: item.product_sup } : null,
              stock: (item.stocks || []).map(s => ({ branch_id: s.branch_id, qty: s.qty })),
            },
          })),
        }

        return (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex flex-col items-center justify-center p-3 sm:p-6">
            <div className="bg-neutral-100 w-full max-w-5xl h-[92vh] rounded-3xl shadow-2xl flex flex-col overflow-hidden border border-slate-200">
              {/* Header Bar */}
              <div className="px-5 py-3.5 bg-white border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
                    <Eye className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">ตัวอย่างใบเสนอราคา</h3>
                    <p className="text-[11px] text-amber-700 font-medium">เอกสารร่างตัวอย่าง — ยังไม่ได้บันทึกเข้าระบบและยังไม่ตัดสต็อก</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsPreviewQuoteOpen(false)
                      handlePreCheckout()
                    }}
                    className="px-3.5 py-2 bg-[#1E293B] hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5"
                  >
                    <Save className="w-3.5 h-3.5" /> สร้างใบเสนอราคาจริง
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsPreviewQuoteOpen(false)}
                    className="p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-xl transition-all cursor-pointer"
                    aria-label="ปิดตัวอย่างใบเสนอราคา"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Scrollable A4 Preview Area (สัดส่วนเดียวกับ PrintDispatchModal จริง) */}
              <div className="flex-1 overflow-y-auto p-4 sm:p-8 flex justify-center items-start">
                <div className="relative w-full max-w-[850px] h-fit">
                  <PrintDispatchDocument
                    data={previewQuoteData}
                    className="w-full px-8 py-8 shadow-[0_0_40px_rgba(0,0,0,0.08)] min-h-[1050px] rounded-2xl"
                  />

                  {/* ลายน้ำคาดเฉียง "ตัวอย่าง" พร้อมเส้นขีดบน-ล่าง */}
                  <div className="pointer-events-none select-none absolute inset-0 flex items-center justify-center overflow-hidden z-20">
                    <div className="-rotate-[26deg] border-y-[5px] border-rose-600/35 px-16 py-3 bg-white/10">
                      <span className="block text-6xl sm:text-8xl font-black tracking-[0.18em] text-rose-600/30 whitespace-nowrap">
                        ตัวอย่าง
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )
      })()}

      {/* Modal ยืนยันการสร้างใบเสนอราคา */}
      {isConfirmCheckoutOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm px-4">
          <div className="bg-white w-full max-w-sm rounded-2xl shadow-2xl overflow-hidden flex flex-col p-6 items-center text-center border border-slate-200">
            <div className="w-14 h-14 bg-slate-100 text-slate-800 rounded-2xl flex items-center justify-center mb-4 border border-slate-200">
              <FileText className="w-7 h-7" />
            </div>
            <h3 className="font-bold text-slate-900 text-base mb-1.5">
              {editOrderId ? 'ยืนยันบันทึกการแก้ไขบิล?' : 'ยืนยันสร้างใบเสนอราคา?'}
            </h3>
            <p className="text-slate-500 text-xs mb-4 px-3 leading-relaxed">
              กรุณาตรวจสอบรายการสินค้าและยอดเงินให้ถูกต้องก่อนกดยืนยัน ระบบจะทำการบันทึกบิลและตัดสต็อกทันที
            </p>

            {/* สรุปยอดเงินในโมดอลยืนยัน */}
            <div className="w-full mb-4 bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs space-y-1.5 text-left">
              <div className="flex justify-between text-slate-500">
                <span>ยอดรวมสินค้า:</span>
                <span className="font-semibold text-slate-700">{totalFinalPrice.toLocaleString()} ฿</span>
              </div>
              {deliveryFee > 0 && (
                <>
                  <div className="flex justify-between text-slate-700 font-bold">
                    <span className="flex items-center gap-1"><Truck className="w-3.5 h-3.5 text-slate-500" /> ค่าจัดส่ง:</span>
                    <span>+{deliveryFee.toLocaleString()} ฿</span>
                  </div>
                  {isShippingWaived && (
                    <div className="flex justify-between text-emerald-700 font-bold">
                      <span>ส่วนลดค่าจัดส่ง (ยอดหลังลดครบ 20,000฿):</span>
                      <span>-{deliveryFee.toLocaleString()} ฿</span>
                    </div>
                  )}
                </>
              )}
              {hasSlabInCart && (
                <div className="flex justify-between text-slate-800 font-bold bg-slate-100 p-2 rounded-lg border border-slate-200">
                  <span className="flex items-center gap-1.5"><FileCheck className="w-3.5 h-3.5 text-slate-500" /> ค่าใบกำกับไม้ (Slab Permit Fee):</span>
                  <span>{includeWoodPermitFee ? '+5,000 ฿' : 'ไม่รวม (0 ฿)'}</span>
                </div>
              )}
              <div className="flex justify-between text-slate-900 font-black text-sm pt-2 border-t border-slate-200">
                <span>ยอดสุทธิทั้งสิ้น:</span>
                <span className="text-slate-900">{grandTotal.toLocaleString()} ฿</span>
              </div>
              {hasSlabInCart && (
                <div className="mt-2 pt-2 border-t border-dashed border-slate-300 flex justify-between items-center text-slate-800 font-bold bg-slate-100 p-2 rounded-lg">
                  <span>มัดจำ {slabDisplayPercent}% (เริ่มจัดเตรียม/ใบกำกับไม้):</span>
                  <span className="text-slate-900 font-black">{deposit50Percent.toLocaleString()} ฿</span>
                </div>
              )}
            </div>

            {!editOrderId && (
              <div className="w-full mb-5 text-left">
                <label className="text-[10px] font-bold text-slate-500 mb-1 block">เลข Invoice / รหัสออเดอร์ (ระบุเองได้)</label>
                <input 
                  type="text" 
                  placeholder="เช่น INV-1234 (ลบแล้วตั้งเองได้)" 
                  value={customOrderCode}
                  onChange={e => setCustomOrderCode(e.target.value.toUpperCase().replace(/\s/g, ''))}
                  className="w-full text-xs p-2.5 bg-slate-50 rounded-xl border border-slate-200 outline-none focus:border-slate-900 focus:bg-white transition-colors uppercase font-mono" 
                />
              </div>
            )}

            <div className="flex gap-2.5 w-full">
              <button
                onClick={() => setIsConfirmCheckoutOpen(false)}
                className="flex-1 py-2.5 bg-white border border-slate-200 text-slate-600 rounded-xl font-bold text-xs hover:bg-slate-50 transition-all cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                onClick={handleCheckout}
                disabled={submitting}
                className="flex-1 py-2.5 bg-[#1E293B] hover:bg-slate-800 text-white rounded-xl font-bold text-xs transition-all cursor-pointer shadow-sm flex items-center justify-center gap-1.5"
              >
                {submitting ? 'กำลังบันทึก...' : <><Save className="w-4 h-4" /> ยืนยันสร้าง</>}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal แสดงใบเสนอราคาแบบ Iframe กลางจอ */}
      {successPrintUrl && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 md:p-8">
          <div className="bg-white w-full max-w-4xl h-full max-h-[90vh] rounded-2xl shadow-2xl overflow-hidden flex flex-col border border-slate-200">
            <div className="p-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <h3 className="font-bold text-slate-800 text-sm flex items-center gap-2">
                <Printer className="w-4 h-4 text-slate-700" /> เอกสารการขาย
              </h3>
              <div className="flex items-center gap-2">
                <button 
                  onClick={() => {
                    const iframe = document.getElementById('print-iframe') as HTMLIFrameElement;
                    if (iframe && iframe.contentWindow) {
                      iframe.contentWindow.print();
                    }
                  }}
                  className="bg-[#1E293B] hover:bg-slate-800 text-white font-bold py-1.5 px-4 rounded-lg text-xs transition-colors flex items-center gap-1.5 shadow-xs"
                >
                  <Printer className="w-3.5 h-3.5" /> สั่งพิมพ์
                </button>
                <button 
                  onClick={() => { setSuccessPrintUrl(null); setSuccessOrderInfo(null) }} 
                  className="text-slate-400 hover:text-red-500 font-bold bg-white w-8 h-8 rounded-lg flex items-center justify-center shadow-2xs border border-slate-200 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            {successOrderInfo && (
              <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/70 space-y-2.5">
                {successOrderInfo.isDeposit ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {successOrderInfo.depositCutDone ? (
                        <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
                          <Check className="w-4 h-4 text-emerald-600" />
                          <span>รับมัดจำ &amp; ตัดสต็อกเรียบร้อยแล้ว (รอรับยอดคงเหลือ ฿{Number(successOrderInfo.remainingBalance || 0).toLocaleString('th-TH', { minimumFractionDigits: 2 })} ในหน้าจัดส่ง)</span>
                        </div>
                      ) : (
                        <>
                          <div className="text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5 text-amber-600" />
                            <span>บิลมัดจำ (฿{Number(successOrderInfo.depositAmount || 0).toLocaleString('th-TH', { minimumFractionDigits: 2 })}) ยังไม่ได้ตัดสต็อก</span>
                          </div>
                          <button
                            type="button"
                            disabled={cuttingDepositInModal}
                            onClick={async () => {
                              if (!window.confirm('ยืนยันได้รับเงินมัดจำแล้วใช่หรือไม่? ระบบจะทำการตัดสต็อกสินค้าทันที')) return
                              setCuttingDepositInModal(true)
                              try {
                                const res = await approveAndCutStock(successOrderInfo.orderId, successOrderInfo.orderCode, [])
                                if (res.success) {
                                  toast.success(`รับมัดจำ & ตัดสต็อกสำเร็จ! (${successOrderInfo.orderCode})`)
                                  setSuccessOrderInfo(prev => prev ? { ...prev, depositCutDone: true } : null)
                                  const iframe = document.getElementById('print-iframe') as HTMLIFrameElement | null
                                  iframe?.contentWindow?.location.reload()
                                } else {
                                  toast.error(res.error || 'ตัดสต็อกไม่สำเร็จ')
                                }
                              } finally {
                                setCuttingDepositInModal(false)
                              }
                            }}
                            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs cursor-pointer"
                          >
                            {cuttingDepositInModal ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                            <span>ยืนยันรับเงินมัดจำแล้ว &amp; ตัดสต็อกทันที</span>
                          </button>
                        </>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <PaymentSlipUploader orderId={successOrderInfo.orderId} orderCode={successOrderInfo.orderCode} slot="deposit" label="สลิปมัดจำ (ไม่บังคับ)" />
                      <PaymentSlipUploader orderId={successOrderInfo.orderId} orderCode={successOrderInfo.orderCode} slot="balance" label="สลิปยอดคงเหลือ (ไม่บังคับ)" />
                    </div>
                  </>
                ) : (
                  <PaymentSlipUploader orderId={successOrderInfo.orderId} orderCode={successOrderInfo.orderCode} label="แนบสลิปโอนเงิน (ไม่บังคับ)" />
                )}
              </div>
            )}
            <div className="flex-1 w-full bg-slate-200 overflow-hidden relative">
              <iframe 
                id="print-iframe"
                src={successPrintUrl} 
                className="w-full h-full absolute inset-0 border-none"
                title="Print Preview"
              />
            </div>
          </div>
        </div>
      )}

      {/* Modal เลือกแผนที่ (MapPicker) */}
      {showMap && (
        <MapPicker
          initialLat={latitude}
          initialLng={longitude}
          onSelectLocation={(lat, lng) => {
            setLatitude(lat);
            setLongitude(lng);
            setShowMap(false);
          }}
          onClose={() => setShowMap(false)}
        />
      )}

      {/* Modal ส่วนลดและคูปองท้ายบิล */}
      {isDiscountModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm px-4">
          <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl flex flex-col max-h-[92vh] overflow-hidden border border-slate-200">
            {/* Header */}
            <div className="p-4 px-6 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-700 border border-slate-200 flex items-center justify-center">
                  <Ticket className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-800 text-sm">ส่วนลดและโปรโมชั่นท้ายบิล</h3>
                  <p className="text-[11px] text-slate-400">กรอกคูปอง หรือระบุส่วนลดพิเศษท้ายบิล</p>
                </div>
              </div>
              <button 
                type="button"
                onClick={() => setIsDiscountModalOpen(false)} 
                className="p-1.5 hover:bg-slate-200 text-slate-400 hover:text-slate-600 rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="p-6 overflow-y-auto space-y-5 flex-1">
              {/* 1. คูปองส่วนลด */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                    <Ticket className="w-3.5 h-3.5 text-slate-500" /> คูปองส่วนลด On-top (Coupon Code)
                  </span>
                  {cart.length > 0 && (
                    <span className="text-[10px] text-slate-500 font-medium">
                      ฐานคิดคูปอง (หลังหักส่วนลดชั้นแรก): <strong className="text-slate-900 font-mono">฿{eligibleForCouponSubtotal.toLocaleString()}</strong>
                    </span>
                  )}
                </div>

                {/* แจ้งเตือนเมื่อยังไม่มีสินค้าในตะกร้า */}
                {cart.length === 0 && (
                  <div className="flex items-center gap-2 p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-500">
                    <Info className="w-4 h-4 text-slate-400 shrink-0" />
                    <span>ยังไม่มีสินค้าในบิล — กรุณาเลือกสินค้าลงตะกร้าก่อน เพื่อให้ระบบตรวจสอบเงื่อนไขยอดซื้อจริง</span>
                  </div>
                )}

                {/* อธิบายการคิดส่วนลดแบบ 2 ชั้น (On-top) เมื่อสินค้ามีส่วนลดรายชิ้นอยู่แล้ว */}
                {cart.length > 0 && (promotionDiscountAmount > 0 || nonOntopSubtotal > 0) && (
                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 space-y-0.5">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-900 text-[11px]">
                      <Info className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                      <span>คำนวณส่วนลดแบบ 2 ชั้น (On-top Compound Discount)</span>
                    </div>
                    <p className="text-[10px] text-slate-500 leading-relaxed pl-5">
                      ราคาเต็ม ฿{totalOriginalPrice.toLocaleString()} หักส่วนลดชั้นแรกแล้ว -฿{promotionDiscountAmount.toLocaleString()}
                      {nonOntopSubtotal > 0 && (
                        <> (เป็นสินค้าห้าม On-top/Net <strong className="text-rose-700">฿{nonOntopSubtotal.toLocaleString()}</strong>)</>
                      )}
                      {" "}➔ ฐานคำนวณลดชั้นที่ 2 คงเหลือ <strong>฿{eligibleForCouponSubtotal.toLocaleString()}</strong>
                    </p>
                  </div>
                )}

                {appliedCoupon ? (
                  <div className="flex flex-col gap-2 p-3 bg-emerald-50/70 border border-emerald-200 rounded-xl text-xs">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 min-w-0">
                        <Ticket className="w-4 h-4 text-emerald-700 shrink-0" />
                        <div className="min-w-0">
                          <div className="font-bold text-emerald-900 font-mono text-sm truncate">{appliedCoupon.code}</div>
                          <div className="text-[11px] text-emerald-700 font-medium truncate">{appliedCoupon.title}</div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-black text-emerald-700 text-sm">-฿{appliedCoupon.discountAmount.toLocaleString()}</span>
                        <button type="button" onClick={handleRemoveCoupon} className="text-slate-400 hover:text-red-500 transition-colors p-1 cursor-pointer" title="ยกเลิกคูปอง">
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {(() => {
                      const isTiered = Boolean(appliedCoupon.isTiered || (appliedCoupon.attribution as any)?.isTiered);
                      const rawTiers = appliedCoupon.tiers || (appliedCoupon.attribution as any)?.tiers;
                      if (!isTiered || !Array.isArray(rawTiers) || rawTiers.length === 0) return null;

                      const currentSub = eligibleForCouponSubtotal;
                      const sortedTiers = [...rawTiers].sort((a, b) => Number(a.min_spend) - Number(b.min_spend));
                      const lowestMin = Number(sortedTiers[0]?.min_spend || 0);
                      const nextTier = sortedTiers.find(t => Number(t.min_spend) > currentSub);

                      return (
                        <div className="pt-2 border-t border-emerald-200/60 flex flex-col gap-1 text-[11px]">
                          <div className="flex items-center justify-between text-emerald-950 font-semibold">
                            <span>ขั้นบันไดที่ได้รับ:</span>
                            {currentSub < lowestMin ? (
                              <span className="text-slate-700 font-bold">ยอดสินค้าปกติไม่ถึงขั้นต่ำ ฿{lowestMin.toLocaleString()}</span>
                            ) : (
                              <span className="font-mono text-emerald-800">
                                {appliedCoupon.discountType === 'percentage' ? `ลด ${appliedCoupon.discountValue}%` : `ลด ฿${Number(appliedCoupon.discountValue).toLocaleString()}`}
                              </span>
                            )}
                          </div>
                          {nextTier && (
                            <div className="text-[10px] text-emerald-700 bg-white/70 rounded-md px-2 py-1 border border-emerald-200/50">
                              ซื้อสินค้าปกติเพิ่มอีก ฿{(Number(nextTier.min_spend) - currentSub).toLocaleString()} เพื่อรับลด {nextTier.discount_type === 'percentage' ? `${nextTier.discount_value}%` : `฿${Number(nextTier.discount_value).toLocaleString()}`}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {appliedCoupon.attribution && (
                      <div className="pt-2 border-t border-emerald-200/60 flex flex-wrap items-center gap-1.5 text-[10px]">
                        {appliedCoupon.attribution.leadSales && (
                          <span className="bg-slate-100 text-slate-700 font-bold px-2 py-0.5 rounded-md border border-slate-200 flex items-center gap-1">
                            <User className="w-3 h-3 text-slate-500" /> เซลล์: {appliedCoupon.attribution.leadSales}
                          </span>
                        )}
                        {appliedCoupon.attribution.partnerCompany && (
                          <span className="bg-slate-100 text-slate-700 font-bold px-2 py-0.5 rounded-md border border-slate-200 flex items-center gap-1">
                            <Building2 className="w-3 h-3 text-slate-500" /> บ.: {appliedCoupon.attribution.partnerCompany}
                          </span>
                        )}
                        {appliedCoupon.attribution.partnerSales && (
                          <span className="bg-slate-100 text-slate-700 font-bold px-2 py-0.5 rounded-md border border-slate-200 flex items-center gap-1">
                            <Users className="w-3 h-3 text-slate-500" /> เซลล์คู่ค้า: {appliedCoupon.attribution.partnerSales}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        disabled={cart.length === 0 || eligibleForCouponSubtotal <= 0}
                        placeholder={
                          cart.length === 0
                            ? "กรุณาเลือกสินค้าก่อน..."
                            : eligibleForCouponSubtotal <= 0
                              ? "ไม่สามารถใช้คูปองได้ (สินค้าในบิลเป็นราคาเน็ต ห้ามลดเพิ่ม)"
                              : "กรอกโค้ด (กด Enter) หรือกดกล้องสแกน..."
                        }
                        value={couponInput}
                        onChange={(e) => {
                          setCouponInput(e.target.value.toUpperCase())
                          if (couponErrorMsg) setCouponErrorMsg(null)
                        }}
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleApplyCoupon(); } }}
                        className="flex-1 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold uppercase outline-none focus:bg-white focus:border-slate-900 transition-all placeholder:font-normal placeholder:normal-case disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                      />
                      <button
                        type="button"
                        disabled={isValidatingCoupon || cart.length === 0 || eligibleForCouponSubtotal <= 0}
                        onClick={() => setIsCameraScannerOpen(true)}
                        className="px-3.5 py-2.5 bg-emerald-600 hover:bg-emerald-700 active:scale-95 disabled:opacity-40 text-white rounded-xl text-xs font-bold transition-all cursor-pointer shrink-0 flex items-center justify-center gap-1.5 shadow-sm disabled:cursor-not-allowed"
                        title="เปิดกล้องสแกน QR Code คูปอง (สำหรับ iPad / มือถือ)"
                      >
                        {isValidatingCoupon ? (
                          <RefreshCw className="w-4 h-4 animate-spin" />
                        ) : (
                          <Camera className="w-4 h-4" />
                        )}
                      </button>
                    </div>

                    {/* กล่องแจ้งเตือน Error ชัดเจนให้เซลล์อ่านได้ทันที */}
                    {couponErrorMsg && (
                      <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                        <div className="space-y-0.5">
                          <span className="font-bold block">ไม่สามารถใช้โค้ดนี้ได้</span>
                          <span className="text-[11px] text-rose-700 leading-snug">{couponErrorMsg}</span>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 2. ส่วนลดพิเศษท้ายบิล */}
              <div className="space-y-3 pt-3 border-t border-slate-100">
                <div className="flex justify-between items-center">
                  <span className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                    <Percent className="w-3.5 h-3.5 text-slate-500" /> ส่วนลดพิเศษท้ายบิล (Special Discount)
                  </span>
                  {cart.length > 0 && (
                    <button 
                      type="button"
                      onClick={() => {
                        setTargetRoundingTotal(Math.floor(totalFinalPrice).toString())
                        setCalculatedRoundingBaht(null)
                        setIsRoundingModalOpen(true)
                      }}
                      className="text-[11px] bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200 px-2.5 py-1 rounded-lg flex items-center gap-1.5 font-bold transition-colors cursor-pointer"
                    >
                      <Calculator className="w-3.5 h-3.5 text-slate-600" />
                      ผู้ช่วยปัดเศษ
                    </button>
                  )}
                </div>

                {/* กล่องแสดงสิทธิ์ขั้นบันไดส่วนลดพิเศษ (แสดงเมื่อเปิด ENABLE_SPECIAL_DISCOUNT_TIER_LOCK เท่านั้น) */}
                {ENABLE_SPECIAL_DISCOUNT_TIER_LOCK && cart.length > 0 && (
                  <div className="p-3 bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-transparent border border-amber-300/70 rounded-xl space-y-1.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
                        <span className="text-xs font-bold text-amber-950">
                          สิทธิ์ลดพิเศษสูงสุด: <span className="text-amber-700 font-extrabold text-sm font-mono">{maxAllowedSpecialPercent}%</span>
                        </span>
                        <span className="text-[11px] text-slate-500 font-mono">
                          (ไม่เกิน ฿{maxAllowedSpecialBaht.toLocaleString()})
                        </span>
                      </div>
                      <span className="text-[10px] font-bold bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full border border-amber-200">
                        เพดานขั้นบันได
                      </span>
                    </div>

                    {nextSpecialTierInfo ? (
                      <p className="text-[11px] text-amber-900 leading-snug">
                        💡 ซื้อเพิ่มอีก <strong className="font-mono text-amber-950 font-bold">฿{nextSpecialTierInfo.diff.toLocaleString()}</strong> เพื่อปลดล็อกส่วนลด <strong className="font-mono text-amber-950 font-bold">{nextSpecialTierInfo.nextMaxPercent}%</strong>
                      </p>
                    ) : (
                      <p className="text-[11px] text-emerald-700 font-medium leading-snug">
                        ✓ ยอดซื้อระดับสูงสุด — ปลดล็อกสิทธิ์ส่วนลดขั้นสูงสุด 30% เรียบร้อยแล้ว
                      </p>
                    )}
                  </div>
                )}

                {/* 🔄 แท็บสลับโหมด: ลดเป็นเปอร์เซ็นต์ หรือ ลดเป็นบาท (เลือกใช้อย่างใดอย่างหนึ่ง ไม่แสดงเบียดกันให้สับสน) */}
                <div className="grid grid-cols-2 p-1 bg-slate-100 rounded-xl border border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setSpecialDiscountMode('percent')
                      setSpecialDiscountBaht('0')
                    }}
                    className={`py-2 px-3 text-xs font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      specialDiscountMode === 'percent'
                        ? 'bg-white text-slate-900 shadow-xs border border-slate-200/80'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Percent className="w-3.5 h-3.5 text-amber-600" />
                    <span>ลดเป็นเปอร์เซ็นต์ (%)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setSpecialDiscountMode('baht')
                      setSpecialDiscountPercent('0')
                    }}
                    className={`py-2 px-3 text-xs font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      specialDiscountMode === 'baht'
                        ? 'bg-white text-slate-900 shadow-xs border border-slate-200/80'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <span className="font-mono text-sm font-black text-amber-600">฿</span>
                    <span>ลดเป็นจำนวนเงิน (บาท)</span>
                  </button>
                </div>

                {/* 🏷️ โหมดที่ 1: ลดเป็นเปอร์เซ็นต์ (%) */}
                {specialDiscountMode === 'percent' && (
                  <div className="space-y-3 pt-1 animate-in fade-in duration-150">
                    {/* ปุ่มเลือกเปอร์เซ็นต์ด่วน (Quick Percent Buttons) */}
                    {cart.length > 0 && (
                      <div className="space-y-1.5">
                        <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">
                          แตะเลือกเปอร์เซ็นต์ด่วน:
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSpecialDiscountPercent('0')
                              setSpecialDiscountBaht('0')
                            }}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer border ${
                              (!specialDiscountPercent || specialDiscountPercent === '0')
                                ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                                : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                            }`}
                          >
                            ไม่ลด (0%)
                          </button>

                          {QUICK_PERCENT_OPTIONS.map((pct) => {
                            const isUnlocked = pct <= maxAllowedSpecialPercent
                            const isSelected = specialDiscountPercent === pct.toString()

                            return (
                              <button
                                key={pct}
                                type="button"
                                disabled={!isUnlocked}
                                onClick={() => {
                                  if (isUnlocked) {
                                    setSpecialDiscountPercent(pct.toString())
                                    setSpecialDiscountBaht('0')
                                  }
                                }}
                                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1 border ${
                                  isSelected
                                    ? 'bg-amber-600 text-white border-amber-600 shadow-2xs'
                                    : isUnlocked
                                      ? 'bg-white text-slate-700 border-slate-200 hover:border-amber-400 hover:bg-amber-50/50 cursor-pointer'
                                      : 'bg-slate-100/60 text-slate-300 border-slate-200/60 cursor-not-allowed'
                                }`}
                                title={isUnlocked ? `กดใช้ส่วนลด ${pct}%` : `ยอดซื้อยังไม่ถึงเกณฑ์ (ปลดล็อกที่ขั้นสูงกว่า)`}
                              >
                                {!isUnlocked && <Lock className="w-3 h-3 text-slate-300" />}
                                <span>{pct}%</span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )}

                    {/* ช่องกรอกตัวเลขเปอร์เซ็นต์กำหนดเอง */}
                    <div className="space-y-1">
                      <div className="flex justify-between items-center">
                        <span className="text-[11px] text-slate-600 font-bold">หรือระบุเปอร์เซ็นต์เอง:</span>
                        <span className="text-[10px] text-slate-500 font-mono">สูงสุดไม่เกิน {maxAllowedSpecialPercent}%</span>
                      </div>
                      <div className="flex items-center bg-slate-50 border border-slate-200 focus-within:bg-white focus-within:border-slate-900 rounded-xl px-3.5 py-2.5 transition-all">
                        <span className="text-sm text-slate-400 font-bold mr-2">%</span>
                        <input
                          type="number"
                          min="0"
                          max={maxAllowedSpecialPercent}
                          placeholder={`0 - ${maxAllowedSpecialPercent}`}
                          value={specialDiscountPercent}
                          onChange={(e) => handleSpecialPercentChange(e.target.value)}
                          className="w-full text-sm outline-none bg-transparent font-bold text-slate-800 p-0 border-none font-mono"
                        />
                        {discountPercent > 0 && (
                          <span className="text-xs text-amber-700 font-bold shrink-0 font-mono ml-2">
                            = ลด ฿{discountPercentAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* ฿ โหมดที่ 2: ลดเป็นจำนวนเงิน (บาท) */}
                {specialDiscountMode === 'baht' && (
                  <div className="space-y-2 pt-1 animate-in fade-in duration-150">
                    <div className="space-y-1">
                      <div className="flex justify-between items-center">
                        <span className="text-[11px] text-slate-600 font-bold">ระบุจำนวนเงินที่ต้องการลด (บาท):</span>
                        <span className="text-[10px] text-slate-500 font-mono">สูงสุดไม่เกิน ฿{maxAllowedSpecialBaht.toLocaleString()}</span>
                      </div>
                      <div className="flex items-center bg-slate-50 border border-slate-200 focus-within:bg-white focus-within:border-slate-900 rounded-xl px-3.5 py-2.5 transition-all">
                        <span className="text-sm text-slate-400 font-bold mr-2">฿</span>
                        <input
                          type="number"
                          placeholder={`0 - ${maxAllowedSpecialBaht}`}
                          min="0"
                          max={maxAllowedSpecialBaht}
                          value={specialDiscountBaht}
                          onChange={(e) => handleSpecialBahtChange(e.target.value)}
                          className="w-full text-sm outline-none bg-transparent font-bold text-slate-800 p-0 border-none font-mono"
                        />
                        {discountBaht > 0 && priceAfterPromos > 0 && (
                          <span className="text-xs text-amber-700 font-bold shrink-0 font-mono ml-2">
                            = ลด {((discountBaht / priceAfterPromos) * 100).toFixed(1)}%
                          </span>
                        )}
                      </div>
                    </div>
                    {ENABLE_SPECIAL_DISCOUNT_TIER_LOCK && (
                      <p className="text-[10px] text-slate-400 leading-snug">
                        * คำนวณเพดานเงินสูงสุดตามสิทธิ์ {maxAllowedSpecialPercent}% ของยอดซื้อปัจจุบัน (฿{priceAfterPromos.toLocaleString()})
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* 3. พรีวิวสรุปคำนวณยอด (Live Calculation Preview Card) */}
              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-1.5 text-xs">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">
                  สรุปยอดคำนวณ
                </span>
                <div className="flex justify-between text-slate-500 font-medium">
                  <span>ยอดรวมสินค้า</span>
                  <span>{totalOriginalPrice.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿</span>
                </div>
                {promotionDiscountAmount > 0 && (
                  <div className="flex justify-between text-emerald-700 font-medium">
                    <span>ชั้นที่ 1: ส่วนลดสินค้าหน้าร้าน (รายชิ้น)</span>
                    <span>- {promotionDiscountAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿</span>
                  </div>
                )}
                {totalSetDiscountAmount > 0 && (
                  <div className="flex justify-between text-emerald-700 font-medium">
                    <span>ส่วนลดโปรเซ็ต</span>
                    <span>- {totalSetDiscountAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿</span>
                  </div>
                )}
                {(promotionDiscountAmount > 0 || totalSetDiscountAmount > 0 || nonOntopSubtotal > 0) && (
                  <>
                    {nonOntopSubtotal > 0 && (
                      <div className="flex justify-between text-rose-700 font-medium">
                        <span>ยอดสินค้าห้าม On-top (ราคา Net)</span>
                        <span>{nonOntopSubtotal.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿</span>
                      </div>
                    )}
                    <div className="flex justify-between text-slate-700 font-semibold pt-1 border-t border-dotted border-slate-200">
                      <span>ฐานคิดคูปอง & ส่วนลดท้ายบิล (On-top)</span>
                      <span>{eligibleForCouponSubtotal.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿</span>
                    </div>
                  </>
                )}
                {appliedCoupon && (
                  couponDiscountAmount > 0 ? (
                    <div className="flex justify-between text-emerald-700 font-bold">
                      <span>ชั้นที่ 2: ส่วนลดคูปอง On-top ({appliedCoupon.code})</span>
                      <span>- {couponDiscountAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿</span>
                    </div>
                  ) : (
                    <div className="flex justify-between text-slate-700 font-medium text-[11px] bg-slate-100 px-2 py-1 rounded-lg border border-slate-200">
                      <span>คูปอง ({appliedCoupon.code})</span>
                      <span>ยังไม่ถึงขั้นต่ำ (ส่วนลด 0 ฿)</span>
                    </div>
                  )
                )}
                {totalSpecialDiscountAmount !== 0 && (
                  <div className={`flex justify-between font-bold ${totalSpecialDiscountAmount > 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                    <span>{totalSpecialDiscountAmount > 0 ? 'ส่วนลดพิเศษท้ายบิล' : 'ปัดเศษเพิ่ม'}</span>
                    <span>{totalSpecialDiscountAmount > 0 ? '-' : '+'} {Math.abs(totalSpecialDiscountAmount).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿</span>
                  </div>
                )}
                <div className="flex justify-between text-xs font-bold text-slate-900 pt-2 border-t border-dashed border-slate-200">
                  <span>ยอดสุทธิใบขาย (Grand Total)</span>
                  <span className="text-base text-slate-900 font-black">
                    {grandTotal.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿
                  </span>
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 px-6 border-t border-slate-100 flex justify-end gap-2 bg-slate-50/50">
              <button
                type="button"
                onClick={() => setIsDiscountModalOpen(false)}
                className="w-full py-2.5 bg-[#1E293B] hover:bg-slate-800 text-white rounded-xl font-bold text-xs transition-colors shadow-xs cursor-pointer"
              >
                ตกลง / ปิดหน้าต่าง
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal ผู้ช่วยปัดเศษ */}
      {isRoundingModalOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm overflow-hidden flex flex-col max-h-[90vh] border border-slate-200">
            <div className="px-5 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <h3 className="font-bold text-slate-800 text-sm flex items-center gap-2">
                <span className="text-slate-700 bg-white p-1.5 rounded-lg border border-slate-200 shadow-2xs">
                  <Calculator className="w-4 h-4" />
                </span>
                ผู้ช่วยปัดเศษยอดสุทธิ
              </h3>
              <button onClick={() => setIsRoundingModalOpen(false)} className="text-slate-400 hover:text-slate-600 bg-white hover:bg-slate-100 p-1.5 rounded-lg border border-slate-200 transition-colors">
                <X className="w-4 h-4" />
              </button>
            </div>
            
            <div className="p-5 space-y-5 overflow-y-auto">
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div className="text-xs text-slate-500 font-semibold mb-1">ยอดสุทธิปัจจุบัน (รวม VAT)</div>
                <div className="text-2xl font-black text-slate-900">
                  {totalFinalPrice.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} <span className="text-sm font-medium text-slate-500">฿</span>
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-700 block">
                  คุณต้องการปัดเศษให้เหลือเท่าไหร่?
                </label>
                <div className="relative">
                  <input
                    type="number"
                    value={targetRoundingTotal}
                    onChange={(e) => setTargetRoundingTotal(e.target.value)}
                    className="w-full text-lg font-bold text-slate-900 bg-white border border-slate-300 rounded-xl px-4 py-2.5 outline-none focus:border-slate-900 transition-all"
                    placeholder="เช่น 4980"
                  />
                  <div className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 font-bold">฿</div>
                </div>
                <p className="text-[10px] text-slate-500 font-medium">แนะนำ: กรอกตัวเลขกลมๆ ที่ต้องการ เช่น 4900 หรือ 4980</p>
              </div>

              {targetRoundingTotal && Number(targetRoundingTotal) > 0 && (
                <div className="pt-4 border-t border-slate-100">
                  {(() => {
                    const target = Number(targetRoundingTotal);
                    
                    if (target <= 0) {
                      return (
                        <div className="text-xs text-rose-600 bg-rose-50 p-3 rounded-lg font-medium flex items-start gap-2 border border-rose-200">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          ยอดเป้าหมายต้องมากกว่า 0 ครับ
                        </div>
                      );
                    }

                    // 1. คำนวณความต้องการส่วนลดรวม (จากราคาของในตะกร้าทั้งหมดก่อนลดพิเศษ)
                    const subtotal = totalFinalPriceBeforeSpecial;
                    const totalDiscountNeeded = subtotal - target;

                    // 2. คำนวณเป็นเปอร์เซ็นต์ (%) ใหม่ทั้งหมด
                    const targetPercentDiscount = subtotal > 0 ? (totalDiscountNeeded / subtotal) * 100 : 0;
                    const targetPercentFormatted = parseFloat(targetPercentDiscount.toFixed(4));

                    // 3. คำนวณเป็นบาท (฿) ใหม่ทั้งหมด
                    const targetBahtFormatted = parseFloat(totalDiscountNeeded.toFixed(2));
                    
                    return (
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-4">
                        <div className="text-xs text-slate-800 font-bold flex items-center gap-1.5">
                          <Check className="w-4 h-4 text-emerald-600" />
                          คำนวณยอดเป้าหมาย {target.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ฿ สำเร็จ!
                        </div>
                        
                        <div className="text-[10px] text-slate-500 leading-normal">
                          ระบบช่วยคำนวณสัดส่วนภาษี (VAT 7%) เรียบร้อยแล้ว สามารถเลือกปรับแต่งรูปแบบส่วนลด/ส่วนเพิ่ม ได้ 2 รูปแบบดังนี้ครับ:
                        </div>

                        {/* รูปแบบที่ 1: ปรับเป็นเปอร์เซ็นต์ */}
                        <div className="bg-white p-3 rounded-xl border border-slate-200 space-y-2 shadow-2xs">
                          <div className="flex justify-between items-center text-xs">
                            <span className="font-bold text-slate-700">รูปแบบที่ 1: ปรับเป็นเปอร์เซ็นต์ (%)</span>
                            <span className={`font-black ${targetPercentFormatted > 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                              {targetPercentFormatted > 0 ? '-' : '+'} {Math.abs(targetPercentFormatted)} %
                            </span>
                          </div>
                          {targetPercentFormatted > maxAllowedSpecialPercent ? (
                            <div className="p-2 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-[10px] flex items-center gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                              <span>ส่วนลด {targetPercentFormatted}% เกินสิทธิ์ขั้นบันไดสูงสุด ({maxAllowedSpecialPercent}%) ของบิลนี้</span>
                            </div>
                          ) : (
                            <button
                              onClick={() => {
                                setSpecialDiscountPercent(targetPercentFormatted.toString());
                                setSpecialDiscountBaht('0');
                                setIsRoundingModalOpen(false);
                              }}
                              className="w-full bg-[#1E293B] hover:bg-slate-800 text-white font-bold py-2 px-3 rounded-lg text-[11px] transition-colors cursor-pointer"
                            >
                              ใช้ส่วนลด {Math.abs(targetPercentFormatted)} % (ล้างช่องบาท)
                            </button>
                          )}
                        </div>

                        {/* รูปแบบที่ 2: ปรับเป็นบาท */}
                        <div className="bg-white p-3 rounded-xl border border-slate-200 space-y-2 shadow-2xs">
                          <div className="flex justify-between items-center text-xs">
                            <span className="font-bold text-slate-700">รูปแบบที่ 2: ปรับเป็นบาท (฿)</span>
                            <span className={`font-black ${targetBahtFormatted > 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                              {targetBahtFormatted > 0 ? '-' : '+'} {Math.abs(targetBahtFormatted)} ฿
                            </span>
                          </div>
                          {targetBahtFormatted > maxAllowedSpecialBaht && maxAllowedSpecialBaht > 0 ? (
                            <div className="p-2 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-[10px] flex items-center gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                              <span>ส่วนลด ฿{targetBahtFormatted.toLocaleString()} เกินสิทธิ์ขั้นบันไดสูงสุด (฿{maxAllowedSpecialBaht.toLocaleString()}) ของบิลนี้</span>
                            </div>
                          ) : (
                            <button
                              onClick={() => {
                                setSpecialDiscountBaht(targetBahtFormatted.toString());
                                setSpecialDiscountPercent('0');
                                setIsRoundingModalOpen(false);
                              }}
                              className="w-full bg-slate-700 hover:bg-slate-800 text-white font-bold py-2 px-3 rounded-lg text-[11px] transition-colors cursor-pointer"
                            >
                              ใช้ส่วนลด {Math.abs(targetBahtFormatted)} ฿ (ล้างช่อง %)
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ปุ่มลอยสำหรับมือถือและ iPad (เปิดตะกร้าแบบลิ้นชัก) */}
      <div className="xl:hidden fixed bottom-6 right-6 z-40">
        <button 
          onClick={() => setIsMobileCartOpen(true)} 
          className="bg-[#1E293B] hover:bg-slate-800 text-white rounded-full px-5 py-3.5 shadow-2xl flex items-center gap-2.5 relative transition-transform active:scale-95 border border-white/10"
        >
          <Receipt className="w-5 h-5" />
          <span className="text-xs font-bold">
            {cart.length > 0 ? `ตะกร้า (${cart.length}) • ฿${grandTotal.toLocaleString()}` : 'ตะกร้าขาย'}
          </span>
          {cart.length > 0 && (
            <span className="bg-rose-600 text-white text-[10px] font-bold min-w-5 h-5 px-1 rounded-full flex items-center justify-center shadow-xs">
              {cart.length}
            </span>
          )}
        </button>
      </div>

      {/* โมดอลเพิ่มสินค้านอก & เฟอร์นิเจอร์ */}
      <ExternalProductModal
        isOpen={isExternalModalOpen}
        onClose={() => setIsExternalModalOpen(false)}
        branches={branches}
        currentBranchId={selectedLocation === 'ALL' ? myBranchId : selectedLocation}
        onAddToCart={(product, qty, fulfillBranchId) => {
          addToCart(product, qty, fulfillBranchId)
        }}
      />

      {/* โมดอลกำหนดราคาขายสินค้าลงฐานข้อมูลจริง */}
      {priceModal.isOpen && priceModal.product && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm px-4">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden flex flex-col border border-slate-200">
            {/* Modal Header */}
            <div className="p-4 px-5 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shadow-2xs">
                  <Tag className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-800 text-sm">
                    {Number(priceModal.product.price) <= 0 ? 'ระบุราคาขายสินค้า (ยังไม่มีราคา)' : 'แก้ไขราคาขายสินค้า'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    บันทึกราคาลงฐานข้อมูลทันที
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPriceModal({ isOpen: false, product: null, initialPrice: '', cartItemId: null })}
                className="text-slate-400 hover:text-slate-700 font-bold p-1 rounded-lg hover:bg-slate-200 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-4">
              {/* Product Info Preview */}
              <div className="flex items-center gap-3 p-3 bg-slate-50 rounded-xl border border-slate-200">
                <div className="w-14 h-14 bg-white rounded-lg overflow-hidden border border-slate-200 shrink-0 flex items-center justify-center">
                  {priceModal.product.image_url ? (
                    <img src={priceModal.product.image_url} alt={priceModal.product.name} className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-[9px] text-slate-300 font-medium">ไม่มีรูป</span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-slate-800 text-xs truncate" title={priceModal.product.name}>
                    {priceModal.product.name}
                  </p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    SKU: <span className="font-mono text-slate-600 font-semibold">{priceModal.product.sku || '-'}</span>
                  </p>
                  <div className="flex items-center gap-1.5 mt-1">
                    {Number(priceModal.product.price) <= 0 ? (
                      <span className="text-[10px] bg-rose-50 text-rose-700 px-2 py-0.5 rounded-md font-bold border border-rose-200 flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" /> ราคาเดิม: 0 ฿
                      </span>
                    ) : (
                      <span className="text-[10px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded-md font-semibold">
                        ราคาเดิม: ฿{Number(priceModal.product.price).toLocaleString()}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Price Input */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  ระบุราคาขายจริง (บาท) <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type="number"
                    min="1"
                    step="any"
                    autoFocus
                    placeholder="0.00"
                    value={modalInputPrice}
                    onChange={(e) => setModalInputPrice(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        handleSaveProductPrice()
                      }
                    }}
                    className="w-full pl-4 pr-14 py-2.5 bg-white border border-slate-300 focus:border-slate-900 rounded-xl outline-none text-base font-black text-slate-800 transition-all shadow-2xs"
                  />
                  <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
                    ฿ บาท
                  </span>
                </div>
                <p className="text-[10px] text-slate-500 mt-1.5 flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" /> ราคานี้จะถูกบันทึกลงฐานข้อมูลสินค้าส่วนกลาง และใช้สำหรับออกบิลนี้ทันที
                </p>
              </div>

              {/* Quick price presets */}
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-[11px] text-slate-400 font-medium mr-1">ปุ่มลัด:</span>
                {[100, 250, 350, 500, 800, 1000, 1500, 2000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setModalInputPrice(String(preset))}
                    className="text-[11px] px-2.5 py-1 bg-slate-100 hover:bg-slate-900 hover:text-white text-slate-600 rounded-lg font-semibold transition-colors cursor-pointer"
                  >
                    +{preset}
                  </button>
                ))}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setPriceModal({ isOpen: false, product: null, initialPrice: '', cartItemId: null })}
                className="px-4 py-2.5 bg-white border border-slate-200 text-slate-600 rounded-xl font-bold text-xs hover:bg-slate-100 transition-colors cursor-pointer"
                disabled={isSavingPrice}
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={handleSaveProductPrice}
                disabled={isSavingPrice || !modalInputPrice || Number(modalInputPrice) <= 0}
                className="px-5 py-2.5 bg-[#1E293B] hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl font-bold text-xs transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                {isSavingPrice ? (
                  <>
                    <span className="animate-spin rounded-full h-3.5 w-3.5 border-2 border-white border-t-transparent" />
                    กำลังบันทึก...
                  </>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5" />
                    {priceModal.cartItemId ? 'บันทึกราคาลงฐานข้อมูล & อัปเดตบิล' : 'บันทึกราคาลงฐานข้อมูล & เพิ่มลงตะกร้า'}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 📷 Modal สแกนกล้องสำหรับอ่าน QR Code / บาร์โค้ด คูปอง */}
      <CameraScannerModal
        isOpen={isCameraScannerOpen}
        onClose={() => setIsCameraScannerOpen(false)}
        onScan={(scannedCode) => {
          setCouponInput(scannedCode)
          handleApplyCoupon(scannedCode)
        }}
        title="สแกน QR Code คูปองส่วนลด"
      />

    </div>
  )
}
