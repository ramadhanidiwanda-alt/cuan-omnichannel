import type { ProductsData, ShopRef, VariantRow } from "@/lib/api"
import { post } from "@/lib/api"

export type SkuOption = ProductsData["skus"][number]

export const variantKey = (v: VariantRow) => `${v.productId}|${v.variantId}`
export const sameSku = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase()
export const variantTitle = (v: { productName: string; variantName: string | null }) =>
  v.variantName ? `${v.productName} (${v.variantName})` : v.productName

export function linkVariant(shop: ShopRef, v: { productId: string; variantId: string }, skuId: number) {
  return post("/api/mappings", { platform: shop.platform, shopId: shop.shopId, productId: v.productId, variantId: v.variantId, skuId })
}

export async function createSku(input: { sku: string; name: string; quantity: number; buffer: number }): Promise<number> {
  const answer = await post("/api/skus", input)
  if (answer.id === undefined) throw new Error("SKU dibuat, tetapi nomornya tidak diterima. Pilih SKU itu dari daftar.")
  return answer.id
}
