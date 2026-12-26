import type { ReactNode } from "react"

/** Fixed colour slots (--chart-1 to --chart-5). A colour belongs to one thing, for example a shop, and never moves when a filter changes. */
export type Slot = 1 | 2 | 3 | 4 | 5
export interface Series { key: string; label: string; slot: Slot; values: Array<number | null>; /** A comparison line, drawn in grey. */ muted?: boolean }
export type Format = (value: number) => string

/** ChartCard: title, optional one-line explanation, the drawing, and a "Lihat tabel" switch that shows the same numbers. */
export interface ChartCardProps { title: string; description?: ReactNode; table?: TableView; empty?: string | null; action?: ReactNode; className?: string; children: ReactNode }
export interface TableView { head: string[]; rows: Array<Array<string>>; /** Columns aligned right, by index. */ numeric?: number[] }

/** LineChart: one or more lines over days, with crosshair and tooltip. */
export interface LineChartProps { label: string; x: string[]; xLabel?: (x: string) => string; series: Series[]; format: Format; axis?: Format; height?: number }
/** ColumnChart: vertical bars, stacked when there is more than one series. Values may be negative with a single series. */
export type ColumnChartProps = LineChartProps
/** BarList: horizontal bars with the name on the left and the value at the end. */
export interface BarListProps { label: string; rows: Array<{ key: string; name: ReactNode; title?: string; value: number; slot?: Slot; note?: string }>; format: Format }
/** Donut: parts of one whole, at most 5 (the caller folds the rest into "Lainnya"), with legend, value and share. */
export interface DonutProps { label: string; parts: Array<{ key: string; name: string; value: number; slot: Slot }>; format: Format; center?: { value: string; note: string } }
/** Heatmap: weekday x hour, one hue from light to dark. */
export interface HeatmapProps { label: string; rows: string[]; columns: string[]; values: number[][]; format: Format }
/** Waterfall: from the first total through the steps to the last total. */
export interface WaterfallProps { label: string; steps: Array<{ key: string; name: string; value: number; kind: "total" | "change" }>; format: Format; axis?: Format }
/** StatTile: one figure with its change against the period before. */
export interface StatTileProps { label: string; value: string; change?: { ratio: number | null; upIsGood: boolean } | null; note?: ReactNode; href?: string }
