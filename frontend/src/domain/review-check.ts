/**
 * 内业审查的两侧核对模型。
 *
 * 一条共边申请可能同时牵涉两侧宗地。只有真正拿到「已受理且边长可量」的实测，
 * 这一侧才算核对通过；边长留空、退回待重测、尚未受理的重测值都不能计入已核对数量。
 * 两侧都通过、且审查确已提交办结时，才算整边已核。
 */
import type { EntryRow } from '@/data/types'
import { listRows } from '@/data/local-store'

export type SideState = 'passed' | 'pending' | 'missing' | 'none'

export interface SidePending {
  boundaryId: number
  regNo: string
  length: number
  status: string
  evidence: string
  reason: string
}

export interface SideCheck {
  side: string
  parcel: string
  boundaryId: number
  regNo: string
  state: SideState
  checked: boolean
  length: number | null
  accepted: boolean
  evidence: string
  missingEdge: string
  reason: string
  pending: SidePending | null
  records: EntryRow[]
}

export interface CorrectionInfo {
  issued: boolean
  archiveId: number
  regNo: string
  side: string
  length: number | null
  evidence: string
}

export interface ReviewCheck {
  reviewId: number
  mapSheet: string
  reviewer: string
  conclusion: string
  status: string
  sides: SideCheck[]
  checkedCount: number
  checkedBoundaryIds: number[]
  bothSidesPassed: boolean
  reviewedWhole: boolean
  wholeEdgeReviewed: boolean
  submitRange: string
  canSubmitReview: boolean
  submitBlockers: string[]
  returnedSide: string
  returnReason: string
  correction: CorrectionInfo | null
  keepWholePending: boolean
  canIssueJiaCorrection: boolean
  canKeepWhole: boolean
  auditNote: string
}

const SIDE_ORDER = ['甲', '乙']

export function parseLength(value: unknown): number | null {
  const text = String(value ?? '').trim()
  if (!text) return null
  const parsed = parseFloat(text)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

function text(value: unknown): string {
  return String(value ?? '').trim()
}

export function sideOf(row: EntryRow): string {
  const declared = text(row['宗地侧'])
  if (declared) return declared
  const parcel = text(row['相邻宗地'])
  for (const side of SIDE_ORDER) {
    if (parcel.includes(side)) return side
  }
  return ''
}

function sideSort(side: string): number {
  const index = SIDE_ORDER.indexOf(side)
  return index < 0 ? SIDE_ORDER.length : index
}

function recordsForReview(review: EntryRow): EntryRow[] {
  const mapSheet = text(review['图幅编号'])
  const boundaries = listRows('boundary')
  const bySheet = mapSheet
    ? boundaries.filter((row) => text(row['图幅编号']) === mapSheet)
    : []
  if (bySheet.length) return bySheet
  // 兼容旧数据：图幅编号里带登记编号或以相邻宗地名称写进审查结论。
  return boundaries.filter(
    (row) =>
      mapSheet.includes(text(row['登记编号']).replace('BOUN-', '')) ||
      text(review['审查结论']).includes(text(row['相邻宗地'])),
  )
}

function evidenceOf(row: EntryRow): string {
  const regNo = text(row['登记编号'])
  const basis = text(row['观测依据'])
  if (basis) return regNo ? `${regNo}：${basis}` : basis
  const length = parseLength(row['边长距离'])
  if (!regNo) return '无观测依据记录'
  if (length === null) return `${regNo}：边长距离为空，无实测值`
  return `${regNo}：实测边长 ${length}m（状态「${text(row.status)}」）`
}

function missingEdgeOf(row: EntryRow | undefined, side: string, mapSheet: string): string {
  const declared = text(row?.['缺失边'])
  if (declared) return declared
  const point = text(row?.['界址点号']) || `图幅 ${mapSheet || '（未填）'} 共边`
  return `${point}（${side}侧）`
}

function buildSide(side: string, candidates: EntryRow[], mapSheet: string): SideCheck {
  const ordered = [...candidates].sort((a, b) => Number(b.id) - Number(a.id))
  const accepted = ordered.filter(
    (row) => text(row.status) === '已确认' && parseLength(row['边长距离']) !== null,
  )
  const pendingRows = ordered.filter(
    (row) => text(row.status) !== '已确认' && parseLength(row['边长距离']) !== null,
  )
  const blankRows = ordered.filter((row) => parseLength(row['边长距离']) === null)
  const parcel = text(ordered[0]?.['相邻宗地']) || `宗地${side}`
  const missingEdge = missingEdgeOf(blankRows[0] ?? ordered[0], side, mapSheet)

  if (accepted.length) {
    const effective = accepted[0]
    return {
      side,
      parcel,
      boundaryId: Number(effective.id),
      regNo: text(effective['登记编号']),
      state: 'passed',
      checked: true,
      length: parseLength(effective['边长距离']),
      accepted: true,
      evidence: evidenceOf(effective),
      missingEdge: '',
      reason: '',
      pending: null,
      records: ordered,
    }
  }

  if (pendingRows.length) {
    const pendingRow = pendingRows[0]
    const length = parseLength(pendingRow['边长距离']) as number
    return {
      side,
      parcel,
      boundaryId: Number(pendingRow.id),
      regNo: text(pendingRow['登记编号']),
      state: 'pending',
      checked: false,
      length: null,
      accepted: false,
      evidence: evidenceOf(pendingRow),
      missingEdge,
      reason: `${side}侧缺边 ${missingEdge}；重测 ${length}m（${text(pendingRow['登记编号'])}）尚未获受理，不能作为有效实测`,
      pending: {
        boundaryId: Number(pendingRow.id),
        regNo: text(pendingRow['登记编号']),
        length,
        status: text(pendingRow.status),
        evidence: evidenceOf(pendingRow),
        reason: '尚未获受理',
      },
      records: ordered,
    }
  }

  const blank = blankRows[0] ?? ordered[0]
  const reason = ordered.length
    ? `缺失边：${missingEdge}；${side}侧登记 ${text(blank?.['登记编号']) || '（无编号）'} 的边长距离为空，无实测值`
    : `缺失边：${missingEdge}；${side}侧没有任何界址记录，无实测值`
  return {
    side,
    parcel,
    boundaryId: Number(blank?.id ?? 0),
    regNo: text(blank?.['登记编号']),
    state: ordered.length ? 'missing' : 'none',
    checked: false,
    length: null,
    accepted: ordered.length > 0,
    evidence: evidenceOf(blank ?? {}),
    missingEdge,
    reason,
    pending: null,
    records: ordered,
  }
}

function correctionFor(review: EntryRow, side: string): CorrectionInfo | null {
  const regNo = text(review['登记编号'])
  const mapSheet = text(review['图幅编号'])
  const candidates = listRows('archive').filter(
    (row) =>
      text(row['材料类型']) === '分宗地更正' &&
      text(row['宗地侧']) === side &&
      (text(row['关联审查']) === regNo || text(row['图幅编号']) === mapSheet),
  )
  const effective = candidates
    .filter((row) => text(row.status) === '已确认' && parseLength(row['采用边长']) !== null)
    .sort((a, b) => Number(b.id) - Number(a.id))[0]
  if (!effective) return null
  return {
    issued: true,
    archiveId: Number(effective.id),
    regNo: text(effective['档案编号']),
    side,
    length: parseLength(effective['采用边长']),
    evidence: evidenceOf(effective),
  }
}

export function reviewCheck(reviewId: number): ReviewCheck | null {
  const review = listRows('review').find((row) => Number(row.id) === Number(reviewId))
  if (!review) return null
  const mapSheet = text(review['图幅编号'])
  const records = recordsForReview(review)
  const bySide = new Map<string, EntryRow[]>()
  for (const record of records) {
    const side = sideOf(record)
    if (!side) continue
    const list = bySide.get(side) ?? []
    list.push(record)
    bySide.set(side, list)
  }
  const sides: SideCheck[] = [...bySide.keys()]
    .sort((a, b) => sideSort(a) - sideSort(b))
    .map((side) => buildSide(side, bySide.get(side) ?? [], mapSheet))
  // 这是一条共边：记录里只出现一侧时，缺记录的另一侧也要显式列出来说明原因。
  if (sides.length) {
    for (const side of SIDE_ORDER) {
      if (!sides.some((item) => item.side === side)) {
        sides.push(buildSide(side, [], mapSheet))
      }
    }
  }
  sides.sort((a, b) => sideSort(a.side) - sideSort(b.side))

  const checked = sides.filter((side) => side.checked)
  const checkedBoundaryIds = checked.map((side) => side.boundaryId)
  const bothSidesPassed = sides.length > 0 && sides.every((side) => side.checked && side.length !== null)
  const wholeEdgeReviewed =
    bothSidesPassed && text(review.status) === '已确认' && text(review['整边已核']) === '是'
  const submitBlockers = sides
    .filter((side) => !side.checked)
    .map((side) => `${side.side}侧：${side.reason}`)
  if (!sides.length) submitBlockers.push('未找到可核对的界址记录')
  const submitRange = text(review['提交范围'])
  const correction = correctionFor(review, '甲')
  const keepWholePending = submitRange === '整边保留待办'

  return {
    reviewId: Number(review.id),
    mapSheet,
    reviewer: text(review['审查人员']),
    conclusion: text(review['审查结论']),
    status: text(review.status),
    sides,
    checkedCount: checked.length,
    checkedBoundaryIds,
    bothSidesPassed,
    reviewedWhole: bothSidesPassed,
    wholeEdgeReviewed,
    submitRange,
    returnedSide: text(review['退回侧']),
    returnReason: text(review['退回原因']),
    canSubmitReview: bothSidesPassed && text(review.status) !== '已确认',
    submitBlockers,
    correction,
    keepWholePending,
    canIssueJiaCorrection:
      sides.find((item) => item.side === '甲')?.checked === true &&
      !correction &&
      !keepWholePending &&
      submitRange !== '分宗地',
    canKeepWhole: !correction && !wholeEdgeReviewed && submitRange !== '分宗地',
    auditNote:
      bothSidesPassed && !wholeEdgeReviewed
        ? '两侧实测均已通过，可提交整边审查'
        : wholeEdgeReviewed
          ? '整边已核，可按整边出报告'
          : checked.length === 1
            ? `仅${checked[0].side}侧通过，整边未核；不得按整边办结`
            : '尚未有可计入的实测边长，整边未核',
  }
}

/** 列出可核对的审查记录，带两侧状态的按图幅排序在前。 */
export function listReviewChecks(): ReviewCheck[] {
  const checks = listRows('review')
    .map((row) => reviewCheck(Number(row.id)))
    .filter((item): item is ReviewCheck => item !== null)
  return checks
    .filter((check) => check.sides.some((side) => side.records.length > 0))
    .sort((a, b) => {
      // 同一份 C2 审查材料排在最前，便于审查员先处理这条共边。
      if (a.mapSheet === 'C2' !== (b.mapSheet === 'C2')) return a.mapSheet === 'C2' ? -1 : 1
      return b.checkedCount - a.checkedCount
    })
}
