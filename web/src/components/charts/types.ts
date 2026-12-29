import type { ReactNode } from "react"

/** Fixed colour slots (--chart-1 to --chart-7), grey for "the rest", and red only for what is late, lost or gone. A colour belongs to one thing, for example a shop, and never moves when a filter changes. */
export type Slot = 1 | 2 | 3 | 4 | 5 | 6 | 7 | "rest" | "bad"
export interface Series { key: string; label: string; slot: Slot; values: Array<number | null>; /** A comparison line, drawn in grey. */ muted?: boolean }
export type Format = (value: number) => string

/** ChartCard: title, optional one-line explanation, the drawing, and a "Lihat tabel" switch that shows the same numbers. */
export interface ChartCardProps { title: string; description?: ReactNode; /** How it is counted, behind an (i). */ info?: ReactNode; table?: TableView; empty?: string | null; action?: ReactNode; className?: string; children: ReactNode }
export interface TableView { head: string[]; rows: Array<Array<string>>; /** Columns aligned right, by index. */ numeric?: number[] }

/** LineChart: one or more lines over days, with crosshair and tooltip. */
export interface LineChartProps { label: string; x: string[]; xLabel?: (x: string) => string; series: Series[]; format: Format; axis?: Format; height?: number }
/** ColumnChart: vertical bars. More than one series is stacked, or side by side with `grouped`, for values that are not parts of one whole. */
export interface ColumnChartProps extends LineChartProps { grouped?: boolean }
/** BarList: horizontal bars with the name on the left and the value at the end. */
export interface BarListProps { label: string; rows: Array<{ key: string; name: ReactNode; title?: string; value: number; slot?: Slot; note?: string; /** Written instead of the formatted value. */ text?: string; /** The course over the period, drawn small. */ trend?: Array<number | null> }>; format: Format }
/** Donut: parts of one whole, at most 7 (the caller folds the rest into "Lainnya", see foldParts), with legend, value and share. */
export interface DonutProps { label: string; parts: Array<{ key: string; name: string; value: number; slot: Slot }>; format: Format; center?: { value: string; note: string } }
/** Radial: one share of a whole, 0 to 1. null: not known. */
export interface RadialProps { label: string; value: number | null; note: string; slot?: Slot }
/** Radar: the same few categories for one or two series, to compare their shape. Starts at zero. */
export interface RadarProps { label: string; axes: string[]; series: Series[]; format: Format }
/** Sparkline: the course of one row in a table. No axis, so the numbers stand next to it. */
export interface SparklineProps { label: string; values: Array<number | null> }
/** ShareBars: how each row divides into the same parts. Every bar is 100% of its own row. */
export interface ShareBarsProps { label: string; parts: Array<{ key: string; name: string; slot: Slot }>; rows: Array<{ key: string; name: string; values: number[]; note: string; bad?: boolean }>; format: Format }
/** Heatmap: weekday x hour, one hue from light to dark. */
export interface HeatmapProps { label: string; rows: string[]; columns: string[]; values: number[][]; format: Format }
/** Waterfall: from the first total through the steps to the last total. */
export interface WaterfallProps { label: string; steps: Array<{ key: string; name: string; value: number; kind: "total" | "change" }>; format: Format; axis?: Format }
/** StatTile: one figure with its change against the period before. */
export interface StatTileProps { label: string; value: string; change?: { ratio: number | null; upIsGood: boolean } | null; note?: ReactNode; /** How it is counted, behind an (i). */ info?: ReactNode; href?: string }
