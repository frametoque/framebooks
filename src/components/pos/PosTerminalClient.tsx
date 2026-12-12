"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { 
  Store, Search, Camera, ScanBarcode, ShoppingCart, Trash2, 
  Plus, Minus, ArrowLeft, ArrowRight, LogOut, Package, History, Settings, 
  CreditCard, DollarSign, UserCheck, CheckCircle2, AlertTriangle, AlertCircle, 
  Clock, X, Printer, Percent, RefreshCw, Zap, Keyboard, HelpCircle,
  Tag, UserPlus, Layers, Vault, Menu, ChevronRight, ShieldCheck,
  Calendar, Monitor, Building2, ChevronDown
} from "lucide-react";
import { signOut } from "next-auth/react";
import Link from "next/link";
import { StockItem } from "@/lib/pos/stock-service";
import {
  searchPosProducts,
  PosSearchMatchMode,
  PosSearchSortBy,
} from "@/lib/pos/search";
import { HighlightedText } from "./SearchHighlight";
import { generateBarcodeSvg } from "@/lib/pos/barcode-generator";
import { 
  loadStockProductsAction, 
  findProductByBarcodeAction,
  loadPosSettingsAction
} from "@/app/(dashboard)/pos/actions/stock";
import { getActiveReceiptLayoutAction } from "@/app/(dashboard)/user/actions/invoice-layouts";
import { 
  CartItem, 
  CheckoutPayload, 
  checkoutPosOrderAction, 
  getOrCreateShiftAction 
} from "@/app/(dashboard)/pos/actions/sales";
import { PosPromotion, loadPosPromotionsAction } from "@/app/(dashboard)/pos/actions/promotions";
import dynamic from "next/dynamic";
import { useHardwareBarcodeScanner, playScanSound, playManagerBellSound, sanitizeBarcode } from "./useHardwareBarcodeScanner";
const CameraScannerModal = dynamic(
  () => import("./CameraScannerModal").then((m) => m.CameraScannerModal),
  { ssr: false }
);
import { ReceiptModal } from "./ReceiptModal";
import { MdPointOfSale } from "react-icons/md";
import { ShiftModal } from "./ShiftModal";
import { StockManagementModal } from "./StockManagementModal";
import { OrderHistoryModal } from "./OrderHistoryModal";
import { PosSettingsModal } from "./PosSettingsModal";
import { CustomerSelectModal } from "./CustomerSelectModal";
import { SpecialOffersModal } from "./SpecialOffersModal";
import { ItemDiscountModal } from "./ItemDiscountModal";
import { ManagerApprovalModal } from "./ManagerApprovalModal";
import { PosBusinessSwitcher } from "./PosBusinessSwitcher";
import { 
  getUserBusinesses, 
  UserBusinessItem, 
  PendingInviteItem 
} from "@/app/(dashboard)/user/actions/tenants";
import { TenantLogo } from "@/components/TenantLogo";
import {
  PosClientDisplayState,
  POS_CLIENT_CHANNEL_NAME,
  getPosClientChannelName,
  PosDisplayMessage,
  PosClientDisplaySlide,
  DEFAULT_CUSTOMER_DISPLAY_SLIDES,
} from "@/lib/pos/client-display";
import { printHtmlViaHiddenIframe } from "@/lib/pos/print-html";

function PosLiveClock({ variant }: { variant: "desktop" | "mobile" | "drawer" }) {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  if (!now) return null;

  const formattedTime = now.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  if (variant === "mobile") {
    return (
      <span className="text-[11px] font-bold text-foreground tabular-nums select-none px-1">
        {formattedTime}
      </span>
    );
  }

  const formattedDate = now.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  if (variant === "drawer") {
    return (
      <div className="flex items-center justify-between py-2 px-1 text-xs select-none border-b border-border/50 mb-1">
        <span className="text-muted-foreground font-medium">{formattedDate}</span>
        <span className="text-foreground font-bold tabular-nums">{formattedTime}</span>
      </div>
    );
  }

  return (
    <div className="hidden sm:flex items-center gap-2 text-xs select-none pl-1">
      <span className="hidden lg:inline text-muted-foreground font-medium">{formattedDate}</span>
      <span className="hidden lg:inline text-muted-foreground/60">|</span>
      <span className="text-foreground font-bold tracking-tight tabular-nums">
        {formattedTime}
      </span>
    </div>
  );
}

interface PosTerminalClientProps {
  tenantId?: number;
  initialShift: any | null;
  tenantName: string;
  tenantLogoUrl?: string | null;
  tenantAccentColor?: string | null;
  userName: string;
  userRole: string;
  isCashierOnly: boolean;
  canManageStock: boolean;
  canRefund: boolean;
  canDiscount: boolean;
  canVoid: boolean;
  canViewReports: boolean;
  isWooConnected?: boolean;
}

export function PosTerminalClient({
  tenantId = 1,
  initialShift,
  tenantName,
  tenantLogoUrl,
  tenantAccentColor,
  userName,
  userRole,
  isCashierOnly,
  canManageStock,
  canRefund,
  canDiscount,
  canVoid,
  canViewReports,
  isWooConnected = false,
}: PosTerminalClientProps) {
  useEffect(() => {
    const biz = tenantName?.trim() || "My Business";
    const expectedTitle = `POS Terminal - ${biz} | Framebooks`;
    document.title = expectedTitle;

    const titleEl = document.querySelector("title");
    let observer: MutationObserver | null = null;
    if (titleEl) {
      observer = new MutationObserver(() => {
        if (document.title !== expectedTitle) {
          document.title = expectedTitle;
        }
      });
      observer.observe(titleEl, { childList: true, characterData: true, subtree: true });
    }

    return () => {
      if (observer) observer.disconnect();
    };
  }, [tenantName]);
  // Products catalog state
  const [products, setProducts] = useState<StockItem[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [searchMatchMode, setSearchMatchMode] = useState<PosSearchMatchMode>("smart");
  const [inStockOnly, setInStockOnly] = useState(false);
  const [searchSortBy, setSearchSortBy] = useState<PosSearchSortBy>("relevance");
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [isSearchFocused, setIsSearchFocused] = useState(false);

  // Cart state
  const [cart, setCart] = useState<CartItem[]>([]);
  const [customerName, setCustomerName] = useState("Walk-in Customer");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [isCustomerModalOpen, setIsCustomerModalOpen] = useState(Boolean(initialShift));

  const [discountPercent, setDiscountPercent] = useState<number>(0);
  const [discountFixed, setDiscountFixed] = useState<number>(0);
  const [discountType, setDiscountType] = useState<"percent" | "fixed">("percent");
  const [isDiscountModalOpen, setIsDiscountModalOpen] = useState(false);

  // Draft & Manager Authorization for Order Discounts
  const [draftDiscountPercent, setDraftDiscountPercent] = useState<number>(0);
  const [draftDiscountFixed, setDraftDiscountFixed] = useState<number>(0);
  const [draftDiscountType, setDraftDiscountType] = useState<"percent" | "fixed">("percent");

  const [pendingOrderDiscount, setPendingOrderDiscount] = useState<{
    percent: number;
    fixed: number;
    type: "percent" | "fixed";
  } | null>(null);
  const [isAuthorizingOrderDiscount, setIsAuthorizingOrderDiscount] = useState(false);

  // Draft & Manager Authorization for Item Discounts
  const [pendingItemDiscount, setPendingItemDiscount] = useState<{
    itemId: number;
    itemName: string;
    discount: number;
    discountType: "percent" | "fixed";
    reason?: string;
  } | null>(null);
  const [isAuthorizingItemDiscount, setIsAuthorizingItemDiscount] = useState(false);

  // Promotions & Special Offers State
  const [promotions, setPromotions] = useState<PosPromotion[]>([]);
  const [appliedPromotionIds, setAppliedPromotionIds] = useState<number[]>([]);
  const [isSpecialOffersModalOpen, setIsSpecialOffersModalOpen] = useState(false);
  const [discountingItem, setDiscountingItem] = useState<CartItem | null>(null);
  const [isItemDiscountModalOpen, setIsItemDiscountModalOpen] = useState(false);
  const [authorizingPromo, setAuthorizingPromo] = useState<PosPromotion | null>(null);
  const [pendingCheckoutAfterPromo, setPendingCheckoutAfterPromo] = useState(false);
  const pendingCheckoutAfterPromoRef = useRef(false);
  const promptedOffersRef = useRef<Set<number>>(new Set());

  // Shift state
  const [activeShift, setActiveShift] = useState<any | null>(initialShift);
  const [isShiftModalOpen, setIsShiftModalOpen] = useState(!initialShift);

  // Synchronize active shift status to localStorage and dispatch custom event for top bar
  useEffect(() => {
    if (typeof window !== "undefined") {
      if (activeShift) {
        try {
          localStorage.setItem("framebooks_pos_active_shift", JSON.stringify({
            id: activeShift.id,
            shift_number: activeShift.shift_number || activeShift.id,
          }));
        } catch {}
        window.dispatchEvent(new CustomEvent("pos:shift-changed", { detail: activeShift }));
      } else {
        try {
          localStorage.setItem("framebooks_pos_active_shift", "closed");
        } catch {}
        window.dispatchEvent(new CustomEvent("pos:shift-changed", { detail: null }));
      }
      try {
        import("@/lib/tenant/clientTenantInfo").then(({ invalidateClientTenantInfo }) => {
          invalidateClientTenantInfo();
        });
      } catch {}
    }
  }, [activeShift]);

  // Modals state
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [isStockModalOpen, setIsStockModalOpen] = useState(false);
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [isShortcutsHelpOpen, setIsShortcutsHelpOpen] = useState(false);

  // Mobile navigation & sheet state
  const [mobileView, setMobileView] = useState<"catalog" | "cart">("catalog");
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  // Keyboard navigation & element refs
  const searchInputRef = useRef<HTMLInputElement>(null);
  const tenderedInputRef = useRef<HTMLInputElement>(null);
  const productRowRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  // Hydrate recent POS searches per tenant
  useEffect(() => {
    try {
      const raw = localStorage.getItem(`framebooks_pos_recent_searches_${tenantId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setRecentSearches(parsed.filter((s) => typeof s === "string").slice(0, 5));
        }
      }
    } catch {}
  }, [tenantId]);

  const recordRecentSearch = useCallback(
    (term: string) => {
      const clean = term.trim();
      // Skip single-character inputs or pure numeric barcodes
      if (clean.length < 2 || /^\d{6,}$/.test(clean)) return;
      setRecentSearches((prev) => {
        const next = [clean, ...prev.filter((item) => item.toLowerCase() !== clean.toLowerCase())].slice(0, 5);
        try {
          localStorage.setItem(`framebooks_pos_recent_searches_${tenantId}`, JSON.stringify(next));
        } catch {}
        return next;
      });
    },
    [tenantId]
  );

  const clearRecentSearches = useCallback(() => {
    setRecentSearches([]);
    try {
      localStorage.removeItem(`framebooks_pos_recent_searches_${tenantId}`);
    } catch {}
  }, [tenantId]);

  // Payment checkout state
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<"Cash" | "Card" | "Bank Transfer">("Cash");
  const [tenderedCash, setTenderedCash] = useState<string>("");
  const tenderedCashRef = useRef<string>(tenderedCash);
  tenderedCashRef.current = tenderedCash;
  const paymentMethodRef = useRef<"Cash" | "Card" | "Bank Transfer">(paymentMethod);
  paymentMethodRef.current = paymentMethod;
  const [checkingOut, setCheckingOut] = useState(false);

  // Completed order & receipt state
  const [completedOrder, setCompletedOrder] = useState<any | null>(null);
  const [isReceiptOpen, setIsReceiptOpen] = useState(false);
  const [receiptLayout, setReceiptLayout] = useState<{ id: string; name: string; definition: any } | null>(null);
  const [receiptSettings, setReceiptSettings] = useState<{ header: string; footer: string }>({ header: "", footer: "Thank you for your purchase!" });
  const [allowNegativeStock, setAllowNegativeStock] = useState<boolean>(false);
  const [customerDisplaySlides, setCustomerDisplaySlides] = useState<PosClientDisplaySlide[]>(DEFAULT_CUSTOMER_DISPLAY_SLIDES);
  const [paymentError, setPaymentError] = useState<string | null>(null);

  // Role permissions
  const isCashier = isCashierOnly || userRole?.toLowerCase() === "cashier";
  const canAccessPosSettings = !isCashier && canManageStock;

  // Business Switcher state (for users who are cashier on this business and have multiple businesses)
  const [userBusinesses, setUserBusinesses] = useState<UserBusinessItem[]>([]);
  const [pendingInvites, setPendingInvites] = useState<PendingInviteItem[]>([]);
  const [isSwitcherOpen, setIsSwitcherOpen] = useState(false);
  const [isMobileSwitcherModalOpen, setIsMobileSwitcherModalOpen] = useState(false);
  const switcherRef = useRef<HTMLDivElement>(null);

  const loadBusinesses = useCallback(async () => {
    try {
      const res = await getUserBusinesses();
      setUserBusinesses(res.businesses || []);
      setPendingInvites(res.pendingInvites || []);
    } catch (err) {
      console.error("Failed to load user businesses in POS:", err);
    }
  }, []);

  useEffect(() => {
    if (isCashier) {
      loadBusinesses();
    }
  }, [isCashier, loadBusinesses]);

  const shouldShowBusinessSwitcher = isCashier && (userBusinesses.length > 1 || pendingInvites.length > 0);

  // Toast notification
  const [scanToast, setScanToast] = useState<{ text: string; type: "success" | "error" } | null>(null);

  // Product Sync indicator state
  const [productSyncState, setProductSyncState] = useState<{
    isSyncing: boolean;
    progress: { current: number; total: number; percent: number } | null;
  }>({ isSyncing: false, progress: null });
  const [syncCompletedNotice, setSyncCompletedNotice] = useState<{ total: number } | null>(null);

  const fetchProductsRef = useRef<(silent?: boolean) => Promise<void>>(async () => {});
  const activeShiftRef = useRef<any | null>(initialShift);
  const lastActivityRef = useRef<number>(Date.now());
  const lastVersionCheckRef = useRef<number>(0);

  useEffect(() => {
    activeShiftRef.current = activeShift;
    lastActivityRef.current = Date.now();
  }, [activeShift]);

  useEffect(() => {
    let isMounted = true;
    let cleanupSync = () => {};
    let cleanupStock = () => {};
    let es: EventSource | null = null;
    let reconnectTimer: NodeJS.Timeout | null = null;

    const markActive = () => {
      lastActivityRef.current = Date.now();
    };
    window.addEventListener("pointerdown", markActive, { passive: true });
    window.addEventListener("keydown", markActive, { passive: true });

    // 1. Local in-tab and cross-tab event listeners (BroadcastChannel + localStorage)
    import("@/lib/pos/product-sync-events").then(
      ({ subscribeProductSync, subscribeStockUpdated, checkAndSyncRecentProducts, broadcastStockUpdated }) => {
        if (!isMounted) return;

        cleanupSync = subscribeProductSync((state) => {
          setProductSyncState({ isSyncing: state.isSyncing, progress: state.progress });
          if (!state.isSyncing && state.lastResult) {
            setSyncCompletedNotice({ total: state.lastResult.total });
            fetchProductsRef.current(true);
            setTimeout(() => setSyncCompletedNotice(null), 5000);
          }
        });

        // Instant silent cross-tab sync when stock is adjusted anywhere on this device
        cleanupStock = subscribeStockUpdated(() => {
          fetchProductsRef.current(true);
        });

        // Auto-check for new or modified WooCommerce products on initial POS load
        checkAndSyncRecentProducts();

        // 2. Real-time Server-Sent Events (SSE) opt-in only (disabled by default on serverless hosts like Vercel)
        const enablePosSse = process.env.NEXT_PUBLIC_ENABLE_POS_SSE === "true";
        let sseAttempts = 0;
        const connectSSE = () => {
          if (!enablePosSse || !isMounted || (typeof document !== "undefined" && document.hidden)) return;
          try {
            es = new EventSource("/api/pos/stock-events");

            es.onopen = () => {
              sseAttempts = 0;
            };

            es.onmessage = (event) => {
              try {
                const data = JSON.parse(event.data);
                if (data.type === "stock_update") {
                  // Instant in-memory stock update for 0-latency feedback
                  if (Array.isArray(data.items) && data.items.length > 0) {
                    setProducts((prev) =>
                      prev.map((p) => {
                        const itemMatch = data.items.find((item: any) => Number(item.id) === p.id);
                        if (itemMatch && typeof itemMatch.newQuantity === "number") {
                          return {
                            ...p,
                            quantity: itemMatch.newQuantity,
                            status: itemMatch.newQuantity <= 0 ? "Out of Stock" : "Available",
                          };
                        }
                        if (itemMatch && typeof itemMatch.delta === "number") {
                          const updatedQty = p.quantity + itemMatch.delta;
                          return {
                            ...p,
                            quantity: updatedQty,
                            status: updatedQty <= 0 ? "Out of Stock" : "Available",
                          };
                        }
                        return p;
                      })
                    );
                  }

                  // Background silent re-fetch to ensure full catalog parity
                  fetchProductsRef.current(true);

                  // Forward to local storage/tabs on this machine
                  broadcastStockUpdated(data);
                }
              } catch (parseErr) {
                console.warn("[POS SSE Parse Error]", parseErr);
              }
            };

            es.onerror = () => {
              if (es) {
                es.close();
                es = null;
              }
              if (enablePosSse && isMounted && !reconnectTimer) {
                sseAttempts = Math.min(sseAttempts + 1, 5);
                const backoffMs = Math.min(60000, 15000 * sseAttempts);
                reconnectTimer = setTimeout(() => {
                  reconnectTimer = null;
                  connectSSE();
                }, backoffMs);
              }
            };
          } catch (err) {
            console.warn("[POS SSE Init Error]", err);
          }
        };

        if (enablePosSse) {
          connectSSE();
        }
      }
    );

    // 3. Lightweight version check every 45s while visible, shift open, and recently active (5m idle pause)
    let lastKnownVersion = 0;
    const checkStockVersion = async () => {
      const now = Date.now();
      if (now - lastVersionCheckRef.current < 10000) return;
      lastVersionCheckRef.current = now;
      try {
        const res = await fetch("/api/pos/stock-version");
        if (res.ok) {
          const json = await res.json();
          if (json.success && typeof json.version === "number") {
            if (lastKnownVersion > 0 && json.version > lastKnownVersion) {
              fetchProductsRef.current(true);
            }
            lastKnownVersion = json.version;
          }
        }
      } catch {}
    };

    const pollInterval = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      if (!activeShiftRef.current) return;
      if (Date.now() - lastActivityRef.current > 300000) return;
      void checkStockVersion();
    }, 45000);

    const handleResumeSync = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      lastActivityRef.current = Date.now();
      if (activeShiftRef.current) {
        void checkStockVersion();
      }
    };
    document.addEventListener("visibilitychange", handleResumeSync);
    window.addEventListener("focus", handleResumeSync);

    return () => {
      isMounted = false;
      if (es) es.close();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      clearInterval(pollInterval);
      window.removeEventListener("pointerdown", markActive);
      window.removeEventListener("keydown", markActive);
      document.removeEventListener("visibilitychange", handleResumeSync);
      window.removeEventListener("focus", handleResumeSync);
      cleanupSync();
      cleanupStock();
    };
  }, []);

  // Load products, receipt template, and promotions on mount
  useEffect(() => {
    fetchProducts();
    fetchReceiptTemplate();
    fetchPromotions();
  }, []);

  const fetchPromotions = async () => {
    try {
      const res = await loadPosPromotionsAction();
      if (res.success) {
        setPromotions(res.promotions);
      }
    } catch (e) {
      console.error("fetchPromotions error:", e);
    }
  };

  const fetchReceiptTemplate = async () => {
    try {
      const [lRes, sRes] = await Promise.all([
        getActiveReceiptLayoutAction(),
        loadPosSettingsAction(),
      ]);
      if (lRes.success && lRes.layout) {
        setReceiptLayout(lRes.layout);
      }
      if (sRes.success && sRes.settings) {
        setReceiptSettings({
          header: sRes.settings.receipt_header || "",
          footer: sRes.settings.receipt_footer || "Thank you for your purchase!",
        });
        setAllowNegativeStock(Boolean(sRes.settings.allow_negative_stock));
        if (sRes.settings.customer_display_slides && sRes.settings.customer_display_slides.length > 0) {
          setCustomerDisplaySlides(sRes.settings.customer_display_slides);
        }
      }
    } catch (e) {
      console.error("fetchReceiptTemplate error:", e);
    }
  };

  const fetchProducts = async (silent = false) => {
    if (!silent) {
      setLoadingProducts(true);
    }
    try {
      const res = await loadStockProductsAction();
      if (res.success) {
        setProducts(res.items);
      }
    } catch (e) {
      console.error("fetchProducts error:", e);
    } finally {
      if (!silent) {
        setLoadingProducts(false);
      }
    }
  };
  fetchProductsRef.current = fetchProducts;

  // Toast timer
  const triggerToast = (text: string, type: "success" | "error" = "success") => {
    setScanToast({ text, type });
    setTimeout(() => {
      setScanToast(null);
    }, 2800);
  };

  // Add product to cart helper with stock sufficiency check
  const addToCart = useCallback(
    (product: StockItem, qtyToAdd: number = 1): boolean => {
      // Must have an active register counter before adding products to order
      if (!activeShift) {
        playScanSound("error");
        triggerToast("Please open a register counter before adding products to an order.", "error");
        setIsShiftModalOpen(true);
        return false;
      }

      // Validate available inventory before adding to order
      if (!allowNegativeStock) {
        const inCart = cart.find((item) => item.id === product.id);
        const currentQty = inCart ? inCart.quantity : 0;
        const targetQty = currentQty + qtyToAdd;

        if (product.quantity <= 0) {
          playScanSound("error");
          triggerToast(
            `"${product.item_name}" is out of stock (0 ${product.unit || "pcs"} available).`,
            "error"
          );
          return false;
        }

        if (targetQty > product.quantity) {
          playScanSound("error");
          triggerToast(
            `Insufficient stock for "${product.item_name}": Only ${product.quantity} ${product.unit || "pcs"} in stock (${currentQty} already in order).`,
            "error"
          );
          return false;
        }
      }

      setCart((prev) => {
        const existingIdx = prev.findIndex((item) => item.id === product.id);
        if (existingIdx >= 0) {
          return prev.map((item, idx) =>
            idx === existingIdx
              ? { ...item, quantity: item.quantity + qtyToAdd }
              : item
          );
        } else {
          return [
            ...prev,
            {
              id: product.id,
              name: product.item_name,
              sku: product.sku,
              price: product.selling_price,
              costPrice: product.cost_price,
              quantity: qtyToAdd,
              taxRate: product.tax_rate,
              brand: product.brand || null,
              category: product.category,
              unit: product.unit,
            },
          ];
        }
      });
      return true;
    },
    [allowNegativeStock, cart, activeShift]
  );

  // Update item quantity with stock sufficiency check
  const updateCartQty = (productId: number, delta: number) => {
    if (!activeShift) {
      playScanSound("error");
      triggerToast("Please open a register counter before updating an order.", "error");
      setIsShiftModalOpen(true);
      return;
    }

    if (delta > 0 && !allowNegativeStock) {
      const product = products.find((p) => p.id === productId);
      const cartItem = cart.find((i) => i.id === productId);
      if (product && cartItem) {
        const nextQty = cartItem.quantity + delta;
        if (nextQty > product.quantity) {
          playScanSound("error");
          triggerToast(
            `Insufficient stock for "${cartItem.name}": Only ${product.quantity} ${product.unit || "pcs"} available.`,
            "error"
          );
          return;
        }
      }
    }

    setCart((prev) => {
      return prev
        .map((item) => {
          if (item.id === productId) {
            const nextQty = item.quantity + delta;
            return nextQty > 0 ? { ...item, quantity: nextQty } : null;
          }
          return item;
        })
        .filter(Boolean) as CartItem[];
    });
  };

  // Directly set item quantity from keyboard input
  const setCartQtyDirect = (productId: number, targetQty: number) => {
    if (!activeShift) {
      playScanSound("error");
      triggerToast("Please open a register counter before updating an order.", "error");
      setIsShiftModalOpen(true);
      return;
    }

    if (isNaN(targetQty) || targetQty < 1) {
      return;
    }

    const product = products.find((p) => p.id === productId);
    const cartItem = cart.find((i) => i.id === productId);

    if (product && cartItem && !allowNegativeStock && targetQty > product.quantity) {
      playScanSound("error");
      triggerToast(
        `Insufficient stock for "${cartItem.name}": Only ${product.quantity} ${product.unit || "pcs"} available.`,
        "error"
      );
      targetQty = Math.max(1, product.quantity);
    }

    setCart((prev) =>
      prev.map((item) => (item.id === productId ? { ...item, quantity: targetQty } : item))
    );
  };

  // Remove item from cart
  const removeFromCart = (productId: number) => {
    setCart((prev) => prev.filter((item) => item.id !== productId));
  };

  // Clear entire cart
  const clearCart = (keepOrder = false) => {
    setCart([]);
    setDiscountPercent(0);
    setDiscountFixed(0);
    setAppliedPromotionIds([]);
    promptedOffersRef.current.clear();
    setCustomerName("Walk-in Customer");
    setCustomerPhone("");
    setCustomerId(null);
    setTenderedCash("");
    if (!keepOrder) {
      setCompletedOrder(null);
      setIsReceiptOpen(false);
    }
    setMobileView("catalog");
    if (typeof document !== "undefined") {
      (document.activeElement as HTMLElement)?.blur();
    }
  };

  // Start new sale (clears cart and prompts customer identification)
  const startNewSale = () => {
    clearCart(false);
    setMobileView("catalog");
    setIsCustomerModalOpen(true);
  };

  // Open order discount modal and initialize drafts
  const handleOpenDiscountModal = () => {
    setDraftDiscountPercent(discountPercent);
    setDraftDiscountFixed(discountFixed);
    setDraftDiscountType(discountType);
    setIsDiscountModalOpen(true);
  };

  const handleCloseItemDiscountModal = useCallback(() => {
    setIsItemDiscountModalOpen(false);
    setDiscountingItem(null);
  }, []);

  // Apply or update special discount on specific line item
  const handleApplyItemDiscount = (
    itemId: number,
    discount: number,
    discountType: 'percent' | 'fixed',
    reason?: string
  ) => {
    if (discount <= 0) {
      setCart((prev) =>
        prev.map((it) => {
          if (it.id === itemId) {
            return {
              ...it,
              discount: undefined,
              discountType,
              discountReason: undefined,
            };
          }
          return it;
        })
      );
      setIsItemDiscountModalOpen(false);
      return;
    }

    // Cashiers require manager authorization code to apply direct item discount:
    if (isCashier) {
      const targetItem = cart.find((it) => it.id === itemId);
      setPendingItemDiscount({
        itemId,
        itemName: targetItem?.name || "Product",
        discount,
        discountType,
        reason,
      });
      setIsItemDiscountModalOpen(false);
      setIsAuthorizingItemDiscount(true);
      return;
    }

    // Managers / Admins apply directly:
    const targetItem = cart.find((it) => it.id === itemId);
    setCart((prev) =>
      prev.map((it) => {
        if (it.id === itemId) {
          return {
            ...it,
            discount: discount > 0 ? discount : undefined,
            discountType: discount > 0 ? discountType : undefined,
            discountReason: discount > 0 ? reason : undefined,
          };
        }
        return it;
      })
    );
    setIsItemDiscountModalOpen(false);
    setDiscountingItem(null);
    if (targetItem) {
      triggerToast(
        `Applied ${discountType === "percent" ? `${discount}%` : `LKR ${formatLKR(discount)}`} discount to "${targetItem.name}"`,
        "success"
      );
    }
  };

  // Apply order-level direct discount
  const handleApplyOrderDiscount = (e: React.FormEvent) => {
    e.preventDefault();
    const val = draftDiscountType === "percent" ? draftDiscountPercent : draftDiscountFixed;

    // Clearing discount (0):
    if (val <= 0) {
      setDiscountPercent(0);
      setDiscountFixed(0);
      setIsDiscountModalOpen(false);
      triggerToast("Order discount removed", "success");
      return;
    }

    // Cashiers require manager authorization code to apply direct discount:
    if (isCashier) {
      setPendingOrderDiscount({
        percent: draftDiscountType === "percent" ? draftDiscountPercent : 0,
        fixed: draftDiscountType === "fixed" ? draftDiscountFixed : 0,
        type: draftDiscountType,
      });
      setIsDiscountModalOpen(false);
      setIsAuthorizingOrderDiscount(true);
      return;
    }

    // Managers / Admins apply directly:
    setDiscountType(draftDiscountType);
    if (draftDiscountType === "percent") {
      setDiscountPercent(draftDiscountPercent);
      setDiscountFixed(0);
    } else {
      setDiscountFixed(draftDiscountFixed);
      setDiscountPercent(0);
    }
    setIsDiscountModalOpen(false);
    triggerToast(
      `Order discount applied (${draftDiscountType === "percent" ? `${draftDiscountPercent}%` : `LKR ${formatLKR(draftDiscountFixed)}`})`,
      "success"
    );
  };

  // Toggle applying a promotional offer to the cart
  const handleToggleApplyPromotion = (promo: PosPromotion) => {
    // If offer is already applied, removing it does not require manager re-authorization
    if (appliedPromotionIds.includes(promo.id)) {
      setAppliedPromotionIds((prev) => prev.filter((id) => id !== promo.id));
      triggerToast(`Removed offer: "${promo.name}"`, "error");
      return;
    }

    // Check if offer requires manager approval:
    // Always requires authorization code even if logged in as Owner/Manager,
    // because store owners frequently share their accounts with counter cashiers.
    if (promo.requires_manager_approval) {
      playManagerBellSound();
      setAuthorizingPromo(promo);
      return;
    }

    // Apply directly if authorized
    setAppliedPromotionIds((prev) => [...prev, promo.id]);
    triggerToast(`Applied offer: "${promo.name}"`, "success");
  };

  const handleManagerAuthorized = (promo: PosPromotion, managerName: string) => {
    setAppliedPromotionIds((prev) => (prev.includes(promo.id) ? prev : [...prev, promo.id]));
    triggerToast(`Offer "${promo.name}" authorized by ${managerName}`, "success");
    setAuthorizingPromo(null);

    // If checkout was waiting on manager authorization, proceed to payment
    if (pendingCheckoutAfterPromoRef.current) {
      pendingCheckoutAfterPromoRef.current = false;
      setPendingCheckoutAfterPromo(false);

      // Check if there is another qualified offer requiring manager approval
      const nextPending = qualifiedPromotions.find(
        (p) => p.id !== promo.id && p.requires_manager_approval && !appliedPromotionIds.includes(p.id)
      );
      if (nextPending) {
        playManagerBellSound();
        pendingCheckoutAfterPromoRef.current = true;
        setPendingCheckoutAfterPromo(true);
        setAuthorizingPromo(nextPending);
        return;
      }

      // Proceed seamlessly to payment modal
      setTimeout(() => {
        setPaymentError(null);
        setIsPaymentModalOpen(true);
        setTimeout(() => tenderedInputRef.current?.focus(), 60);
      }, 100);
    }
  };

  const lastTerminalScanRef = useRef<{ code: string; time: number } | null>(null);

  // Hardware and Camera scanner integration
  const handleHardwareScan = useCallback(
    async (code: string) => {
      const cleanCode = sanitizeBarcode(code);
      if (!cleanCode) return;

      if (!activeShift) {
        playScanSound("error");
        triggerToast("Please open a register counter before scanning items.", "error");
        setIsShiftModalOpen(true);
        return;
      }

      const now = Date.now();
      // Debounce: suppress identical code within 1800ms, and allow different items after 250ms
      if (
        lastTerminalScanRef.current &&
        lastTerminalScanRef.current.code.toLowerCase() === cleanCode.toLowerCase() &&
        now - lastTerminalScanRef.current.time < 1800
      ) {
        return;
      }
      if (lastTerminalScanRef.current && now - lastTerminalScanRef.current.time < 250) {
        return;
      }
      lastTerminalScanRef.current = { code: cleanCode, time: now };

      // Immediately clear search term and input to prevent double-firing from search input Enter
      setSearchTerm("");
      if (searchInputRef.current) {
        searchInputRef.current.value = "";
      }
      setHighlightedIndex(0);

      // Normalize code for leading-zero tolerance (e.g. UPC-A 12-digit vs EAN-13 13-digit)
      const cleanLower = cleanCode.toLowerCase();
      const stripped = cleanCode.replace(/^0+/, "").toLowerCase();

      // Find in local products first for instant response
      const localMatch = products.find((p) => {
        const skuLower = p.sku.toLowerCase();
        const barcodeLower = (p.barcode || "").toLowerCase();
        const skuStripped = p.sku.replace(/^0+/, "").toLowerCase();
        const barcodeStripped = (p.barcode || "").replace(/^0+/, "").toLowerCase();
        return (
          skuLower === cleanLower ||
          barcodeLower === cleanLower ||
          (stripped && (skuStripped === stripped || barcodeStripped === stripped))
        );
      });

      if (localMatch) {
        const added = addToCart(localMatch, 1);
        if (added) {
          playScanSound("success");
          triggerToast(`Scanned: ${localMatch.item_name} (+1)`, "success");
        }
        return;
      }

      // If not in local memory, check server database
      try {
        const res = await findProductByBarcodeAction(cleanCode);
        if (res.success && res.item) {
          const added = addToCart(res.item, 1);
          if (added) {
            playScanSound("success");
            triggerToast(`Scanned: ${res.item.item_name} (+1)`, "success");
          }
        } else {
          playScanSound("error");
          triggerToast(`Barcode not found: "${cleanCode}"`, "error");
        }
      } catch {
        playScanSound("error");
        triggerToast(`Barcode scan failed for "${cleanCode}"`, "error");
      }
    },
    [products, addToCart, activeShift]
  );

  const isAnyModalOpen =
    isCameraOpen ||
    isStockModalOpen ||
    isHistoryModalOpen ||
    isSettingsModalOpen ||
    isPaymentModalOpen ||
    isCustomerModalOpen ||
    isSpecialOffersModalOpen ||
    isItemDiscountModalOpen ||
    Boolean(authorizingPromo) ||
    isAuthorizingOrderDiscount ||
    isAuthorizingItemDiscount ||
    isShiftModalOpen ||
    isReceiptOpen ||
    isShortcutsHelpOpen ||
    isMobileMenuOpen;

  // Attach hardware barcode listener only when terminal is active without background modals
  useHardwareBarcodeScanner({
    onScan: handleHardwareScan,
    enabled: !isAnyModalOpen,
  });

  // Calculate cart financials
  const subtotal = useMemo(() => {
    return cart.reduce((acc, it) => acc + it.price * it.quantity, 0);
  }, [cart]);

  // Line Item Discounts
  const itemDiscounts = useMemo(() => {
    return cart.reduce((acc, it) => {
      if (!it.discount || it.discount <= 0) return acc;
      const lineSubtotal = it.price * it.quantity;
      const disc =
        it.discountType === 'fixed'
          ? Math.min(lineSubtotal, it.discount * it.quantity)
          : (lineSubtotal * it.discount) / 100;
      return acc + disc;
    }, 0);
  }, [cart]);

  // Promotional Special Offers (Brand offers, Cross-item bundle offers, etc.)
  const promotionalDiscount = useMemo(() => {
    let promoTotal = 0;
    for (const promoId of appliedPromotionIds) {
      const promo = promotions.find((p) => p.id === promoId && p.active);
      if (!promo) continue;

      if (promo.type === 'brand' && promo.brand) {
        const bLower = promo.brand.toLowerCase();
        const brandItems = cart.filter(
          (it) =>
            (it.brand && it.brand.toLowerCase() === bLower) ||
            (it.category && it.category.toLowerCase() === bLower)
        );
        for (const it of brandItems) {
          const lineTotal = it.price * it.quantity;
          promoTotal +=
            promo.discount_type === 'percent'
              ? (lineTotal * promo.discount_value) / 100
              : Math.min(lineTotal, promo.discount_value * it.quantity);
        }
      } else if (promo.type === 'bundle' && promo.trigger_item_id && promo.target_item_id) {
        const hasTrigger = cart.some((it) => it.id === promo.trigger_item_id);
        const targetItem = cart.find((it) => it.id === promo.target_item_id);
        if (hasTrigger && targetItem) {
          const targetTotal = targetItem.price * targetItem.quantity;
          promoTotal +=
            promo.discount_type === 'percent'
              ? (targetTotal * promo.discount_value) / 100
              : Math.min(targetTotal, promo.discount_value * targetItem.quantity);
        }
      } else if (promo.type === 'item' && promo.target_item_id) {
        const targetItem = cart.find((it) => it.id === promo.target_item_id);
        if (targetItem) {
          const targetTotal = targetItem.price * targetItem.quantity;
          promoTotal +=
            promo.discount_type === 'percent'
              ? (targetTotal * promo.discount_value) / 100
              : Math.min(targetTotal, promo.discount_value * targetItem.quantity);
        }
      } else if (promo.type === 'cart') {
        if (subtotal >= (promo.min_cart_total || 0)) {
          promoTotal +=
            promo.discount_type === 'percent'
              ? (subtotal * promo.discount_value) / 100
              : Math.min(subtotal, promo.discount_value);
        }
      }
    }
    return promoTotal;
  }, [appliedPromotionIds, promotions, cart, subtotal]);

  // Cart-level General Discount
  const generalDiscount = useMemo(() => {
    if (discountType === "percent") {
      return (subtotal * discountPercent) / 100;
    }
    return Math.min(subtotal, discountFixed);
  }, [subtotal, discountPercent, discountFixed, discountType]);

  // Combined Total Discount
  const discountAmount = useMemo(() => {
    return Math.min(subtotal, itemDiscounts + promotionalDiscount + generalDiscount);
  }, [subtotal, itemDiscounts, promotionalDiscount, generalDiscount]);

  // Qualified Active Promotions for Current Cart
  const qualifiedPromotions = useMemo(() => {
    if (cart.length === 0) return [];
    return promotions.filter((promo) => {
      if (!promo.active) return false;
      if (promo.type === 'brand' && promo.brand) {
        const bLower = promo.brand.toLowerCase();
        return cart.some(
          (it) =>
            (it.brand && it.brand.toLowerCase() === bLower) ||
            (it.category && it.category.toLowerCase() === bLower)
        );
      }
      if (promo.type === 'bundle' && promo.trigger_item_id && promo.target_item_id) {
        return (
          cart.some((it) => it.id === promo.trigger_item_id) &&
          cart.some((it) => it.id === promo.target_item_id)
        );
      }
      if (promo.type === 'item' && promo.target_item_id) {
        return cart.some((it) => it.id === promo.target_item_id);
      }
      if (promo.type === 'cart') {
        return subtotal >= (promo.min_cart_total || 0);
      }
      return false;
    });
  }, [cart, promotions, subtotal]);

  // Auto-apply qualified promotions that don't require manager approval (or if user is a manager)
  useEffect(() => {
    if (cart.length === 0) {
      if (appliedPromotionIds.length > 0) {
        setAppliedPromotionIds([]);
      }
      return;
    }

    const qualifiedIds = new Set(qualifiedPromotions.map((p) => p.id));

    // Keep applied promotions that are still qualified
    const stillQualifiedApplied = appliedPromotionIds.filter((id) => qualifiedIds.has(id));

    // Automatically apply qualified promotions that DO NOT require manager approval.
    // Offers requiring manager approval are NEVER auto-applied without authorization PIN,
    // even for owners, because owners often share accounts with counter cashiers:
    const toAutoApply = qualifiedPromotions
      .filter((p) => !p.requires_manager_approval)
      .map((p) => p.id);

    const merged = Array.from(new Set([...stillQualifiedApplied, ...toAutoApply]));

    const hasChanged =
      merged.length !== appliedPromotionIds.length ||
      merged.some((id) => !appliedPromotionIds.includes(id));

    if (hasChanged) {
      setAppliedPromotionIds(merged);
    }
  }, [qualifiedPromotions, appliedPromotionIds, cart.length]);

  const pendingManagerOffers = useMemo(() => {
    return qualifiedPromotions.filter(
      (p) => p.requires_manager_approval && !appliedPromotionIds.includes(p.id)
    );
  }, [qualifiedPromotions, appliedPromotionIds]);

  const taxAmount = useMemo(() => {
    return cart.reduce((acc, it) => {
      const lineTotal = it.price * it.quantity;
      return acc + (lineTotal * (it.taxRate || 0)) / 100;
    }, 0);
  }, [cart]);

  const totalAmount = useMemo(() => {
    return Math.max(0, subtotal - discountAmount + taxAmount);
  }, [subtotal, discountAmount, taxAmount]);

  // Sync tendered cash default when payment modal opens
  useEffect(() => {
    if (isPaymentModalOpen) {
      setTenderedCash(totalAmount % 1 !== 0 ? totalAmount.toFixed(2) : totalAmount.toString());
    }
  }, [isPaymentModalOpen, totalAmount]);

  // Quick cash calculations
  const parsedTendered = Math.round((parseFloat(tenderedCash) || 0) * 100) / 100;
  const isShortOfCash = parsedTendered > 0 && parsedTendered < totalAmount - 0.001;
  const changeDue = Math.max(0, Math.round((parsedTendered - totalAmount) * 100) / 100);

  // ── Bi-directional Sync with Customer Display (/pos-client) ──
  // 1. Broadcast POS state to Customer Display (/pos-client) whenever cart, totals, customer, or checkout changes
  const broadcastDisplayState = useCallback(() => {
    const activeCounterId = activeShift?.counter_id || 1;
    const resolvedTenantId = tenantId || activeShift?.tenant_id || 1;

    const payload: PosClientDisplayState = {
      tenantId: resolvedTenantId,
      tenantName,
      tenantLogoUrl,
      accentColor: tenantAccentColor,
      counterId: activeCounterId,
      counterName: activeShift?.counter_name || `Counter ${activeCounterId}`,
      cashierName: activeShift?.user_name || userName,
      isShiftOpen: Boolean(activeShift && activeShift.status === "open"),
      customer: {
        id: completedOrder?.customer_id ?? customerId,
        name: completedOrder?.customer_name || customerName,
        phone: completedOrder?.customer_phone || customerPhone,
      },
      cart: (completedOrder?.items?.length ? completedOrder.items : cart).map((it: any) => ({
        id: it.id,
        name: it.name,
        sku: it.sku,
        brand: (it as any).brand,
        price: it.price,
        quantity: it.quantity,
        discount: it.discount
          ? (it.discountType === "fixed" ? it.discount : (it.price * it.quantity * it.discount) / 100)
          : 0,
        total: Math.max(
          0,
          it.price * it.quantity -
            (it.discount
              ? (it.discountType === "fixed" ? it.discount * it.quantity : (it.price * it.quantity * it.discount) / 100)
              : 0)
        ),
      })),
      summary: completedOrder ? {
        subtotal: Number(completedOrder.subtotal ?? completedOrder.total_amount),
        discountTotal: Number(completedOrder.discount_total ?? 0),
        taxTotal: Number(completedOrder.tax_total ?? 0),
        totalDue: Number(completedOrder.total_amount),
        itemCount: Array.isArray(completedOrder.items) ? completedOrder.items.reduce((acc: number, it: any) => acc + (it.quantity || 1), 0) : 0,
      } : {
        subtotal,
        discountTotal: discountAmount,
        taxTotal: taxAmount,
        totalDue: totalAmount,
        itemCount: cart.reduce((acc, it) => acc + it.quantity, 0),
      },
      payment: {
        isOpen: isPaymentModalOpen,
        method: completedOrder ? (completedOrder.payment_method || paymentMethod) : paymentMethod,
        tendered: completedOrder
          ? (Number(completedOrder.amount_tendered) || 0)
          : (isPaymentModalOpen ? parsedTendered : 0),
        changeDue: completedOrder
          ? (Number(completedOrder.change_returned) ?? 0)
          : (isPaymentModalOpen ? changeDue : 0),
        totalPaid: completedOrder ? Number(completedOrder.total_amount) : totalAmount,
        isCompleted: Boolean(completedOrder),
        orderNumber: completedOrder?.order_number,
      },
      slides: customerDisplaySlides,
      timestamp: Date.now(),
    };

    const channelNames = [
      getPosClientChannelName(resolvedTenantId, activeCounterId),
      POS_CLIENT_CHANNEL_NAME,
    ];
    if (activeCounterId !== 1) {
      channelNames.push(getPosClientChannelName(resolvedTenantId, 1));
    }

    channelNames.forEach((chName) => {
      try {
        const bc = new BroadcastChannel(chName);
        bc.postMessage({ type: "POS_STATE_UPDATE", payload });
        bc.close();
      } catch {}

      try {
        localStorage.setItem(chName, JSON.stringify({ type: "POS_STATE_UPDATE", payload }));
      } catch {}
    });

    // Also persist via server API for standalone Wi-Fi tablets
    fetch("/api/pos/client-display", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).catch(() => {});
  }, [
    tenantId,
    activeShift,
    tenantName,
    tenantLogoUrl,
    tenantAccentColor,
    userName,
    customerId,
    customerName,
    customerPhone,
    cart,
    subtotal,
    discountAmount,
    taxAmount,
    totalAmount,
    isPaymentModalOpen,
    paymentMethod,
    parsedTendered,
    changeDue,
    completedOrder,
    customerDisplaySlides,
  ]);

  useEffect(() => {
    broadcastDisplayState();
  }, [broadcastDisplayState]);

  // 2. Listen for Customer Info submissions or state requests from /pos-client
  useEffect(() => {
    const channels: BroadcastChannel[] = [];
    const activeCounterId = activeShift?.counter_id || 1;
    const resolvedTenantId = tenantId || activeShift?.tenant_id || 1;

    try {
      const channelNames = [
        getPosClientChannelName(resolvedTenantId, activeCounterId),
        POS_CLIENT_CHANNEL_NAME,
      ];
      if (activeCounterId !== 1) {
        channelNames.push(getPosClientChannelName(resolvedTenantId, 1));
      }

      channelNames.forEach((name) => {
        try {
          const bc = new BroadcastChannel(name);
          bc.onmessage = (event) => {
            const msg = event.data as PosDisplayMessage;
            if (msg?.type === "CLIENT_INFO_SUBMITTED" && msg.payload?.customer) {
              const c = msg.payload.customer;
              const isNew = Boolean(c.isNewClient || !c.name || c.name === "Customer" || c.name.startsWith("Customer 0"));
              setCustomerName(c.name || "Customer");
              setCustomerPhone(c.phone || "");
              setCustomerId(c.id || null);
              if (isNew) {
                triggerToast(`New customer checked in (${c.phone || ""})! Please ask and get customer's name.`, "success");
                setMobileView("catalog");
                setIsCustomerModalOpen(true);
              } else {
                setIsCustomerModalOpen(false);
                triggerToast(`Customer checked in on customer display: ${c.name}`, "success");
              }
            } else if (msg?.type === "CLIENT_REQUEST_STATE") {
              // Immediately broadcast current state
              broadcastDisplayState();
            }
          };
          channels.push(bc);
        } catch {}
      });
    } catch (e) {
      console.warn("BroadcastChannel error:", e);
    }

    const handleStorage = (e: StorageEvent) => {
      if (e.key === "pos_customer_submitted_info" && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (parsed?.payload?.customer) {
            const c = parsed.payload.customer;
            const isNew = Boolean(c.isNewClient || !c.name || c.name === "Customer" || c.name.startsWith("Customer 0"));
            setCustomerName(c.name || "Customer");
            setCustomerPhone(c.phone || "");
            setCustomerId(c.id || null);
            if (isNew) {
              triggerToast(`New customer checked in (${c.phone || ""})! Please ask and get customer's name.`, "success");
              setMobileView("catalog");
              setIsCustomerModalOpen(true);
            } else {
              setIsCustomerModalOpen(false);
              triggerToast(`Customer checked in on customer display: ${c.name}`, "success");
            }
          }
        } catch {}
      }
    };
    window.addEventListener("storage", handleStorage);

    return () => {
      channels.forEach((bc) => {
        try {
          bc.close();
        } catch {}
      });
      window.removeEventListener("storage", handleStorage);
    };
  }, [tenantId, activeShift?.counter_id, activeShift?.tenant_id, broadcastDisplayState]);

  // Open /pos-client in secondary window for dual monitor counters
  const handleOpenCustomerDisplay = () => {
    const clientUrl = `/pos-client`;
    const w = 1024;
    const h = 768;
    const left = typeof window !== "undefined" && window.screen.width ? window.screen.width - w : 100;
    const top = 100;
    const win = window.open(clientUrl, "pos_client_display", `width=${w},height=${h},top=${top},left=${left},resizable=yes,scrollbars=yes`);
    if (win) {
      try {
        win.opener = null;
      } catch {}
    }
    triggerToast("Customer Display screen opened in secondary window.", "success");
  };

  // Smart Ajax Search Pro-style ranked search & filtering
  const searchOutput = useMemo(() => {
    return searchPosProducts(products, searchTerm, {
      category: selectedCategory,
      inStockOnly,
      matchMode: searchMatchMode,
      sortBy: searchSortBy,
    });
  }, [products, searchTerm, selectedCategory, inStockOnly, searchMatchMode, searchSortBy]);

  const filteredProducts = useMemo(() => {
    return searchOutput.results.map((r) => r.item);
  }, [searchOutput]);

  useEffect(() => {
    if (highlightedIndex >= filteredProducts.length) {
      setHighlightedIndex(Math.max(0, filteredProducts.length - 1));
    }
  }, [filteredProducts.length, highlightedIndex]);

  useEffect(() => {
    if (!searchTerm.trim() || filteredProducts.length === 0) return;
    const item = filteredProducts[highlightedIndex];
    if (!item) return;
    const el = productRowRefs.current.get(item.id);
    if (el) {
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [highlightedIndex, filteredProducts, searchTerm]);

  // Unique categories (deduplicated & decoded, always keep "All" at 1st position)
  const categories = useMemo(() => {
    const seen = new Set<string>();
    seen.add("all");
    const unique: string[] = [];
    for (const p of products) {
      const raw = (p.category || "General").trim();
      const decoded = raw
        .replace(/&amp;/g, "&")
        .replace(/&#038;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#039;|&apos;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&nbsp;/g, " ")
        .trim();
      const lower = decoded.toLowerCase();
      if (decoded && lower !== "all" && !seen.has(lower)) {
        seen.add(lower);
        unique.push(decoded);
      }
    }
    return ["All", ...unique];
  }, [products]);

  // Open Payment Modal with pre-flight inventory sufficiency validation
  const handleOpenPaymentModal = () => {
    if (!activeShift) {
      playScanSound("error");
      triggerToast("Please open a register counter before checking out.", "error");
      setIsShiftModalOpen(true);
      return;
    }

    if (cart.length === 0) return;

    if (!allowNegativeStock) {
      const overStockItem = cart.find((item) => {
        const p = products.find((prod) => prod.id === item.id);
        return p && item.quantity > p.quantity;
      });

      if (overStockItem) {
        const p = products.find((prod) => prod.id === overStockItem.id);
        const avail = p ? p.quantity : 0;
        playScanSound("error");
        triggerToast(
          `Cannot checkout: "${overStockItem.name}" exceeds stock (${avail} available, ${overStockItem.quantity} in order). Please adjust quantity.`,
          "error"
        );
        return;
      }
    }

    // Check if there are qualified promotional offers requiring manager approval that haven't been authorized yet:
    // Required even if logged in as Owner, because owners often share credentials with counter cashiers
    const pendingApprovalOffer = qualifiedPromotions.find(
      (p) => p.requires_manager_approval && !appliedPromotionIds.includes(p.id)
    );
    if (pendingApprovalOffer) {
      playManagerBellSound();
      pendingCheckoutAfterPromoRef.current = true;
      setPendingCheckoutAfterPromo(true);
      setAuthorizingPromo(pendingApprovalOffer);
      return;
    }

    setPaymentError(null);
    setIsPaymentModalOpen(true);
    setTimeout(() => tenderedInputRef.current?.focus(), 60);
  };

  // Handle Checkout Execution
  const handleExecuteCheckout = async () => {
    if (!activeShift) {
      playScanSound("error");
      setPaymentError("Cannot process checkout: No active register counter is open.");
      triggerToast("Please open a register counter before processing payment.", "error");
      setIsShiftModalOpen(true);
      return;
    }

    if (cart.length === 0) return;
    setPaymentError(null);

    // Pre-flight stock check before processing payment
    if (!allowNegativeStock) {
      const overStockItem = cart.find((item) => {
        const p = products.find((prod) => prod.id === item.id);
        return p && item.quantity > p.quantity;
      });

      if (overStockItem) {
        const p = products.find((prod) => prod.id === overStockItem.id);
        const avail = p ? p.quantity : 0;
        const msg = `Insufficient stock for "${overStockItem.name}". In stock: ${avail}, requested: ${overStockItem.quantity}. Please adjust your order.`;
        playScanSound("error");
        setPaymentError(msg);
        triggerToast(msg, "error");
        return;
      }
    }

    const activeMethod = paymentMethodRef.current;
    const activeTendered = activeMethod === "Cash"
      ? Math.round((parseFloat(tenderedCashRef.current) || 0) * 100) / 100
      : totalAmount;
    const activeChangeDue = activeMethod === "Cash"
      ? Math.max(0, Math.round((activeTendered - totalAmount) * 100) / 100)
      : 0;

    if (activeMethod === "Cash" && activeTendered < totalAmount - 0.001) {
      const msg = "Tendered cash is less than the total amount due.";
      setPaymentError(msg);
      triggerToast(msg, "error");
      playScanSound("error");
      return;
    }

    setCheckingOut(true);

    try {
      const payload: CheckoutPayload = {
        items: cart,
        customerName,
        customerPhone: customerPhone || undefined,
        subtotal,
        discountAmount,
        taxAmount,
        totalAmount,
        paymentMethod: activeMethod,
        amountTendered: activeTendered,
        changeReturned: activeChangeDue,
      };

      const res = await checkoutPosOrderAction(payload, activeShift?.id || null);

      if (res.success && res.order) {
        playScanSound("success");
        setCompletedOrder({
          ...res.order,
          payment_method: activeMethod,
          amount_tendered: activeTendered,
          change_returned: activeChangeDue,
          customer_name: customerName,
          customer_phone: customerPhone,
          items: cart,
          order_number: res.orderNumber,
          invoice_id: res.invoiceId,
        });
        setIsPaymentModalOpen(false);
        setIsReceiptOpen(true);
        clearCart(true);
        // Refresh product inventory quantities and broadcast to Stock page
        fetchProducts();
        import("@/lib/pos/product-sync-events").then(m => m.broadcastStockUpdated({
          source: 'pos_checkout',
          orderNumber: res.orderNumber,
          items: (res as any).updatedStockItems,
        })).catch(() => {});
      } else {
        playScanSound("error");
        const errMsg = res.error || "Failed to complete checkout.";
        setPaymentError(errMsg);
        triggerToast(errMsg, "error");
      }
    } catch (e: any) {
      playScanSound("error");
      const errMsg = e.message || "An error occurred during checkout.";
      setPaymentError(errMsg);
      triggerToast(errMsg, "error");
    } finally {
      setCheckingOut(false);
    }
  };

  // Open Cash Drawer (Hardware kick-out command preparation + chime)
  const handleOpenCashDrawer = useCallback(() => {
    playScanSound("drawer");
    triggerToast("Cash drawer opened", "success");

    // Standard ESC/POS kick-out drawer pulse command preparation
    // Pin 2: 0x1B, 0x70, 0x00, 0x19, 0xFA
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("pos:cash-drawer-open", {
          detail: {
            timestamp: Date.now(),
            command: [0x1b, 0x70, 0x00, 0x19, 0xfa],
          },
        })
      );
    }
  }, []);

  // Print Test Bill for Thermal Printer & New Paper Roll Calibration
  const handlePrintTestBill = useCallback(() => {
    triggerToast("Printing thermal test slip & paper alignment...", "success");

    const testBarcodeSvg = generateBarcodeSvg("TEST-ROLL-80MM", { height: 32, barWidth: 1.4 });
    const nowStr = new Date().toLocaleString();

    const testSlipHtml = `
      <!DOCTYPE html>
      <html>
        <head>
          <title>Printer Alignment & Test Slip</title>
          <style>
            @page {
              size: 80mm auto;
              margin: 4mm;
            }
            body {
              font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
              width: 72mm;
              margin: 0 auto;
              padding: 6px;
              color: #000;
              font-size: 11px;
              line-height: 1.35;
            }
            .center { text-align: center; }
            .bold { font-weight: bold; }
            .divider { border-top: 1px dashed #000; margin: 8px 0; }
            .solid-divider { border-top: 1px solid #000; margin: 8px 0; }
            .box { border: 1px solid #000; padding: 4px; margin: 6px 0; text-align: center; }
            .barcode-wrap { text-align: center; margin: 8px 0; }
            .barcode-wrap svg { max-width: 100%; height: auto; }
            .grid { display: flex; justify-content: space-between; font-size: 10px; }
            .feed-lines { border-left: 1px dotted #888; border-right: 1px dotted #888; height: 16px; margin: 4px 0; }
          </style>
        </head>
        <body>
          <div class="center">
            <div style="font-size: 15px; font-weight: bold; letter-spacing: -0.5px;">${tenantName}</div>
            <div style="font-size: 11px; font-weight: bold; margin-top: 2px;">THERMAL PRINTER TEST SLIP</div>
            <div style="font-size: 9px; color: #444; margin-top: 2px;">NEW PAPER ROLL & PRINTER CONFIG</div>
          </div>

          <div class="solid-divider"></div>

          <div class="grid">
            <span>Date & Time:</span>
            <span class="bold">${nowStr}</span>
          </div>
          <div class="grid">
            <span>Roll Width:</span>
            <span class="bold">80mm / 3.15" (Print: 72mm)</span>
          </div>
          <div class="grid">
            <span>Cashier:</span>
            <span>${userName} (${userRole})</span>
          </div>
          <div class="grid">
            <span>Drawer Status:</span>
            <span class="bold">PIN 2 ESC/POS READY</span>
          </div>

          <div class="divider"></div>

          <div class="center bold" style="font-size: 10px; margin-bottom: 4px;">
            [ PAPER ALIGNMENT MARGINS ]
          </div>
          <div class="feed-lines">
            <div style="font-size: 8px; text-align: center; line-height: 16px; color: #666;">
              |&larr; &mdash;&mdash;&mdash;&mdash;&mdash;&mdash; 72mm Printable Area &mdash;&mdash;&mdash;&mdash;&mdash;&mdash; &rarr;|
            </div>
          </div>

          <div class="box">
            <div style="font-size: 10px; font-weight: bold;">DENSITY & FONT STYLES</div>
            <div style="font-size: 9px; margin-top: 2px;">Regular Font 9pt &bull; <b>Bold Font 9pt</b></div>
            <div style="font-size: 12px; font-weight: bold; margin-top: 2px;">LARGE HEADER 12PT BOLD</div>
          </div>

          <div class="center bold" style="font-size: 10px; margin-top: 6px;">
            BARCODE SCANNER TEST
          </div>
          <div class="barcode-wrap">
            ${testBarcodeSvg}
            <div style="font-size: 9px; margin-top: 2px;">* TEST-ROLL-80MM *</div>
          </div>

          <div class="divider"></div>

          <div class="center" style="font-size: 9px; line-height: 1.4;">
            <div class="bold" style="font-size: 10px; color: #000;">FEED & ALIGNMENT OK</div>
            <div>Tear paper here after test or inspect auto-cutter.</div>
            <div style="font-size: 8px; color: #555; margin-top: 4px; text-transform: uppercase;">
              Framebooks POS Hardware Diagnostics
            </div>
          </div>

          <div style="height: 25px;"></div>
        </body>
      </html>
    `;

    printHtmlViaHiddenIframe(testSlipHtml);
  }, [tenantName, userName, userRole]);

  // Global Keyboard Navigation for High-Speed Cashier Operations
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const isInputActive =
        document.activeElement instanceof HTMLInputElement ||
        document.activeElement instanceof HTMLTextAreaElement ||
        document.activeElement instanceof HTMLSelectElement;

      // Handle Escape: close open modal or unfocus active input
      if (e.key === "Escape") {
        if (isMobileMenuOpen) {
          setIsMobileMenuOpen(false);
          return;
        }
        if (isShortcutsHelpOpen) {
          setIsShortcutsHelpOpen(false);
          return;
        }
        if (isCustomerModalOpen) {
          setIsCustomerModalOpen(false);
          return;
        }
        if (isSpecialOffersModalOpen) {
          setIsSpecialOffersModalOpen(false);
          return;
        }
        if (isItemDiscountModalOpen) {
          setIsItemDiscountModalOpen(false);
          return;
        }
        if (isCameraOpen) {
          setIsCameraOpen(false);
          return;
        }
        if (isPaymentModalOpen) {
          setIsPaymentModalOpen(false);
          return;
        }
        if (isReceiptOpen) {
          setIsReceiptOpen(false);
          clearCart();
          return;
        }
        if (isDiscountModalOpen) {
          setIsDiscountModalOpen(false);
          return;
        }
        if (isHistoryModalOpen) {
          setIsHistoryModalOpen(false);
          return;
        }
        if (isStockModalOpen) {
          setIsStockModalOpen(false);
          return;
        }
        if (isShiftModalOpen && activeShift) {
          setIsShiftModalOpen(false);
          return;
        }
        if (isAuthorizingOrderDiscount) {
          setIsAuthorizingOrderDiscount(false);
          setPendingOrderDiscount(null);
          return;
        }
        if (isAuthorizingItemDiscount) {
          setIsAuthorizingItemDiscount(false);
          setPendingItemDiscount(null);
          return;
        }
        if (isSettingsModalOpen) {
          setIsSettingsModalOpen(false);
          return;
        }
        if (isInputActive) {
          (document.activeElement as HTMLElement).blur();
          return;
        }
      }

      // If Payment Checkout Modal is open:
      if (isPaymentModalOpen) {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          const currentTendered = Math.round((parseFloat(tenderedCashRef.current) || 0) * 100) / 100;
          if (paymentMethodRef.current === "Cash" && currentTendered < totalAmount - 0.001) {
            triggerToast("Tendered cash is less than the total amount due.", "error");
            playScanSound("error");
            return;
          }
          handleExecuteCheckout();
          return;
        }
        return;
      }

      // If any other modal is open, avoid triggering background shortcuts
      if (
        isCameraOpen ||
        isReceiptOpen ||
        isDiscountModalOpen ||
        isHistoryModalOpen ||
        isStockModalOpen ||
        isShiftModalOpen ||
        isSettingsModalOpen ||
        isShortcutsHelpOpen ||
        isCustomerModalOpen ||
        isSpecialOffersModalOpen ||
        isItemDiscountModalOpen
      ) {
        return;
      }

      // If product search input is focused:
      if (document.activeElement === searchInputRef.current) {
        if (e.key === "F2") {
          e.preventDefault();
          if (!activeShift) {
            playScanSound("error");
            triggerToast("Please open a register counter before scanning items.", "error");
            setIsShiftModalOpen(true);
            return;
          }
          setIsCameraOpen(true);
          return;
        }
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setHighlightedIndex((prev) => Math.min(filteredProducts.length - 1, prev + 1));
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setHighlightedIndex((prev) => Math.max(0, prev - 1));
          return;
        }
        if (e.key === "Enter") {
          e.preventDefault();
          const now = Date.now();
          // Suppress duplicate item addition if a scan occurred within the last 1500ms
          if (
            lastTerminalScanRef.current &&
            now - lastTerminalScanRef.current.time < 1500
          ) {
            setSearchTerm("");
            setHighlightedIndex(0);
            return;
          }

          // If user typed a search query, add the matched product
          if (searchTerm.trim().length > 0 && filteredProducts.length > 0) {
            if (!activeShift) {
              playScanSound("error");
              triggerToast("Please open a register counter before adding products.", "error");
              setIsShiftModalOpen(true);
              return;
            }
            const prod = filteredProducts[highlightedIndex] || filteredProducts[0];
            const added = addToCart(prod, 1);
            if (added) {
              recordRecentSearch(searchTerm);
              playScanSound("success");
              triggerToast(`Added: ${prod.item_name} (+1)`, "success");
              setSearchTerm("");
              setHighlightedIndex(0);
            }
            return;
          }

          // If search bar is empty and cart is empty: Enter prints test bill!
          if (cart.length === 0 && searchTerm.trim() === "") {
            handlePrintTestBill();
            return;
          }

          return;
        }

        // If search bar is empty and cart is empty: Space key opens cash drawer!
        if (e.key === " " && cart.length === 0 && searchTerm.trim() === "") {
          e.preventDefault();
          handleOpenCashDrawer();
          return;
        }

        return;
      }

      // If any other input/textarea is currently focused, allow normal typing
      if (isInputActive) {
        return;
      }

      // --- Main Terminal Hotkeys ---

      // Empty Screen Special Shortcuts:
      // When on the main screen with empty cart (cart.length === 0):
      // 1. Enter prints test bill (paper roll calibration)
      // 2. Space opens cash drawer
      if (cart.length === 0) {
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          (document.activeElement as HTMLElement)?.blur();
          handlePrintTestBill();
          return;
        }
        if (e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          (document.activeElement as HTMLElement)?.blur();
          handleOpenCashDrawer();
          return;
        }
      }

      // F1 or /: Focus Product Search
      if (e.key === "F1" || e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      // F2 or C: Open Continuous Camera Scanner
      if (e.key === "F2" || e.key.toLowerCase() === "c") {
        e.preventDefault();
        setIsCameraOpen(true);
        return;
      }

      // F3 or U: Select or Edit Customer Details
      if (e.key === "F3" || e.key.toLowerCase() === "u") {
        e.preventDefault();
        setMobileView("catalog");
        setIsCustomerModalOpen(true);
        return;
      }

      // F4 or D: Open Order Discount Modal
      if ((e.key === "F4" || e.key.toLowerCase() === "d") && canDiscount) {
        e.preventDefault();
        handleOpenDiscountModal();
        return;
      }

      // F5: Open Cash Drawer
      if (e.key === "F5" && !e.shiftKey) {
        e.preventDefault();
        handleOpenCashDrawer();
        return;
      }

      // Shift+F5 or Alt+P: Print Test Bill (Config new paper roll)
      if ((e.key === "F5" && e.shiftKey) || (e.altKey && e.key.toLowerCase() === "p")) {
        e.preventDefault();
        handlePrintTestBill();
        return;
      }

      // F6 or O: Open Special Offers & Promotions
      if (e.key === "F6" || e.key.toLowerCase() === "o") {
        e.preventDefault();
        setIsSpecialOffersModalOpen(true);
        return;
      }

      // F7: Start New Sale (Clear Cart & Prompt Customer)
      if (e.key === "F7" || (e.ctrlKey && e.key === "Backspace")) {
        e.preventDefault();
        startNewSale();
        triggerToast("Started new sale", "success");
        return;
      }

      // F8 or H: Open Sales History
      if (e.key === "F8" || e.key.toLowerCase() === "h") {
        e.preventDefault();
        setIsHistoryModalOpen(true);
        return;
      }

      // F9 or S: Open Stock Management
      if ((e.key === "F9" || e.key.toLowerCase() === "s") && canManageStock) {
        e.preventDefault();
        setIsStockModalOpen(true);
        return;
      }

      // F10: Open Shift Modal
      if (e.key === "F10") {
        e.preventDefault();
        setIsShiftModalOpen(true);
        return;
      }

      // ? or F11: Open Shortcuts Cheat Sheet
      if (e.key === "?" || e.key === "F11") {
        e.preventDefault();
        setIsShortcutsHelpOpen(true);
        return;
      }

      // F12 or Space or Ctrl+Enter: Pay / Charge (when cart has items)
      if (e.key === "F12" || (e.key === " " && cart.length > 0) || (e.ctrlKey && e.key === "Enter")) {
        e.preventDefault();
        if (cart.length > 0) {
          setTenderedCash(totalAmount.toString());
          handleOpenPaymentModal();
        }
        return;
      }

      // + or =: Increase qty of last item in cart
      if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        if (cart.length > 0) {
          const lastItem = cart[cart.length - 1];
          updateCartQty(lastItem.id, 1);
        }
        return;
      }

      // - or _: Decrease qty of last item in cart
      if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        if (cart.length > 0) {
          const lastItem = cart[cart.length - 1];
          updateCartQty(lastItem.id, -1);
        }
        return;
      }

      // Backspace or Delete: Remove last item from cart
      if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        if (cart.length > 0) {
          const lastItem = cart[cart.length - 1];
          removeFromCart(lastItem.id);
          triggerToast(`Removed: ${lastItem.name}`, "error");
        }
        return;
      }
    };

    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, [
    isShortcutsHelpOpen,
    isCameraOpen,
    isPaymentModalOpen,
    isReceiptOpen,
    isDiscountModalOpen,
    isHistoryModalOpen,
    isStockModalOpen,
    isShiftModalOpen,
    isSettingsModalOpen,
    cart,
    searchTerm,
    totalAmount,
    filteredProducts,
    highlightedIndex,
    canDiscount,
    canManageStock,
    activeShift,
    tenderedCash,
    paymentMethod,
    handleOpenCashDrawer,
    handlePrintTestBill,
  ]);

  const formatLKR = (amount: number) => {
    const rounded = Math.round((amount || 0) * 100) / 100;
    const hasDecimals = Math.abs(rounded) % 1 !== 0;
    return new Intl.NumberFormat("en-LK", {
      minimumFractionDigits: hasDecimals ? 2 : 0,
      maximumFractionDigits: 2,
    }).format(rounded);
  };

  return (
    <div className="flex flex-col h-screen h-[100dvh] w-screen overflow-hidden bg-background text-foreground">
      {/* Top POS Header Bar */}
      <header className="h-14 sm:h-16 px-3 sm:px-4 bg-card border-b border-border flex items-center justify-between shrink-0 select-none z-50 relative">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          {isCashier ? (
            <div
              className="flex items-center gap-2 min-w-0 select-none"
              title="Point of Sale"
            >
              <TenantLogo
                logoUrl={tenantLogoUrl}
                name={tenantName}
                size={36}
                className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl object-contain p-0.5 bg-black/5 dark:bg-white/5 border border-brand-500/30 shadow-2xs shrink-0"
                fallbackClassName="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center text-brand-500 shadow-2xs shrink-0"
                iconClassName="w-5 h-5 text-brand-500"
              />
              <div className="min-w-0">
                <span className="font-black text-xs sm:text-sm tracking-tight text-foreground uppercase truncate block max-w-[120px] xs:max-w-[160px] sm:max-w-[220px] md:max-w-xs">{tenantName}</span>
              </div>
            </div>
          ) : (
            <Link
              href="/dashboard"
              className="flex items-center gap-2 min-w-0 hover:opacity-80 transition-opacity cursor-pointer group"
              title="Go to Dashboard"
            >
              <TenantLogo
                logoUrl={tenantLogoUrl}
                name={tenantName}
                size={36}
                className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl object-contain p-0.5 bg-black/5 dark:bg-white/5 border border-brand-500/30 shadow-2xs shrink-0 group-hover:border-brand-500/60 transition-colors"
                fallbackClassName="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center text-brand-500 shadow-2xs shrink-0 group-hover:border-brand-500/60 transition-colors"
                iconClassName="w-5 h-5 text-brand-500"
              />
              <div className="min-w-0">
                <span className="font-black text-xs sm:text-sm tracking-tight text-foreground uppercase truncate block max-w-[120px] xs:max-w-[160px] sm:max-w-[220px] md:max-w-xs">{tenantName}</span>
              </div>
            </Link>
          )}

          <div className="hidden md:block w-px h-6 bg-border mx-1" />

          {/* Shift status button */}
          <button
            onClick={() => setIsShiftModalOpen(true)}
            className={`flex items-center gap-1.5 px-2 sm:px-3 py-1 sm:py-1.5 rounded-xl border text-[11px] sm:text-xs font-semibold transition-all shrink-0 cursor-pointer ${
              activeShift
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20"
                : "bg-amber-500/10 border-amber-500/30 text-amber-500 hover:bg-amber-500/20"
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span className="hidden xs:inline">{activeShift ? `${activeShift.counter_name || "Counter 1"} | Shift ${activeShift.shift_number || activeShift.id}` : "Open Shift"}</span>
            <span className="xs:hidden">{activeShift ? `${activeShift.counter_name || "Counter 1"} | S${activeShift.shift_number || activeShift.id}` : "Shift"}</span>
          </button>

          {/* Live Date and Time Display (Isolated component prevents full-terminal re-renders every second) */}
          <PosLiveClock variant="desktop" />
        </div>

        {/* Center / Right Header Navigation */}
        {/* Desktop View Header Actions */}
        <div className="hidden md:flex items-center gap-2">
          {/* Keyboard Shortcuts Guide */}
          <button
            onClick={() => setIsShortcutsHelpOpen(true)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 border border-border text-xs font-bold text-gray-400 hover:text-foreground transition-all cursor-pointer shadow-2xs"
            title="Keyboard Shortcuts Guide (?)"
          >
            <Keyboard className="w-4 h-4 text-brand-500" />
            <span className="hidden xl:inline text-[11px] font-semibold text-gray-400">Keys</span>
            <kbd className="hidden sm:inline text-[10px] bg-black/10 dark:bg-white/10 px-1 py-0.2 rounded font-sans font-bold">?</kbd>
          </button>

          {/* Stock Section */}
          <button
            onClick={() => setIsStockModalOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 border border-border text-xs font-bold text-foreground transition-all cursor-pointer shadow-2xs relative"
            title="Manage Stock & Products (F9)"
          >
            <Package className="w-4 h-4 text-brand-500" />
            <span className="hidden sm:inline">Stock</span>
            {productSyncState.isSyncing && (
              <span className="w-2 h-2 rounded-full bg-purple-500 animate-pulse" />
            )}
            <kbd className="hidden sm:inline text-[10px] bg-black/10 dark:bg-white/10 text-gray-400 px-1 py-0.2 rounded font-sans font-semibold">F9</kbd>
          </button>

          {/* Live Product Sync Indicator on POS */}
          {productSyncState.isSyncing && (
            <button
              type="button"
              onClick={() => setIsStockModalOpen(true)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-purple-500/15 border border-purple-500/30 text-purple-400 text-xs font-bold transition-all shadow-2xs animate-pulse cursor-pointer hover:bg-purple-500/25"
              title={
                productSyncState.progress && productSyncState.progress.total > 0
                  ? `Syncing products from WooCommerce (${productSyncState.progress.current}/${productSyncState.progress.total} | ${productSyncState.progress.percent}%). Click to open Stock.`
                  : "Syncing products from WooCommerce... Click to open Stock."
              }
            >
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-purple-400 shrink-0" />
              <span className="text-xs">
                {productSyncState.progress && productSyncState.progress.total > 0
                  ? `Syncing (${productSyncState.progress.current}/${productSyncState.progress.total})`
                  : "Syncing Products..."}
              </span>
            </button>
          )}

          {/* Sync Completed Toast Badge on POS */}
          {syncCompletedNotice && (
            <div
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-xs font-bold transition-all shadow-2xs animate-in fade-in"
              title="Products freshly synced from WooCommerce"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="text-xs">Synced {syncCompletedNotice.total} Products</span>
            </div>
          )}

          {/* Sales History */}
          <button
            onClick={() => setIsHistoryModalOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 border border-border text-xs font-bold text-foreground transition-all cursor-pointer shadow-2xs"
            title="View Sales History & Refunds (F8)"
          >
            <History className="w-4 h-4 text-brand-500" />
            <span className="hidden sm:inline">Orders</span>
            <kbd className="hidden sm:inline text-[10px] bg-black/10 dark:bg-white/10 text-gray-400 px-1 py-0.2 rounded font-sans font-semibold">F8</kbd>
          </button>

          {/* Special Offers & Promotions */}
          <button
            onClick={() => setIsSpecialOffersModalOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 border border-border text-xs font-bold text-foreground transition-all cursor-pointer shadow-2xs relative"
            title="Special Offers, Deals & Promotions (F6)"
          >
            <Percent className="w-4 h-4 text-brand-500" />
            <span className="hidden sm:inline">Offers</span>
            {promotions.filter(p => p.active).length > 0 && (
              <span className="w-2 h-2 rounded-full bg-brand-500 animate-pulse" />
            )}
            <kbd className="hidden sm:inline text-[10px] bg-black/10 dark:bg-white/10 text-gray-400 px-1 py-0.2 rounded font-sans font-semibold">F6</kbd>
          </button>

          {/* Customer-Facing Display (/pos-client) */}
          <button
            onClick={handleOpenCustomerDisplay}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 border border-border text-xs font-bold text-foreground transition-all cursor-pointer shadow-2xs"
            title="Open Customer-Facing Display Screen (/pos-client)"
          >
            <Monitor className="w-4 h-4 text-brand-500" />
            <span className="hidden xl:inline">Customer Screen</span>
          </button>

          {/* POS Settings (Managers/Admins only, blocked for cashiers) */}
          {canAccessPosSettings && (
            <button
              onClick={() => setIsSettingsModalOpen(true)}
              className="p-2 rounded-xl bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 border border-border text-gray-400 hover:text-foreground transition-all cursor-pointer"
              title="POS & Stock Settings"
            >
              <Settings className="w-4 h-4" />
            </button>
          )}

          {/* Cashier Name & Logout (+ Business Switcher for multi-business cashiers) */}
          <div className="flex items-center gap-2 pl-1">
            <div className="relative" ref={switcherRef}>
              <button
                type="button"
                disabled={!shouldShowBusinessSwitcher}
                onClick={shouldShowBusinessSwitcher ? () => setIsSwitcherOpen((prev) => !prev) : undefined}
                className={`hidden xl:block text-right transition-all rounded-xl ${
                  shouldShowBusinessSwitcher
                    ? "cursor-pointer hover:bg-black/5 dark:hover:bg-white/5 px-2 py-1 -mr-1"
                    : "cursor-default"
                }`}
                title={shouldShowBusinessSwitcher ? "Click to switch business profile" : undefined}
                aria-haspopup={shouldShowBusinessSwitcher ? "true" : undefined}
                aria-expanded={shouldShowBusinessSwitcher ? isSwitcherOpen : undefined}
              >
                <div className="text-xs font-bold text-foreground truncate max-w-[130px]">{userName}</div>
                <div className="text-[10px] text-gray-400 capitalize flex items-center justify-end gap-1">
                  <span>{userRole}</span>
                  {shouldShowBusinessSwitcher && (
                    <ChevronDown className={`w-3 h-3 text-brand-500 transition-transform duration-200 ${isSwitcherOpen ? "rotate-180" : ""}`} />
                  )}
                  {shouldShowBusinessSwitcher && pendingInvites.length > 0 && (
                    <span className="flex h-1.5 w-1.5 relative ml-0.5">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-amber-500"></span>
                    </span>
                  )}
                </div>
              </button>

              {shouldShowBusinessSwitcher && (
                <PosBusinessSwitcher
                  isOpen={isSwitcherOpen}
                  onClose={() => setIsSwitcherOpen(false)}
                  businesses={userBusinesses}
                  pendingInvites={pendingInvites}
                  onRefresh={loadBusinesses}
                />
              )}
            </div>

            <button
              onClick={() => signOut()}
              className="p-2 rounded-xl text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
              title="Log out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mobile View Quick Header Actions (Drawer, Offers, Menu) */}
        <div className="flex md:hidden items-center gap-1.5">
          {/* Quick Date/Time on Mobile */}
          <PosLiveClock variant="mobile" />

          {/* Quick Drawer Button on Mobile */}
          <button
            onClick={handleOpenCashDrawer}
            className="p-2 rounded-xl bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 border border-border text-foreground transition-all cursor-pointer shadow-2xs"
            title="Open Cash Drawer"
          >
            <Vault className="w-4 h-4 text-brand-500" />
          </button>

          {/* Quick Offers Button on Mobile */}
          <button
            onClick={() => setIsSpecialOffersModalOpen(true)}
            className="p-2 rounded-xl bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 border border-border text-foreground transition-all cursor-pointer shadow-2xs relative"
            title="Special Offers & Deals"
          >
            <Percent className="w-4 h-4 text-brand-500" />
            {promotions.filter(p => p.active).length > 0 && (
              <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-brand-500 animate-pulse" />
            )}
          </button>

          {/* Mobile Actions Menu Button */}
          <button
            onClick={() => setIsMobileMenuOpen(true)}
            className="p-2 rounded-xl bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 border border-border text-foreground transition-all cursor-pointer shadow-2xs"
            title="More Options & Menu"
          >
            <Menu className="w-4 h-4 text-foreground" />
          </button>
        </div>
      </header>

      {/* Mobile Segmented View Switcher Tab Bar (Current Order vs Search & Scan) */}
      <div className="lg:hidden px-3 py-2 bg-card border-b border-border flex items-center gap-2 shrink-0 z-10 select-none">
        <button
          type="button"
          onClick={() => setMobileView("cart")}
          className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
            mobileView === "cart"
              ? "bg-brand-500 text-brand-950 shadow-xs"
              : "bg-black/5 dark:bg-white/5 text-gray-400 hover:text-foreground"
          }`}
        >
          <ShoppingCart className="w-3.5 h-3.5" />
          <span>Current Order ({cart.reduce((a, b) => a + b.quantity, 0)})</span>
          {cart.length > 0 && (
            <span className={`text-[10px] font-black ${mobileView === "cart" ? "text-brand-950 opacity-80" : "text-brand-500"}`}>
              | LKR {formatLKR(totalAmount)}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setMobileView("catalog")}
          className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
            mobileView === "catalog"
              ? "bg-brand-500 text-brand-950 shadow-xs"
              : "bg-black/5 dark:bg-white/5 text-gray-400 hover:text-foreground"
          }`}
        >
          <Search className="w-3.5 h-3.5" />
          <span>Search & Scan</span>
        </button>
      </div>

      {/* Floating Scan Toast Notification */}
      {scanToast && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 animate-in slide-in-from-top duration-200">
          <div
            className={`px-5 py-2.5 rounded-2xl shadow-2xl border text-xs font-bold flex items-center gap-2 ${
              scanToast.type === "success"
                ? "bg-brand-500 text-brand-900 border-brand-400"
                : "bg-red-600 text-white border-red-500"
            }`}
          >
            {scanToast.type === "success" ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : (
              <AlertTriangle className="w-4 h-4" />
            )}
            <span>{scanToast.text}</span>
          </div>
        </div>
      )}

      {/* Main Terminal: Current Order on Left (Wide Area), Search/Scan & Products on Right (Side Pane) */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left: Current Order Details & Register (Desktop flex-1 width, Full width on Mobile) */}
        <div className={`${(mobileView === "cart" || isPaymentModalOpen || Boolean(authorizingPromo) || isAuthorizingOrderDiscount || isAuthorizingItemDiscount || isCustomerModalOpen) && !isCameraOpen ? "flex" : "hidden"} lg:flex flex-1 flex-col min-w-0 border-r-0 lg:border-r border-border bg-background relative overflow-hidden`}>
          {/* Customer / Client Selection Modal (Centered & Blurred over Order Area) */}
          <CustomerSelectModal
            isOpen={isCustomerModalOpen}
            onClose={() => setIsCustomerModalOpen(false)}
            currentCustomerName={customerName}
            currentCustomerPhone={customerPhone}
            overlayMode="section"
            onSelectCustomer={(client) => {
              setCustomerName(client.name);
              setCustomerPhone(client.phone || "");
              setCustomerId(client.id || null);
              triggerToast(`Customer assigned: ${client.name}`, "success");
            }}
          />

          {/* Payment Checkout Modal (Centered & Blurred over Order Area) */}
          {isPaymentModalOpen && (
            <div
              className="absolute inset-0 z-40 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-md animate-in fade-in duration-200"
              onClick={() => setIsPaymentModalOpen(false)}
            >
              <div
                className="bg-card border border-border rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden p-5 sm:p-6 relative max-h-[92vh] overflow-y-auto"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between pb-4 border-b border-border mb-4">
                  <div>
                    <h3 className="text-lg font-bold text-foreground">Process Payment</h3>
                    <p className="text-xs text-gray-400">Total Due: LKR {formatLKR(totalAmount)}</p>
                  </div>
                  <button
                    onClick={() => setIsPaymentModalOpen(false)}
                    className="text-gray-400 hover:text-foreground cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {paymentError && (
                  <div className="mb-4 p-3.5 rounded-2xl bg-red-500/10 border border-red-500/30 text-red-500 flex items-start gap-2.5 text-xs animate-in fade-in">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="flex-1 font-medium leading-relaxed">{paymentError}</div>
                  </div>
                )}

                {/* Payment Method Selector */}
                <div className="grid grid-cols-3 gap-2 mb-6">
                  {(["Cash", "Card", "Bank Transfer"] as const).map((method) => (
                    <button
                      key={method}
                      type="button"
                      onClick={() => {
                        setPaymentMethod(method);
                        if (method === "Cash") {
                          setTimeout(() => tenderedInputRef.current?.focus(), 50);
                        }
                      }}
                      className={`py-2.5 px-3 rounded-xl text-xs font-bold border transition-all flex items-center justify-center cursor-pointer ${
                        paymentMethod === method
                          ? "bg-brand-500 text-brand-950 border-brand-500 shadow-xs"
                          : "border-border text-gray-400 hover:text-foreground hover:bg-black/5 dark:hover:bg-white/5"
                      }`}
                    >
                      <span>{method}</span>
                    </button>
                  ))}
                </div>

                {/* Cash Input & Change Due Section */}
                {paymentMethod === "Cash" && (
                  <div className="space-y-4 mb-6">
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider">
                          Tendered Cash Amount
                        </label>
                        <span className="text-[11px] text-gray-400">Total: LKR {formatLKR(totalAmount)}</span>
                      </div>
                      <div className="relative">
                        <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm font-bold text-gray-400">
                          LKR
                        </span>
                        <input
                          ref={tenderedInputRef}
                          type="number"
                          min="0"
                          step="any"
                          autoFocus
                          value={tenderedCash}
                          onChange={(e) => setTenderedCash(e.target.value)}
                          onFocus={(e) => e.target.select()}
                          placeholder="0.00"
                          className="w-full bg-black/5 dark:bg-white/5 border border-border rounded-xl pl-16 pr-4 py-3 font-bold text-xl text-foreground outline-none focus:border-brand-500"
                        />
                      </div>
                    </div>

                    {/* Quick denomination chips */}
                    <div className="flex items-center gap-2 flex-wrap">
                      {[
                        { label: "Exact", val: totalAmount },
                        ...[50, 100, 500, 1000, 2000, 5000]
                          .filter((d) => d > totalAmount)
                          .map((d) => ({ label: formatLKR(d), val: d })),
                      ].slice(0, 6).map((chip) => (
                        <button
                          key={chip.label}
                          type="button"
                          onClick={() => setTenderedCash(chip.val % 1 !== 0 ? chip.val.toFixed(2) : chip.val.toString())}
                          className="px-3 py-1.5 rounded-xl border border-border text-xs font-bold hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                        >
                          {chip.label}
                        </button>
                      ))}
                    </div>

                    {/* Change / Balance Due Display */}
                    {isShortOfCash ? (
                      <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between">
                        <div>
                          <span className="text-xs font-bold text-amber-500 uppercase tracking-wider">Remaining Balance Due</span>
                          <p className="text-[11px] text-amber-600/80 dark:text-amber-400/80">Tendered cash is less than total</p>
                        </div>
                        <div className="text-2xl font-black text-amber-500">
                          -LKR {formatLKR(totalAmount - parsedTendered)}
                        </div>
                      </div>
                    ) : (
                      <div className="p-4 rounded-2xl bg-black/5 dark:bg-white/5 border border-border flex items-center justify-between">
                        <div>
                          <span className="text-xs font-bold text-gray-400 uppercase">Change Due to Customer</span>
                          <p className="text-[11px] text-gray-500">Tendered - Total Due</p>
                        </div>
                        <div className={`text-2xl font-black ${parsedTendered >= totalAmount && totalAmount > 0 ? "text-emerald-500" : "text-gray-400"}`}>
                          LKR {formatLKR(changeDue)}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Action Buttons */}
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => setIsPaymentModalOpen(false)}
                    className="flex-1 py-3.5 rounded-xl border border-border font-semibold text-xs text-gray-400 hover:text-foreground flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span>Cancel</span>
                    <kbd className="text-[10px] bg-black/5 dark:bg-white/5 text-gray-400 px-1 rounded">Esc</kbd>
                  </button>
                  <button
                    type="button"
                    onClick={handleExecuteCheckout}
                    disabled={checkingOut || (paymentMethod === "Cash" && parsedTendered < totalAmount - 0.001)}
                    className="flex-2 py-3.5 bg-brand-500 hover:bg-brand-400 disabled:opacity-40 text-brand-950 font-bold text-sm rounded-xl transition-all shadow-md active:scale-95 cursor-pointer flex items-center justify-center gap-2"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{checkingOut ? "Processing Sale..." : "Complete Sale"}</span>
                    <kbd className="text-[10px] bg-brand-600/30 text-brand-950 px-1.5 py-0.5 rounded font-bold">Enter</kbd>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Manager Authorization Modal for Protected Offers (Centered & Blurred over Product Catalog & Search Area Only) */}
          <ManagerApprovalModal
            isOpen={Boolean(authorizingPromo)}
            onClose={() => {
              setAuthorizingPromo(null);
              if (pendingCheckoutAfterPromoRef.current) {
                pendingCheckoutAfterPromoRef.current = false;
                setPendingCheckoutAfterPromo(false);
                setPaymentError(null);
                setIsPaymentModalOpen(true);
                setTimeout(() => tenderedInputRef.current?.focus(), 60);
              }
            }}
            promotion={authorizingPromo}
            onAuthorized={handleManagerAuthorized}
            overlayMode="section"
          />

          {/* Manager Authorization Modal for Direct Order Discount (Centered & Blurred over Product Catalog & Search Area Only) */}
          <ManagerApprovalModal
            isOpen={isAuthorizingOrderDiscount}
            onClose={() => {
              setIsAuthorizingOrderDiscount(false);
              setPendingOrderDiscount(null);
            }}
            actionTitle="Direct Order Discount"
            actionBadge={
              pendingOrderDiscount?.type === "percent"
                ? `${pendingOrderDiscount.percent}% OFF`
                : `LKR ${formatLKR(pendingOrderDiscount?.fixed || 0)} OFF`
            }
            actionDescription="Cashiers cannot apply direct discounts directly. Manager or supervisor access code authorization is required to apply this discount."
            onAuthorized={(_promo, managerName) => {
              if (pendingOrderDiscount) {
                setDiscountType(pendingOrderDiscount.type);
                setDiscountPercent(pendingOrderDiscount.percent);
                setDiscountFixed(pendingOrderDiscount.fixed);
                triggerToast(
                  `Order discount (${pendingOrderDiscount.type === "percent" ? `${pendingOrderDiscount.percent}%` : `LKR ${formatLKR(pendingOrderDiscount.fixed)}`}) authorized by ${managerName}`,
                  "success"
                );
              }
              setPendingOrderDiscount(null);
              setIsAuthorizingOrderDiscount(false);
            }}
            overlayMode="section"
          />

          {/* Manager Authorization Modal for Direct Item Discount (Centered & Blurred over Product Catalog & Search Area Only) */}
          <ManagerApprovalModal
            isOpen={isAuthorizingItemDiscount}
            onClose={() => {
              setIsAuthorizingItemDiscount(false);
              setPendingItemDiscount(null);
            }}
            actionTitle={`Item Discount: ${pendingItemDiscount?.itemName || "Item"}`}
            actionBadge={
              pendingItemDiscount?.discountType === "percent"
                ? `${pendingItemDiscount.discount}% OFF`
                : `LKR ${formatLKR(pendingItemDiscount?.discount || 0)} OFF`
            }
            actionDescription="Cashiers cannot apply line item discounts directly. Manager access code authorization is required."
            onAuthorized={(_promo, managerName) => {
              if (pendingItemDiscount) {
                setCart((prev) =>
                  prev.map((it) => {
                    if (it.id === pendingItemDiscount.itemId) {
                      return {
                        ...it,
                        discount: pendingItemDiscount.discount > 0 ? pendingItemDiscount.discount : undefined,
                        discountType: pendingItemDiscount.discountType,
                        discountReason: pendingItemDiscount.reason
                          ? `${pendingItemDiscount.reason} (Auth: ${managerName})`
                          : `Auth: ${managerName}`,
                      };
                    }
                    return it;
                  })
                );
                triggerToast(
                  `Item discount for "${pendingItemDiscount.itemName}" authorized by ${managerName}`,
                  "success"
                );
              }
              setPendingItemDiscount(null);
              setIsAuthorizingItemDiscount(false);
            }}
            overlayMode="section"
          />

          {/* Mobile Top Return Bar */}
          <div className="lg:hidden px-3.5 py-2.5 border-b border-border bg-black/5 dark:bg-white/5 flex items-center justify-between shrink-0">
            <button
              type="button"
              onClick={() => setMobileView("catalog")}
              className="flex items-center gap-1.5 text-xs font-bold text-foreground hover:text-brand-500 py-1 px-2.5 rounded-xl bg-card border border-border cursor-pointer transition-colors"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Search & Scan Products</span>
            </button>
            <div className="text-xs font-bold text-brand-500">
              {cart.reduce((a, b) => a + b.quantity, 0)} items in order
            </div>
          </div>

          {/* Cart Header */}
          <div className="px-4 py-3 sm:py-3.5 border-b border-border flex items-center justify-between bg-card/40 shrink-0">
            <div className="flex items-center gap-2.5">
              <div className="p-2 bg-brand-500/10 text-brand-500 rounded-xl">
                <ShoppingCart className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-bold text-sm sm:text-base text-foreground">Current Order</h3>
                  <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-brand-500/15 text-brand-600 dark:text-brand-400">
                    {cart.reduce((a, b) => a + b.quantity, 0)} {cart.reduce((a, b) => a + b.quantity, 0) === 1 ? "item" : "items"}
                  </span>
                </div>
              </div>
            </div>

            {cart.length > 0 && (
              <button
                type="button"
                onClick={startNewSale}
                className="text-xs text-red-500 hover:text-red-400 font-semibold flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-red-500/20 hover:bg-red-500/10 transition-colors cursor-pointer"
                title="Start new sale (F7)"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>New Sale</span>
                <kbd className="hidden sm:inline text-[10px] bg-red-500/10 text-red-400 px-1 py-0.2 rounded font-sans font-semibold">F7</kbd>
              </button>
            )}
          </div>

          {/* Customer Selection Bar */}
          <div className="px-4 py-2 border-b border-border bg-black/5 dark:bg-white/5 flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="p-1.5 bg-brand-500/10 text-brand-500 rounded-lg shrink-0">
                <UserCheck className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-bold text-xs text-foreground truncate">{customerName}</span>
                  {customerPhone && (
                    <span className="text-[10px] text-gray-400 font-medium shrink-0">({customerPhone})</span>
                  )}
                </div>
                <div className="text-[10px]">
                  {customerPhone && (!customerName || customerName === "Customer" || customerName.startsWith("Customer 0")) ? (
                    <span className="text-amber-500 font-bold animate-pulse">
                      New Client - Ask customer for their name
                    </span>
                  ) : (
                    <span className="text-gray-400">
                      {customerName === "Walk-in Customer" ? "Walk-in Customer" : "Registered Client"}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {customerName !== "Walk-in Customer" && (
                <button
                  type="button"
                  onClick={() => {
                    setCustomerName("Walk-in Customer");
                    setCustomerPhone("");
                    setCustomerId(null);
                    triggerToast("Reset to Walk-in Customer", "success");
                  }}
                  className="text-[11px] text-gray-400 hover:text-foreground hover:underline px-1.5 py-1 cursor-pointer"
                  title="Reset to Walk-in Customer"
                >
                  Reset
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsCustomerModalOpen(true)}
                className={`px-2.5 py-1 bg-card border rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shrink-0 text-xs font-bold ${
                  customerPhone && (!customerName || customerName === "Customer" || customerName.startsWith("Customer 0"))
                    ? "border-amber-500/50 bg-amber-500/10 text-amber-500 hover:bg-amber-500/20"
                    : "border-border hover:border-brand-500/50 hover:bg-brand-500/10 text-foreground hover:text-brand-500"
                }`}
                title="Assign or edit customer details (F3)"
              >
                <UserPlus className="w-3.5 h-3.5 text-brand-500" />
                <span>
                  {customerPhone && (!customerName || customerName === "Customer" || customerName.startsWith("Customer 0"))
                    ? "Enter Name"
                    : customerName === "Walk-in Customer"
                    ? "Assign Client"
                    : "Change"}
                </span>
                <kbd className="hidden sm:inline text-[9px] bg-black/10 dark:bg-white/10 px-1 py-0.2 rounded font-sans font-bold text-gray-400">F3</kbd>
              </button>
            </div>
          </div>

          {/* Cart Table Column Header on Desktop */}
          {cart.length > 0 && (
            <div className="hidden sm:grid grid-cols-12 gap-3 px-4 py-2 bg-black/5 dark:bg-white/5 border-b border-border text-[11px] font-bold text-gray-400 uppercase tracking-wider select-none shrink-0">
              <div className="col-span-1 text-center">#</div>
              <div className="col-span-5">Product Details</div>
              <div className="col-span-2 text-right">Unit Price</div>
              <div className="col-span-2 text-center">Quantity</div>
              <div className="col-span-2 text-right pr-2">Total</div>
            </div>
          )}

          {/* Cart Items List */}
          <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2">
            {cart.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-center text-gray-400 p-8">
                <div className="w-16 h-16 rounded-3xl bg-black/5 dark:bg-white/5 border border-border flex items-center justify-center mb-3">
                  <ShoppingCart className="w-8 h-8 opacity-40 text-brand-500" />
                </div>
                <h4 className="text-base font-bold text-foreground">Your Order is Empty</h4>
                <p className="text-xs text-gray-400 max-w-sm mt-1">
                  Scan barcodes or use the search panel on the right to add items to this order.
                </p>
                <div className="flex items-center gap-2 mt-4">
                  <button
                    type="button"
                    onClick={() => setIsCustomerModalOpen(true)}
                    className="px-3.5 py-2 rounded-xl border border-border hover:bg-black/5 dark:hover:bg-white/5 text-xs font-bold text-foreground flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  >
                    <UserPlus className="w-3.5 h-3.5 text-brand-500" />
                    <span>Start Sale with Customer [F3]</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (window.innerWidth < 1024) setMobileView("catalog");
                      searchInputRef.current?.focus();
                    }}
                    className="px-3.5 py-2 rounded-xl bg-brand-500 hover:bg-brand-400 text-brand-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>Search Products [/]</span>
                  </button>
                </div>
              </div>
            ) : (
              cart.map((item, idx) => {
                const lineSubtotal = item.price * item.quantity;
                const lineDisc = item.discount
                  ? item.discountType === 'fixed'
                    ? Math.min(lineSubtotal, item.discount * item.quantity)
                    : (lineSubtotal * item.discount) / 100
                  : 0;
                const netSubtotal = lineSubtotal - lineDisc;

                return (
                  <div
                    key={item.id}
                    className="p-3 sm:p-3.5 bg-card hover:bg-black/5 dark:hover:bg-white/5 border border-border rounded-2xl transition-all shadow-2xs"
                  >
                    {/* Desktop Row */}
                    <div className="hidden sm:grid grid-cols-12 gap-3 items-center">
                      <div className="col-span-1 text-center font-bold text-xs text-gray-400">
                        {idx + 1}
                      </div>

                      <div className="col-span-5 min-w-0 pr-2">
                        <h5 className="font-bold text-sm text-foreground truncate" title={item.name}>
                          {item.name}
                        </h5>
                        <div className="flex items-center gap-2 mt-0.5">
                          <span className="text-[11px] font-mono font-semibold text-brand-600 dark:text-brand-400">
                            {item.sku}
                          </span>
                          {item.category && (
                            <span className="text-[10px] text-gray-400">
                              | {item.category}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setDiscountingItem(item);
                              setIsItemDiscountModalOpen(true);
                            }}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold border transition-colors flex items-center gap-1 cursor-pointer ${
                              lineDisc > 0
                                ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-400"
                                : "border-border/60 text-gray-400 hover:text-foreground hover:bg-black/5 dark:hover:bg-white/5"
                            }`}
                            title="Apply special discount to this item"
                          >
                            <Tag className="w-2.5 h-2.5" />
                            <span>{item.discount ? `-${item.discount}${item.discountType === 'fixed' ? ' LKR' : '%'}` : "+ Discount"}</span>
                          </button>
                        </div>
                      </div>

                      <div className="col-span-2 text-right">
                        <span className="text-xs font-semibold text-foreground">
                          LKR {formatLKR(item.price)}
                        </span>
                      </div>

                      <div className="col-span-2 flex items-center justify-center">
                        <div className="flex items-center gap-0.5 bg-black/5 dark:bg-white/5 border border-border rounded-xl p-0.5">
                          <button
                            type="button"
                            onClick={() => updateCartQty(item.id, -1)}
                            className="p-1 text-gray-400 hover:text-foreground rounded-lg transition-colors cursor-pointer"
                            title="Decrease quantity"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <input
                            type="number"
                            min="1"
                            value={item.quantity}
                            onChange={(e) => {
                              const val = parseInt(e.target.value, 10);
                              if (!isNaN(val)) setCartQtyDirect(item.id, val);
                            }}
                            onFocus={(e) => e.target.select()}
                            className="w-10 text-center font-bold text-xs bg-transparent border-0 outline-none text-foreground p-0 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none focus:bg-black/10 dark:focus:bg-white/10 rounded"
                            title="Click to type quantity directly"
                          />
                          <button
                            type="button"
                            onClick={() => updateCartQty(item.id, 1)}
                            className="p-1 text-gray-400 hover:text-foreground rounded-lg transition-colors cursor-pointer"
                            title="Increase quantity"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="col-span-2 flex items-center justify-end gap-2">
                        <div className="text-right">
                          {lineDisc > 0 ? (
                            <div>
                              <div className="text-[10px] text-gray-400 line-through">
                                LKR {formatLKR(lineSubtotal)}
                              </div>
                              <div className="text-sm font-bold text-emerald-500">
                                LKR {formatLKR(netSubtotal)}
                              </div>
                            </div>
                          ) : (
                            <div className="text-sm font-bold text-foreground">
                              LKR {formatLKR(lineSubtotal)}
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => removeFromCart(item.id)}
                          className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-500/10 rounded-xl transition-colors cursor-pointer ml-1"
                          title="Remove item"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Mobile Row */}
                    <div className="sm:hidden flex items-center justify-between gap-3 text-xs">
                      <div className="flex-1 min-w-0">
                        <h5 className="font-bold text-foreground truncate">{item.name}</h5>
                        <div className="flex items-center gap-2 flex-wrap mt-0.5">
                          <div className="text-[11px] text-gray-400 font-medium">
                            LKR {formatLKR(item.price)} × {item.quantity} ={" "}
                            <span className={`font-bold ${lineDisc > 0 ? "line-through text-gray-500" : "text-foreground"}`}>
                              LKR {formatLKR(lineSubtotal)}
                            </span>
                            {lineDisc > 0 && (
                              <span className="ml-1.5 font-bold text-emerald-500">
                                LKR {formatLKR(netSubtotal)}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setDiscountingItem(item);
                              setIsItemDiscountModalOpen(true);
                            }}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold border transition-colors flex items-center gap-1 cursor-pointer ${
                              lineDisc > 0
                                ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-400"
                                : "border-border/60 text-gray-400 hover:text-foreground"
                            }`}
                          >
                            <Tag className="w-2.5 h-2.5" />
                            <span>{item.discount ? `-${item.discount}${item.discountType === 'fixed' ? ' LKR' : '%'}` : "Discount"}</span>
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <div className="flex items-center gap-0.5 bg-black/5 dark:bg-white/5 border border-border rounded-xl p-0.5">
                          <button
                            type="button"
                            onClick={() => updateCartQty(item.id, -1)}
                            className="p-1 text-gray-400 hover:text-foreground rounded-lg cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <input
                            type="number"
                            min="1"
                            value={item.quantity}
                            onChange={(e) => {
                              const val = parseInt(e.target.value, 10);
                              if (!isNaN(val)) setCartQtyDirect(item.id, val);
                            }}
                            className="w-8 text-center font-bold text-xs bg-transparent border-0 outline-none text-foreground p-0"
                          />
                          <button
                            type="button"
                            onClick={() => updateCartQty(item.id, 1)}
                            className="p-1 text-gray-400 hover:text-foreground rounded-lg cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => removeFromCart(item.id)}
                          className="p-1.5 text-gray-400 hover:text-red-500 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Cart Summary & Action Area */}
          <div className="p-4 border-t border-border bg-card space-y-3 shrink-0">
            {/* Active Promotional Deals Banner */}
            {(qualifiedPromotions.length > 0 || appliedPromotionIds.length > 0) && (
              <div className="p-2.5 bg-brand-500/10 border border-brand-500/30 rounded-2xl flex items-center justify-between text-xs">
                <div className="flex items-center gap-1.5 font-bold text-foreground truncate">
                  <Percent className="w-3.5 h-3.5 text-brand-500 shrink-0" />
                  <span className="truncate">
                    {appliedPromotionIds.length > 0
                      ? pendingManagerOffers.length > 0
                        ? `Offers Applied (-LKR ${formatLKR(promotionalDiscount)}) | ${pendingManagerOffers.length} Pending Approval`
                        : `Offers Applied (-LKR ${formatLKR(promotionalDiscount)})`
                      : pendingManagerOffers.length > 0
                      ? `${pendingManagerOffers.length} Special Offer(s) (Manager Approval on Checkout)`
                      : `${qualifiedPromotions.length} Special Offer(s) Available`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsSpecialOffersModalOpen(true)}
                  className="text-xs font-bold text-brand-500 hover:underline cursor-pointer shrink-0 pl-2"
                >
                  Offers [F6]
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
              {/* Summary Values */}
              <div className="space-y-1.5 text-xs text-gray-400">
                <div className="flex justify-between items-center">
                  <span>Subtotal ({cart.reduce((a, b) => a + b.quantity, 0)} items)</span>
                  <span className="font-semibold text-foreground">LKR {formatLKR(subtotal)}</span>
                </div>

                <div className="flex justify-between items-center">
                  <button
                    type="button"
                    onClick={handleOpenDiscountModal}
                    className="text-brand-600 dark:text-brand-400 hover:underline flex items-center gap-1.5 text-xs cursor-pointer"
                    title="Apply General Order Discount (F4)"
                  >
                    <Percent className="w-3 h-3" />
                    <span>
                      Discount {discountPercent > 0 ? `(${discountPercent}%)` : discountFixed > 0 ? `(Fixed)` : ""}
                    </span>
                    <kbd className="text-[10px] bg-black/10 dark:bg-white/10 text-gray-400 px-1 py-0.2 rounded font-sans font-semibold">F4</kbd>
                  </button>
                  <span className="font-semibold text-emerald-500">
                    {discountAmount > 0 ? `-LKR ${formatLKR(discountAmount)}` : "LKR 0"}
                  </span>
                </div>

                {taxAmount > 0 && (
                  <div className="flex justify-between items-center">
                    <span>Tax</span>
                    <span className="font-semibold text-foreground">+LKR {formatLKR(taxAmount)}</span>
                  </div>
                )}
              </div>

              {/* Total & Charge Button */}
              <div className="flex flex-col sm:items-end justify-between gap-2 border-t sm:border-t-0 sm:border-l border-border pt-2 sm:pt-0 sm:pl-4">
                <div className="flex sm:flex-col justify-between sm:items-end items-baseline w-full">
                  <span className="font-bold text-xs text-gray-400 uppercase tracking-wider">Total</span>
                  <span className="text-2xl sm:text-3xl font-black text-brand-500 tracking-tight">
                    LKR {formatLKR(totalAmount)}
                  </span>
                </div>

                {!activeShift ? (
                  <button
                    type="button"
                    onClick={() => {
                      playScanSound("beep");
                      setIsShiftModalOpen(true);
                    }}
                    className="w-full py-3.5 px-4 rounded-2xl bg-amber-500 hover:bg-amber-400 text-amber-950 font-black text-sm uppercase tracking-wider transition-all duration-150 shadow-lg shadow-amber-500/20 active:scale-95 cursor-pointer flex items-center justify-center gap-2"
                  >
                    <Clock className="w-4 h-4" />
                    <span>Open Shift to Start Sale</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setTenderedCash(totalAmount.toString());
                      handleOpenPaymentModal();
                    }}
                    disabled={cart.length === 0}
                    className="w-full py-3.5 px-4 rounded-2xl bg-brand-500 hover:bg-brand-400 disabled:opacity-40 text-brand-950 font-black text-sm sm:text-base uppercase tracking-wider transition-all duration-150 shadow-lg shadow-brand-500/20 active:scale-95 cursor-pointer flex items-center justify-center gap-2"
                  >
                    <CreditCard className="w-5 h-5" />
                    <span>Charge LKR {formatLKR(totalAmount)}</span>
                    {cart.length > 0 && (
                      <kbd className="text-[10px] bg-brand-600/30 text-brand-950 px-2 py-0.5 rounded-lg font-sans font-bold">F12 / Space</kbd>
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Right: Products Search, Scanner & Line Items List (Width: ~420px to 480px on desktop) */}
        <div className={`${(mobileView === "catalog" || isCameraOpen) ? "flex" : "hidden"} lg:flex flex-col w-full lg:w-[420px] xl:w-[460px] 2xl:w-[500px] shrink-0 border-l-0 lg:border-l border-border bg-card relative overflow-hidden shadow-lg select-none`}>
          {/* Continuous Camera Barcode Scanner (Docked Modal over Product Search & Catalog Only - keeps Order List visible) */}
          <CameraScannerModal
            isOpen={isCameraOpen}
            onClose={() => setIsCameraOpen(false)}
            onDetected={handleHardwareScan}
            title="Point Camera at Product Barcode"
            continuous={true}
            overlayMode="section"
          />

          {/* Search & Scan Barcode Bar */}
          <div className="p-3 sm:p-3.5 border-b border-border bg-card space-y-2.5 shrink-0">
            {/* Top Header label */}
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 font-bold text-foreground">
                <Search className="w-4 h-4 text-brand-500" />
                <span>Product Search</span>
              </div>
              <span className="text-[11px] font-semibold text-gray-400">
                {filteredProducts.length} {filteredProducts.length === 1 ? "item" : "items"}
              </span>
            </div>

            {/* Search Input & Scan Barcode Button */}
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  ref={searchInputRef}
                  type="text"
                  placeholder='Search name, brand, SKU, or "exact"...'
                  value={searchTerm}
                  onFocus={() => setIsSearchFocused(true)}
                  onBlur={() => setTimeout(() => setIsSearchFocused(false), 150)}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setHighlightedIndex(0);
                  }}
                  className="w-full bg-black/5 dark:bg-white/5 border border-border rounded-xl pl-9 pr-10 py-2 text-xs sm:text-sm text-foreground outline-none focus:border-brand-500 transition-colors"
                />
                <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                  {searchTerm ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchTerm("");
                        setHighlightedIndex(0);
                        searchInputRef.current?.focus();
                      }}
                      className="text-gray-400 hover:text-foreground cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  ) : (
                    <kbd className="hidden sm:inline text-[10px] bg-black/10 dark:bg-white/10 text-gray-400 px-1.5 py-0.5 rounded font-sans font-semibold border border-border/50">
                      /
                    </kbd>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (!activeShift) {
                    playScanSound("error");
                    triggerToast("Please open a register counter before scanning items.", "error");
                    setIsShiftModalOpen(true);
                    return;
                  }
                  setIsCameraOpen(true);
                }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-border bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 text-gray-400 hover:text-foreground transition-all cursor-pointer shadow-2xs shrink-0"
                title="Continuous Camera Barcode Scanner (F2)"
              >
                <ScanBarcode className="w-4 h-4 text-brand-500" />
                <kbd className="hidden sm:inline text-[10px] bg-black/10 dark:bg-white/10 text-gray-400 px-1 py-0.5 rounded font-sans font-semibold border border-border/50">
                  F2
                </kbd>
              </button>
            </div>

            {/* Ajax Search Pro-style Quick Controls: Smart/Exact, In-Stock, Sort */}
            <div className="flex items-center justify-between gap-1.5 flex-wrap text-[11px]">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setSearchMatchMode((prev) => (prev === "smart" ? "exact" : "smart"))
                  }
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border font-semibold transition-all cursor-pointer ${
                    searchMatchMode === "smart"
                      ? "bg-brand-500/15 border-brand-500/40 text-brand-500"
                      : "bg-black/5 dark:bg-white/5 border-border text-gray-400 hover:text-foreground"
                  }`}
                  title="Smart: matches multiple words in any order, ignores hyphens, and tolerates typos. Exact: strict literal matching."
                >
                  <span>{searchMatchMode === "smart" ? "Smart Match" : "Exact Only"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setInStockOnly((prev) => !prev)}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border font-semibold transition-all cursor-pointer ${
                    inStockOnly
                      ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-500"
                      : "bg-black/5 dark:bg-white/5 border-border text-gray-400 hover:text-foreground"
                  }`}
                  title="Hide out-of-stock products from search results"
                >
                  <span>In Stock</span>
                </button>
              </div>

              <select
                value={searchSortBy}
                onChange={(e) => setSearchSortBy(e.target.value as PosSearchSortBy)}
                aria-label="Sort products"
                className="bg-black/5 dark:bg-white/5 border border-border rounded-lg px-2 py-1 text-[11px] font-semibold text-gray-400 hover:text-foreground outline-none focus:border-brand-500 cursor-pointer"
              >
                <option value="relevance">Sort: Relevance</option>
                <option value="name_asc">Sort: Name A-Z</option>
                <option value="price_asc">Sort: Price Low-High</option>
                <option value="price_desc">Sort: Price High-Low</option>
                <option value="stock_desc">Sort: Highest Stock</option>
              </select>
            </div>

            {/* Recent Searches Quick-Pick (when focused & query is empty) */}
            {isSearchFocused && !searchTerm.trim() && recentSearches.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap pt-0.5 text-[11px]">
                <span className="text-gray-400 font-semibold flex items-center gap-1">
                  <History className="w-3 h-3" />
                  Recent:
                </span>
                {recentSearches.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setSearchTerm(term);
                      setHighlightedIndex(0);
                    }}
                    className="px-2 py-0.5 rounded-md bg-black/5 dark:bg-white/5 hover:bg-brand-500/15 border border-border hover:border-brand-500/40 text-foreground font-medium transition-colors cursor-pointer"
                  >
                    {term}
                  </button>
                ))}
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={clearRecentSearches}
                  className="ml-auto text-[10px] text-gray-400 hover:text-foreground underline cursor-pointer"
                >
                  Clear
                </button>
              </div>
            )}

            {/* Shift Closed Warning Banner */}
            {!activeShift && (
              <div
                onClick={() => {
                  playScanSound("beep");
                  setIsShiftModalOpen(true);
                }}
                className="p-2.5 bg-amber-500/10 border border-amber-500/30 rounded-xl flex items-center justify-between gap-2 text-amber-500 hover:bg-amber-500/15 transition-all cursor-pointer text-xs"
              >
                <div className="flex items-center gap-2 font-semibold">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span className="line-clamp-1">Shift closed. Open shift to sell.</span>
                </div>
                <span className="font-bold underline shrink-0">Open</span>
              </div>
            )}

            {/* Category chips */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-none text-xs">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                    selectedCategory === cat
                      ? "bg-brand-500 text-brand-950 shadow-xs"
                      : "bg-black/5 dark:bg-white/5 text-gray-400 hover:text-foreground hover:bg-black/10 dark:hover:bg-white/10"
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* Product Results as Lines */}
          <div className="flex-1 overflow-y-auto p-2.5 sm:p-3 space-y-1.5">
            {loadingProducts ? (
              <div className="flex items-center justify-center h-48 text-gray-400 text-xs">
                Loading products...
              </div>
            ) : filteredProducts.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-56 text-center p-4">
                <Package className="w-10 h-10 text-gray-400 mb-2 opacity-40" />
                <h4 className="text-sm font-bold text-foreground">No Products Found</h4>
                <p className="text-[11px] text-gray-400 max-w-xs mt-1">
                  {searchTerm
                    ? `No product matches "${searchTerm}"${inStockOnly ? " (with In Stock filter on)" : ""}.`
                    : "No products in this category."}
                </p>

                {searchOutput.suggestions.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                    <span className="text-[11px] text-gray-400">Did you mean:</span>
                    {searchOutput.suggestions.map((sug) => (
                      <button
                        key={sug}
                        type="button"
                        onClick={() => {
                          setSearchTerm(sug);
                          setHighlightedIndex(0);
                          searchInputRef.current?.focus();
                        }}
                        className="px-2.5 py-1 rounded-lg bg-brand-500/15 hover:bg-brand-500/25 border border-brand-500/40 text-brand-500 font-bold text-xs transition-colors cursor-pointer"
                      >
                        {sug}
                      </button>
                    ))}
                  </div>
                )}

                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  {inStockOnly && (
                    <button
                      type="button"
                      onClick={() => setInStockOnly(false)}
                      className="px-3 py-1.5 rounded-xl border border-border bg-black/5 dark:bg-white/5 hover:bg-black/10 text-foreground font-bold text-xs transition-colors cursor-pointer"
                    >
                      Show Out-of-Stock
                    </button>
                  )}
                  {searchMatchMode === "exact" && searchTerm && (
                    <button
                      type="button"
                      onClick={() => setSearchMatchMode("smart")}
                      className="px-3 py-1.5 rounded-xl border border-brand-500/40 bg-brand-500/10 hover:bg-brand-500/20 text-brand-500 font-bold text-xs transition-colors cursor-pointer"
                    >
                      Try Smart Search
                    </button>
                  )}
                  {canManageStock && !isWooConnected && searchTerm && (
                    <button
                      type="button"
                      onClick={() => setIsStockModalOpen(true)}
                      className="px-3 py-1.5 bg-brand-500 hover:bg-brand-400 text-brand-900 font-bold rounded-xl text-xs transition-colors cursor-pointer"
                    >
                      Add Product "{searchTerm}"
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                {searchTerm.trim() && (searchOutput.suggestions.length > 0 || searchOutput.hasPartialMatches) && (
                  <div className="px-2.5 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px] flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-amber-500 font-semibold">
                      {searchOutput.hasPartialMatches
                        ? "Showing closest partial matches"
                        : "Showing close matches"}
                    </span>
                    {searchOutput.suggestions.length > 0 && (
                      <div className="flex items-center gap-1 flex-wrap">
                        <span className="text-gray-400">Try:</span>
                        {searchOutput.suggestions.map((sug) => (
                          <button
                            key={sug}
                            type="button"
                            onClick={() => {
                              setSearchTerm(sug);
                              setHighlightedIndex(0);
                            }}
                            className="font-bold text-brand-500 hover:underline cursor-pointer"
                          >
                            {sug}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {filteredProducts.map((p, idx) => {
                  const inCartItem = cart.find((c) => c.id === p.id);
                  const isOutOfStock = p.quantity <= 0;
                  const isStockExceeded = !allowNegativeStock && Boolean(inCartItem && inCartItem.quantity >= p.quantity);
                  const isHighlighted = searchTerm.length > 0 && highlightedIndex === idx;

                  return (
                    <button
                      key={p.id}
                      ref={(el) => {
                        if (el) {
                          productRowRefs.current.set(p.id, el);
                        } else {
                          productRowRefs.current.delete(p.id);
                        }
                      }}
                      type="button"
                      onClick={() => {
                        if (!activeShift) {
                          playScanSound("error");
                          triggerToast("Please open a register counter before adding products.", "error");
                          setIsShiftModalOpen(true);
                          return;
                        }
                        const added = addToCart(p, 1);
                        if (added) {
                          if (searchTerm.trim()) recordRecentSearch(searchTerm);
                          playScanSound("beep");
                        }
                      }}
                      className={`w-full group p-2.5 rounded-xl border text-left flex items-center justify-between gap-2.5 transition-all duration-150 cursor-pointer ${
                        isHighlighted
                          ? "ring-2 ring-brand-500 border-brand-500 bg-brand-500/10 shadow-sm"
                          : isStockExceeded
                          ? "bg-amber-500/5 border-amber-500/40"
                          : inCartItem
                          ? "bg-brand-500/10 border-brand-500/30"
                          : isOutOfStock && !allowNegativeStock
                          ? "bg-black/5 dark:bg-white/5 border-border/40 opacity-60"
                          : "bg-background/60 hover:bg-black/5 dark:hover:bg-white/5 border-border hover:border-brand-500/40 shadow-2xs"
                      }`}
                    >
                      {/* Product Info */}
                      <div className="flex-1 min-w-0 pr-1">
                        <h4 className="font-bold text-foreground text-xs leading-snug break-words">
                          <HighlightedText text={p.item_name} query={searchTerm} />
                        </h4>
                        <div className="flex items-center gap-1.5 mt-0.5 text-[10px]">
                          <span className="font-mono font-semibold text-brand-600 dark:text-brand-400 truncate">
                            <HighlightedText text={p.sku} query={searchTerm} />
                          </span>
                          {p.brand && (
                            <span className="text-gray-400 font-semibold truncate">
                              | <HighlightedText text={p.brand} query={searchTerm} />
                            </span>
                          )}
                          <span className="text-gray-400 truncate">
                            | <HighlightedText text={p.category} query={searchTerm} />
                          </span>
                          {isHighlighted && (
                            <span className="hidden sm:inline text-[9px] font-bold text-brand-500 ml-auto shrink-0">
                              ↵ Add
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Price & Stock info */}
                      <div className="flex items-center gap-2.5 shrink-0 text-right">
                        <div>
                          <div className="font-bold text-xs text-foreground">
                            LKR {formatLKR(p.selling_price)}
                          </div>
                          <span
                            className={`text-[10px] font-medium block ${
                              isOutOfStock
                                ? "text-red-500 font-bold"
                                : isStockExceeded
                                ? "text-amber-500 font-bold"
                                : p.is_low_stock
                                ? "text-amber-500 font-semibold"
                                : "text-gray-400"
                            }`}
                          >
                            {isOutOfStock ? "Out of Stock" : `${p.quantity} ${p.unit}`}
                          </span>
                        </div>

                        {/* In-cart badge or Add plus */}
                        {inCartItem ? (
                          <div
                            className={`w-6 h-6 rounded-lg font-black text-xs flex items-center justify-center shrink-0 ${
                              isStockExceeded
                                ? "bg-amber-500 text-amber-950"
                                : "bg-brand-500 text-brand-950"
                            }`}
                            title={`${inCartItem.quantity} in order`}
                          >
                            {inCartItem.quantity}
                          </div>
                        ) : (
                          <div className="w-6 h-6 rounded-lg border border-border group-hover:border-brand-500/50 group-hover:bg-brand-500/10 text-gray-400 group-hover:text-brand-500 flex items-center justify-center shrink-0 transition-colors">
                            <Plus className="w-3.5 h-3.5" />
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Mobile Floating Order Bar (Shown in catalog view when items are in cart) */}
          {cart.length > 0 && (
            <div className="lg:hidden p-2.5 sm:p-3 bg-card/95 backdrop-blur-md border-t border-border shadow-2xl shrink-0 z-30">
              <button
                type="button"
                onClick={() => setMobileView("cart")}
                className="w-full py-3 px-4 bg-brand-500 hover:bg-brand-400 text-brand-950 font-black rounded-2xl flex items-center justify-between shadow-lg shadow-brand-500/20 active:scale-[0.99] cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <div className="w-6 h-6 rounded-full bg-brand-600/30 text-brand-950 text-xs font-black flex items-center justify-center">
                    {cart.reduce((a, b) => a + b.quantity, 0)}
                  </div>
                  <span className="text-xs sm:text-sm font-extrabold uppercase tracking-wide">View Order</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-black">LKR {formatLKR(totalAmount)}</span>
                  <ArrowRight className="w-4 h-4" />
                </div>
              </button>
            </div>
          )}
        </div>
      </div>



      {/* Discount Modal */}
      {isDiscountModalOpen && (
        <div
          className="fixed inset-0 z-[9996] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150"
          onClick={() => setIsDiscountModalOpen(false)}
        >
          <div
            className="bg-card border border-border rounded-3xl w-full max-w-sm p-6 shadow-2xl relative max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-border mb-4">
              <h4 className="font-bold text-sm text-foreground">Apply Order Discount</h4>
              <button onClick={() => setIsDiscountModalOpen(false)} className="p-1 text-gray-400 hover:text-foreground">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleApplyOrderDiscount}
              className="space-y-4 text-xs"
            >
              {/* Cashier manager authorization notice */}
              {isCashier && (
                <div className="p-2.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-500 flex items-center gap-2 text-xs font-semibold">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>Manager access code authorization required for cashiers</span>
                </div>
              )}

              <div className="flex rounded-xl bg-black/5 dark:bg-white/5 p-1 border border-border">
                <button
                  type="button"
                  onClick={() => setDraftDiscountType("percent")}
                  className={`flex-1 py-1.5 rounded-lg font-bold text-xs transition-colors cursor-pointer ${
                    draftDiscountType === "percent" ? "bg-brand-500 text-brand-950 font-black shadow-xs" : "text-gray-400 hover:text-foreground"
                  }`}
                >
                  Percentage (%)
                </button>
                <button
                  type="button"
                  onClick={() => setDraftDiscountType("fixed")}
                  className={`flex-1 py-1.5 rounded-lg font-bold text-xs transition-colors cursor-pointer ${
                    draftDiscountType === "fixed" ? "bg-brand-500 text-brand-950 font-black shadow-xs" : "text-gray-400 hover:text-foreground"
                  }`}
                >
                  Fixed Amount (LKR)
                </button>
              </div>

              {draftDiscountType === "percent" ? (
                <div>
                  <label className="block text-gray-400 font-semibold mb-1">Discount %</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={draftDiscountPercent}
                    onChange={(e) => setDraftDiscountPercent(parseFloat(e.target.value) || 0)}
                    className="w-full bg-black/5 dark:bg-white/5 border border-border rounded-xl px-3 py-2 text-base font-bold outline-none focus:border-brand-500"
                    autoFocus
                  />
                  <div className="flex gap-2 mt-2">
                    {[5, 10, 15, 20].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setDraftDiscountPercent(pct)}
                        className="flex-1 py-1 rounded-lg border border-border text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-gray-400 font-semibold mb-1">Fixed LKR Amount</label>
                  <input
                    type="number"
                    min="0"
                    value={draftDiscountFixed}
                    onChange={(e) => setDraftDiscountFixed(parseFloat(e.target.value) || 0)}
                    className="w-full bg-black/5 dark:bg-white/5 border border-border rounded-xl px-3 py-2 text-base font-bold outline-none focus:border-brand-500"
                    autoFocus
                  />
                </div>
              )}

              <div className="pt-2 flex justify-between items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDiscountPercent(0);
                    setDiscountFixed(0);
                    setIsDiscountModalOpen(false);
                    triggerToast("Order discount removed", "success");
                  }}
                  className="px-3 py-1.5 rounded-xl border border-border text-red-400 hover:text-red-300 hover:bg-red-500/10 text-xs font-semibold cursor-pointer"
                >
                  Clear Discount
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsDiscountModalOpen(false)}
                    className="px-3 py-1.5 rounded-xl border border-border text-gray-400 hover:text-foreground text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>Cancel</span>
                    <kbd className="text-[10px] bg-black/10 dark:bg-white/10 px-1 py-0.5 rounded text-gray-400">Esc</kbd>
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-1.5 bg-brand-500 hover:bg-brand-400 text-brand-950 font-bold rounded-xl text-xs flex items-center gap-1.5 cursor-pointer shadow-xs active:scale-95"
                  >
                    <span>{isCashier ? "Authorize with Manager Code" : "Apply"}</span>
                    <kbd className="text-[10px] bg-brand-600/30 text-brand-950 px-1.5 py-0.5 rounded font-bold">Enter</kbd>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Shift Drawer Modal */}
      <ShiftModal
        isOpen={isShiftModalOpen}
        onClose={() => setIsShiftModalOpen(false)}
        shift={activeShift}
        onShiftUpdated={(s) => {
          setActiveShift(s);
          if (s) {
            setMobileView("catalog");
            setIsCustomerModalOpen(true);
          }
        }}
      />

      {/* Stock Management Modal */}
      <StockManagementModal
        isOpen={isStockModalOpen}
        onClose={() => {
          setIsStockModalOpen(false);
          fetchProducts();
        }}
        canManageStock={canManageStock}
        isWooConnected={isWooConnected}
        onStockChanged={fetchProducts}
        tenantName={tenantName}
      />

      {/* Order History & Refunds Modal */}
      <OrderHistoryModal
        isOpen={isHistoryModalOpen}
        onClose={() => setIsHistoryModalOpen(false)}
        canRefund={canRefund}
        canVoid={canVoid}
        tenantName={tenantName}
        customLayout={receiptLayout}
        receiptHeader={receiptSettings.header}
        receiptFooter={receiptSettings.footer}
      />

      {/* POS Settings Modal */}
      <PosSettingsModal
        isOpen={isSettingsModalOpen && canAccessPosSettings}
        onClose={() => setIsSettingsModalOpen(false)}
        canManageSettings={canAccessPosSettings}
        onOpenCashDrawer={handleOpenCashDrawer}
        onPrintTestBill={handlePrintTestBill}
        onSettingsSaved={() => fetchReceiptTemplate()}
      />

      {/* Special Offers & Promotions Modal */}
      <SpecialOffersModal
        isOpen={isSpecialOffersModalOpen}
        onClose={() => {
          setIsSpecialOffersModalOpen(false);
          fetchPromotions();
        }}
        products={products}
        cart={cart}
        appliedPromotionIds={appliedPromotionIds}
        onToggleApplyPromotion={handleToggleApplyPromotion}
        canManageOffers={canManageStock && !isCashierOnly}
      />



      {/* Line Item Special Discount Modal */}
      <ItemDiscountModal
        isOpen={isItemDiscountModalOpen}
        onClose={handleCloseItemDiscountModal}
        item={discountingItem}
        onApplyDiscount={handleApplyItemDiscount}
        isCashier={isCashier}
      />

      {/* Receipt Thermal Preview Modal */}
      <ReceiptModal
        isOpen={isReceiptOpen}
        onClose={() => {
          setIsReceiptOpen(false);
          setCompletedOrder(null);
        }}
        order={completedOrder}
        tenantName={tenantName}
        tenantLogoUrl={tenantLogoUrl}
        receiptHeader={receiptSettings.header}
        receiptFooter={receiptSettings.footer}
        customLayout={receiptLayout}
        onNewSale={() => startNewSale()}
      />

      {/* POS Keyboard Shortcuts Cheat Sheet Modal */}
      {isShortcutsHelpOpen && (
        <div
          className="fixed inset-0 z-[9998] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-in fade-in duration-200"
          onClick={() => setIsShortcutsHelpOpen(false)}
        >
          <div
            className="bg-card border border-border rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden p-6 relative"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-4 border-b border-border">
              <div>
                <h3 className="text-base font-bold text-foreground">Fast Checkout Keyboard Hotkeys</h3>
              </div>
              <button
                onClick={() => setIsShortcutsHelpOpen(false)}
                className="p-1.5 text-gray-400 hover:text-foreground rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="py-4 space-y-2 text-xs">
              <div className="p-2.5 bg-black/5 dark:bg-white/5 rounded-xl flex items-center justify-between">
                <span className="text-gray-400">Focus Product Search</span>
                <span className="flex items-center gap-1">
                  <kbd className="px-2 py-0.5 rounded bg-black/10 dark:bg-white/10 font-bold border border-border">/</kbd>
                  <span className="text-gray-500">or</span>
                  <kbd className="px-2 py-0.5 rounded bg-black/10 dark:bg-white/10 font-bold border border-border">F1</kbd>
                </span>
              </div>

              <div className="p-2.5 bg-black/5 dark:bg-white/5 rounded-xl flex items-center justify-between">
                <span className="text-gray-400">Add Selected Search Result to Cart</span>
                <kbd className="px-2 py-0.5 rounded bg-brand-500 text-brand-950 font-bold">Enter</kbd>
              </div>

              <div className="p-2.5 bg-black/5 dark:bg-white/5 rounded-xl flex items-center justify-between">
                <span className="text-gray-400">Continuous Camera Barcode Scanner</span>
                <span className="flex items-center gap-1">
                  <kbd className="px-2 py-0.5 rounded bg-black/10 dark:bg-white/10 font-bold border border-border">F2</kbd>
                  <span className="text-gray-500">or</span>
                  <kbd className="px-2 py-0.5 rounded bg-black/10 dark:bg-white/10 font-bold border border-border">C</kbd>
                </span>
              </div>

              <div className="p-2.5 bg-black/5 dark:bg-white/5 rounded-xl flex items-center justify-between">
                <span className="text-gray-400">Customer Details (Search / Save Client)</span>
                <span className="flex items-center gap-1">
                  <kbd className="px-2 py-0.5 rounded bg-brand-500 text-brand-950 font-bold">F3</kbd>
                  <span className="text-gray-500">or</span>
                  <kbd className="px-2 py-0.5 rounded bg-black/10 dark:bg-white/10 font-bold border border-border">U</kbd>
                </span>
              </div>

              <div className="p-2.5 bg-black/5 dark:bg-white/5 rounded-xl flex items-center justify-between">
                <span className="text-gray-400">Open Cash Drawer</span>
                <span className="flex items-center gap-1">
                  <kbd className="px-2 py-0.5 rounded bg-brand-500 text-brand-950 font-bold">Space</kbd>
                  <span className="text-gray-500 text-[10px]">(Empty Screen) or</span>
                  <kbd className="px-2 py-0.5 rounded bg-black/10 dark:bg-white/10 font-bold border border-border">F5</kbd>
                </span>
              </div>

              <div className="p-2.5 bg-black/5 dark:bg-white/5 rounded-xl flex items-center justify-between">
                <span className="text-gray-400">Print Test Bill (Paper Roll Config)</span>
                <span className="flex items-center gap-1">
                  <kbd className="px-2 py-0.5 rounded bg-brand-500 text-brand-950 font-bold">Enter</kbd>
                  <span className="text-gray-500 text-[10px]">(Empty Screen) or</span>
                  <kbd className="px-2 py-0.5 rounded bg-black/10 dark:bg-white/10 font-bold border border-border">Shift+F5</kbd>
                </span>
              </div>

              <div className="p-2.5 bg-black/5 dark:bg-white/5 rounded-xl flex items-center justify-between">
                <span className="text-gray-400">Special Offers & Promotions</span>
                <span className="flex items-center gap-1">
                  <kbd className="px-2 py-0.5 rounded bg-brand-500 text-brand-950 font-bold">F6</kbd>
                  <span className="text-gray-500">or</span>
                  <kbd className="px-2 py-0.5 rounded bg-black/10 dark:bg-white/10 font-bold border border-border">O</kbd>
                </span>
              </div>

              <div className="p-2.5 bg-black/5 dark:bg-white/5 rounded-xl flex items-center justify-between">
                <span className="text-gray-400">Charge / Open Checkout Modal</span>
                <span className="flex items-center gap-1">
                  <kbd className="px-2 py-0.5 rounded bg-brand-500 text-brand-950 font-bold">F12</kbd>
                  <span className="text-gray-500">or</span>
                  <kbd className="px-2 py-0.5 rounded bg-brand-500 text-brand-950 font-bold">Space</kbd>
                </span>
              </div>

              <div className="p-2.5 bg-black/5 dark:bg-white/5 rounded-xl flex items-center justify-between">
                <span className="text-gray-400">Complete Sale / Process Payment</span>
                <kbd className="px-2 py-0.5 rounded bg-brand-500 text-brand-950 font-bold">Enter</kbd>
              </div>

              <div className="p-2.5 bg-black/5 dark:bg-white/5 rounded-xl flex items-center justify-between">
                <span className="text-gray-400">Item Quantity Increment / Decrement</span>
                <span className="flex items-center gap-1">
                  <kbd className="px-2 py-0.5 rounded bg-black/10 dark:bg-white/10 font-bold border border-border">+</kbd>
                  <kbd className="px-2 py-0.5 rounded bg-black/10 dark:bg-white/10 font-bold border border-border">-</kbd>
                </span>
              </div>

              <div className="p-2.5 bg-black/5 dark:bg-white/5 rounded-xl flex items-center justify-between">
                <span className="text-gray-400">Remove Last Item / Clear Cart</span>
                <span className="flex items-center gap-1">
                  <kbd className="px-2 py-0.5 rounded bg-black/10 dark:bg-white/10 font-bold border border-border">Backspace</kbd>
                  <kbd className="px-2 py-0.5 rounded bg-black/10 dark:bg-white/10 font-bold border border-border">F7 (Clear)</kbd>
                </span>
              </div>

              <div className="p-2.5 bg-black/5 dark:bg-white/5 rounded-xl flex items-center justify-between">
                <span className="text-gray-400">Print Receipt (On Sale Completed)</span>
                <kbd className="px-2 py-0.5 rounded bg-brand-500 text-brand-950 font-bold">Enter or Shift+P</kbd>
              </div>

              <div className="p-2.5 bg-black/5 dark:bg-white/5 rounded-xl flex items-center justify-between">
                <span className="text-gray-400">Close Modal / End Camera Scan</span>
                <kbd className="px-2 py-0.5 rounded bg-black/10 dark:bg-white/10 font-bold border border-border">Esc</kbd>
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setIsShortcutsHelpOpen(false)}
                className="px-5 py-2.5 bg-brand-500 hover:bg-brand-400 text-brand-950 font-bold rounded-xl text-xs transition-colors cursor-pointer"
              >
                Close (Esc)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Actions Drawer / Bottom Sheet */}
      {isMobileMenuOpen && (
        <div
          className="fixed inset-0 z-[9990] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm animate-in fade-in duration-200"
          onClick={() => setIsMobileMenuOpen(false)}
        >
          <div
            className="bg-card border border-border rounded-t-3xl sm:rounded-3xl w-full max-w-md shadow-2xl overflow-hidden max-h-[85vh] flex flex-col relative animate-in slide-in-from-bottom-5 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header */}
            <div className="flex items-center justify-between p-4 border-b border-border bg-black/5 dark:bg-white/5 shrink-0">
              {isCashier ? (
                <div className="flex items-center gap-2.5 min-w-0 select-none">
                  <TenantLogo
                    logoUrl={tenantLogoUrl}
                    name={tenantName}
                    size={32}
                    className="w-8 h-8 rounded-xl object-contain p-0.5 bg-black/5 dark:bg-white/5 border border-brand-500/30 shrink-0"
                    fallbackClassName="w-8 h-8 rounded-xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center text-brand-500 font-black text-xs shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-foreground truncate">{tenantName}</div>
                    <div className="text-[10px] text-gray-400 truncate">{userName} | {userRole}</div>
                  </div>
                </div>
              ) : (
                <Link
                  href="/dashboard"
                  className="flex items-center gap-2.5 min-w-0 hover:opacity-80 transition-opacity cursor-pointer"
                  title="Go to Dashboard"
                >
                  <TenantLogo
                    logoUrl={tenantLogoUrl}
                    name={tenantName}
                    size={32}
                    className="w-8 h-8 rounded-xl object-contain p-0.5 bg-black/5 dark:bg-white/5 border border-brand-500/30 shrink-0"
                    fallbackClassName="w-8 h-8 rounded-xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center text-brand-500 font-black text-xs shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-foreground truncate">{tenantName}</div>
                    <div className="text-[10px] text-gray-400 truncate">{userName} | {userRole}</div>
                  </div>
                </Link>
              )}
              <button
                onClick={() => setIsMobileMenuOpen(false)}
                className="p-1.5 text-gray-400 hover:text-foreground rounded-xl hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Menu Actions List */}
            <div className="p-3 sm:p-4 overflow-y-auto space-y-2">
              {/* Live Date & Time in Mobile Drawer */}
              <PosLiveClock variant="drawer" />

              {/* Switch Business for Multi-Business Cashier on Mobile */}
              {shouldShowBusinessSwitcher && (
                <button
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    setIsMobileSwitcherModalOpen(true);
                  }}
                  className="w-full p-3 rounded-2xl bg-brand-500/10 hover:bg-brand-500/20 border border-brand-500/30 text-brand-500 flex items-center justify-between text-left transition-all cursor-pointer group"
                >
                  <div className="flex items-center gap-3">
                    <div className="p-2 rounded-xl bg-card text-brand-500 shrink-0">
                      <Building2 className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-foreground">Switch Business</div>
                      <div className="text-[10px] text-gray-400">
                        {userBusinesses.length} profile{userBusinesses.length !== 1 ? "s" : ""} available
                        {pendingInvites.length > 0 ? ` | ${pendingInvites.length} pending invite${pendingInvites.length !== 1 ? "s" : ""}` : ""}
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-brand-500 shrink-0" />
                </button>
              )}

              {/* Counter Details */}
              <button
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  setIsShiftModalOpen(true);
                }}
                className="w-full p-3 rounded-2xl bg-black/5 dark:bg-white/5 hover:bg-brand-500/10 border border-border hover:border-brand-500/30 flex items-center justify-between text-left transition-all cursor-pointer group"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-xl bg-emerald-500/15 text-emerald-500 shrink-0">
                    <Clock className="w-4 h-4" />
                  </div>
                  <div className="text-xs font-bold text-foreground group-hover:text-brand-500">
                    {activeShift ? `${activeShift.counter_name || "Counter 1"} | Shift ${activeShift.shift_number || activeShift.id}` : "Open Shift on Counter"}
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-gray-500 shrink-0" />
              </button>

              {/* Stock Management */}
              {canManageStock && (
                <button
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    setIsStockModalOpen(true);
                  }}
                  className="w-full p-3 rounded-2xl bg-black/5 dark:bg-white/5 hover:bg-brand-500/10 border border-border hover:border-brand-500/30 flex items-center justify-between text-left transition-all cursor-pointer group"
                >
                  <div className="flex items-center gap-3">
                    <div className="p-2 rounded-xl bg-blue-500/15 text-blue-500 shrink-0">
                      <Package className="w-4 h-4" />
                    </div>
                    <div className="text-xs font-bold text-foreground group-hover:text-brand-500">Stock Management</div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-gray-500 shrink-0" />
                </button>
              )}

              {/* Sales Orders & History */}
              <button
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  setIsHistoryModalOpen(true);
                }}
                className="w-full p-3 rounded-2xl bg-black/5 dark:bg-white/5 hover:bg-brand-500/10 border border-border hover:border-brand-500/30 flex items-center justify-between text-left transition-all cursor-pointer group"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-xl bg-amber-500/15 text-amber-500 shrink-0">
                    <History className="w-4 h-4" />
                  </div>
                  <div className="text-xs font-bold text-foreground group-hover:text-brand-500">Sales Orders & History</div>
                </div>
                <ChevronRight className="w-4 h-4 text-gray-500 shrink-0" />
              </button>

              {/* Special Offers & Deals */}
              <button
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  setIsSpecialOffersModalOpen(true);
                }}
                className="w-full p-3 rounded-2xl bg-black/5 dark:bg-white/5 hover:bg-brand-500/10 border border-border hover:border-brand-500/30 flex items-center justify-between text-left transition-all cursor-pointer group"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-xl bg-brand-500/15 text-brand-500 shrink-0">
                    <Percent className="w-4 h-4" />
                  </div>
                  <div className="text-xs font-bold text-foreground group-hover:text-brand-500">Special Offers & Deals</div>
                </div>
                <ChevronRight className="w-4 h-4 text-gray-500 shrink-0" />
              </button>

              {/* Customer / Client Assignment */}
              <button
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  setMobileView("catalog");
                  setIsCustomerModalOpen(true);
                }}
                className="w-full p-3 rounded-2xl bg-black/5 dark:bg-white/5 hover:bg-brand-500/10 border border-border hover:border-brand-500/30 flex items-center justify-between text-left transition-all cursor-pointer group"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-xl bg-purple-500/15 text-purple-500 shrink-0">
                    <UserPlus className="w-4 h-4" />
                  </div>
                  <div className="text-xs font-bold text-foreground group-hover:text-brand-500">Customer Details</div>
                </div>
                <ChevronRight className="w-4 h-4 text-gray-500 shrink-0" />
              </button>

              {/* General Order Discount */}
              {canDiscount && (
                <button
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    handleOpenDiscountModal();
                  }}
                  className="w-full p-3 rounded-2xl bg-black/5 dark:bg-white/5 hover:bg-brand-500/10 border border-border hover:border-brand-500/30 flex items-center justify-between text-left transition-all cursor-pointer group"
                >
                  <div className="flex items-center gap-3">
                    <div className="p-2 rounded-xl bg-emerald-500/15 text-emerald-500 shrink-0">
                      <Percent className="w-4 h-4" />
                    </div>
                    <div className="text-xs font-bold text-foreground group-hover:text-brand-500">Order Discount</div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-gray-500 shrink-0" />
                </button>
              )}

              {/* Keyboard Shortcuts Guide */}
              <button
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  setIsShortcutsHelpOpen(true);
                }}
                className="w-full p-3 rounded-2xl bg-black/5 dark:bg-white/5 hover:bg-brand-500/10 border border-border hover:border-brand-500/30 flex items-center justify-between text-left transition-all cursor-pointer group"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-xl bg-gray-500/15 text-gray-400 shrink-0">
                    <Keyboard className="w-4 h-4" />
                  </div>
                  <div className="text-xs font-bold text-foreground group-hover:text-brand-500">Keyboard Shortcuts Guide</div>
                </div>
                <ChevronRight className="w-4 h-4 text-gray-500 shrink-0" />
              </button>

              {/* POS Settings (Managers/Admins only) */}
              {canAccessPosSettings && (
                <button
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    setIsSettingsModalOpen(true);
                  }}
                  className="w-full p-3 rounded-2xl bg-black/5 dark:bg-white/5 hover:bg-brand-500/10 border border-border hover:border-brand-500/30 flex items-center justify-between text-left transition-all cursor-pointer group"
                >
                  <div className="flex items-center gap-3">
                    <div className="p-2 rounded-xl bg-brand-500/10 text-brand-500 shrink-0">
                      <MdPointOfSale className="w-4 h-4" />
                    </div>
                    <div className="text-xs font-bold text-foreground group-hover:text-brand-500">POS & Stock Settings</div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-gray-500 shrink-0" />
                </button>
              )}

              {/* Exit POS back to dashboard */}
              {!isCashierOnly && (
                <Link
                  href="/dashboard"
                  onClick={() => setIsMobileMenuOpen(false)}
                  className="w-full p-3 rounded-2xl bg-black/5 dark:bg-white/5 hover:bg-black/10 border border-border flex items-center justify-between text-left transition-all cursor-pointer group"
                >
                  <div className="flex items-center gap-3">
                    <div className="p-2 rounded-xl bg-card text-gray-300 shrink-0">
                      <ArrowLeft className="w-4 h-4" />
                    </div>
                    <div className="text-xs font-bold text-foreground">Exit POS</div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-gray-500 shrink-0" />
                </Link>
              )}

              {/* Log Out */}
              <button
                onClick={() => signOut()}
                className="w-full p-3 rounded-2xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-500 flex items-center justify-between text-left transition-all cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-xl bg-red-500/20 text-red-500 shrink-0">
                    <LogOut className="w-4 h-4" />
                  </div>
                  <div className="text-xs font-bold">Sign Out</div>
                </div>
                <ChevronRight className="w-4 h-4 text-red-500 shrink-0" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Switcher Modal */}
      {isMobileSwitcherModalOpen && (
        <PosBusinessSwitcher
          isOpen={isMobileSwitcherModalOpen}
          onClose={() => setIsMobileSwitcherModalOpen(false)}
          businesses={userBusinesses}
          pendingInvites={pendingInvites}
          onRefresh={loadBusinesses}
          isModal={true}
        />
      )}
    </div>
  );
}
