import type { EntryRow } from '@/data/types'
import { listRows } from '@/data/local-store'
import { reviewCheck } from './review-check'

export const MODULE = 'review'
export const ENTITY = '内业审查'
export const NAME = '内业审查'
export const OPERATION_TERM = "提交审查"
export const FIELDS = ["图幅编号", "审查结论", "审查人员", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["图幅编号", "审查结论", "审查人员"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"提交审查": "已确认", "提交确认": "待确认", "撤回记录": "已撤回", "退回重测": "待确认"}
// 只能让审查员明确退回某一侧，不能把整条共边一起退回。
export const RETURN_SIDES = ["甲", "乙"] as const

export function validate(values: Record<string, string>): string[] {
  const missing = REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
  const range = values['提交范围']?.trim()
  if (range && range !== '整边' && range !== '整边保留待办' && range !== '分宗地') {
    missing.push('提交范围（只能是「整边」「整边保留待办」或「分宗地」）')
  }
  return missing
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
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

/** 审查结论统计 */
export function reviewConclusionStats(): Record<string, number> {
  const stats: Record<string, number> = {}
  for (const r of listRows('review')) {
    const conclusion = String(r['审查结论'])
    stats[conclusion] = (stats[conclusion] || 0) + 1
  }
  return stats
}

/** 按审查人员统计工作量 */
export function reviewWorkload(): Record<string, number> {
  const workload: Record<string, number> = {}
  for (const r of listRows('review')) {
    const reviewer = String(r['审查人员'])
    workload[reviewer] = (workload[reviewer] || 0) + 1
  }
  return workload
}

/** 审查结论通过率 */
export function reviewPassRate(): { passed: number; failed: number; rate: number } {
  const rows = listRows('review')
  let passed = 0
  let failed = 0
  for (const r of rows) {
    const conclusion = String(r['审查结论'])
    if (conclusion.includes('合格') || conclusion.includes('通过')) passed++
    else failed++
  }
  const total = passed + failed
  return { passed, failed, rate: total > 0 ? passed / total : 0 }
}

/**
 * 提交审查前的拦截：整边尚未两侧齐备时不能办结。
 * 这一侧没有实测就说明原因并退回该侧；另一侧已通过的实测原样保留。
 */
export function validateAction(rows: EntryRow[], row: EntryRow, action: string): { ok: boolean; message: string } {
  if (action === '提交审查') {
    const check = reviewCheck(Number(row.id))
    if (!check) return { ok: false, message: '没有找到可核对的审查记录' }
    if (check.wholeEdgeReviewed) {
      return { ok: false, message: '这条审查的整边已经办结，不能重复提交' }
    }
    if (!check.bothSidesPassed) {
      const unpassed = check.sides.filter((side) => !side.checked)
      const missing = unpassed.map((side) => `${side.side}侧：${side.reason}`).join('；')
      return {
        ok: false,
        message: `整边尚未核齐，不能按整边提交。${missing}。请退回${unpassed.map((side) => side.side + '侧').join('、')}重测后重试`,
      }
    }
  }
  if (action === '退回重测') {
    const side = String(row['退回侧'] ?? '').trim()
    if (!side) {
      return { ok: false, message: '退回重测必须在「退回侧」明确甲侧或乙侧，不能整边退回' }
    }
    if (!RETURN_SIDES.includes(side as (typeof RETURN_SIDES)[number])) {
      return { ok: false, message: `「${side}」不是有效的宗地侧，只能是甲或乙` }
    }
    // 已核对通过的一侧不该被退回：保全甲侧的 12.6m 就靠这条拦截。
    const check = reviewCheck(Number(row.id))
    if (check?.sides.find((item) => item.side === side)?.checked) {
      return { ok: false, message: `${side}侧已有已受理实测，不能退回；只能退回缺实测的一侧` }
    }
  }
  if (action === '提交确认' && row.status === '已确认') {
    return { ok: false, message: '已办结的审查不能再回到待确认' }
  }
  return { ok: true, message: '' }
}

/** 提交审查通过后，只把整边两侧都核齐的事实落到记录上。 */
export function commitReview(row: EntryRow): EntryRow {
  const check = reviewCheck(Number(row.id))
  if (!check?.bothSidesPassed) return row
  const checked = check.sides.filter((side) => side.checked)
  return {
    ...row,
    status: '已确认',
    pending: false,
    abnormal: false,
    '整边已核': '是',
    '提交范围': '整边',
    '提交结论':
      `整边已核：${checked.map((side) => `${side.side}侧 ${side.length}m（${side.regNo}）`).join('，')}`,
  }
}

/** 甲侧单独签发分宗地更正材料：只采用甲侧已受理的实测，乙侧未受理不进材料。 */
export function signJiaCorrection(row: EntryRow): EntryRow {
  const check = reviewCheck(Number(row.id))
  const jia = check?.sides.find((side) => side.side === '甲')
  const yi = check?.sides.find((side) => side.side === '乙')
  if (!check || !jia?.checked || jia.length === null) {
    return { ...row, '签发失败': '甲侧没有可独立签发的已核对实测' }
  }
  return {
    ...row,
    status: '已确认',
    pending: false,
    abnormal: false,
    '提交范围': '分宗地',
    '整边已核': '否',
    '签发材料': '分宗地更正（甲侧）',
    '采用边长': `${jia.length}`,
    '采用依据': jia.evidence,
    '未受理说明': yi?.pending
      ? `乙侧 ${yi.pending.length}m 重测（${yi.pending.regNo}）尚未获受理，不进本次更正材料`
      : `乙侧：${yi?.reason ?? '无实测'}`,
    '提交结论': `甲侧单项可办：${jia.length}m（${jia.regNo}）；整边未核，不得按整边出报告`,
  }
}

/** 整边保留待办：不签发分宗地材料，报告连甲侧单项也不能办。 */
export function keepWholePending(row: EntryRow): EntryRow {
  return {
    ...row,
    '提交范围': '整边保留待办',
    '整边已核': '否',
    '提交结论': '整边保留待办：甲侧单项不得先行签发，报告须等两侧齐备',
  }
}

export type ReviewReportMode = 'whole' | 'jia-only' | 'whole-pending' | 'blocked'

/** 报告经办人现在能怎么出：整边、仅甲侧分宗地，还是连甲侧单项都办不了。 */
export function reportMode(row: EntryRow): { mode: ReviewReportMode; message: string } {
  const check = reviewCheck(Number(row.id))
  if (!check) return { mode: 'blocked', message: '没有可核对的审查记录' }
  if (check.wholeEdgeReviewed) {
    return { mode: 'whole', message: `图幅 ${check.mapSheet} 整边已核，可按整边出报告` }
  }
  const jia = check.sides.find((side) => side.side === '甲')
  const yi = check.sides.find((side) => side.side === '乙')
  if (jia?.checked && yi && !yi.checked) {
    if (check.keepWholePending) {
      return {
        mode: 'whole-pending',
        message: `图幅 ${check.mapSheet} 按整边保留待办，报告连甲侧单项也不能办；须先让甲侧分宗地结果实际生效`,
      }
    }
    if (check.correction?.issued) {
      return {
        mode: 'jia-only',
        message: `可按甲侧分宗地更正从原申请提交甲侧单项（${check.correction.length}m，${check.correction.regNo}）；乙侧未受理，整边不得出`,
      }
    }
    if (check.submitRange === '分宗地') {
      return {
        mode: 'blocked',
        message: `图幅 ${check.mapSheet} 甲侧分宗地更正已签发，但更正材料尚未登记归档，报告现在还不能提交甲侧单项`,
      }
    }
    return {
      mode: 'blocked',
      message: `图幅 ${check.mapSheet} 甲侧已核对但尚未签发分宗地更正，报告现在不能提交甲侧单项，整边不得出`,
    }
  }
  if (jia?.checked && yi && yi.checked) {
    return {
      mode: 'blocked',
      message: `图幅 ${check.mapSheet} 两侧实测已齐备，但审查尚未按整边提交办结，报告现在不能提交`,
    }
  }
  return {
    mode: 'blocked',
    message: `图幅 ${check.mapSheet} 两侧未齐（${check.submitBlockers.join('；')}），整边不得出报告`,
  }
}

export function transformAction(row: EntryRow, action: string): EntryRow {
  if (action === '提交审查') return commitReview(row)
  if (action === '退回重测') return { ...row, ...reviewReturnPatch(row, action) }
  return row
}

function reviewReturnPatch(row: EntryRow, action: string): Record<string, string> {
  if (action !== '退回重测') return {}
  const check = reviewCheck(Number(row.id))
  const side = String(row['退回侧'] ?? '').trim()
  const target = check?.sides.find((item) => item.side === side)
  return {
    '整边已核': '否',
    '退回原因': target?.reason || `${side}侧边长缺失`,
    '退回时间': new Date().toISOString().slice(0, 10),
  }

}
