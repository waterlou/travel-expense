import { PDFDocument, rgb, StandardFonts, PDFFont, PDFPage } from 'pdf-lib'
import { appUrl, equalSplitShare } from '@/lib/utils'

const MARGIN = 14
const PAGE_W = 210
const PAGE_H = 297
const CONTENT_W = PAGE_W - MARGIN * 2

const LOCALE_MAP: Record<string, string> = {
  en: 'en-US', zhCN: 'zh-CN', zhTW: 'zh-TW', ja: 'ja-JP', es: 'es-ES', de: 'de-DE', fr: 'fr-FR',
}

const CORAL = rgb(232 / 255, 93 / 255, 117 / 255)
const WHITE = rgb(1, 1, 1)
const BLACK = rgb(0, 0, 0)
const GREEN = rgb(38 / 255, 138 / 255, 38 / 255)
const RED = rgb(200 / 255, 50 / 255, 50 / 255)
const GRAY = rgb(0.4, 0.4, 0.4)

// Metrics — everything in mm
function ptMm(pt: number) { return pt * 0.3528 }
function lineH(pt: number, isCjk = false) {
  const em = ptMm(pt)          // em height in mm
  return isCjk ? em * 1.6 : em * 1.3   // tall enough for CJK (em up from baseline) or Latin (ascent + descent)
}
function baselineOffset(useCjk: boolean, pt: number) {
  return useCjk ? ptMm(pt) : ptMm(pt) * 0.3
}

// CJK detection
function hasCJK(text: string) { return /[\u4e00-\u9fff\u3040-\u309f\u30a0-\u30ff]/.test(text) }
function needsCjk(travel: any, expenses: any[], t: (k: string) => string): boolean {
  const uiKeys = ['nav.expenses', 'balance.perCurrency', 'common.save', 'expense.amount', 'member.members', 'settings.title']
  if (uiKeys.some(k => hasCJK(t(k)))) return true
  if (hasCJK(travel?.name)) return true
  for (const m of travel?.members || []) { if (hasCJK(m.name)) return true }
  for (const e of expenses || []) { if (hasCJK(e.description)) return true }
  return false
}

// Runtime font cache
let _fontkit: any = null
async function getFontkit() {
  if (!_fontkit) {
    const fk = await import('fontkit' as any)
    _fontkit = (fk as any).default || fk
  }
  return _fontkit
}
let _cjkFontBytes: ArrayBuffer | null = null
async function getCjkFontBytes() {
  if (!_cjkFontBytes) {
    const res = await fetch('https://fonts.gstatic.com/s/notosanssc/v40/k3kCo84MPvpLmixcA63oeAL7Iqp5IZJF9bmaG9_FnYw.ttf')
    _cjkFontBytes = await res.arrayBuffer()
  }
  return _cjkFontBytes
}

// === Renderer ===
class Renderer {
  doc: PDFDocument
  page!: PDFPage
  fontCjk!: PDFFont
  fontNum!: PDFFont
  y = MARGIN
  t: (k: string) => string
  localeTag: string
  useCjk: boolean

  constructor(doc: PDFDocument, t: (k: string) => string, locale: string, useCjk: boolean) {
    this.doc = doc
    this.t = t
    this.localeTag = LOCALE_MAP[locale] || 'en-US'
    this.useCjk = useCjk
  }

  async init() {
    this.fontNum = await this.doc.embedFont(StandardFonts.Helvetica)
    if (this.useCjk) {
      const fk = await getFontkit()
      if (fk) (this.doc as any).registerFontkit(fk)
      this.fontCjk = await this.doc.embedFont(await getCjkFontBytes())
    } else {
      this.fontCjk = this.fontNum
    }
    this.addPage()
  }

  addPage() {
    this.page = this.doc.addPage([PAGE_W * 2.83465, PAGE_H * 2.83465])
    this.y = MARGIN
  }

  ensure(mm: number) {
    if (this.y + mm > PAGE_H - MARGIN) { this.addPage() }
  }

  // Text at current y, left-aligned.
  // baseline = this.y + baselineOffset (mm below row top)
  yPx(offsetMm: number) { return (PAGE_H - this.y - offsetMm) * 2.83465 }

  txt(text: string, x: number, opts?: { size?: number; color?: typeof BLACK; font?: PDFFont }) {
    const size = opts?.size ?? 8
    const font = opts?.font ?? this.fontCjk
    const color = opts?.color ?? BLACK
    const bo = baselineOffset(this.useCjk, size)
    this.page.drawText(text, { x: x * 2.83465, y: this.yPx(bo), size, font, color })
  }

  // Text at current y, right-aligned
  txtR(text: string, rightX: number, opts?: { size?: number; color?: typeof BLACK; font?: PDFFont }) {
    const size = opts?.size ?? 8
    const font = opts?.font ?? this.fontCjk
    const color = opts?.color ?? BLACK
    const w = font.widthOfTextAtSize(text, size)
    const bo = baselineOffset(this.useCjk, size)
    this.page.drawText(text, { x: (rightX * 2.83465) - w, y: this.yPx(bo), size, font, color })
  }

  // Box at current y. Top edge = this.y, extends DOWN by h mm.
  rect(h: number, color: typeof CORAL) {
    this.page.drawRectangle({
      x: MARGIN * 2.83465,
      y: (PAGE_H - this.y - h) * 2.83465,
      width: CONTENT_W * 2.83465,
      height: h * 2.83465,
      color,
    })
  }

  // Section title: 13pt bold, advance y
  section(title: string) {
    this.ensure(8)
    this.y += 2
    this.txt(title, MARGIN, { size: 13 })
    this.y += ptMm(13) + 2
  }

  // Measure text width in mm.
  textWidthMm(text: string, size = 7, font?: PDFFont): number {
    return (font ?? this.fontCjk).widthOfTextAtSize(text, size) / 2.83465
  }

  private wrapLines(text: string, widthMm: number, font: PDFFont, size: number): string[] {
    if (!text) return ['']
    const maxWidth = Math.max(1, widthMm) * 2.83465
    const lines: string[] = []
    let line = ''
    for (const ch of Array.from(text)) {
      if (ch === '\n') {
        lines.push(line)
        line = ''
        continue
      }
      if (line && font.widthOfTextAtSize(line + ch, size) > maxWidth) {
        const breakAt = line.lastIndexOf(' ')
        if (breakAt > 0) {
          lines.push(line.slice(0, breakAt).trimEnd())
          line = line.slice(breakAt + 1) + ch
        } else {
          lines.push(line.trimEnd())
          line = ch
        }
      } else {
        line += ch
      }
    }
    if (line || lines.length === 0) lines.push(line.trimEnd())
    return lines
  }

  private drawAt(
    text: string,
    x: number,
    yTop: number,
    opts: { size?: number; color?: typeof BLACK; font?: PDFFont; bold?: boolean },
    rightBoundary?: number,
  ) {
    const size = opts.size ?? 8
    const font = opts.font ?? this.fontCjk
    const color = opts.color ?? BLACK
    const bo = baselineOffset(this.useCjk, size)
    const width = rightBoundary !== undefined ? font.widthOfTextAtSize(text, size) : 0
    const px = rightBoundary !== undefined ? rightBoundary * 2.83465 - width : x * 2.83465
    const py = (PAGE_H - yTop - bo) * 2.83465
    this.page.drawText(text, { x: px, y: py, size, font, color })
    if (opts.bold) {
      this.page.drawText(text, { x: px + 0.35, y: py, size, font, color })
    }
  }

  // Table helper: header row + data rows
  table(options: {
    headers: string[]
    widths: number[]
    rows: { cells: string[]; colors?: (typeof BLACK)[]; group?: boolean }[]
    rightAlign?: number[]
    wrapCols?: number[]
  }) {
    const { headers, widths, rows, rightAlign, wrapCols } = options
    const size = 7
    const lh = lineH(size, this.useCjk)
    this.ensure(lh + 2)
    this.y += 1

    // Header bar + text
    this.rect(lh, CORAL)
    headers.forEach((text, i) => {
      const x = MARGIN + widths.slice(0, i).reduce((a, b) => a + b, 0)
      const opts = { size, color: WHITE as typeof BLACK }
      if (rightAlign?.includes(i)) this.txtR(text, x + widths[i], opts)
      else this.txt(text, x, opts)
    })
    this.y += lh + 0.5

    // Data rows
    rows.forEach(row => {
      if (row.group) {
        const groupSize = 7.5
        const groupH = lineH(groupSize, this.useCjk)
        this.ensure(groupH + 2)
        this.y += 1
        this.drawAt(row.cells[0] || '', MARGIN, this.y, { size: groupSize, color: BLACK, font: this.fontCjk, bold: true })
        this.y += groupH + 0.4
        return
      }
      const cells = row.cells.map((text, i) => {
        const color = row.colors?.[i] ?? BLACK
        const isNum = /^[+\-]?\d/.test(text) && rightAlign?.includes(i)
        const font = isNum ? this.fontNum : this.fontCjk
        const lines = wrapCols?.includes(i) && !rightAlign?.includes(i)
          ? this.wrapLines(text || '', Math.max(1, widths[i] - 0.8), font, size)
          : [text]
        return { lines, color, font }
      })
      const maxLines = Math.max(1, ...cells.map(cell => cell.lines.length))
      const rowH = maxLines * lh
      this.ensure(rowH + 1)
      const rowTop = this.y
      cells.forEach((cell, i) => {
        const x = MARGIN + widths.slice(0, i).reduce((a, b) => a + b, 0)
        const rightBoundary = rightAlign?.includes(i) ? x + widths[i] : undefined
        const opts = { size, color: cell.color, font: cell.font }
        cell.lines.forEach((line, li) => {
          this.drawAt(line, x, rowTop + li * lh, opts, rightBoundary)
        })
      })
      this.y += rowH + 0.3
    })
    this.y += 2
  }

  // Format date
  fmtDate(d: string) {
    const dt = new Date(d)
    if (isNaN(dt.getTime())) return d
    return dt.toLocaleDateString(this.localeTag, { year: 'numeric', month: 'short', day: 'numeric' })
  }
}

// === Data helpers ===
function safeJson(s: string | null, def: any) { try { return JSON.parse(s || '[]') } catch { return def } }

function calcBals(exps: any[], members: any[], currencies: string[]) {
  const bm: Record<string, Record<string, number>> = {}
  members?.forEach((m: any) => { bm[m.id] = {}; currencies.forEach(c => { bm[m.id][c] = 0 }) })
  const confirmed = exps.filter((e: any) => e.confirmed)
  confirmed.forEach((exp: any) => {
    if (!bm[exp.paidById]) return
    const ep = safeJson(exp.extraPayers, [])
    const epT = ep.reduce((s: number, p: any) => s + (p.amount || 0), 0)
    bm[exp.paidById][exp.currency] += exp.amount - epT
    ep.forEach((p: any) => { if (bm[p.memberId]) bm[p.memberId][exp.currency] += p.amount })
    const equalShare = equalSplitShare(exp.amount, exp.splits)
    exp.splits?.forEach((sp: { amount?: number | null; memberId: string }) => {
      const a = sp.amount != null ? sp.amount : equalShare
      if (bm[sp.memberId]) bm[sp.memberId][exp.currency] -= a
    })
  })
  return bm
}

function displayRows(travel: any, groups: any[], groupMode: boolean): { name: string; mids: string[] }[] {
  if (!groupMode || !groups.length) return travel.members?.map((m: any) => ({ name: m.name, mids: [m.id] })) || []
  const r: { name: string; mids: string[] }[] = []
  groups.forEach((g: any) => r.push({ name: g.name, mids: g.members?.map((m: any) => m.id) || [] }))
  travel.members?.forEach((m: any) => { if (!m.groupId) r.push({ name: m.name, mids: [m.id] }) })
  return r
}

// === Main export ===
export async function exportPdf(
  travel: any, expenses: any[], groups: any[], rates: Record<string, string>, groupMode: boolean,
  t: (k: string) => string, locale = 'en',
) {
  const sortedExpenses = [...expenses].sort((a: any, b: any) =>
    String(a.date || '').localeCompare(String(b.date || '')) ||
    String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
  )
  const useCjk = needsCjk(travel, sortedExpenses, t)
  const mc = travel.mainCurrency
  const confirmed = sortedExpenses.filter((e: any) => e.confirmed)
  const configuredCurrencies: string[] = JSON.parse(travel.currencies || '[]')
  const currencies = Array.from(new Set([mc, ...configuredCurrencies, ...confirmed.map((e: any) => e.currency)]))
  const members = (travel.members || []).sort((a: any, b: any) => a.id.localeCompare(b.id))
  const bm = calcBals(sortedExpenses, members, currencies)
  const dRows = displayRows(travel, groups, groupMode)

  const doc = await PDFDocument.create()
  const R = new Renderer(doc, t, locale, useCjk)
  await R.init()

  // ─── Header ───
  R.txt(travel.name, MARGIN, { size: 18 })
  R.y += ptMm(18) + 3
  const ds = new Date().toLocaleDateString(R.localeTag, { year: 'numeric', month: 'long', day: 'numeric' })
  R.txt(`${t('pdf.exported')}: ${ds}  |  ${t('pdf.mainCurrency')}: ${mc}`, MARGIN, { size: 9 })
  R.y += ptMm(9) + 6

  // ─── 1. Expenses ───
  R.section(`1. ${t('nav.expenses')}`)

  const memCount = members.length

  const eRows: { cells: string[]; colors?: (typeof BLACK)[]; group?: boolean }[] = []
  let currentDate = ''
  confirmed.forEach((e: any) => {
    if (e.date !== currentDate) {
      currentDate = e.date
      eRows.push({ cells: [R.fmtDate(e.date)], group: true })
    }
    const ep = safeJson(e.extraPayers, [])
    const epT = ep.reduce((s: number, p: { amount?: number }) => s + (p.amount || 0), 0)
    const breakdown = members.map((m: any) => {
      const isMainPayer = m.id === e.paidById
      const paid = (isMainPayer ? e.amount - epT : 0) + (ep.find((p: { memberId: string; amount?: number }) => p.memberId === m.id)?.amount || 0)
      const split = e.splits?.find((s: { memberId: string; amount?: number | null }) => s.memberId === m.id)
      const owe = split ? (split.amount != null ? split.amount : equalSplitShare(e.amount, e.splits)) : 0
      return { paid, owe }
    })
    const cells = [e.description || '-', `${e.amount.toFixed(2)} ${e.currency}`,
      ...breakdown.map((b: any) => b.paid > 0 ? `+${b.paid.toFixed(2)}` : '')]
    const colors: (typeof BLACK)[] = [BLACK, BLACK, ...breakdown.map((b: any) => b.paid > 0 ? GREEN : BLACK)]
    eRows.push({ cells, colors })

    const cells2 = ['', '', ...breakdown.map((b: any) => b.owe > 0 ? `${b.owe.toFixed(2)}` : '')]
    const colors2: (typeof BLACK)[] = [BLACK, BLACK, ...breakdown.map((b: any) => b.owe > 0 ? RED : BLACK)]
    eRows.push({ cells: cells2, colors: colors2 })
  })

  const pad = 1.4
  const amountHeader = t('expense.amount')
  const amountW = Math.max(22, Math.max(
    R.textWidthMm(amountHeader, 7),
    ...confirmed.map((e: any) => R.textWidthMm(`${e.amount.toFixed(2)} ${e.currency}`, 7, R.fontNum))
  ) + pad)
  let memberWidths: number[] = members.map((m: any, idx: number) => {
    const col = 2 + idx
    const cellTexts = eRows.filter(row => !row.group).map(row => row.cells[col] || '')
    const maxText = Math.max(
      R.textWidthMm(m.name, 7),
      ...cellTexts.map(text => R.textWidthMm(text, 7, /^[+\-]?\d/.test(text) ? R.fontNum : R.fontCjk))
    )
    return Math.min(20, Math.max(10, maxText + pad))
  })
  let descW = CONTENT_W - amountW - memberWidths.reduce((a, b) => a + b, 0)
  const minDescW = memCount <= 7 ? 40 : 24
  if (descW < minDescW) {
    const budget = CONTENT_W - amountW - minDescW
    const sumMember = memberWidths.reduce((a, b) => a + b, 0)
    if (budget > 0 && sumMember > 0) {
      const scale = budget / sumMember
      memberWidths = memberWidths.map(w => Math.max(8, w * scale))
    }
    descW = Math.max(8, CONTENT_W - amountW - memberWidths.reduce((a, b) => a + b, 0))
  }
  const expenseWidths = [descW, amountW, ...memberWidths]

  R.table({
    headers: [t('expense.description'), t('expense.amount'), ...members.map((m: any) => m.name)],
    widths: expenseWidths,
    rows: eRows,
    rightAlign: [1, ...Array.from({ length: memCount }, (_, i) => i + 2)],
    wrapCols: [0],
  })

  // ─── 2. Balance Per Currency ───
  R.section(`2. ${t('balance.perCurrency')}`)

  const bcWidths = [30, ...Array.from({ length: currencies.length }, () => (CONTENT_W - 30) / currencies.length)]

  R.table({
    headers: [t('balance.entity'), ...currencies],
    widths: bcWidths,
    rows: dRows.map((row: any) => {
      const cells = [row.name, ...currencies.map((c: string) => {
        const bal = row.mids.reduce((s: number, id: string) => s + (bm[id]?.[c] || 0), 0)
        return `${bal >= 0 ? '+' : ''}${bal.toFixed(2)}`
      })]
      const colors: (typeof BLACK)[] = [BLACK, ...currencies.map((c: string) => {
        const bal = row.mids.reduce((s: number, id: string) => s + (bm[id]?.[c] || 0), 0)
        return bal >= 0 ? GREEN : RED
      })]
      return { cells, colors }
    }),
    rightAlign: Array.from({ length: currencies.length }, (_, i) => i + 1),
    wrapCols: [0],
  })

  // ─── 3. Converted Balance ───
  R.section(`3. ${t('balance.converted')}`)

  const nonMain = currencies.filter((c: string) => c !== mc)
  if (nonMain.length > 0) {
    const rt = nonMain.map(c => rates[c] ? `1 ${c} = ${rates[c]} ${mc}` : `1 ${c} = -`).join(' | ')
    R.txt(`${t('balance.exchangeRates')}: ${rt}`, MARGIN, { size: 7, color: GRAY })
    R.y += ptMm(7) + 3
  }

  R.table({
    headers: [t('balance.entity'), `${t('balance.balance')} (${mc})`],
    widths: [CONTENT_W * 0.5, CONTENT_W * 0.5],
    rows: dRows.map((row: any) => {
      let total = 0
      row.mids.forEach((id: string) => {
        currencies.forEach((c: string) => {
          const bal = bm[id]?.[c] || 0
          if (c === mc) total += bal
          else if (rates[c]) total += bal * parseFloat(rates[c])
        })
      })
      return {
        cells: [row.name, `${total >= 0 ? '+' : ''}${total.toFixed(2)}`],
        colors: [BLACK, total >= 0 ? GREEN : RED],
      }
    }),
    rightAlign: [1],
    wrapCols: [0],
  })

  // ─── 4. Images ───
  const withImgs = sortedExpenses.filter((e: any) => e.imageUrl)
  if (withImgs.length) {
    R.section(`4. ${t('pdf.receiptImages')}`)
    for (const exp of withImgs) {
      R.ensure(24)
      try {
        const res = await fetch(appUrl(exp.imageUrl))
        const blob = await res.blob()
        const ab = await blob.arrayBuffer()
        const ext = exp.imageUrl.match(/\.png$/i)
        let img: any
        try { img = ext ? await R.doc.embedPng(ab) : await R.doc.embedJpg(ab) } catch { img = null }
        if (img) {
          R.page.drawImage(img, {
            x: MARGIN * 2.83465,
            y: (PAGE_H - R.y - 18) * 2.83465,
            width: 30 * 2.83465,
            height: 20 * 2.83465,
          })
        }
      } catch {}
      R.txt(`${R.fmtDate(exp.date)} — ${exp.description || t('pdf.receipt')}`, MARGIN + 33, { size: 7 })
      R.y += 22
    }
  }

  // ─── Save ───
  const pdfBytes = await doc.save()
  const blob = new Blob([pdfBytes as BlobPart], { type: 'application/pdf' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${travel.name.replace(/[^a-zA-Z0-9]/g, '_')}_report.pdf`
  a.click()
  URL.revokeObjectURL(url)
}
