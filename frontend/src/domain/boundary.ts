import type { EntryRow } from '@/data/types'
import { listRows } from '@/data/local-store'

export const MODULE = 'boundary'
export const ENTITY = '界址记录'
export const NAME = '界址记录'
export const OPERATION_TERM = "记录界址"
export const FIELDS = ["界址点号", "相邻宗地", "边长距离", "图幅编号", "宗地侧", "观测依据", "缺失边", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["界址点号", "相邻宗地"]
// 边长可以留空：留空表示这一侧还没有实测，登记时必须说明缺的是哪条边。
const MISSING_EDGE_FIELD = "缺失边"
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"记录界址": "已确认", "受理实测": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  const missing = REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
  // 边长留空不是「没问题」，而是这一侧缺实测：缺边长必须指明缺失边。
  if (!values['边长距离']?.trim() && !values[MISSING_EDGE_FIELD]?.trim()) {
    missing.push(`${MISSING_EDGE_FIELD}（边长留空时必须说明缺失的是哪条边）`)
  }
  return missing
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/**
 * 重测值只有在受理后才算有效实测。受理时必须带上实测边长，
 * 旧记录里的空缺不能自动变成有效数据。
 */
export function validateAction(_rows: EntryRow[], row: EntryRow, action: string): { ok: boolean; message: string } {
  if (action !== '受理实测') return { ok: true, message: '' }
  const length = String(row['边长距离'] ?? '').trim()
  if (!length || !(parseFloat(length) > 0)) {
    return { ok: false, message: '受理实测必须有大于 0 的实测边长；边长空的记录只能退回重测' }
  }
  const basis = String(row['观测依据'] ?? '').trim()
  if (!basis) {
    return { ok: false, message: '受理实测必须写明观测依据，便于审查人复查' }
  }
  return { ok: true, message: '' }
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}

/** 界址边长统计 */
export function boundaryLengthStats(): { total: number; max: number; min: number; count: number } {
  const lengths = listRows('boundary')
    .map(r => parseFloat(String(r['边长距离'])))
    .filter(l => !isNaN(l))
  if (lengths.length === 0) return { total: 0, max: 0, min: 0, count: 0 }
  return {
    total: lengths.reduce((s, l) => s + l, 0),
    max: Math.max(...lengths),
    min: Math.min(...lengths),
    count: lengths.length,
  }
}

/** 按相邻宗地分组界址点 */
export function boundaryByParcel(): Map<string, EntryRow[]> {
  const map = new Map<string, EntryRow[]>()
  for (const b of listRows('boundary')) {
    const parcel = String(b['相邻宗地'])
    if (!map.has(parcel)) map.set(parcel, [])
    map.get(parcel)!.push(b)
  }
  return map
}

/** 检查界址记录是否有对应的内业审查 */
export function boundaryReviewMatched(): { matched: number; unmatched: number } {
  const boundaries = listRows('boundary')
  const reviews = listRows('review')
  let matched = 0
  let unmatched = 0
  for (const b of boundaries) {
    const found = reviews.some(r =>
      String(r['图幅编号']).includes(String(b['登记编号']).replace('BOUN-', ''))
    )
    if (found) matched++
    else unmatched++
  }
  return { matched, unmatched }
}

/** 界址点的邻宗地数量（查验是否有多宗共用界址点） */
export function multiParcelBoundaryPoints(): EntryRow[] {
  const byPoint = new Map<string, number>()
  for (const b of listRows('boundary')) {
    const pt = String(b['界址点号'])
    byPoint.set(pt, (byPoint.get(pt) || 0) + 1)
  }
  const multiPtNos = new Set([...byPoint.entries()].filter(([, n]) => n > 1).map(([pt]) => pt))
  return listRows('boundary').filter(b => multiPtNos.has(String(b['界址点号'])))
}