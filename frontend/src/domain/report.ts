import type { EntryRow } from '@/data/types'
import { listRows } from '@/data/local-store'
import { reportMode } from './review'

export const MODULE = 'report'
export const ENTITY = '测绘报告'
export const NAME = '测绘报告'
export const OPERATION_TERM = "提交报告"
export const FIELDS = ["项目名称", "完成日期", "提交单位", "图幅编号", "提交范围", "采用范围", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["项目名称", "完成日期", "提交单位"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"提交报告": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/**
 * 报告只能按审查真正通过的证据范围提交。
 * 只要 C2 上有一侧未受理，整边就不能出；甲侧单项能不能出取决于审查是否已按分宗地生效。
 */
export function validateAction(_rows: EntryRow[], row: EntryRow, action: string): { ok: boolean; message: string } {
  if (action !== '提交报告' && action !== '提交确认') return { ok: true, message: '' }
  const sheet = String(row['图幅编号'] ?? '').trim()
  if (!sheet) return { ok: true, message: '' }
  const review = listRows('review').find((item) => String(item['图幅编号']).trim() === sheet)
  if (!review) return { ok: false, message: `没有找到图幅 ${sheet} 的内业审查记录` }
  const mode = reportMode(review)
  return mode.mode === 'whole' || mode.mode === 'jia-only'
    ? { ok: true, message: mode.message }
    : { ok: false, message: mode.message }
}

/** 重新打开报告时给出当前可提交的范围，避免把仅一侧通过当成整边已核。 */
export function reportScope(row: EntryRow): {
  scope: string
  canSubmit: boolean
  message: string
} {
  const verdict = validateAction([], row, '提交报告')
  const sheet = String(row['图幅编号'] ?? '').trim()
  const review = sheet ? listRows('review').find((item) => String(item['图幅编号']).trim() === sheet) : undefined
  const mode = review ? reportMode(review) : null
  const effective = String(row['采用范围'] ?? '').trim()
  if (mode?.mode === 'whole') {
    return { scope: '整边', canSubmit: true, message: verdict.message }
  }
  if (mode?.mode === 'jia-only') {
    return { scope: '分宗地（甲侧）', canSubmit: true, message: verdict.message }
  }
  return { scope: effective || '不可提交', canSubmit: false, message: verdict.message }
}



/** 报告提交时把实际采用范围落到记录上，重开后仍能看出用的是什么证据。 */
export function transformAction(row: EntryRow, action: string): EntryRow {
  if (action !== '提交报告') return row
  const scope = reportScope(row)
  return {
    ...row,
    '采用范围': scope.scope,
    '采用说明': scope.message,
    '整边已核': scope.scope === '整边' ? '是' : '否',
  }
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

/** 按提交单位统计 */
export function reportsByUnit(): Map<string, EntryRow[]> {
  const map = new Map<string, EntryRow[]>()
  for (const r of listRows('report')) {
    const unit = String(r['提交单位'])
    if (!map.has(unit)) map.set(unit, [])
    map.get(unit)!.push(r)
  }
  return map
}

/** 按完成日期排序的最近报告 */
export function recentReports(count: number = 5): EntryRow[] {
  return [...listRows('report')]
    .sort((a, b) => String(b['完成日期']).localeCompare(String(a['完成日期'])))
    .slice(0, count)
}

/** 报告关联的项目平差计算 */
export function reportLinkedCalcs(projectName: string): EntryRow[] {
  return listRows('calc').filter(c =>
    String(c['项目编号']).includes(projectName.replace('测绘报告样例', 'CALC-'))
  )
}