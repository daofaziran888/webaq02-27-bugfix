import type { EntryRow } from '@/data/types'
import { listRows } from '@/data/local-store'
import { reviewCheck } from './review-check'

export const MODULE = 'archive'
export const ENTITY = '成果归档'
export const NAME = '成果归档'
export const OPERATION_TERM = "登记归档"
export const FIELDS = ["档案编号", "归档日期", "保管期限", "材料类型", "宗地侧", "图幅编号", "关联审查", "采用边长", "观测依据", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["档案编号", "归档日期", "保管期限"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"登记归档": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/**
 * 分宗地更正材料只能按真正通过的证据范围签发：
 * 甲侧要有已核对、已受理的实测；乙侧未受理的补测值不能出现在材料里。
 */
export function validateAction(_rows: EntryRow[], row: EntryRow, action: string): { ok: boolean; message: string } {
  if (action !== '登记归档') return { ok: true, message: '' }
  const kind = String(row['材料类型'] ?? '').trim()
  if (kind !== '分宗地更正') return { ok: true, message: '' }
  const side = String(row['宗地侧'] ?? '').trim()
  const length = String(row['采用边长'] ?? '').trim()
  if (!side) return { ok: false, message: '分宗地更正必须指明是哪一侧（甲或乙）' }
  if (!length) return { ok: false, message: `${side}侧更正材料缺少采用边长` }
  if (!String(row['关联审查'] ?? '').trim()) {
    return { ok: false, message: '分宗地更正必须关联已核对通过的审查记录' }
  }
  // 只有本侧证据来自已受理记录，才能单独立卷；另一侧未受理不影响本侧单独立卷。
  const review = listRows('review').find(
    (item) => String(item['登记编号']).trim() === String(row['关联审查']).trim()
      || String(item['图幅编号']).trim() === String(row['图幅编号']).trim(),
  )
  if (review) {
    const check = reviewCheck(Number(review.id))
    const target = check?.sides.find((item) => item.side === side)
    if (!target?.checked) {
      return { ok: false, message: `${side}侧没有已受理的实测，不能作为分宗地更正的有效依据` }
    }
    if (String(target.length) !== length) {
      return { ok: false, message: `采用边长 ${length}m 与${side}侧已受理实测 ${target.length}m 不一致` }
    }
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

/** 按保管期限分组 */
export function archivesByRetention(): Map<string, EntryRow[]> {
  const map = new Map<string, EntryRow[]>()
  for (const a of listRows('archive')) {
    const period = String(a['保管期限'])
    if (!map.has(period)) map.set(period, [])
    map.get(period)!.push(a)
  }
  return map
}

/** 归档日期范围筛选 */
export function archivesByRange(start: string, end: string): EntryRow[] {
  return listRows('archive').filter(a => {
    const d = String(a['归档日期'])
    return d >= start && d <= end
  })
}

/** 归档关联的报告 */
export function archiveLinkedReports(): { archiveId: string; reportProject: string }[] {
  const reports = listRows('report')
  const result: { archiveId: string; reportProject: string }[] = []
  for (const a of listRows('archive')) {
    const report = reports.find(r =>
      String(r['登记编号']).includes(String(a['档案编号']).replace('ARCH-', ''))
    )
    if (report) {
      result.push({ archiveId: String(a['档案编号']), reportProject: String(report['项目名称']) })
    }
  }
  return result
}