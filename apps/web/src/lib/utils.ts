import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export type StellarNetwork = 'testnet' | 'mainnet' | 'public'

export function getStellarNetwork(): StellarNetwork {
  const raw = (process.env.NEXT_PUBLIC_STELLAR_NETWORK ?? '').trim().toLowerCase()
  if (raw === 'mainnet' || raw === 'public') return 'mainnet'
  if (raw === 'testnet') return 'testnet'
  // Default to testnet when unset or unrecognized to avoid pointing at mainnet by accident.
  return 'testnet'
}

export function getStellarExplorerTxUrl(hash: string | null | undefined): string | null {
  if (!hash) return null
  const trimmed = hash.trim()
  if (!trimmed) return null
  const network = getStellarNetwork()
  return `https://stellar.expert/explorer/${network}/tx/${encodeURIComponent(trimmed)}`
}

export type CsvColumn<T> = {
  key: keyof T | string
  header?: string
  value?: (row: T) => unknown
}

function escapeCsvValue(value: unknown): string {
  if (value === null || value === undefined) return ''
  let str: string
  if (value instanceof Date) {
    str = value.toISOString()
  } else if (typeof value === 'object') {
    try {
      str = JSON.stringify(value)
    } catch {
      str = String(value)
    }
  } else {
    str = String(value)
  }
  // Guard against CSV formula injection in spreadsheet applications.
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

export function toCsv<T>(
  rows: T[],
  columns: Array<CsvColumn<T> | (keyof T & string)>,
): string {
  const normalized: CsvColumn<T>[] = columns.map((col) =>
    typeof col === 'string' ? { key: col, header: col } : col,
  )

  const headerLine = normalized
    .map((col) => escapeCsvValue(col.header ?? String(col.key)))
    .join(',')

  const dataLines = rows.map((row) =>
    normalized
      .map((col) => {
        const raw = col.value
          ? col.value(row)
          : (row as Record<string, unknown>)[String(col.key)]
        return escapeCsvValue(raw)
      })
      .join(','),
  )

  return [headerLine, ...dataLines].join('\r\n')
}

export const CERTIFICATE_CSV_COLUMNS: Array<CsvColumn<Record<string, unknown>>> = [
  { key: 'id', header: 'id' },
  { key: 'kwh', header: 'kwh' },
  { key: 'issued_at', header: 'issued_at' },
  { key: 'retired', header: 'retired' },
  { key: 'retired_at', header: 'retired_at' },
  { key: 'mint_tx_hash', header: 'mint_tx_hash' },
]

export function buildCertificateCsvFilename(
  cooperativeName: string | null | undefined,
  dateRange?: { from?: string | null; to?: string | null },
): string {
  const slugify = (input: string) =>
    input
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')

  const coop = slugify(cooperativeName ?? '') || 'cooperative'
  const from = dateRange?.from ? slugify(dateRange.from) : ''
  const to = dateRange?.to ? slugify(dateRange.to) : ''
  const range = from && to ? `${from}_to_${to}` : from ? `from_${from}` : to ? `to_${to}` : 'all'

  return `certificates_${coop}_${range}.csv`
}

export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}