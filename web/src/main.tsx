import { lazy, StrictMode, Suspense } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { setNonce } from "get-nonce"
import { createRoot } from "react-dom/client"
import { createBrowserRouter, RouterProvider } from "react-router"

import { AppShell } from "@/components/shared/app-shell"
import { EmptyState, LoadError, LoadingRows } from "@/components/shared/page"
import { Toaster } from "@/components/ui/sonner"
import { Spinner } from "@/components/ui/spinner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { ApiError, configureApi } from "@/lib/api"
import { useSession } from "@/lib/queries"
import { ChatPage } from "@/pages/chat"
import { HomePage } from "@/pages/home"
import { LoginPage } from "@/pages/login"
import { OrdersPage } from "@/pages/orders"
import { ProductsPage } from "@/pages/products"
import { ShopsPage } from "@/pages/shops"
import { StockPage } from "@/pages/stock"
import { SyncPage } from "@/pages/sync"
import "./index.css"

// The charts are only loaded when the seller opens a report.
const AffiliatePage = lazy(() => import("@/pages/affiliate").then((m) => ({ default: m.AffiliatePage })))
const ReportsPage = lazy(() => import("@/pages/reports").then((m) => ({ default: m.ReportsPage })))

const ImportPage = lazy(() => import("@/pages/import").then((m) => ({ default: m.ImportPage })))

// The server allows inline styles only with this nonce; dialogs use one to lock scrolling.
setNonce(document.querySelector<HTMLMetaElement>('meta[name="style-nonce"]')?.content ?? "")

const client = new QueryClient({
  defaultOptions: { queries: { retry: (count, error) => count < 1 && !(error instanceof ApiError && error.status >= 400 && error.status < 500) } },
})
configureApi({ onSignedOut: () => void client.invalidateQueries({ queryKey: ["session"] }) })

function Root() {
  const session = useSession()
  if (session.data) return session.data.authenticated ? <AppShell session={session.data} /> : <LoginPage />
  if (session.error) return <main className="mx-auto max-w-xl p-6"><LoadError error={session.error} retry={() => void session.refetch()} /></main>
  return <main className="flex min-h-svh items-center justify-center"><Spinner aria-label="Sedang memuat" /></main>
}

const router = createBrowserRouter([
  {
    element: <Root />,
    children: [
      { path: "/", element: <HomePage /> },
      // One page for the list and an open order, so opening an order keeps the list as it is.
      { path: "/pesanan", element: <OrdersPage />, children: [{ path: ":platform/:shopId/:orderId", element: null }] },
      { path: "/produk", element: <ProductsPage /> },
      { path: "/stok", element: <StockPage /> },
      { path: "/chat", element: <ChatPage /> },
      {
        path: "/afiliasi",
        element: <Suspense fallback={<div className="flex-1 bg-background"><LoadingRows /></div>}><AffiliatePage /></Suspense>,
        errorElement: <LoadError title="Halaman afiliasi belum bisa dibuka" error={{ message: "Muat ulang halaman ini. Data toko tidak berubah." }} retry={() => window.location.reload()} />,
      },
      {
        path: "/laporan/:tab?",
        element: <Suspense fallback={<div className="flex-1 bg-background"><LoadingRows /></div>}><ReportsPage /></Suspense>,
        // For example a page file that is gone after an update: loading the app again fixes it.
        errorElement: <LoadError title="Laporan belum bisa dibuka" error={{ message: "Muat ulang halaman ini. Data toko tidak berubah." }} retry={() => window.location.reload()} />,
      },
      {
        path: "/pindah",
        element: <Suspense fallback={<div className="flex-1 bg-background"><LoadingRows /></div>}><ImportPage /></Suspense>,
        errorElement: <LoadError title="Halaman belum bisa dibuka" error={{ message: "Muat ulang halaman ini. Data Anda tidak berubah." }} retry={() => window.location.reload()} />,
      },
      { path: "/sinkronisasi", element: <SyncPage /> },
      { path: "/toko", element: <ShopsPage /> },
      { path: "*", element: <EmptyState title="Halaman tidak ditemukan">Pilih halaman dari menu.</EmptyState> },
    ],
  },
])

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <RouterProvider router={router} />
        <Toaster position="top-right" />
      </TooltipProvider>
    </QueryClientProvider>
  </StrictMode>
)
